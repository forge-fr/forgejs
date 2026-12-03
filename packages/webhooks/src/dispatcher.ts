import { WebhookDeliveryError } from './errors.js';
import { signStandardWebhook, signWebhookPayload } from './signing.js';

export interface WebhookDispatchTarget {
  readonly url: string;
  readonly secret: string | Uint8Array;
  readonly headers?: Readonly<Record<string, string>>;
  /** Signing format (default: `'standard'` per Standard Webhooks v1). */
  readonly signingFormat?: 'standard' | 'hmac-hex' | 'hmac-base64';
  /** Signature header name when using `hmac-hex` or `hmac-base64` (default: `'x-webhook-signature'`). */
  readonly signatureHeader?: string;
  /** Optional prefix when using `hmac-hex` or `hmac-base64` (default: `'sha256='` for hex, `''` for base64). */
  readonly signaturePrefix?: string;
}

export interface WebhookDispatchInput {
  readonly event: string;
  readonly data: unknown;
  readonly id?: string;
  readonly timestampSeconds?: number;
}

export interface WebhookDeliveryAttempt {
  readonly attempt: number;
  readonly status?: number;
  readonly ok: boolean;
  readonly durationMs: number;
  readonly error?: string;
}

export interface WebhookDeliveryReceipt {
  readonly id: string;
  readonly event: string;
  readonly url: string;
  readonly delivered: boolean;
  readonly status?: number;
  readonly attempts: readonly WebhookDeliveryAttempt[];
}

export interface WebhookDeadLetterRecord {
  readonly id: string;
  readonly event: string;
  readonly url: string;
  readonly payload: string;
  readonly attempts: readonly WebhookDeliveryAttempt[];
  readonly lastError: string;
  readonly failedAt: number;
}

export interface WebhookDispatcherOptions {
  /** Maximum total delivery attempts including initial send (default: 4). */
  readonly maxAttempts?: number;
  /** Initial backoff delay in ms before first retry (default: 500). */
  readonly initialDelayMs?: number;
  /** Backoff multiplier (default: 2). */
  readonly backoffFactor?: number;
  /** Maximum backoff delay cap in ms (default: 30_000). */
  readonly maxDelayMs?: number;
  /** Per-attempt HTTP timeout in ms (default: 10_000). */
  readonly timeoutMs?: number;
  /** Allow http:// or loopback/private network targets (default: `false` for SSRF protection). */
  readonly allowPrivateNetwork?: boolean;
  /** Optional user-agent header (default: `'ForgeJS-Webhooks/1.0'`). */
  readonly userAgent?: string;
  /** Optional custom fetch implementation (useful for tests or proxying). */
  readonly fetch?: typeof globalThis.fetch;
  /** Optional custom sleep function (useful for fast deterministic unit tests). */
  readonly sleep?: (ms: number) => Promise<void>;
  /** Optional dead-letter callback invoked when all retry attempts are exhausted. */
  readonly onDeadLetter?: (record: WebhookDeadLetterRecord) => Promise<void> | void;
  /** Optional clock (default: `Date.now`). */
  readonly now?: () => number;
}

export interface WebhookDispatcher {
  send(target: WebhookDispatchTarget, input: WebhookDispatchInput): Promise<WebhookDeliveryReceipt>;
  sendMany(
    targets: readonly WebhookDispatchTarget[],
    input: WebhookDispatchInput,
  ): Promise<readonly WebhookDeliveryReceipt[]>;
}

function isPrivateOrBlockedHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === '0.0.0.0' ||
    host === '::' ||
    host === '::1'
  ) {
    return true;
  }

  // IPv4 literal checks (127.0.0.0/8, 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 169.254.0.0/16, 100.64.0.0/10)
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }

  // IPv6 ULA (fc00::/7), link-local (fe80::/10), IPv4-mapped loopback
  if (
    host.startsWith('fc') ||
    host.startsWith('fd') ||
    host.startsWith('fe8') ||
    host.startsWith('fe9') ||
    host.startsWith('fea') ||
    host.startsWith('feb') ||
    host.startsWith('::ffff:127.') ||
    host.startsWith('::ffff:10.') ||
    host.startsWith('::ffff:169.254.') ||
    host.startsWith('::ffff:192.168.')
  ) {
    return true;
  }

  return false;
}

function assertSafeWebhookUrl(rawUrl: string, allowPrivateNetwork: boolean): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new WebhookDeliveryError(rawUrl, 0, `Invalid webhook destination URL "${rawUrl}"`, {
      code: 'WEBHOOK_TARGET_BLOCKED',
    });
  }

  if (parsed.username || parsed.password) {
    throw new WebhookDeliveryError(
      rawUrl,
      0,
      'Webhook destination URL must not contain embedded credentials',
      { code: 'WEBHOOK_TARGET_BLOCKED' },
    );
  }

  if (allowPrivateNetwork) {
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new WebhookDeliveryError(
        rawUrl,
        0,
        `Unsupported webhook URL scheme "${parsed.protocol}"`,
        { code: 'WEBHOOK_TARGET_BLOCKED' },
      );
    }
    return parsed;
  }

  if (parsed.protocol !== 'https:') {
    throw new WebhookDeliveryError(
      rawUrl,
      0,
      `Webhook destination URL must use https:// (received "${parsed.protocol}")`,
      { code: 'WEBHOOK_TARGET_BLOCKED' },
    );
  }

  if (isPrivateOrBlockedHost(parsed.hostname)) {
    throw new WebhookDeliveryError(
      rawUrl,
      0,
      `Blocked webhook destination host "${parsed.hostname}" (private/loopback network SSRF guard)`,
      { code: 'WEBHOOK_TARGET_BLOCKED' },
    );
  }

  return parsed;
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || (status >= 500 && status <= 599);
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Creates an SSRF-protected outbound webhook dispatcher with Standard Webhooks
 * signing, exponential backoff retries, timeouts, and dead-letter callbacks.
 */
