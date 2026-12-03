import { isSecretValue } from '@forge-fr/core';
import { CacheError } from './errors.js';
import {
  normalizeTtlMs,
  parseSafeJson,
  redactCacheUrl,
  sanitizeCacheValue,
  validateCacheKey,
  validatePrefixOrTag,
} from './serialize.js';
import type {
  CacheAdapter,
  CacheSetOptions,
  CacheStats,
  UpstashRedisCacheOptions,
} from './types.js';

interface UpstashCommandResponse {
  readonly result?: unknown;
  readonly error?: string;
}

function normalizeUpstashEndpoint(rawUrl: string, allowInsecureHttp: boolean): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new CacheError('Upstash Redis url must be a valid URL', {
      statusCode: 400,
      expose: true,
    });
  }
  if (parsed.protocol !== 'https:' && !(allowInsecureHttp && parsed.protocol === 'http:')) {
    throw new CacheError(
      'Upstash Redis url must use https:// (set allowInsecureHttp: true for local development only)',
      { statusCode: 400, expose: true },
    );
  }
  return parsed.toString().replace(/\/+$/, '');
}

/**
 * Creates an Edge-native Upstash Redis HTTP REST `CacheAdapter` using pure
 * Web Standard `fetch` and `AbortController` — zero TCP sockets or Node built-ins.
 */
