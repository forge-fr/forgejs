import { ForgeHttpError } from './errors.js';
import type {
  RealtimePubSubAdapter,
  RealtimePubSubEnvelope,
  RealtimePubSubListener,
} from './realtime-types.js';

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();

const FORBIDDEN_JSON_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const PG_CHANNEL_IDENTIFIER_RE = /^[a-z_][a-z0-9_]{0,62}$/;
const DEFAULT_PG_MAX_NOTIFY_BYTES = 7_500;

function stripForbiddenKeys(value: unknown): unknown {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(stripForbiddenKeys);
  }
  const clean: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>)) {
    if (FORBIDDEN_JSON_KEYS.has(key)) continue;
    Object.defineProperty(clean, key, {
      value: stripForbiddenKeys((value as Record<string, unknown>)[key]),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return clean;
}

function safeJsonParse(raw: string): unknown {
  const parsed: unknown = JSON.parse(raw, (key, val) => {
    if (FORBIDDEN_JSON_KEYS.has(key)) {
      return undefined;
    }
    return val;
  });
  return stripForbiddenKeys(parsed);
}

function isValidEnvelope(value: unknown): value is RealtimePubSubEnvelope {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  if (
    typeof candidate['originNodeId'] !== 'string' ||
    typeof candidate['room'] !== 'string' ||
    typeof candidate['payload'] !== 'string' ||
    typeof candidate['timestamp'] !== 'number'
  ) {
    return false;
  }
  if (
    candidate['excludeIds'] !== undefined &&
    (!Array.isArray(candidate['excludeIds']) ||
      !candidate['excludeIds'].every((id) => typeof id === 'string'))
  ) {
    return false;
  }
  return true;
}

/**
 * Safely parses a JSON-serialized `RealtimePubSubEnvelope` while stripping
 * prototype-pollution keys and validating required envelope fields.
 */
export function parseRealtimePubSubEnvelope(raw: string): RealtimePubSubEnvelope | null {
  try {
    const parsed = safeJsonParse(raw);
    return isValidEnvelope(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function constantTimeEquals(a: string, b: string): boolean {
  const bytesA = utf8Encoder.encode(a);
  const bytesB = utf8Encoder.encode(b);
  const maxLen = Math.max(bytesA.length, bytesB.length);
  let diff = bytesA.length ^ bytesB.length;
  for (let i = 0; i < maxLen; i += 1) {
    diff |= (bytesA[i] ?? 0) ^ (bytesB[i] ?? 0);
  }
  return diff === 0;
}

function decodeBase64ToBytes(b64: string): Uint8Array {
  const binary = globalThis.atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/*  1. PostgreSQL LISTEN / NOTIFY Pub/Sub Adapter                             */
/* -------------------------------------------------------------------------- */

export interface PostgresListenHandleLike {
  unlisten(): Promise<void> | void;
}

/**
 * Structural PostgreSQL client supporting either `postgres` (postgres-js `notify`/`listen`)
 * or `pg` (`query('SELECT pg_notify($1, $2)')` / `query('LISTEN ...')` + `on('notification')`).
 */
export interface PostgresRealtimeClientLike {
  notify?(channel: string, payload: string): Promise<unknown> | unknown;
  listen?(
    channel: string,
    onNotification: (payload: string) => void,
  ): Promise<PostgresListenHandleLike | (() => Promise<void> | void) | void>;
  query?(sql: string, params?: readonly unknown[]): Promise<unknown> | unknown;
  on?(
    event: 'notification',
    listener: (msg: { readonly channel?: string; readonly payload?: string }) => void,
  ): unknown;
  off?(
    event: 'notification',
    listener: (msg: { readonly channel?: string; readonly payload?: string }) => void,
  ): unknown;
  removeListener?(
    event: 'notification',
    listener: (msg: { readonly channel?: string; readonly payload?: string }) => void,
  ): unknown;
}

export interface PostgresRealtimePubSubOptions {
  /** PostgreSQL client/pool used to execute `NOTIFY` / `pg_notify`. */
  readonly publisher: PostgresRealtimeClientLike;
  /** Dedicated PostgreSQL connection used for `LISTEN` (may equal `publisher` for `postgres-js`). */
  readonly subscriber: PostgresRealtimeClientLike;
  /**
   * Multiplexed PostgreSQL `LISTEN`/`NOTIFY` channel identifier (must match `/^[a-z_][a-z0-9_]{0,62}$/`).
   * Default: `'forge_realtime'`.
   */
  readonly pgChannel?: string;
  /** Maximum UTF-8 byte size for PostgreSQL `NOTIFY` payload (default: `7500`, below PG's 8000-byte limit). */
  readonly maxPayloadBytes?: number;
}

interface MultiplexedPgWireMessage {
  readonly c: string;
  readonly e: RealtimePubSubEnvelope;
}

/**
 * Creates a zero-dependency PostgreSQL `LISTEN`/`NOTIFY` `RealtimePubSubAdapter`.
 * Multiplexes all logical room/global channels over a single validated PostgreSQL channel
 * identifier to prevent SQL injection and stay within PostgreSQL connection limits.
 */
export function createPostgresRealtimePubSubAdapter(
  options: PostgresRealtimePubSubOptions,
): RealtimePubSubAdapter {
  const pgChannel = options.pgChannel ?? 'forge_realtime';
  if (!PG_CHANNEL_IDENTIFIER_RE.test(pgChannel)) {
    throw new ForgeHttpError(
      `Invalid PostgreSQL LISTEN/NOTIFY channel identifier "${pgChannel}" (must match /^[a-z_][a-z0-9_]{0,62}$/)`,
      { code: 'REALTIME_INVALID_CHANNEL', statusCode: 400, expose: false },
    );
  }
  const maxPayloadBytes = Math.max(256, Math.min(8000, options.maxPayloadBytes ?? DEFAULT_PG_MAX_NOTIFY_BYTES));

  const channelListeners = new Map<string, Set<RealtimePubSubListener>>();
  let listenActive = false;
  let unlistenFn: (() => Promise<void> | void) | null = null;
  let pgNotificationHandler:
    | ((msg: { readonly channel?: string; readonly payload?: string }) => void)
    | null = null;

  function dispatchRawPayload(raw: string): void {
    let parsed: unknown;
    try {
      parsed = safeJsonParse(raw);
    } catch {
      return;
    }
    if (typeof parsed !== 'object' || parsed === null) return;
    const wire = parsed as Partial<MultiplexedPgWireMessage>;
    if (typeof wire.c !== 'string' || !isValidEnvelope(wire.e)) return;

    const listeners = channelListeners.get(wire.c);
    if (!listeners || listeners.size === 0) return;
    for (const listener of Array.from(listeners)) {
      void Promise.resolve(listener(wire.e)).catch(() => {});
    }
  }

  async function ensureListening(): Promise<void> {
    if (listenActive) return;
    listenActive = true;

    try {
      if (typeof options.subscriber.listen === 'function') {
        const handle = await options.subscriber.listen(pgChannel, (payload: string) => {
          dispatchRawPayload(payload);
        });
        if (typeof handle === 'function') {
          unlistenFn = handle;
        } else if (handle && typeof handle.unlisten === 'function') {
          unlistenFn = () => handle.unlisten();
        }
        return;
      }

      if (
        typeof options.subscriber.query === 'function' &&
        typeof options.subscriber.on === 'function'
      ) {
        pgNotificationHandler = (msg) => {
          if (msg.channel === pgChannel && typeof msg.payload === 'string') {
            dispatchRawPayload(msg.payload);
          }
        };
        options.subscriber.on('notification', pgNotificationHandler);
        await options.subscriber.query(`LISTEN "${pgChannel}"`);
        unlistenFn = async () => {
          if (pgNotificationHandler) {
            if (typeof options.subscriber.off === 'function') {
              options.subscriber.off('notification', pgNotificationHandler);
            } else if (typeof options.subscriber.removeListener === 'function') {
              options.subscriber.removeListener('notification', pgNotificationHandler);
            }
            pgNotificationHandler = null;
          }
          await options.subscriber.query?.(`UNLISTEN "${pgChannel}"`);
        };
        return;
      }

      throw new ForgeHttpError(
        'PostgreSQL realtime subscriber must implement either listen() or query() + on("notification")',
        { code: 'REALTIME_ADAPTER_INVALID', statusCode: 500, expose: false },
      );
    } catch (err) {
      listenActive = false;
      throw err;
    }
  }

  async function stopListening(): Promise<void> {
    if (!listenActive) return;
    listenActive = false;
    const fn = unlistenFn;
    unlistenFn = null;
    if (fn) {
      await fn();
    }
  }

  return {
    name: 'postgres-notify',

    async publish(channel: string, envelope: RealtimePubSubEnvelope): Promise<void> {
      const serialized = JSON.stringify({ c: channel, e: envelope } satisfies MultiplexedPgWireMessage);
      const byteLength = utf8Encoder.encode(serialized).byteLength;
      if (byteLength > maxPayloadBytes) {
        throw new ForgeHttpError(
          `PostgreSQL NOTIFY payload (${byteLength} bytes) exceeds maxPayloadBytes (${maxPayloadBytes})`,
          {
            code: 'REALTIME_PAYLOAD_TOO_LARGE',
            statusCode: 413,
            expose: false,
            details: { byteLength, maxPayloadBytes, channel },
          },
        );
      }

      if (typeof options.publisher.notify === 'function') {
        await options.publisher.notify(pgChannel, serialized);
        return;
      }
      if (typeof options.publisher.query === 'function') {
        await options.publisher.query('SELECT pg_notify($1, $2)', [pgChannel, serialized]);
        return;
      }
      throw new ForgeHttpError(
        'PostgreSQL realtime publisher must implement either notify() or query()',
        { code: 'REALTIME_ADAPTER_INVALID', statusCode: 500, expose: false },
      );
    },

    async subscribe(
      channel: string,
      listener: RealtimePubSubListener,
    ): Promise<() => Promise<void>> {
      let set = channelListeners.get(channel);
      if (!set) {
        set = new Set<RealtimePubSubListener>();
        channelListeners.set(channel, set);
      }
      set.add(listener);

      await ensureListening();

      return async (): Promise<void> => {
        const current = channelListeners.get(channel);
        if (!current) return;
        current.delete(listener);
        if (current.size === 0) {
          channelListeners.delete(channel);
        }
        if (channelListeners.size === 0) {
          await stopListening();
        }
      };
    },

    async close(): Promise<void> {
      channelListeners.clear();
      await stopListening();
    },
  };
}

/* -------------------------------------------------------------------------- */
/*  2. NATS Pub/Sub Adapter                                                   */
/* -------------------------------------------------------------------------- */

export interface NatsMessageLike {
  readonly subject?: string;
  readonly data: Uint8Array | string;
}

export interface NatsSubscriptionLike extends Partial<AsyncIterable<NatsMessageLike>> {
  unsubscribe(): Promise<void> | void;
}

export interface NatsSubscribeOptionsLike {
  readonly callback?: (err: unknown, msg: NatsMessageLike) => void;
}

/**
 * Structural subset of `nats` / `nats.ws` connection clients.
 */
export interface NatsClientLike {
  publish(subject: string, data?: Uint8Array | string): void | Promise<void>;
  subscribe(
    subject: string,
    options?: NatsSubscribeOptionsLike,
  ): NatsSubscriptionLike | Promise<NatsSubscriptionLike>;
}

export interface NatsRealtimePubSubOptions {
  readonly client: NatsClientLike;
  /** Valid NATS subject prefix (tokens separated by `.`). Default: `'forge.rt'`. */
  readonly subjectPrefix?: string;
  /** When `true` (default), encodes payloads as UTF-8 `Uint8Array` for `nats` v2/v3 compatibility. */
  readonly encodeAsBytes?: boolean;
}

const NATS_PREFIX_RE = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/;

/**
 * Encodes an arbitrary logical channel name into a single wildcard-free NATS token
 * so characters like `.`, `*`, `>`, or whitespace cannot broaden NATS subscriptions.
 */
export function encodeNatsSubjectToken(channel: string): string {
  const bytes = utf8Encoder.encode(channel);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return globalThis.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/**
 * Creates a zero-dependency NATS Pub/Sub `RealtimePubSubAdapter` supporting both
 * callback-based and async-iterable `nats` / `nats.ws` subscriptions.
 */
export function createNatsRealtimePubSubAdapter(
  options: NatsRealtimePubSubOptions,
): RealtimePubSubAdapter {
  const subjectPrefix = (options.subjectPrefix ?? 'forge.rt').replace(/\.+$/, '');
  if (!NATS_PREFIX_RE.test(subjectPrefix)) {
    throw new ForgeHttpError(
      `Invalid NATS subjectPrefix "${subjectPrefix}" (only alphanumeric, "-", "_", and "." separators are allowed)`,
      { code: 'REALTIME_INVALID_CHANNEL', statusCode: 400, expose: false },
    );
  }
  const encodeAsBytes = options.encodeAsBytes ?? true;

  interface SubjectEntry {
    readonly listeners: Set<RealtimePubSubListener>;
    readonly subscription: NatsSubscriptionLike;
    active: boolean;
  }

  const subjects = new Map<string, SubjectEntry>();

  function toSubject(channel: string): string {
    return `${subjectPrefix}.${encodeNatsSubjectToken(channel)}`;
  }

  function deliverMessage(subject: string, msg: NatsMessageLike): void {
    const entry = subjects.get(subject);
    if (!entry || !entry.active) return;
    const raw = typeof msg.data === 'string' ? msg.data : utf8Decoder.decode(msg.data);
    const envelope = parseRealtimePubSubEnvelope(raw);
    if (!envelope) return;
    for (const listener of Array.from(entry.listeners)) {
      void Promise.resolve(listener(envelope)).catch(() => {});
    }
  }

  return {
    name: 'nats',

    async publish(channel: string, envelope: RealtimePubSubEnvelope): Promise<void> {
      const subject = toSubject(channel);
      const serialized = JSON.stringify(envelope);
      const data = encodeAsBytes ? utf8Encoder.encode(serialized) : serialized;
      await options.client.publish(subject, data);
    },

    async subscribe(
      channel: string,
      listener: RealtimePubSubListener,
    ): Promise<() => Promise<void>> {
      const subject = toSubject(channel);
      let entry = subjects.get(subject);

      if (!entry) {
        const listeners = new Set<RealtimePubSubListener>();
        let callbackInvoked = false;

        const sub = await options.client.subscribe(subject, {
          callback: (err, msg) => {
            callbackInvoked = true;
            if (err || !msg) return;
            deliverMessage(subject, msg);
          },
        });

        entry = { listeners, subscription: sub, active: true };
        subjects.set(subject, entry);

        // If the subscription is async-iterable (nats.js without callback handling), drain it in background
        if (typeof sub[Symbol.asyncIterator] === 'function') {
          const capturedEntry = entry;
          void (async () => {
            try {
              for await (const msg of sub as AsyncIterable<NatsMessageLike>) {
                if (!capturedEntry.active) break;
                if (!callbackInvoked) {
                  deliverMessage(subject, msg);
                }
              }
            } catch {
              // Subscription closed or terminated
            }
          })();
        }
      }

      entry.listeners.add(listener);

      return async (): Promise<void> => {
        const current = subjects.get(subject);
        if (!current) return;
        current.listeners.delete(listener);
        if (current.listeners.size === 0) {
          current.active = false;
          subjects.delete(subject);
          await current.subscription.unsubscribe();
        }
      };
    },

    async close(): Promise<void> {
      for (const entry of Array.from(subjects.values())) {
        entry.active = false;
        await entry.subscription.unsubscribe();
      }
      subjects.clear();
    },
  };
}

/* -------------------------------------------------------------------------- */
/*  3. Redis Streams Durable Multi-Node Fan-Out Adapter                       */
/* -------------------------------------------------------------------------- */

export type RedisStreamEntryTuple = readonly [id: string, fields: readonly string[]];
export type RedisStreamReadTuple = readonly [
  streamKey: string,
  entries: readonly RedisStreamEntryTuple[],
];

/**
 * Structural subset of `ioredis` / compatible Redis clients supporting Streams (`XADD` / `XREAD`).
 */
export interface RedisStreamsClientLike {
  xadd(
    key: string,
    ...args: readonly (string | number)[]
  ): Promise<string | null> | string | null;
  xread(
    ...args: readonly (string | number)[]
  ): Promise<readonly RedisStreamReadTuple[] | null> | readonly RedisStreamReadTuple[] | null;
}

export interface RedisStreamsRealtimePubSubOptions {
  readonly client: RedisStreamsClientLike;
  /** Redis stream key prefix (default: `'forge:rt:stream:'`). */
  readonly streamPrefix?: string;
  /** Approximate maximum entries retained per stream (`MAXLEN ~`). Default: `1000`. */
  readonly maxStreamLength?: number;
  /** Maximum entries fetched per `XREAD` poll cycle. Default: `100`. */
  readonly batchSize?: number;
  /** Polling interval in ms for background `XREAD` loop (default: `200`). */
  readonly pollIntervalMs?: number;
  /** Initial stream cursor when subscribing (`'$'` for new events only, `'0-0'` for replay). Default: `'$'`. */
  readonly startId?: string;
  /** Start background poll timer automatically on first subscription (default: `true`). */
  readonly autoStart?: boolean;
}

export interface RedisStreamsRealtimePubSubAdapter extends RealtimePubSubAdapter {
  /** Executes one deterministic `XREAD` poll cycle across all subscribed streams. Returns delivered count. */
  pollOnce(): Promise<number>;
}

function extractFieldFromStreamTuple(fields: readonly string[], name: string): string | undefined {
  for (let i = 0; i + 1 < fields.length; i += 2) {
    if (fields[i] === name) {
      return fields[i + 1];
    }
  }
  return undefined;
}

/**
 * Creates a durable Redis Streams (`XADD MAXLEN ~` + `XREAD`) `RealtimePubSubAdapter`
 * that survives rolling deploys and transient subscriber disconnects.
 */
export function createRedisStreamsRealtimePubSubAdapter(
  options: RedisStreamsRealtimePubSubOptions,
): RedisStreamsRealtimePubSubAdapter {
  const streamPrefix = options.streamPrefix ?? 'forge:rt:stream:';
  const maxStreamLength = Math.max(10, options.maxStreamLength ?? 1_000);
  const batchSize = Math.max(1, options.batchSize ?? 100);
  const pollIntervalMs = Math.max(10, options.pollIntervalMs ?? 200);
  const defaultStartId = options.startId ?? '$';
  const autoStart = options.autoStart ?? true;

  interface StreamSubscriptionState {
    readonly streamKey: string;
    readonly listeners: Set<RealtimePubSubListener>;
    lastId: string;
  }

  const subscriptions = new Map<string, StreamSubscriptionState>();
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let polling = false;

  function toStreamKey(channel: string): string {
    return `${streamPrefix}${channel}`;
  }

  function stopTimer(): void {
    if (pollTimer !== null) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function startTimer(): void {
    if (pollTimer !== null || !autoStart) return;
    pollTimer = setInterval(() => {
      void pollOnce().catch(() => {});
    }, pollIntervalMs);
    if (typeof pollTimer === 'object' && pollTimer !== null && 'unref' in pollTimer) {
      (pollTimer as { unref?: () => void }).unref?.();
    }
  }

  async function pollOnce(): Promise<number> {
    if (polling || subscriptions.size === 0) {
      return 0;
    }
    polling = true;
    let delivered = 0;

    try {
      const entries = Array.from(subscriptions.values());
      const keys = entries.map((e) => e.streamKey);
      const ids = entries.map((e) => e.lastId);

      const response = await options.client.xread('COUNT', batchSize, 'STREAMS', ...keys, ...ids);
      if (!response || response.length === 0) {
        return 0;
      }

      for (const [streamKey, records] of response) {
        const sub = subscriptions.get(streamKey);
        if (!sub) continue;

        for (const [entryId, fields] of records) {
          sub.lastId = entryId;
          const raw = extractFieldFromStreamTuple(fields, 'payload');
          if (!raw) continue;
          const envelope = parseRealtimePubSubEnvelope(raw);
          if (!envelope) continue;

          for (const listener of Array.from(sub.listeners)) {
            await Promise.resolve(listener(envelope)).catch(() => {});
            delivered += 1;
          }
        }
      }

      return delivered;
    } finally {
      polling = false;
    }
  }

  return {
    name: 'redis-streams',
    pollOnce,

    async publish(channel: string, envelope: RealtimePubSubEnvelope): Promise<void> {
      const streamKey = toStreamKey(channel);
      await options.client.xadd(
        streamKey,
        'MAXLEN',
        '~',
        maxStreamLength,
        '*',
        'payload',
        JSON.stringify(envelope),
      );
    },

    async subscribe(
      channel: string,
      listener: RealtimePubSubListener,
    ): Promise<() => Promise<void>> {
      const streamKey = toStreamKey(channel);
      let sub = subscriptions.get(streamKey);
      if (!sub) {
        sub = {
          streamKey,
          listeners: new Set<RealtimePubSubListener>(),
          lastId: defaultStartId,
        };
        subscriptions.set(streamKey, sub);
      }
      sub.listeners.add(listener);
      startTimer();

      return async (): Promise<void> => {
        const current = subscriptions.get(streamKey);
        if (!current) return;
        current.listeners.delete(listener);
        if (current.listeners.size === 0) {
          subscriptions.delete(streamKey);
        }
        if (subscriptions.size === 0) {
          stopTimer();
        }
      };
    },

    async close(): Promise<void> {
      stopTimer();
      subscriptions.clear();
    },
  };
}

/* -------------------------------------------------------------------------- */
/*  4. Cloudflare Durable Objects Room Adapter & Room Handler                 */
/* -------------------------------------------------------------------------- */

export interface DurableObjectIdLike {
  toString(): string;
}

export interface DurableObjectStubLike {
  fetch(input: string | Request, init?: RequestInit): Promise<Response>;
}

/**
 * Structural subset of Cloudflare Workers `DurableObjectNamespace`.
 */
export interface DurableObjectNamespaceLike {
  idFromName(name: string): DurableObjectIdLike;
  get(id: DurableObjectIdLike): DurableObjectStubLike;
}

export interface DurableObjectRealtimePubSubOptions {
  /** Cloudflare Workers `DurableObjectNamespace` binding (e.g. `env.REALTIME_ROOMS`). */
  readonly namespace: DurableObjectNamespaceLike;
  /** Internal origin used when invoking `stub.fetch()`. Default: `'https://forge-realtime.internal'`. */
  readonly internalOrigin?: string;
  /** Optional shared secret header (`x-forge-realtime-secret`) verified by `createDurableObjectRoomHandler`. */
  readonly authSecret?: string;
  /** Optional custom channel-to-Durable-Object name mapper (default: strips `room:` prefix). */
  readonly resolveObjectName?: (channel: string) => string;
}

/**
 * Creates an Edge-native Cloudflare Durable Objects `RealtimePubSubAdapter` that routes
 * room broadcasts directly to deterministic per-room Durable Object stubs via `stub.fetch()`.
 */
export function createDurableObjectRealtimePubSubAdapter(
  options: DurableObjectRealtimePubSubOptions,
): RealtimePubSubAdapter {
  const internalOrigin = (options.internalOrigin ?? 'https://forge-realtime.internal').replace(
    /\/+$/,
    '',
  );
  const resolveObjectName =
    options.resolveObjectName ??
    ((channel: string) => (channel.startsWith('room:') ? channel.slice(5) : channel));

  const localListeners = new Map<string, Set<RealtimePubSubListener>>();

  return {
    name: 'cloudflare-durable-object',

    async publish(channel: string, envelope: RealtimePubSubEnvelope): Promise<void> {
      const objectName = resolveObjectName(channel);
      const id = options.namespace.idFromName(objectName);
      const stub = options.namespace.get(id);

      const headers: Record<string, string> = {
        'content-type': 'application/json',
        'x-forge-realtime-channel': channel,
      };
      if (options.authSecret !== undefined) {
        headers['x-forge-realtime-secret'] = options.authSecret;
      }

      const res = await stub.fetch(`${internalOrigin}/publish`, {
        method: 'POST',
        headers,
        body: JSON.stringify(envelope),
      });

      if (!res.ok) {
        throw new ForgeHttpError(
          `Durable Object realtime publish failed for "${objectName}" (HTTP ${res.status})`,
          {
            code: 'REALTIME_DO_PUBLISH_FAILED',
            statusCode: res.status >= 500 ? 503 : 502,
            expose: false,
            details: { objectName, status: res.status },
          },
        );
      }

      // Also notify any local subscribers attached to this adapter instance
      const set = localListeners.get(channel);
      if (set) {
        for (const listener of Array.from(set)) {
          void Promise.resolve(listener(envelope)).catch(() => {});
        }
      }
    },

    subscribe(channel: string, listener: RealtimePubSubListener): () => void {
      let set = localListeners.get(channel);
      if (!set) {
        set = new Set<RealtimePubSubListener>();
        localListeners.set(channel, set);
      }
      set.add(listener);
      return () => {
        set?.delete(listener);
        if (set && set.size === 0) {
          localListeners.delete(channel);
        }
      };
    },

    close(): void {
      localListeners.clear();
    },
  };
}

export interface DurableObjectWebSocketLike {
  readonly readyState?: number;
  send(data: string | ArrayBuffer | Uint8Array): void;
  close(code?: number, reason?: string): void;
  serializeAttachment?(value: unknown): void;
  deserializeAttachment?(): unknown;
}

export interface DurableObjectStateLike {
  acceptWebSocket?(ws: DurableObjectWebSocketLike, tags?: string[]): void;
  getWebSockets?(tag?: string): readonly DurableObjectWebSocketLike[];
}

export interface DurableObjectRoomHandlerOptions {
  /** Optional Cloudflare `DurableObjectState` (`ctx` / `this.state`) for Hibernation WebSocket API. */
  readonly state?: DurableObjectStateLike;
  /** Optional shared secret checked against `x-forge-realtime-secret` header on `POST /publish`. */
  readonly authSecret?: string;
}

export interface DurableObjectRoomMemberAttachment {
  readonly connectionId: string;
  readonly room: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface DurableObjectRoomHandler {
  /** Registers a WebSocket inside the Durable Object room (using Hibernation API when available). */
  acceptSocket(
    ws: DurableObjectWebSocketLike,
    attachment: DurableObjectRoomMemberAttachment,
  ): void;
  /** Removes a WebSocket when closed. */
  removeSocket(ws: DurableObjectWebSocketLike): void;
  /** Handles `POST /publish` and `GET /stats` internal RPC requests from Workers. */
  fetch(request: Request): Promise<Response>;
  /** Broadcasts a `RealtimePubSubEnvelope` directly to all sockets connected to this Durable Object. */
  broadcastEnvelope(envelope: RealtimePubSubEnvelope): {
    readonly delivered: number;
    readonly failed: number;
  };
  /** Returns active WebSocket count inside this Durable Object instance. */
  socketCount(room?: string): number;
}

/**
 * Companion Durable Object room handler for Cloudflare Workers.
 * Works with Cloudflare's WebSocket Hibernation API (`state.acceptWebSocket` / `state.getWebSockets`)
 * as well as an in-memory socket set fallback for tests and non-hibernating DOs.
 */
export function createDurableObjectRoomHandler(
  options: DurableObjectRoomHandlerOptions = {},
): DurableObjectRoomHandler {
  const localSockets = new Map<DurableObjectWebSocketLike, DurableObjectRoomMemberAttachment>();

  function getSocketsForRoom(room?: string): readonly DurableObjectWebSocketLike[] {
    if (options.state?.getWebSockets) {
      return room && room !== '*'
        ? options.state.getWebSockets(room)
        : options.state.getWebSockets();
    }
    if (!room || room === '*') {
      return Array.from(localSockets.keys());
    }
    const matched: DurableObjectWebSocketLike[] = [];
    for (const [ws, meta] of localSockets.entries()) {
      if (meta.room === room) {
        matched.push(ws);
      }
    }
    return matched;
  }

  function getAttachment(ws: DurableObjectWebSocketLike): DurableObjectRoomMemberAttachment | undefined {
    const local = localSockets.get(ws);
    if (local) return local;
    if (typeof ws.deserializeAttachment === 'function') {
      const raw = ws.deserializeAttachment();
      if (
        typeof raw === 'object' &&
        raw !== null &&
        typeof (raw as Record<string, unknown>)['connectionId'] === 'string'
      ) {
        return raw as DurableObjectRoomMemberAttachment;
      }
    }
    return undefined;
  }

  function broadcastEnvelope(envelope: RealtimePubSubEnvelope): {
    readonly delivered: number;
    readonly failed: number;
  } {
    const excludeSet = envelope.excludeIds ? new Set(envelope.excludeIds) : null;
    const sockets = getSocketsForRoom(envelope.room);
    const data: string | Uint8Array = envelope.isBinaryBase64
      ? decodeBase64ToBytes(envelope.payload)
      : envelope.payload;

    let delivered = 0;
    let failed = 0;

    for (const ws of sockets) {
      const attachment = getAttachment(ws);
      if (excludeSet && attachment && excludeSet.has(attachment.connectionId)) {
        continue;
      }
      if (ws.readyState !== undefined && ws.readyState !== 1) {
        localSockets.delete(ws);
        continue;
      }
      try {
        ws.send(data);
        delivered += 1;
      } catch {
        failed += 1;
        localSockets.delete(ws);
      }
    }

    return { delivered, failed };
  }

  return {
    acceptSocket(
      ws: DurableObjectWebSocketLike,
      attachment: DurableObjectRoomMemberAttachment,
    ): void {
      if (options.state?.acceptWebSocket) {
        options.state.acceptWebSocket(ws, [attachment.room, attachment.connectionId]);
      }
      if (typeof ws.serializeAttachment === 'function') {
        ws.serializeAttachment(attachment);
      }
      localSockets.set(ws, attachment);
    },

    removeSocket(ws: DurableObjectWebSocketLike): void {
      localSockets.delete(ws);
    },

    broadcastEnvelope,

    socketCount(room?: string): number {
      return getSocketsForRoom(room).length;
    },

    async fetch(request: Request): Promise<Response> {
      if (options.authSecret !== undefined) {
        const provided = request.headers.get('x-forge-realtime-secret') ?? '';
        if (!constantTimeEquals(provided, options.authSecret)) {
          return new Response(JSON.stringify({ error: 'Unauthorized' }), {
            status: 401,
            headers: { 'content-type': 'application/json' },
          });
        }
      }

      const url = new URL(request.url);

      if (request.method === 'POST' && url.pathname === '/publish') {
        const raw = await request.text();
        const envelope = parseRealtimePubSubEnvelope(raw);
        if (!envelope) {
          return new Response(JSON.stringify({ error: 'Invalid realtime pub/sub envelope' }), {
            status: 400,
            headers: { 'content-type': 'application/json' },
          });
        }
        const result = broadcastEnvelope(envelope);
        return new Response(JSON.stringify({ ok: true, ...result }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }

      if (request.method === 'GET' && url.pathname === '/stats') {
        const room = url.searchParams.get('room') ?? undefined;
        return new Response(JSON.stringify({ ok: true, sockets: getSocketsForRoom(room).length }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }

      return new Response(JSON.stringify({ error: 'Not Found' }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      });
    },
  };
}

/* -------------------------------------------------------------------------- */
/*  5. Web Standard BroadcastChannel Adapter (Workers / Deno / Bun Isolates)  */
/* -------------------------------------------------------------------------- */

export interface BroadcastChannelLike {
  postMessage(message: unknown): void;
  addEventListener?(
    type: 'message',
    listener: (event: { readonly data: unknown }) => void,
  ): void;
  removeEventListener?(
    type: 'message',
    listener: (event: { readonly data: unknown }) => void,
  ): void;
  onmessage?: ((event: { readonly data: unknown }) => void) | null;
  close(): void;
}

export interface BroadcastChannelRealtimePubSubOptions {
  /** Logical `BroadcastChannel` name prefix (default: `'forge:rt:'`). */
  readonly channelPrefix?: string;
  /** Optional custom factory (defaults to global `new BroadcastChannel(name)`). */
  readonly createChannel?: (name: string) => BroadcastChannelLike;
}

/**
 * Creates a zero-dependency Web Standard `BroadcastChannel` `RealtimePubSubAdapter`
 * for multi-worker / multi-isolate fan-out on Deno Deploy, Bun Workers, and Node Worker Threads.
 */
export function createBroadcastChannelRealtimePubSubAdapter(
  options: BroadcastChannelRealtimePubSubOptions = {},
): RealtimePubSubAdapter {
  const channelPrefix = options.channelPrefix ?? 'forge:rt:';
  const createChannelFn =
    options.createChannel ??
    ((name: string): BroadcastChannelLike => {
      if (typeof globalThis.BroadcastChannel !== 'function') {
        throw new ForgeHttpError('BroadcastChannel is not available in this runtime', {
          code: 'REALTIME_BROADCAST_CHANNEL_UNAVAILABLE',
          statusCode: 500,
          expose: false,
        });
      }
      return new globalThis.BroadcastChannel(name) as unknown as BroadcastChannelLike;
    });

  interface ChannelState {
    readonly bc: BroadcastChannelLike;
    readonly listeners: Set<RealtimePubSubListener>;
    readonly onMessage: (event: { readonly data: unknown }) => void;
  }

  const channels = new Map<string, ChannelState>();

  function getOrCreateChannel(channel: string): ChannelState {
    const fullName = `${channelPrefix}${channel}`;
    let state = channels.get(fullName);
    if (state) return state;

    const bc = createChannelFn(fullName);
    const listeners = new Set<RealtimePubSubListener>();
    const onMessage = (event: { readonly data: unknown }): void => {
      const raw = typeof event.data === 'string' ? event.data : JSON.stringify(event.data);
      const envelope = parseRealtimePubSubEnvelope(raw);
      if (!envelope) return;
      for (const listener of Array.from(listeners)) {
        void Promise.resolve(listener(envelope)).catch(() => {});
      }
    };

    if (typeof bc.addEventListener === 'function') {
      bc.addEventListener('message', onMessage);
    } else {
      bc.onmessage = onMessage;
    }

    state = { bc, listeners, onMessage };
    channels.set(fullName, state);
    return state;
  }

  return {
    name: 'broadcast-channel',

    publish(channel: string, envelope: RealtimePubSubEnvelope): void {
      const fullName = `${channelPrefix}${channel}`;
      const existing = channels.get(fullName);
      if (existing) {
        existing.bc.postMessage(JSON.stringify(envelope));
        return;
      }
      const transient = createChannelFn(fullName);
      try {
        transient.postMessage(JSON.stringify(envelope));
      } finally {
        transient.close();
      }
    },

    subscribe(channel: string, listener: RealtimePubSubListener): () => void {
      const fullName = `${channelPrefix}${channel}`;
      const state = getOrCreateChannel(channel);
      state.listeners.add(listener);

      return () => {
        const current = channels.get(fullName);
        if (!current) return;
        current.listeners.delete(listener);
        if (current.listeners.size === 0) {
          if (typeof current.bc.removeEventListener === 'function') {
            current.bc.removeEventListener('message', current.onMessage);
          } else {
            current.bc.onmessage = null;
          }
          current.bc.close();
          channels.delete(fullName);
        }
      };
    },

    close(): void {
      for (const state of Array.from(channels.values())) {
        if (typeof state.bc.removeEventListener === 'function') {
          state.bc.removeEventListener('message', state.onMessage);
        } else {
          state.bc.onmessage = null;
        }
        state.bc.close();
      }
      channels.clear();
    },
  };
}
