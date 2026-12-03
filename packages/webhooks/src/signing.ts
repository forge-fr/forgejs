import { WebhookVerificationError } from './errors.js';

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();

export const DEFAULT_WEBHOOK_TOLERANCE_SECONDS = 300; // 5 minutes

export type WebhookProviderPreset = 'standard' | 'stripe' | 'github' | 'hmac';
export type WebhookDigestEncoding = 'hex' | 'base64';

export interface WebhookSigningSecretInput {
  readonly secret: string | Uint8Array | readonly (string | Uint8Array)[];
}

export interface VerifyStandardWebhookOptions extends WebhookSigningSecretInput {
  /** Tolerance window in seconds for timestamp replay protection (default: 300). Pass `0` to disable timestamp checks. */
  readonly toleranceSeconds?: number;
  /** Optional injectable clock returning epoch ms (default: `Date.now`). */
  readonly now?: () => number;
  /** Header prefix (`webhook-` by default; pass `svix-` for legacy Svix headers). */
  readonly headerPrefix?: string;
}

export interface VerifyStripeWebhookOptions extends WebhookSigningSecretInput {
  readonly toleranceSeconds?: number;
  readonly now?: () => number;
  readonly signatureHeader?: string;
}

export interface VerifyGitHubWebhookOptions extends WebhookSigningSecretInput {
  readonly signatureHeader?: string;
}

export interface VerifyGenericHmacOptions extends WebhookSigningSecretInput {
  readonly signatureHeader: string;
  readonly signaturePrefix?: string;
  readonly encoding?: WebhookDigestEncoding;
  readonly timestampHeader?: string;
  readonly toleranceSeconds?: number;
  /** Build the signed string from raw UTF-8 body + optional timestamp (default: raw body, or `${timestamp}.${body}` when `timestampHeader` is set). */
  readonly buildSignedPayload?: (rawBody: string, timestamp: string | null) => string;
  readonly now?: () => number;
}

export interface VerifiedWebhookSignature {
  readonly provider: WebhookProviderPreset;
  readonly deliveryId: string | null;
  readonly timestampSeconds: number | null;
  readonly matchedSecretIndex: number;
}

export interface SignStandardWebhookOptions {
  readonly id?: string;
  readonly timestampSeconds?: number;
  readonly headerPrefix?: string;
}

export interface SignedStandardWebhookHeaders {
  readonly id: string;
  readonly timestampSeconds: number;
  readonly signature: string;
  readonly headers: Readonly<Record<string, string>>;
}

function toBytes(input: string | Uint8Array): Uint8Array {
  return typeof input === 'string' ? utf8Encoder.encode(input) : input;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += (bytes[i] ?? 0).toString(16).padStart(2, '0');
  }
  return out;
}

export function hexToBytes(hex: string): Uint8Array | null {
  const clean = hex.trim().toLowerCase();
  if (clean.length === 0 || clean.length % 2 !== 0 || !/^[0-9a-f]+$/.test(clean)) {
    return null;
  }
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array | null {
  try {
    const normalized = b64.trim();
    if (normalized.length === 0) return null;
    const binary = atob(normalized);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

/**
 * Constant-time byte comparison resistant to timing side-channels.
 */
export function constantTimeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  const len = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i++) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

function decodeStandardWebhookSecret(secret: string | Uint8Array): Uint8Array {
  if (secret instanceof Uint8Array) {
    return secret;
  }
  if (secret.startsWith('whsec_')) {
    const decoded = base64ToBytes(secret.slice('whsec_'.length));
    if (!decoded || decoded.byteLength === 0) {
      throw new WebhookVerificationError(
        'Invalid Standard Webhooks secret encoding after "whsec_" prefix',
        'WEBHOOK_INVALID_SIGNATURE',
        500,
      );
    }
    return decoded;
  }
  return utf8Encoder.encode(secret);
}

function normalizeSecrets(
  secret: string | Uint8Array | readonly (string | Uint8Array)[],
): readonly (string | Uint8Array)[] {
  const list = Array.isArray(secret) ? secret : [secret];
  if (list.length === 0) {
    throw new WebhookVerificationError(
      'At least one webhook signing secret must be configured',
      'WEBHOOK_INVALID_SIGNATURE',
      500,
    );
  }
  return list;
}

function getHeader(
  headers: Headers | Readonly<Record<string, string | undefined>>,
  name: string,
): string | null {
  if (headers instanceof Headers) {
    return headers.get(name);
  }
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target && typeof v === 'string') {
      return v;
    }
  }
  return null;
}

