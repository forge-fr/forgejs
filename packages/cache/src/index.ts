export { CacheError, CacheKeyError } from './errors.js';

export {
  normalizeTtlMs,
  parseSafeJson,
  redactCacheUrl,
  sanitizeCacheValue,
  validateCacheKey,
  validatePrefixOrTag,
} from './serialize.js';

export { createMemoryCacheAdapter } from './memory.js';
export { createRedisCacheAdapter } from './redis.js';
export { createCloudflareKvCacheAdapter } from './cloudflare-kv.js';
export { createUpstashRedisCacheAdapter } from './upstash.js';
export { CacheTokens, createCachePlugin, type CachePluginOptions } from './plugin.js';

export type {
  CacheAdapter,
  CacheDriver,
  CacheSetOptions,
  CacheStats,
  CloudflareKvCacheOptions,
  CloudflareKvGetOptions,
  CloudflareKvListKey,
  CloudflareKvListOptions,
  CloudflareKvListResult,
  CloudflareKvNamespaceLike,
  CloudflareKvPutOptions,
  MemoryCacheOptions,
  RedisCacheOptions,
  RedisClientLike,
  UpstashRedisCacheOptions,
} from './types.js';
