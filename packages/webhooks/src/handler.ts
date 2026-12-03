import {
  createContextKey,
  readBoundedBytes,
  type ForgeContext,
  type ForgeMiddleware,
  type ForgeRouteHandler,
} from '@forge-fr/http';
import { WebhookReplayError, WebhookVerificationError } from './errors.js';
import {
  DEFAULT_WEBHOOK_IDEMPOTENCY_TTL_MS,
  type WebhookIdempotencyStore,
} from './idempotency.js';
import {
  verifyGenericHmacWebhook,
  verifyGitHubWebhook,
  verifyStandardWebhook,
  verifyStripeWebhook,
  type VerifiedWebhookSignature,
  type VerifyGenericHmacOptions,
  type VerifyGitHubWebhookOptions,
  type VerifyStandardWebhookOptions,
  type VerifyStripeWebhookOptions,
} from './signing.js';

const utf8Decoder = new TextDecoder();
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export const DEFAULT_WEBHOOK_MAX_BODY_BYTES = 1_048_576; // 1 MiB

function stripPrototypeKeys(value: unknown): unknown {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(stripPrototypeKeys);
  }
  const clean: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    Object.defineProperty(clean, key, {
      value: stripPrototypeKeys((value as Record<string, unknown>)[key]),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return clean;
}

export function safeParseWebhookJson(rawBody: string): unknown {
  try {
    const parsed: unknown = JSON.parse(rawBody, (key, val) =>
      FORBIDDEN_KEYS.has(key) ? undefined : val,
    );
    return stripPrototypeKeys(parsed);
  } catch {
    throw new WebhookVerificationError(
      'Webhook payload is not valid JSON',
      'WEBHOOK_INVALID_PAYLOAD',
      400,
    );
  }
}

export type WebhookVerifierConfig =
  | ({ readonly provider: 'standard' } & VerifyStandardWebhookOptions)
  | ({ readonly provider: 'stripe' } & VerifyStripeWebhookOptions)
  | ({ readonly provider: 'github' } & VerifyGitHubWebhookOptions)
  | ({ readonly provider: 'hmac' } & VerifyGenericHmacOptions)
  | {
      readonly provider: 'custom';
      readonly verify: (
        rawBody: Uint8Array,
        headers: Headers,
      ) => Promise<VerifiedWebhookSignature> | VerifiedWebhookSignature;
    };

export interface VerifiedWebhookEvent<TPayload = unknown> {
  readonly id: string | null;
  readonly type: string;
  readonly payload: TPayload;
  readonly rawBody: string;
  readonly rawBytes: Uint8Array;
  readonly verification: VerifiedWebhookSignature;
  readonly duplicate: boolean;
}

export const WEBHOOK_EVENT_KEY = createContextKey<VerifiedWebhookEvent>('forge.webhook.event');

export interface WebhookVerifyMiddlewareOptions {
  readonly verifier: WebhookVerifierConfig;
  /** Maximum raw request body bytes (default: 1 MiB). */
  readonly maxBodyBytes?: number;
  /** Parse JSON body safely (default: `true`). Set `false` for non-JSON raw payloads. */
  readonly parseJson?: boolean;
  /** Extract event type from parsed payload + headers (defaults to `payload.type`, `x-github-event`, `payload.event`, or `'unknown'`). */
  readonly extractEventType?: (payload: unknown, headers: Headers) => string;
  /** Extract delivery ID for idempotency checks (defaults to verified header ID or `payload.id`). */
  readonly extractDeliveryId?: (
    payload: unknown,
    headers: Headers,
    verification: VerifiedWebhookSignature,
  ) => string | null;
  /** Optional idempotency store to block duplicate replays. */
  readonly idempotencyStore?: WebhookIdempotencyStore;
  /** TTL in ms for recorded delivery IDs (default: 24 hours). */
  readonly idempotencyTtlMs?: number;
  /** When `'acknowledge'` (default), duplicate deliveries short-circuit with 200 `{ received: true, duplicate: true }`. When `'error'`, throws `WebhookReplayError` (409). */
  readonly onDuplicate?: 'acknowledge' | 'error';
}

async function runVerifier(
  verifier: WebhookVerifierConfig,
  rawBytes: Uint8Array,
  headers: Headers,
): Promise<VerifiedWebhookSignature> {
  switch (verifier.provider) {
    case 'standard':
      return verifyStandardWebhook(rawBytes, headers, verifier);
    case 'stripe':
      return verifyStripeWebhook(rawBytes, headers, verifier);
    case 'github':
      return verifyGitHubWebhook(rawBytes, headers, verifier);
    case 'hmac':
      return verifyGenericHmacWebhook(rawBytes, headers, verifier);
    case 'custom':
      return verifier.verify(rawBytes, headers);
  }
}

function defaultExtractEventType(payload: unknown, headers: Headers): string {
  const ghEvent = headers.get('x-github-event');
  if (ghEvent && ghEvent.trim().length > 0) {
    return ghEvent.trim();
  }
  if (typeof payload === 'object' && payload !== null) {
    const rec = payload as Record<string, unknown>;
    if (typeof rec['type'] === 'string' && rec['type'].trim().length > 0) {
      return rec['type'].trim();
    }
    if (typeof rec['event'] === 'string' && rec['event'].trim().length > 0) {
      return rec['event'].trim();
    }
  }
  return 'unknown';
}

function defaultExtractDeliveryId(
  payload: unknown,
  headers: Headers,
  verification: VerifiedWebhookSignature,
): string | null {
  if (verification.deliveryId && verification.deliveryId.trim().length > 0) {
    return verification.deliveryId.trim();
  }
  const headerId =
    headers.get('webhook-id') ??
    headers.get('x-github-delivery') ??
    headers.get('x-webhook-id');
  if (headerId && headerId.trim().length > 0) {
    return headerId.trim();
  }
  if (typeof payload === 'object' && payload !== null) {
    const rec = payload as Record<string, unknown>;
    if (typeof rec['id'] === 'string' && rec['id'].trim().length > 0) {
      return rec['id'].trim();
    }
  }
  return null;
}

/**
 * Verifies raw request bytes, attaches `WEBHOOK_EVENT_KEY` to `ctx`, and enforces
 * optional idempotency before passing control downstream.
 */
export function createWebhookVerificationMiddleware(
  options: WebhookVerifyMiddlewareOptions,
): ForgeMiddleware {
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_WEBHOOK_MAX_BODY_BYTES;
  const parseJson = options.parseJson ?? true;
  const idempotencyTtlMs = options.idempotencyTtlMs ?? DEFAULT_WEBHOOK_IDEMPOTENCY_TTL_MS;
  const onDuplicate = options.onDuplicate ?? 'acknowledge';
  const extractEventType = options.extractEventType ?? defaultExtractEventType;
  const extractDeliveryId = options.extractDeliveryId ?? defaultExtractDeliveryId;

  return async (ctx, next) => {
    const rawBytes = await readBoundedBytes(ctx.request, maxBodyBytes);
    const verification = await runVerifier(options.verifier, rawBytes, ctx.headers);
    const rawBody = utf8Decoder.decode(rawBytes);
    const payload = parseJson && rawBody.length > 0 ? safeParseWebhookJson(rawBody) : rawBody;
    const type = extractEventType(payload, ctx.headers);
    const id = extractDeliveryId(payload, ctx.headers, verification);

    let claimed = false;
    if (options.idempotencyStore && id !== null) {
      const firstTime = await options.idempotencyStore.claim(id, idempotencyTtlMs);
      if (!firstTime) {
        const duplicateEvent: VerifiedWebhookEvent = {
          id,
          type,
          payload,
          rawBody,
          rawBytes,
          verification,
          duplicate: true,
        };
        ctx.set(WEBHOOK_EVENT_KEY, duplicateEvent);
        if (onDuplicate === 'error') {
          throw new WebhookReplayError(id);
        }
        return ctx.json({ received: true, duplicate: true, id, type }, { status: 200 });
      }
      claimed = true;
    }

    const event: VerifiedWebhookEvent = {
      id,
      type,
      payload,
      rawBody,
      rawBytes,
      verification,
      duplicate: false,
    };
    ctx.set(WEBHOOK_EVENT_KEY, event);

    try {
      return await next();
    } catch (error) {
      if (claimed && id !== null && options.idempotencyStore?.release) {
        await options.idempotencyStore.release(id);
      }
      throw error;
    }
  };
}

export type WebhookEventListener<TPayload = unknown> = (
  event: VerifiedWebhookEvent<TPayload>,
  ctx: ForgeContext,
) => Promise<void | Response> | void | Response;

export interface WebhookRouterBuilder<TEvents extends Record<string, unknown> = Record<string, unknown>> {
  on<K extends keyof TEvents & string>(
    eventType: K,
    listener: WebhookEventListener<TEvents[K]>,
  ): WebhookRouterBuilder<TEvents>;
  onAny(listener: WebhookEventListener<unknown>): WebhookRouterBuilder<TEvents>;
  /** Produces a ForgeJS HTTP route handler ready to pass to `app.post('/webhooks/...', handler)`. */
  toRouteHandler(): ForgeRouteHandler;
}

/**
 * Creates a typed, raw-body-verified ForgeJS webhook endpoint with event-type routing,
 * replay protection, and automatic rollback of idempotency keys when a listener fails.
 */
export function createWebhookHandler<
  TEvents extends Record<string, unknown> = Record<string, unknown>,
>(options: WebhookVerifyMiddlewareOptions): WebhookRouterBuilder<TEvents> {
  const middleware = createWebhookVerificationMiddleware(options);
  const listeners = new Map<string, WebhookEventListener[]>();
  const wildcardListeners: WebhookEventListener[] = [];

  const builder: WebhookRouterBuilder<TEvents> = {
    on<K extends keyof TEvents & string>(
      eventType: K,
      listener: WebhookEventListener<TEvents[K]>,
    ): WebhookRouterBuilder<TEvents> {
      let list = listeners.get(eventType);
      if (!list) {
        list = [];
        listeners.set(eventType, list);
      }
      list.push(listener as WebhookEventListener);
      return builder;
    },

    onAny(listener: WebhookEventListener<unknown>): WebhookRouterBuilder<TEvents> {
      wildcardListeners.push(listener);
      return builder;
    },

    toRouteHandler(): ForgeRouteHandler {
      return async (ctx: ForgeContext) => {
        return middleware(ctx, async () => {
          const event = ctx.get(WEBHOOK_EVENT_KEY);
          if (!event) {
            throw new WebhookVerificationError(
              'Verified webhook event missing from request context',
              'WEBHOOK_INVALID_PAYLOAD',
              500,
            );
          }
          const matched = listeners.get(event.type) ?? [];
          const allListeners = [...matched, ...wildcardListeners];

          for (const listener of allListeners) {
            const maybeResponse = await listener(event, ctx);
            if (maybeResponse instanceof Response) {
              return maybeResponse;
            }
          }

          return ctx.json(
            {
              received: true,
              duplicate: false,
              id: event.id,
              type: event.type,
              handled: allListeners.length > 0,
            },
            { status: 200 },
          );
        });
      };
    },
  };

  return builder;
}