function assertTimestampFreshness(
  timestampSeconds: number,
  toleranceSeconds: number,
  nowMs: number,
): void {
  if (toleranceSeconds <= 0) return;
  if (!Number.isFinite(timestampSeconds) || timestampSeconds <= 0) {
    throw new WebhookVerificationError(
      'Invalid webhook timestamp header',
      'WEBHOOK_TIMESTAMP_EXPIRED',
      400,
    );
  }
  const nowSeconds = Math.floor(nowMs / 1000);
  const delta = Math.abs(nowSeconds - timestampSeconds);
  if (delta > toleranceSeconds) {
    throw new WebhookVerificationError(
      `Webhook timestamp outside allowed tolerance window (${delta}s > ${toleranceSeconds}s)`,
      'WEBHOOK_TIMESTAMP_EXPIRED',
      401,
      { timestampSeconds, nowSeconds, toleranceSeconds },
    );
  }
}

/**
 * Computes an HMAC-SHA256 digest using Web Crypto (`crypto.subtle`).
 */
export async function computeHmacSha256(
  secret: string | Uint8Array,
  payload: string | Uint8Array,
): Promise<Uint8Array> {
  const keyBytes = toBytes(secret);
  const payloadBytes = toBytes(payload);
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(keyBytes),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', cryptoKey, toArrayBuffer(payloadBytes));
  return new Uint8Array(signature);
}

/**
 * Signs an arbitrary payload string/bytes using HMAC-SHA256 and encodes it as hex or base64.
 */
export async function signWebhookPayload(
  payload: string | Uint8Array,
  secret: string | Uint8Array,
  encoding: WebhookDigestEncoding = 'hex',
): Promise<string> {
  const mac = await computeHmacSha256(secret, payload);
  return encoding === 'base64' ? bytesToBase64(mac) : bytesToHex(mac);
}

/**
 * Signs an outbound payload according to the Standard Webhooks v1 specification
 * (`webhook-id`, `webhook-timestamp`, `webhook-signature: v1,<base64>`).
 */
export async function signStandardWebhook(
  payload: string | Uint8Array,
  secret: string | Uint8Array,
  options: SignStandardWebhookOptions = {},
): Promise<SignedStandardWebhookHeaders> {
  const id = options.id ?? `msg_${crypto.randomUUID().replace(/-/g, '')}`;
  const timestampSeconds = options.timestampSeconds ?? Math.floor(Date.now() / 1000);
  const prefix = options.headerPrefix ?? 'webhook-';
  const rawBody = typeof payload === 'string' ? payload : utf8Decoder.decode(payload);
  const signedContent = `${id}.${timestampSeconds}.${rawBody}`;
  const keyBytes = decodeStandardWebhookSecret(secret);
  const digest = await computeHmacSha256(keyBytes, signedContent);
  const signature = `v1,${bytesToBase64(digest)}`;

  return {
    id,
    timestampSeconds,
    signature,
    headers: Object.freeze({
      [`${prefix}id`]: id,
      [`${prefix}timestamp`]: String(timestampSeconds),
      [`${prefix}signature`]: signature,
    }),
  };
}

/**
 * Verifies an inbound Standard Webhooks (`webhook-id`, `webhook-timestamp`, `webhook-signature`)
 * request with constant-time comparison, timestamp replay protection, and secret rotation.
 */
