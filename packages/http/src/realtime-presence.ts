import type { RealtimePresenceEntry } from './realtime-types.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function sanitizeRecord(value: unknown): unknown {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(sanitizeRecord);
  }
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    Object.defineProperty(out, key, {
      value: sanitizeRecord((value as Record<string, unknown>)[key]),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return out;
}

interface StoredPresenceRecord {
  readonly entry: RealtimePresenceEntry;
  readonly expiresAt: number;
}

function parseStoredPresenceRecord(raw: string): StoredPresenceRecord | null {
  try {
    const parsed: unknown = JSON.parse(raw, (key, val) =>
      FORBIDDEN_KEYS.has(key) ? undefined : val,
    );
    const clean = sanitizeRecord(parsed);
    if (typeof clean !== 'object' || clean === null) return null;
    const rec = clean as Record<string, unknown>;
    const entry = rec['entry'] as Record<string, unknown> | undefined;
    const expiresAt = rec['expiresAt'];
    if (
      typeof expiresAt !== 'number' ||
      !entry ||
      typeof entry !== 'object' ||
      typeof entry['connectionId'] !== 'string' ||
      typeof entry['room'] !== 'string' ||
      (entry['transport'] !== 'websocket' && entry['transport'] !== 'sse')
    ) {
      return null;
    }
    return {
      expiresAt,
      entry: Object.freeze({
        connectionId: entry['connectionId'],
        room: entry['room'],
        transport: entry['transport'],
        joinedAt: typeof entry['joinedAt'] === 'number' ? entry['joinedAt'] : 0,
        updatedAt: typeof entry['updatedAt'] === 'number' ? entry['updatedAt'] : 0,
        ...(typeof entry['nodeId'] === 'string' ? { nodeId: entry['nodeId'] } : {}),
        metadata: Object.freeze(
          typeof entry['metadata'] === 'object' && entry['metadata'] !== null
            ? (entry['metadata'] as Record<string, unknown>)
            : {},
        ),
      }),
    };
  } catch {
    return null;
  }
}

/**
 * Distributed cluster-wide presence store contract for `RealtimeHub`.
 * Every entry carries a TTL lease so connections belonging to crashed nodes
 * expire automatically instead of leaking stale presence records.
 */
export interface RealtimePresenceStore {
  readonly name: string;
  set(room: string, entry: RealtimePresenceEntry, ttlMs: number): Promise<void> | void;
  delete(room: string, connectionId: string): Promise<void> | void;
  list<TMetadata extends Record<string, unknown> = Record<string, unknown>>(
    room: string,
  ): Promise<readonly RealtimePresenceEntry<TMetadata>[]>;
  pruneExpired?(): Promise<number> | number;
  close?(): Promise<void> | void;
}

/* -------------------------------------------------------------------------- */
/*  1. Shareable In-Memory Presence Store (Tests & Single-Process Clusters)   */
/* -------------------------------------------------------------------------- */

export interface MemoryRealtimePresenceStoreOptions {
  /** Optional injectable clock (default: `Date.now`). */
  readonly clock?: () => number;
}

export function createMemoryRealtimePresenceStore(
  options: MemoryRealtimePresenceStoreOptions = {},
): RealtimePresenceStore {
  const clock = options.clock ?? (() => Date.now());
  const rooms = new Map<string, Map<string, StoredPresenceRecord>>();

  return {
    name: 'memory-presence',

    set(room: string, entry: RealtimePresenceEntry, ttlMs: number): void {
      let roomMap = rooms.get(room);
      if (!roomMap) {
        roomMap = new Map<string, StoredPresenceRecord>();
        rooms.set(room, roomMap);
      }
      roomMap.set(entry.connectionId, {
        entry,
        expiresAt: clock() + Math.max(1, ttlMs),
      });
    },

    delete(room: string, connectionId: string): void {
      const roomMap = rooms.get(room);
      if (!roomMap) return;
      roomMap.delete(connectionId);
      if (roomMap.size === 0) {
        rooms.delete(room);
      }
    },

    async list<TMetadata extends Record<string, unknown> = Record<string, unknown>>(
      room: string,
    ): Promise<readonly RealtimePresenceEntry<TMetadata>[]> {
      const roomMap = rooms.get(room);
      if (!roomMap) return [];
      const now = clock();
      const active: RealtimePresenceEntry<TMetadata>[] = [];
      for (const [id, rec] of Array.from(roomMap.entries())) {
        if (rec.expiresAt <= now) {
          roomMap.delete(id);
          continue;
        }
        active.push(rec.entry as RealtimePresenceEntry<TMetadata>);
      }
      if (roomMap.size === 0) {
        rooms.delete(room);
      }
      return active;
    },

    pruneExpired(): number {
      const now = clock();
      let pruned = 0;
      for (const [room, roomMap] of Array.from(rooms.entries())) {
        for (const [id, rec] of Array.from(roomMap.entries())) {
          if (rec.expiresAt <= now) {
            roomMap.delete(id);
            pruned += 1;
          }
        }
        if (roomMap.size === 0) {
          rooms.delete(room);
        }
      }
      return pruned;
    },

    close(): void {
      rooms.clear();
    },
  };
}

/* -------------------------------------------------------------------------- */
/*  2. Redis Hash Distributed Presence Store                                  */
/* -------------------------------------------------------------------------- */

export interface RedisPresenceClientLike {
  hset(key: string, field: string, value: string): Promise<unknown> | unknown;
  hdel(key: string, ...fields: string[]): Promise<unknown> | unknown;
  hgetall(key: string): Promise<Record<string, string> | null> | Record<string, string> | null;
  pexpire?(key: string, ttlMs: number): Promise<unknown> | unknown;
}

export interface RedisRealtimePresenceStoreOptions {
  readonly client: RedisPresenceClientLike;
  /** Redis hash key prefix (default: `'forge:rt:presence:'`). */
  readonly keyPrefix?: string;
  /** Optional injectable clock (default: `Date.now`). */
  readonly clock?: () => number;
}

/**
 * Distributed Redis Hash presence store with per-connection TTL expiration.
 * Lazily evicts expired entries from crashed nodes during `list()` using `HDEL`.
 */
export function createRedisRealtimePresenceStore(
  options: RedisRealtimePresenceStoreOptions,
): RealtimePresenceStore {
  const keyPrefix = options.keyPrefix ?? 'forge:rt:presence:';
  const clock = options.clock ?? (() => Date.now());

  function toRoomKey(room: string): string {
    return `${keyPrefix}${room}`;
  }

  return {
    name: 'redis-presence',

    async set(room: string, entry: RealtimePresenceEntry, ttlMs: number): Promise<void> {
      const safeTtlMs = Math.max(1, ttlMs);
      const roomKey = toRoomKey(room);
      const payload: StoredPresenceRecord = {
        entry,
        expiresAt: clock() + safeTtlMs,
      };
      await options.client.hset(roomKey, entry.connectionId, JSON.stringify(payload));
      if (typeof options.client.pexpire === 'function') {
        await options.client.pexpire(roomKey, safeTtlMs * 2);
      }
    },

    async delete(room: string, connectionId: string): Promise<void> {
      await options.client.hdel(toRoomKey(room), connectionId);
    },

    async list<TMetadata extends Record<string, unknown> = Record<string, unknown>>(
      room: string,
    ): Promise<readonly RealtimePresenceEntry<TMetadata>[]> {
      const roomKey = toRoomKey(room);
      const rawMap = await options.client.hgetall(roomKey);
      if (!rawMap) return [];

      const now = clock();
      const active: RealtimePresenceEntry<TMetadata>[] = [];
      const expiredFields: string[] = [];

      for (const [field, raw] of Object.entries(rawMap)) {
        const rec = parseStoredPresenceRecord(raw);
        if (!rec || rec.expiresAt <= now) {
          expiredFields.push(field);
          continue;
        }
        active.push(rec.entry as RealtimePresenceEntry<TMetadata>);
      }

      if (expiredFields.length > 0) {
        await options.client.hdel(roomKey, ...expiredFields);
      }

      return active;
    },
  };
}

/* -------------------------------------------------------------------------- */
/*  3. Edge-Native KV Presence Store (Cloudflare KV / Upstash compatible)     */
/* -------------------------------------------------------------------------- */

export interface KvPresenceListResultLike {
  readonly keys: readonly { readonly name: string }[];
  readonly list_complete: boolean;
  readonly cursor?: string;
}

export interface KvPresenceNamespaceLike {
  get(key: string): Promise<string | null>;
  put(
    key: string,
    value: string,
    options?: { readonly expirationTtl?: number },
  ): Promise<void>;
  delete(key: string): Promise<void>;
  list(options?: {
    readonly prefix?: string;
    readonly limit?: number;
    readonly cursor?: string;
  }): Promise<KvPresenceListResultLike>;
}

export interface KvRealtimePresenceStoreOptions {
  readonly namespace: KvPresenceNamespaceLike;
  /** Key prefix applied to presence records (default: `'forge:rt:presence:'`). */
  readonly keyPrefix?: string;
  /** Optional injectable clock (default: `Date.now`). */
  readonly clock?: () => number;
}

/**
 * Creates an Edge-native distributed presence store backed by a KV namespace
 * (such as Cloudflare Workers KV). Stores one key per `(room, connectionId)`
 * to avoid read-modify-write race conditions across concurrent Edge isolates.
 */
export function createKvRealtimePresenceStore(
  options: KvRealtimePresenceStoreOptions,
): RealtimePresenceStore {
  const keyPrefix = options.keyPrefix ?? 'forge:rt:presence:';
  const clock = options.clock ?? (() => Date.now());

  function encodeSegment(raw: string): string {
    return encodeURIComponent(raw);
  }

  function toRoomPrefix(room: string): string {
    return `${keyPrefix}${encodeSegment(room)}:`;
  }

  function toEntryKey(room: string, connectionId: string): string {
    return `${toRoomPrefix(room)}${encodeSegment(connectionId)}`;
  }

  return {
    name: 'kv-presence',

    async set(room: string, entry: RealtimePresenceEntry, ttlMs: number): Promise<void> {
      const safeTtlMs = Math.max(1, ttlMs);
      const record: StoredPresenceRecord = {
        entry,
        expiresAt: clock() + safeTtlMs,
      };
      const expirationTtl = Math.max(60, Math.ceil(safeTtlMs / 1000));
      await options.namespace.put(
        toEntryKey(room, entry.connectionId),
        JSON.stringify(record),
        { expirationTtl },
      );
    },

    async delete(room: string, connectionId: string): Promise<void> {
      await options.namespace.delete(toEntryKey(room, connectionId));
    },

    async list<TMetadata extends Record<string, unknown> = Record<string, unknown>>(
      room: string,
    ): Promise<readonly RealtimePresenceEntry<TMetadata>[]> {
      const prefix = toRoomPrefix(room);
      const keys: string[] = [];
      let cursor: string | undefined;

      for (;;) {
        const page = await options.namespace.list({
          prefix,
          limit: 500,
          ...(cursor !== undefined ? { cursor } : {}),
        });
        for (const k of page.keys) {
          keys.push(k.name);
        }
        if (page.list_complete || !page.cursor) {
          break;
        }
        cursor = page.cursor;
      }

      const now = clock();
      const active: RealtimePresenceEntry<TMetadata>[] = [];

      for (const key of keys) {
        const raw = await options.namespace.get(key);
        if (raw === null) continue;
        const rec = parseStoredPresenceRecord(raw);
        if (!rec || rec.expiresAt <= now) {
          await options.namespace.delete(key);
          continue;
        }
        active.push(rec.entry as RealtimePresenceEntry<TMetadata>);
      }

      return active;
    },
  };
}