export function createWebhookDispatcher(
  options: WebhookDispatcherOptions = {},
): WebhookDispatcher {
  const maxAttempts = Math.max(1, options.maxAttempts ?? 4);
  const initialDelayMs = Math.max(0, options.initialDelayMs ?? 500);
  const backoffFactor = Math.max(1, options.backoffFactor ?? 2);
  const maxDelayMs = Math.max(initialDelayMs, options.maxDelayMs ?? 30_000);
  const timeoutMs = Math.max(100, options.timeoutMs ?? 10_000);
  const allowPrivateNetwork = options.allowPrivateNetwork ?? false;
  const userAgent = options.userAgent ?? 'ForgeJS-Webhooks/1.0';
  const fetchFn = options.fetch ?? globalThis.fetch;
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? Date.now;

  async function send(
    target: WebhookDispatchTarget,
    input: WebhookDispatchInput,
  ): Promise<WebhookDeliveryReceipt> {
    const parsedUrl = assertSafeWebhookUrl(target.url, allowPrivateNetwork);
    const id = input.id ?? `msg_${crypto.randomUUID().replace(/-/g, '')}`;
    const timestampSeconds = input.timestampSeconds ?? Math.floor(now() / 1000);
    const body = JSON.stringify({
      id,
      type: input.event,
      timestamp: new Date(timestampSeconds * 1000).toISOString(),
      data: input.data,
    });

    const headers: Record<string, string> = {
      'content-type': 'application/json; charset=utf-8',
      'user-agent': userAgent,
      ...(target.headers ?? {}),
    };

    const format = target.signingFormat ?? 'standard';
    if (format === 'standard') {
      const signed = await signStandardWebhook(body, target.secret, { id, timestampSeconds });
      Object.assign(headers, signed.headers);
    } else {
      const encoding = format === 'hmac-base64' ? 'base64' : 'hex';
      const prefix =
        target.signaturePrefix !== undefined
          ? target.signaturePrefix
          : encoding === 'hex'
            ? 'sha256='
            : '';
      const digest = await signWebhookPayload(body, target.secret, encoding);
      headers[target.signatureHeader ?? 'x-webhook-signature'] = `${prefix}${digest}`;
      headers['x-webhook-id'] = id;
      headers['x-webhook-timestamp'] = String(timestampSeconds);
    }

    const attempts: WebhookDeliveryAttempt[] = [];
    let lastStatus: number | undefined;
    let lastError = 'Webhook delivery failed';

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const started = now();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const res = await fetchFn(parsedUrl.toString(), {
          method: 'POST',
          headers,
          body,
          redirect: 'error',
          signal: controller.signal,
        });
        clearTimeout(timer);

        const durationMs = Math.max(0, now() - started);
        lastStatus = res.status;

        if (res.status >= 200 && res.status < 300) {
          attempts.push({ attempt, status: res.status, ok: true, durationMs });
          return {
            id,
            event: input.event,
            url: target.url,
            delivered: true,
            status: res.status,
            attempts,
          };
        }

        lastError = `HTTP ${res.status} ${res.statusText}`.trim();
        attempts.push({ attempt, status: res.status, ok: false, durationMs, error: lastError });

        if (!isRetryableStatus(res.status) || attempt === maxAttempts) {
          break;
        }
      } catch (err) {
        clearTimeout(timer);
        const durationMs = Math.max(0, now() - started);
        lastError = err instanceof Error ? err.message : String(err);
        attempts.push({ attempt, ok: false, durationMs, error: lastError });
        if (attempt === maxAttempts) {
          break;
        }
      }

      const rawDelay = Math.min(maxDelayMs, initialDelayMs * Math.pow(backoffFactor, attempt - 1));
      if (rawDelay > 0) {
        await sleep(rawDelay);
      }
    }

    if (options.onDeadLetter) {
      await options.onDeadLetter({
        id,
        event: input.event,
        url: target.url,
        payload: body,
        attempts,
        lastError,
        failedAt: now(),
      });
    }

    return {
      id,
      event: input.event,
      url: target.url,
      delivered: false,
      ...(lastStatus !== undefined ? { status: lastStatus } : {}),
      attempts,
    };
  }

  async function sendMany(
    targets: readonly WebhookDispatchTarget[],
    input: WebhookDispatchInput,
  ): Promise<readonly WebhookDeliveryReceipt[]> {
    return Promise.all(targets.map((target) => send(target, input)));
  }

  return { send, sendMany };
}