export async function verifyStandardWebhook(
  rawBody: string | Uint8Array,
  headers: Headers | Readonly<Record<string, string | undefined>>,
  options: VerifyStandardWebhookOptions,
): Promise<VerifiedWebhookSignature> {
  const prefix = options.headerPrefix ?? 'webhook-';
  const id = getHeader(headers, `${prefix}id`)?.trim() ?? '';
  const tsRaw = getHeader(headers, `${prefix}timestamp`)?.trim() ?? '';
  const sigHeader = getHeader(headers, `${prefix}signature`)?.trim() ?? '';

  if (!id || !tsRaw || !sigHeader) {
    throw new WebhookVerificationError(
      `Missing required Standard Webhooks headers (${prefix}id, ${prefix}timestamp, ${prefix}signature)`,
      'WEBHOOK_MISSING_HEADER',
      400,
    );
  }

  if (!/^\d+$/.test(tsRaw)) {
    throw new WebhookVerificationError(
      `Invalid ${prefix}timestamp header`,
      'WEBHOOK_TIMESTAMP_EXPIRED',
      400,
    );
  }

  const timestampSeconds = Number.parseInt(tsRaw, 10);
  const toleranceSeconds = options.toleranceSeconds ?? DEFAULT_WEBHOOK_TOLERANCE_SECONDS;
  assertTimestampFreshness(timestampSeconds, toleranceSeconds, (options.now ?? Date.now)());

  const candidateSignatures: Uint8Array[] = [];
  for (const token of sigHeader.split(/\s+/)) {
    const trimmed = token.trim();
    if (!trimmed.startsWith('v1,')) continue;
    const decoded = base64ToBytes(trimmed.slice(3));
    if (decoded && decoded.byteLength === 32) {
      candidateSignatures.push(decoded);
    }
  }

  if (candidateSignatures.length === 0) {
    throw new WebhookVerificationError(
      'No valid v1 Standard Webhooks signature found',
      'WEBHOOK_INVALID_SIGNATURE',
      401,
    );
  }

  const bodyStr = typeof rawBody === 'string' ? rawBody : utf8Decoder.decode(rawBody);
  const signedContent = `${id}.${timestampSeconds}.${bodyStr}`;
  const secrets = normalizeSecrets(options.secret);

  for (let i = 0; i < secrets.length; i++) {
    const keyBytes = decodeStandardWebhookSecret(secrets[i]!);
    const expected = await computeHmacSha256(keyBytes, signedContent);
    for (const candidate of candidateSignatures) {
      if (constantTimeEqualBytes(expected, candidate)) {
        return {
          provider: 'standard',
          deliveryId: id,
          timestampSeconds,
          matchedSecretIndex: i,
        };
      }
    }
  }

  throw new WebhookVerificationError(
    'Standard Webhooks signature verification failed',
    'WEBHOOK_INVALID_SIGNATURE',
    401,
  );
}

/**
 * Verifies an inbound Stripe webhook (`Stripe-Signature: t=<sec>,v1=<hex>`).
 */
export async function verifyStripeWebhook(
  rawBody: string | Uint8Array,
  headers: Headers | Readonly<Record<string, string | undefined>>,
  options: VerifyStripeWebhookOptions,
): Promise<VerifiedWebhookSignature> {
  const headerName = options.signatureHeader ?? 'stripe-signature';
  const sigHeader = getHeader(headers, headerName)?.trim() ?? '';
  if (!sigHeader) {
    throw new WebhookVerificationError(
      `Missing required "${headerName}" header`,
      'WEBHOOK_MISSING_HEADER',
      400,
    );
  }

  let tsRaw: string | null = null;
  const v1Candidates: Uint8Array[] = [];
  for (const part of sigHeader.split(',')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (key === 't') {
      tsRaw = value;
    } else if (key === 'v1') {
      const decoded = hexToBytes(value);
      if (decoded && decoded.byteLength === 32) {
        v1Candidates.push(decoded);
      }
    }
  }

  if (!tsRaw || !/^\d+$/.test(tsRaw) || v1Candidates.length === 0) {
    throw new WebhookVerificationError(
      `Malformed "${headerName}" header`,
      'WEBHOOK_INVALID_SIGNATURE',
      400,
    );
  }

  const timestampSeconds = Number.parseInt(tsRaw, 10);
  const toleranceSeconds = options.toleranceSeconds ?? DEFAULT_WEBHOOK_TOLERANCE_SECONDS;
  assertTimestampFreshness(timestampSeconds, toleranceSeconds, (options.now ?? Date.now)());

  const bodyStr = typeof rawBody === 'string' ? rawBody : utf8Decoder.decode(rawBody);
  const signedContent = `${timestampSeconds}.${bodyStr}`;
  const secrets = normalizeSecrets(options.secret);

  for (let i = 0; i < secrets.length; i++) {
    const expected = await computeHmacSha256(secrets[i]!, signedContent);
    for (const candidate of v1Candidates) {
      if (constantTimeEqualBytes(expected, candidate)) {
        return {
          provider: 'stripe',
          deliveryId: getHeader(headers, 'stripe-request-id'),
          timestampSeconds,
          matchedSecretIndex: i,
        };
      }
    }
  }

  throw new WebhookVerificationError(
    'Stripe webhook signature verification failed',
    'WEBHOOK_INVALID_SIGNATURE',
    401,
  );
}

/**
 * Verifies an inbound GitHub webhook (`X-Hub-Signature-256: sha256=<hex>`).
 */
