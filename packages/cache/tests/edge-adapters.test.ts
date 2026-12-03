import { describe, expect, it, vi } from 'vitest';
import { secret } from '@forge-fr/core';
import {
  CacheError,
  CacheKeyError,
  createCloudflareKvCacheAdapter,
  createUpstashRedisCacheAdapter,
  type CloudflareKvNamespaceLike,
  type CloudflareKvPutOptions,
} from '@forge-fr/cache';

function createFakeKvNamespace() {
  const store = new Map<string, { value: string; options?: CloudflareKvPutOptions }>();

  const namespace: CloudflareKvNamespaceLike = {
    async get(key) {
      return store.get(key)?.value ?? null;
    },
    async put(key, value, options) {
      store.set(key, options !== undefined ? { value, options } : { value });
    },
    async delete(key) {
      store.delete(key);
    },
    async list(options) {
      const prefix = options?.prefix ?? '';
      const limit = options?.limit ?? 500;
      const offset = options?.cursor ? Number.parseInt(options.cursor, 10) : 0;

      const sorted = Array.from(store.keys())
        .filter((k) => prefix.length === 0 || k.startsWith(prefix))
        .sort();

      const slice = sorted.slice(offset, offset + limit).map((name) => ({ name }));
      const nextOffset = offset + slice.length;
      const list_complete = nextOffset >= sorted.length;

      return {
        keys: slice,
        list_complete,
        ...(!list_complete ? { cursor: String(nextOffset) } : {}),
      };
    },
  };

  return { namespace, store };
}

describe('Cloudflare Workers KV CacheAdapter', () => {
  it('enforces sub-minute TTL accuracy while clamping native KV expirationTtl >= 60s', async () => {
    const { namespace, store } = createFakeKvNamespace();
    let clock = 10_000;
    const cache = createCloudflareKvCacheAdapter({
      namespace,
      keyPrefix: 'app:',
      now: () => clock,
    });

    expect(cache.driver).toBe('cloudflare-kv');
    expect(await cache.ping()).toBe(true);

    await cache.set('session:1', { userId: 'u_1' }, { ttlMs: 5_000 });
    expect(store.get('app:session:1')?.options?.expirationTtl).toBe(60);
    expect(await cache.get('session:1')).toEqual({ userId: 'u_1' });
    expect(await cache.ttl('session:1')).toBe(5_000);

    clock += 6_000;
    expect(await cache.get('session:1')).toBeUndefined();
    expect(await cache.has('session:1')).toBe(false);
    expect(await cache.ttl('session:1')).toBe(-2);
    expect(cache.stats().evictions).toBe(1);
  });

  it('supports prefix deletion, tag invalidation, increment, single-flight getOrSet, and prototype safety', async () => {
    const { namespace } = createFakeKvNamespace();
    const cache = createCloudflareKvCacheAdapter({ namespace, listLimit: 2 });

    await cache.set('users:1', { name: 'A' }, { tags: ['users'] });
    await cache.set('users:2', { name: 'B' }, { tags: ['users'] });
    await cache.set('posts:1', { title: 'Hello' }, { tags: ['posts'] });

    expect(await cache.invalidateTag('users')).toBe(2);
    expect(await cache.get('users:1')).toBeUndefined();
    expect(await cache.get('posts:1')).toEqual({ title: 'Hello' });

    await cache.set('item:a', 1);
    await cache.set('item:b', 2);
    await cache.set('item:c', 3);
    expect(await cache.deleteByPrefix('item:')).toBe(3);

    expect(await cache.increment('hits')).toBe(1);
    expect(await cache.increment('hits', 4)).toBe(5);

    // Single-flight stampede protection
    let loads = 0;
    const loader = async () => {
      loads += 1;
      await new Promise((r) => setTimeout(r, 15));
      return { computed: true };
    };
    const [r1, r2, r3] = await Promise.all([
      cache.getOrSet('expensive', loader),
      cache.getOrSet('expensive', loader),
      cache.getOrSet('expensive', loader),
    ]);
    expect(loads).toBe(1);
    expect(r1).toEqual({ computed: true });
    expect(r2).toEqual(r1);
    expect(r3).toEqual(r1);

    // Prototype pollution safety & invalid keys
    await namespace.put('forge:poison', '{"__forgeKv":1,"v":{"__proto__":{"polluted":true},"safe":1}}');
    const clean = await cache.get<Record<string, unknown>>('poison');
    expect(clean).toEqual({ safe: 1 });
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();

    await expect(cache.get('bad\r\nkey')).rejects.toBeInstanceOf(CacheKeyError);
  });
});

