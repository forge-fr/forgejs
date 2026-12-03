import { CacheError } from './errors.js';
import {
  normalizeTtlMs,
  parseSafeJson,
  sanitizeCacheValue,
  validateCacheKey,
  validatePrefixOrTag,
} from './serialize.js';
import type {
  CacheAdapter,
  CacheSetOptions,
  CacheStats,
  CloudflareKvCacheOptions,
  CloudflareKvPutOptions,
} from './types.js';

interface KvEnvelope {
  readonly __forgeKv: 1;
  readonly v: unknown;
  readonly exp?: number;
}

const MIN_KV_EXPIRATION_TTL_SECONDS = 60;

function isKvEnvelope(value: unknown): value is KvEnvelope {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Record<string, unknown>)['__forgeKv'] === 1 &&
    'v' in (value as Record<string, unknown>)
  );
}

/**
 * Creates an Edge-native Cloudflare Workers KV `CacheAdapter`.
 * Wraps values in a compact envelope so sub-minute millisecond TTLs are enforced
 * accurately while also delegating native `expirationTtl` (>= 60s) to Cloudflare KV.
 */
export function createCloudflareKvCacheAdapter(
  options: CloudflareKvCacheOptions,
): CacheAdapter {
  if (!options.namespace) {
    throw new CacheError('Cloudflare KV cache adapter requires a KVNamespace binding', {
      statusCode: 400,
      expose: true,
    });
  }

  const { namespace } = options;
  const keyPrefix = options.keyPrefix ?? 'forge:';
  const defaultTtlMs = normalizeTtlMs(options.defaultTtlMs);
  const listLimit = options.listLimit ?? 500;
  const now = options.now ?? (() => Date.now());

  if (!Number.isInteger(listLimit) || listLimit < 1 || listLimit > 1000) {
    throw new CacheError('listLimit must be an integer between 1 and 1000', {
      statusCode: 400,
      expose: true,
    });
  }

  const inFlight = new Map<string, Promise<unknown>>();
  let hits = 0;
  let misses = 0;
  let sets = 0;
  let deletes = 0;
  let evictions = 0;
  let cachedSize = 0;

  function toFullKey(key: string): string {
    return `${keyPrefix}${validateCacheKey(key)}`;
  }

  function toTagKey(tag: string): string {
    return `${keyPrefix}__tag:${validatePrefixOrTag(tag, 'Cache tag')}`;
  }

  async function readEntry(
    fullKey: string,
  ): Promise<{ readonly found: false } | { readonly found: true; readonly value: unknown; readonly exp?: number }> {
    const raw = await namespace.get(fullKey, 'text');
    if (raw === null) {
      return { found: false };
    }
    const parsed = parseSafeJson<unknown>(raw);
    if (isKvEnvelope(parsed)) {
      if (parsed.exp !== undefined && now() >= parsed.exp) {
        evictions += 1;
        cachedSize = Math.max(0, cachedSize - 1);
        try {
          await namespace.delete(fullKey);
        } catch {
          // Best-effort cleanup of expired key.
        }
        return { found: false };
      }
      return {
        found: true,
        value: parsed.v,
        ...(parsed.exp !== undefined ? { exp: parsed.exp } : {}),
      };
    }
    return { found: true, value: parsed };
  }

  async function listAllKeys(prefix: string): Promise<string[]> {
    const collected: string[] = [];
    let cursor: string | undefined;
    for (;;) {
      const page = await namespace.list({
        prefix,
        limit: listLimit,
        ...(cursor !== undefined ? { cursor } : {}),
      });
      for (const item of page.keys) {
        collected.push(item.name);
      }
      if (page.list_complete || !page.cursor) {
        break;
      }
      cursor = page.cursor;
    }
    return collected;
  }

  async function registerTagMember(tag: string, fullKey: string): Promise<void> {
    const tagKey = toTagKey(tag);
    const raw = await namespace.get(tagKey, 'text');
    const members = new Set<string>();
    if (raw !== null) {
      const parsed = parseSafeJson<unknown>(raw);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (typeof item === 'string') {
            members.add(item);
          }
        }
      }
    }
    members.add(fullKey);
    await namespace.put(tagKey, JSON.stringify(Array.from(members)));
  }

  const adapter: CacheAdapter = {
    driver: 'cloudflare-kv',

    async connect(): Promise<void> {
      // Native KVNamespace bindings are injected per Worker request.
    },

    async disconnect(): Promise<void> {
      inFlight.clear();
    },

    async ping(): Promise<boolean> {
      try {
        await namespace.list({ prefix: keyPrefix, limit: 1 });
        return true;
      } catch {
        return false;
      }
    },

    async get<T = unknown>(key: string): Promise<T | undefined> {
      const fullKey = toFullKey(key);
      const entry = await readEntry(fullKey);
      if (!entry.found) {
        misses += 1;
        return undefined;
      }
      hits += 1;
      return entry.value as T;
    },

    async set<T = unknown>(key: string, value: T, setOptions?: CacheSetOptions): Promise<void> {
      const fullKey = toFullKey(key);
      const ttlMs = normalizeTtlMs(setOptions?.ttlMs) ?? defaultTtlMs;
      const sanitized = sanitizeCacheValue(value);
      const exp = ttlMs !== undefined ? now() + ttlMs : undefined;
      const envelope: KvEnvelope = {
        __forgeKv: 1,
        v: sanitized,
        ...(exp !== undefined ? { exp } : {}),
      };

      const putOptions: CloudflareKvPutOptions | undefined =
        ttlMs !== undefined
          ? {
              expirationTtl: Math.max(
                MIN_KV_EXPIRATION_TTL_SECONDS,
                Math.ceil(ttlMs / 1000),
              ),
            }
          : undefined;

      await namespace.put(fullKey, JSON.stringify(envelope), putOptions);

      if (setOptions?.tags && setOptions.tags.length > 0) {
        for (const tag of setOptions.tags) {
          await registerTagMember(tag, fullKey);
        }
      }

      sets += 1;
      cachedSize += 1;
    },

    async has(key: string): Promise<boolean> {
      const fullKey = toFullKey(key);
      const entry = await readEntry(fullKey);
      return entry.found;
    },

    async delete(key: string): Promise<boolean> {
      const fullKey = toFullKey(key);
      const entry = await readEntry(fullKey);
      if (!entry.found) {
        return false;
      }
      await namespace.delete(fullKey);
      deletes += 1;
      cachedSize = Math.max(0, cachedSize - 1);
      return true;
    },

    async deleteByPrefix(prefix: string): Promise<number> {
      const validPrefix = validatePrefixOrTag(prefix, 'Cache prefix');
      const fullPrefix = `${keyPrefix}${validPrefix}`;
      const tagNamespace = `${keyPrefix}__tag:`;
      const keys = await listAllKeys(fullPrefix);
      const filtered = validPrefix.startsWith('__tag:')
        ? keys
        : keys.filter((k) => !k.startsWith(tagNamespace));

      for (const k of filtered) {
        await namespace.delete(k);
      }
      deletes += filtered.length;
      cachedSize = Math.max(0, cachedSize - filtered.length);
      return filtered.length;
    },

    async invalidateTag(tag: string): Promise<number> {
      const tagKey = toTagKey(tag);
      const raw = await namespace.get(tagKey, 'text');
      if (raw === null) {
        return 0;
      }
      const parsed = parseSafeJson<unknown>(raw);
      const members = Array.isArray(parsed)
        ? parsed.filter((item): item is string => typeof item === 'string')
        : [];

      let removed = 0;
      for (const memberKey of members) {
        const exists = await readEntry(memberKey);
        if (exists.found) {
          await namespace.delete(memberKey);
          removed += 1;
        }
      }
      await namespace.delete(tagKey);
      deletes += removed;
      cachedSize = Math.max(0, cachedSize - removed);
      return removed;
    },

    async ttl(key: string): Promise<number> {
      const fullKey = toFullKey(key);
      const entry = await readEntry(fullKey);
      if (!entry.found) {
        return -2;
      }
      if (entry.exp === undefined) {
        return -1;
      }
      return Math.max(0, entry.exp - now());
    },

    async increment(key: string, delta = 1): Promise<number> {
      const fullKey = toFullKey(key);
      if (!Number.isInteger(delta)) {
        throw new CacheError('Cache increment delta must be an integer', {
          statusCode: 400,
          expose: true,
        });
      }
      const entry = await readEntry(fullKey);
      let current = 0;
      if (entry.found) {
        if (typeof entry.value !== 'number' || !Number.isInteger(entry.value)) {
          throw new CacheError(`Cache key "${key}" does not hold an integer value`, {
            statusCode: 400,
            expose: true,
          });
        }
        current = entry.value;
      }
      const next = current + delta;
      const remainingMs =
        entry.found && entry.exp !== undefined ? Math.max(1, entry.exp - now()) : defaultTtlMs;
      const nextExp = remainingMs !== undefined ? now() + remainingMs : undefined;

      const envelope: KvEnvelope = {
        __forgeKv: 1,
        v: next,
        ...(nextExp !== undefined ? { exp: nextExp } : {}),
      };
      const putOptions: CloudflareKvPutOptions | undefined =
        remainingMs !== undefined
          ? {
              expirationTtl: Math.max(
                MIN_KV_EXPIRATION_TTL_SECONDS,
                Math.ceil(remainingMs / 1000),
              ),
            }
          : undefined;

      await namespace.put(fullKey, JSON.stringify(envelope), putOptions);
      sets += 1;
      return next;
    },

    async getOrSet<T>(
      key: string,
      loader: () => Promise<T> | T,
      setOptions?: CacheSetOptions,
    ): Promise<T> {
      const validKey = validateCacheKey(key);
      const existing = await adapter.get<T>(validKey);
      if (existing !== undefined) {
        return existing;
      }

      const pending = inFlight.get(validKey);
      if (pending !== undefined) {
        return (await pending) as T;
      }

      const promise = (async () => {
        const loaded = await loader();
        const sanitized = sanitizeCacheValue(loaded);
        if (sanitized !== undefined) {
          await adapter.set(validKey, sanitized, setOptions);
        }
        return sanitized;
      })();

      inFlight.set(validKey, promise);
      try {
        return (await promise) as T;
      } finally {
        inFlight.delete(validKey);
      }
    },

    async clear(): Promise<void> {
      const keys = await listAllKeys(keyPrefix);
      for (const k of keys) {
        await namespace.delete(k);
      }
      cachedSize = 0;
    },

    stats(): CacheStats {
      return {
        hits,
        misses,
        sets,
        deletes,
        evictions,
        size: cachedSize,
      };
    },
  };

  return adapter;
}