export async function verifyGitHubWebhook(
  rawBody: string | Uint8Array,
  headers: Headers | Readonly<Record<string, string | undefined>>,
  options: VerifyGitHubWebhookOptions,
): Promise<VerifiedWebhookSignature> {
  const headerName = options.signatureHeader ?? 'x-hub-signature-256';
  const sigHeader = getHeader(headers, headerName)?.trim() ?? '';
  if (!sigHeader) {
    throw new WebhookVerificationError(
      `Missing required "${headerName}" header`,
      'WEBHOOK_MISSING_HEADER',
      400,
    );
  }
  if (!sigHeader.startsWith('sha256=')) {
    throw new WebhookVerificationError(
      `Invalid "${headerName}" prefix (expected "sha256=")`,
      'WEBHOOK_INVALID_SIGNATURE',
      401,
    );
  }

  const candidate = hexToBytes(sigHeader.slice('sha256='.length));
  if (!candidate || candidate.byteLength !== 32) {
    throw new WebhookVerificationError(
      `Malformed "${headerName}" digest`,
      'WEBHOOK_INVALID_SIGNATURE',
      401,
    );
  }

  const secrets = normalizeSecrets(options.secret);
  for (let i = 0; i < secrets.length; i++) {
    const expected = await computeHmacSha256(secrets[i]!, rawBody);
    if (constantTimeEqualBytes(expected, candidate)) {
      return {
        provider: 'github',
        deliveryId: getHeader(headers, 'x-github-delivery'),
        timestampSeconds: null,
        matchedSecretIndex: i,
      };
    }
  }

  throw new WebhookVerificationError(
    'GitHub webhook signature verification failed',
    'WEBHOOK_INVALID_SIGNATURE',
    401,
  );
}

/**
 * Verifies an inbound generic HMAC-SHA256 webhook with configurable header,
 * prefix, encoding, and optional timestamp replay guard.
 */
export async function verifyGenericHmacWebhook(
  rawBody: string | Uint8Array,
  headers: Headers | Readonly<Record<string, string | undefined>>,
  options: VerifyGenericHmacOptions,
): Promise<VerifiedWebhookSignature> {
  const sigHeader = getHeader(headers, options.signatureHeader)?.trim() ?? '';
  if (!sigHeader) {
    throw new WebhookVerificationError(
      `Missing required "${options.signatureHeader}" header`,
      'WEBHOOK_MISSING_HEADER',
      400,
    );
  }

  const prefix = options.signaturePrefix ?? '';
  if (prefix && !sigHeader.startsWith(prefix)) {
    throw new WebhookVerificationError(
      `Invalid "${options.signatureHeader}" prefix (expected "${prefix}")`,
      'WEBHOOK_INVALID_SIGNATURE',
      401,
    );
  }

  const encoding = options.encoding ?? 'hex';
  const rawDigest = prefix ? sigHeader.slice(prefix.length) : sigHeader;
  const candidate = encoding === 'base64' ? base64ToBytes(rawDigest) : hexToBytes(rawDigest);
  if (!candidate || candidate.byteLength !== 32) {
    throw new WebhookVerificationError(
      `Malformed "${options.signatureHeader}" digest`,
      'WEBHOOK_INVALID_SIGNATURE',
      401,
    );
  }

  let timestampRaw: string | null = null;
  let timestampSeconds: number | null = null;
  if (options.timestampHeader) {
    timestampRaw = getHeader(headers, options.timestampHeader)?.trim() ?? null;
    if (!timestampRaw || !/^\d+$/.test(timestampRaw)) {
      throw new WebhookVerificationError(
        `Missing or invalid "${options.timestampHeader}" timestamp header`,
        'WEBHOOK_TIMESTAMP_EXPIRED',
        400,
      );
    }
    timestampSeconds = Number.parseInt(timestampRaw, 10);
    const toleranceSeconds = options.toleranceSeconds ?? DEFAULT_WEBHOOK_TOLERANCE_SECONDS;
    assertTimestampFreshness(timestampSeconds, toleranceSeconds, (options.now ?? Date.now)());
  }

  const bodyStr = typeof rawBody === 'string' ? rawBody : utf8Decoder.decode(rawBody);
  const signedPayload: string | Uint8Array = options.buildSignedPayload
    ? options.buildSignedPayload(bodyStr, timestampRaw)
    : timestampRaw !== null
      ? `${timestampRaw}.${bodyStr}`
      : rawBody;

  const secrets = normalizeSecrets(options.secret);
  for (let i = 0; i < secrets.length; i++) {
    const expected = await computeHmacSha256(secrets[i]!, signedPayload);
    if (constantTimeEqualBytes(expected, candidate)) {
      return {
        provider: 'hmac',
        deliveryId: getHeader(headers, 'x-webhook-id') ?? getHeader(headers, 'webhook-id'),
        timestampSeconds,
        matchedSecretIndex: i,
      };
    }
  }

  throw new WebhookVerificationError(
    'HMAC webhook signature verification failed',
    'WEBHOOK_INVALID_SIGNATURE',
    401,
  );
}