export function createUpstashRedisCacheAdapter(
  options: UpstashRedisCacheOptions,
): CacheAdapter {
  const endpoint = normalizeUpstashEndpoint(options.url, options.allowInsecureHttp === true);
  const redactedEndpoint = redactCacheUrl(endpoint);
  const token = isSecretValue(options.token) ? options.token.reveal() : options.token;

  if (typeof token !== 'string' || token.trim().length === 0) {
    throw new CacheError('Upstash Redis token must be a non-empty string', {
      statusCode: 400,
      expose: true,
    });
  }

  const keyPrefix = options.keyPrefix ?? 'forge:';
  const defaultTtlMs = normalizeTtlMs(options.defaultTtlMs);
  const scanCount = options.scanCount ?? 200;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const fetchFn = options.fetch ?? globalThis.fetch;

  if (!Number.isInteger(scanCount) || scanCount < 1) {
    throw new CacheError('scanCount must be a positive integer', {
      statusCode: 400,
      expose: true,
    });
  }
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new CacheError('timeoutMs must be a positive number', {
      statusCode: 400,
      expose: true,
    });
  }

  const inFlight = new Map<string, Promise<unknown>>();
  let hits = 0;
  let misses = 0;
  let sets = 0;
  let deletes = 0;
  let cachedSize = 0;

  function toFullKey(key: string): string {
    return `${keyPrefix}${validateCacheKey(key)}`;
  }

  function toTagKey(tag: string): string {
    return `${keyPrefix}__tag:${validatePrefixOrTag(tag, 'Cache tag')}`;
  }

  async function postJson<T>(path: string, payload: unknown): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetchFn(`${endpoint}${path}`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (!response.ok) {
        const bodyText = await response.text().catch(() => '');
        throw new CacheError(
          `Upstash Redis REST request failed with HTTP ${response.status} (${redactedEndpoint})${bodyText ? `: ${bodyText.slice(0, 200)}` : ''}`,
          { statusCode: response.status >= 500 ? 503 : 502 },
        );
      }

      return (await response.json()) as T;
    } catch (err) {
      if (err instanceof CacheError) {
        throw err;
      }
      if (err instanceof Error && err.name === 'AbortError') {
        throw new CacheError(
          `Upstash Redis REST request timed out after ${timeoutMs}ms (${redactedEndpoint})`,
          { statusCode: 504 },
        );
      }
      throw new CacheError(
        `Upstash Redis REST request failed (${redactedEndpoint}): ${err instanceof Error ? err.message : String(err)}`,
        { statusCode: 503 },
      );
    } finally {
      clearTimeout(timer);
    }
  }

  async function runCommand<T = unknown>(command: readonly (string | number)[]): Promise<T> {
    const payload = await postJson<UpstashCommandResponse>('', command);
    if (typeof payload.error === 'string' && payload.error.length > 0) {
      throw new CacheError(`Upstash Redis error: ${payload.error}`, { statusCode: 502 });
    }
    return payload.result as T;
  }

  async function runPipeline(
    commands: readonly (readonly (string | number)[])[],
  ): Promise<unknown[]> {
    const responses = await postJson<UpstashCommandResponse[]>('/pipeline', commands);
    if (!Array.isArray(responses)) {
      throw new CacheError('Upstash Redis pipeline returned malformed response', {
        statusCode: 502,
      });
    }
    return responses.map((item) => {
      if (typeof item.error === 'string' && item.error.length > 0) {
        throw new CacheError(`Upstash Redis pipeline error: ${item.error}`, {
          statusCode: 502,
        });
      }
      return item.result;
    });
  }

  async function scanKeys(pattern: string): Promise<string[]> {
    const collected = new Set<string>();
    let cursor = '0';
    do {
      const result = await runCommand<[string | number, string[]]>([
        'SCAN',
        cursor,
        'MATCH',
        pattern,
        'COUNT',
        scanCount,
      ]);
      const nextCursor = Array.isArray(result) ? String(result[0] ?? '0') : '0';
      const keys = Array.isArray(result) && Array.isArray(result[1]) ? result[1] : [];
      for (const k of keys) {
        collected.add(k);
      }
      cursor = nextCursor;
    } while (cursor !== '0');
    return Array.from(collected);
  }

  const adapter: CacheAdapter = {
    driver: 'upstash-redis',

    async connect(): Promise<void> {
      // HTTP REST is stateless and requires no persistent socket setup.
    },

    async disconnect(): Promise<void> {
      inFlight.clear();
    },

    async ping(): Promise<boolean> {
      try {
        const res = await runCommand<string>(['PING']);
        return typeof res === 'string' && res.toUpperCase() === 'PONG';
      } catch {
        return false;
      }
    },

    async get<T = unknown>(key: string): Promise<T | undefined> {
      const fullKey = toFullKey(key);
      const raw = await runCommand<string | null>(['GET', fullKey]);
      if (raw === null || raw === undefined) {
        misses += 1;
        return undefined;
      }
      hits += 1;
      return parseSafeJson<T>(raw);
    },

    async set<T = unknown>(key: string, value: T, setOptions?: CacheSetOptions): Promise<void> {
      const fullKey = toFullKey(key);
      const ttlMs = normalizeTtlMs(setOptions?.ttlMs) ?? defaultTtlMs;
      const sanitized = sanitizeCacheValue(value);
      const serialized = JSON.stringify(sanitized);

      const setCmd: (string | number)[] =
        ttlMs !== undefined
          ? ['SET', fullKey, serialized, 'PX', ttlMs]
          : ['SET', fullKey, serialized];

      if (setOptions?.tags && setOptions.tags.length > 0) {
        const commands: (string | number)[][] = [setCmd];
        for (const tag of setOptions.tags) {
          commands.push(['SADD', toTagKey(tag), fullKey]);
        }
        await runPipeline(commands);
      } else {
        await runCommand(setCmd);
      }

      sets += 1;
      cachedSize += 1;
    },

    async has(key: string): Promise<boolean> {
      const fullKey = toFullKey(key);
      const count = await runCommand<number>(['EXISTS', fullKey]);
      return Number(count) > 0;
    },

    async delete(key: string): Promise<boolean> {
      const fullKey = toFullKey(key);
      const removed = Number(await runCommand<number>(['DEL', fullKey]));
      if (removed > 0) {
        deletes += removed;
        cachedSize = Math.max(0, cachedSize - removed);
        return true;
      }
      return false;
    },

    async deleteByPrefix(prefix: string): Promise<number> {
      const validPrefix = validatePrefixOrTag(prefix, 'Cache prefix');
      const keys = await scanKeys(`${keyPrefix}${validPrefix}*`);
      if (keys.length === 0) {
        return 0;
      }
      let removedTotal = 0;
      for (let i = 0; i < keys.length; i += scanCount) {
        const chunk = keys.slice(i, i + scanCount);
        removedTotal += Number(await runCommand<number>(['DEL', ...chunk]));
      }
      deletes += removedTotal;
      cachedSize = Math.max(0, cachedSize - removedTotal);
      return removedTotal;
    },

    async invalidateTag(tag: string): Promise<number> {
      const tagKey = toTagKey(tag);
      const members = await runCommand<string[]>(['SMEMBERS', tagKey]);
      const validMembers = Array.isArray(members) ? members : [];
      let removed = 0;
      if (validMembers.length > 0) {
        removed = Number(await runCommand<number>(['DEL', ...validMembers]));
      }
      await runCommand(['DEL', tagKey]);
      deletes += removed;
      cachedSize = Math.max(0, cachedSize - removed);
      return removed;
    },

    async ttl(key: string): Promise<number> {
      const fullKey = toFullKey(key);
      return Number(await runCommand<number>(['PTTL', fullKey]));
    },

    async increment(key: string, delta = 1): Promise<number> {
      const fullKey = toFullKey(key);
      if (!Number.isInteger(delta)) {
        throw new CacheError('Cache increment delta must be an integer', {
          statusCode: 400,
          expose: true,
        });
      }
      const next = Number(await runCommand<number>(['INCRBY', fullKey, delta]));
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
      const keys = await scanKeys(`${keyPrefix}*`);
      for (let i = 0; i < keys.length; i += scanCount) {
        const chunk = keys.slice(i, i + scanCount);
        await runCommand(['DEL', ...chunk]);
      }
      cachedSize = 0;
    },

    stats(): CacheStats {
      return {
        hits,
        misses,
        sets,
        deletes,
        evictions: 0,
        size: cachedSize,
      };
    },
  };

  return adapter;
}