describe('Upstash Redis HTTP REST CacheAdapter', () => {
  function createFakeUpstashFetch() {
    const kv = new Map<string, { value: string; pttl: number }>();
    const sets = new Map<string, Set<string>>();
    const calls: { url: string; auth: string | null; body: unknown }[] = [];

    function execCmd(cmd: (string | number)[]): unknown {
      const op = String(cmd[0]).toUpperCase();
      switch (op) {
        case 'PING':
          return 'PONG';
        case 'GET':
          return kv.get(String(cmd[1]))?.value ?? null;
        case 'SET': {
          const key = String(cmd[1]);
          const val = String(cmd[2]);
          const pxIdx = cmd.indexOf('PX');
          const pttl = pxIdx !== -1 ? Number(cmd[pxIdx + 1]) : -1;
          kv.set(key, { value: val, pttl });
          return 'OK';
        }
        case 'EXISTS':
          return kv.has(String(cmd[1])) ? 1 : 0;
        case 'DEL': {
          let removed = 0;
          for (const k of cmd.slice(1)) {
            const key = String(k);
            if (kv.delete(key)) removed += 1;
            if (sets.delete(key)) removed += 1;
          }
          return removed;
        }
        case 'PTTL': {
          const entry = kv.get(String(cmd[1]));
          return entry ? entry.pttl : -2;
        }
        case 'INCRBY': {
          const key = String(cmd[1]);
          const delta = Number(cmd[2]);
          const cur = Number(kv.get(key)?.value ?? '0');
          const next = cur + delta;
          kv.set(key, { value: String(next), pttl: -1 });
          return next;
        }
        case 'SADD': {
          const key = String(cmd[1]);
          let set = sets.get(key);
          if (!set) {
            set = new Set();
            sets.set(key, set);
          }
          let added = 0;
          for (const m of cmd.slice(2)) {
            if (!set.has(String(m))) {
              set.add(String(m));
              added += 1;
            }
          }
          return added;
        }
        case 'SMEMBERS':
          return Array.from(sets.get(String(cmd[1])) ?? []);
        case 'SCAN': {
          const pattern = String(cmd[3] ?? '*');
          const prefix = pattern.replace(/\*$/, '');
          const matched = Array.from(kv.keys()).filter((k) => k.startsWith(prefix));
          return ['0', matched];
        }
        default:
          throw new Error(`Unsupported command ${op}`);
      }
    }

    const fetchFn: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const headers = new Headers(init?.headers);
      const body = init?.body ? JSON.parse(String(init.body)) : [];
      calls.push({ url, auth: headers.get('authorization'), body });

      if (url.endsWith('/pipeline')) {
        const results = (body as (string | number)[][]).map((c) => ({ result: execCmd(c) }));
        return new Response(JSON.stringify(results), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }

      return new Response(JSON.stringify({ result: execCmd(body as (string | number)[]) }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    return { fetchFn, calls };
  }

  it('executes full CacheAdapter contract over Upstash REST + pipeline with SecretValue token', async () => {
    const { fetchFn, calls } = createFakeUpstashFetch();
    const cache = createUpstashRedisCacheAdapter({
      url: 'https://us1-forge.upstash.io/',
      token: secret('upstash_tok_live'),
      keyPrefix: 'edge:',
      fetch: fetchFn,
    });

    await cache.connect();
    expect(cache.driver).toBe('upstash-redis');
    expect(await cache.ping()).toBe(true);
    expect(calls[0]?.auth).toBe('Bearer upstash_tok_live');

    // Set with tags uses /pipeline in one round-trip
    await cache.set('user:42', { role: 'admin' }, { ttlMs: 12_000, tags: ['team:core'] });
    expect(calls.some((c) => c.url === 'https://us1-forge.upstash.io/pipeline')).toBe(true);

    expect(await cache.has('user:42')).toBe(true);
    expect(await cache.get('user:42')).toEqual({ role: 'admin' });
    expect(await cache.ttl('user:42')).toBe(12_000);

    expect(await cache.invalidateTag('team:core')).toBe(1);
    expect(await cache.get('user:42')).toBeUndefined();

    await cache.set('temp:1', 'a');
    await cache.set('temp:2', 'b');
    expect(await cache.deleteByPrefix('temp:')).toBe(2);

    expect(await cache.increment('counter', 3)).toBe(3);

    // Single-flight getOrSet
    const loader = vi.fn(async () => ({ ok: 1 }));
    const [a, b] = await Promise.all([
      cache.getOrSet('sf:key', loader),
      cache.getOrSet('sf:key', loader),
    ]);
    expect(loader).toHaveBeenCalledTimes(1);
    expect(a).toEqual({ ok: 1 });
    expect(b).toEqual({ ok: 1 });

    await cache.clear();
    await cache.disconnect();
  });

  it('enforces HTTPS by default and aborts on timeoutMs', async () => {
    expect(() =>
      createUpstashRedisCacheAdapter({
        url: 'http://localhost:8079',
        token: 'tok',
      }),
    ).toThrow(CacheError);

    const slowFetch: typeof fetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('Aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });

    const timeoutCache = createUpstashRedisCacheAdapter({
      url: 'https://slow.upstash.io',
      token: 'tok',
      timeoutMs: 25,
      fetch: slowFetch,
    });

    await expect(timeoutCache.get('k')).rejects.toThrow(/timed out/i);
  });
});
