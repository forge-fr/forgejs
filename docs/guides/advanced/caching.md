# Caching & Redis

> Fast in-memory LRU cache, safe SCAN-based Redis caching, duplicate-request protection via getOrSet(), and tag invalidation.

- **Section**: Advanced Features
- **Packages**: @forge-fr/cache
- **Version**: v1.0.0
- **Updated**: 2026-11-27
- **HTML URL**: https://github.com/forge-fr/forgejs/docs/advanced/caching
- **Markdown URL**: https://github.com/forge-fr/forgejs/docs/advanced/caching.md
- **Source**: https://github.com/forge-fr/forgejs/blob/main/docs/infrastructure-and-cli.md

## Prevent duplicate loads & clear cache by tag

If many requests miss the same cache key at the exact same moment, getOrSet() runs your loader function once and shares the result with all waiting callers, protecting your database from traffic spikes.

**File: `src/cache.ts`**

```ts
import assert from 'node:assert/strict';
import { createMemoryCacheAdapter } from '@forge-fr/cache';

const cache = createMemoryCacheAdapter({ maxEntries: 2_000 });
let loads = 0;

const [a, b] = await Promise.all([
  cache.getOrSet('profile:42', async () => {
    loads += 1;
    return { id: '42', tier: 'pro' };
  }, { ttlMs: 60_000, tags: ['user:42'] }),
  cache.getOrSet('profile:42', async () => {
    loads += 1;
    return { id: '42', tier: 'pro' };
  }, { ttlMs: 60_000, tags: ['user:42'] }),
]);

assert.equal(loads, 1);
assert.deepEqual(a, b);
await cache.invalidateTag('user:42');
```

## Safe Redis key scanning

> **NOTE: No Blocking KEYS * Commands**
>
> createRedisCacheAdapter() uses incremental SCAN batches to clear keys by prefix or tag instead of blocking Redis with KEYS *, and pairs cleanly with createCachePlugin() for automatic shutdown.

## Edge-native caching (Cloudflare KV & Upstash Redis REST)

For Cloudflare Workers, Deno Deploy, or Vercel Edge Functions where TCP Redis sockets are unavailable, @forge-fr/cache ships pure Web Standards adapters for Cloudflare KV (createCloudflareKvCacheAdapter) and Upstash Redis REST (createUpstashRedisCacheAdapter).

**Cloudflare KV (`src/edge-kv-cache.ts`)**

```ts
import {
  createCloudflareKvCacheAdapter,
  type CloudflareKvNamespaceLike,
} from '@forge-fr/cache';

export function buildKvCache(namespace: CloudflareKvNamespaceLike) {
  return createCloudflareKvCacheAdapter({
    namespace,
    keyPrefix: 'notes:',
    defaultTtlMs: 30_000,
  });
}

// Identical getOrSet(), set(), delete(), clear() API at the Edge:
// const notes = await cache.getOrSet('list', () => queryD1Notes(), { ttlMs: 30_000 });
```

**Upstash Redis REST (`src/upstash-cache.ts`)**

```ts
import { secret } from '@forge-fr/core';
import { createUpstashRedisCacheAdapter } from '@forge-fr/cache';

const cache = createUpstashRedisCacheAdapter({
  url: process.env.UPSTASH_REDIS_REST_URL ?? 'https://example.upstash.io',
  token: secret(process.env.UPSTASH_REDIS_REST_TOKEN ?? ''),
  keyPrefix: 'api:',
  timeoutMs: 8_000,
});

await cache.set('feature:flags', { aiStreaming: true }, { ttlMs: 60_000 });
```

- [Example: Cloudflare Workers + D1 + KV Cache + R2](https://github.com/forge-fr/forgejs/tree/main/examples/cloudflare-workers-d1-drizzle) — Complete Cloudflare Worker starter using createCloudflareKvCacheAdapter() with D1 read-through caching.
