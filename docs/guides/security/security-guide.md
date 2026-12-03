# Security Guide (OWASP ASVS 5.0.0)

> Clear breakdown of built-in HTTP protections, optional @forge-fr/security middleware, and what your team still owns.

- **Section**: Authentication & Security
- **Packages**: @forge-fr/security, @forge-fr/http, @forge-fr/storage, @forge-fr/logger
- **Version**: v1.1.0
- **Updated**: 2026-11-27
- **HTML URL**: https://github.com/forge-fr/forgejs/docs/security/security-guide
- **Markdown URL**: https://github.com/forge-fr/forgejs/docs/security/security-guide.md
- **Source**: https://github.com/forge-fr/forgejs/blob/main/docs/security-and-observability.md

## Ready-to-use OWASP ASVS 5.0.0 security controls

@forge-fr/security provides zero-dependency middleware and helper functions aligned with OWASP ASVS 5.0.0 security practices.

**File: `src/security.ts`**

```ts
import { createHttpApp } from '@forge-fr/http';
import {
  createCorsMiddleware,
  createCsrfMiddleware,
  createRateLimitMiddleware,
  createSafeFetch,
  createSecurityHeadersMiddleware,
  resolveConfinedPath,
  sanitizeObject,
} from '@forge-fr/security';

const app = createHttpApp();
app.use(createSecurityHeadersMiddleware());
app.use(createCorsMiddleware({ origin: ['https://app.example.com'], credentials: true }));
app.use(createCsrfMiddleware());
app.use(createRateLimitMiddleware({ windowMs: 60_000, max: 120, trustProxy: false }));

// Safe outbound fetch (blocks localhost, private IPs, and cloud metadata endpoints)
const safeFetch = createSafeFetch();
const safePath = resolveConfinedPath('/var/app/uploads', '2026/avatar.png');
const clean = sanitizeObject({ name: 'alice' });
```

## Distributed & sliding-window rate limiting (Redis & PostgreSQL)

In multi-instance deployments, swap the default in-memory limiter for createRedisRateLimitStore() (atomic Lua sliding-window scripts for ioredis / node-redis), createPostgresRateLimitStore() (single-statement INSERT ... ON CONFLICT DO UPDATE with zero Redis dependency), or createSlidingWindowMemoryRateLimitStore() for single-node accuracy.

**Redis Store (Atomic Lua) (`src/rate-limit-redis.ts`)**

```ts
import {
  createRateLimitMiddleware,
  createRedisRateLimitStore,
  type RedisRateLimitClientLike,
} from '@forge-fr/security';

export function createClusterRateLimiter(redis: RedisRateLimitClientLike) {
  const store = createRedisRateLimitStore({
    client: redis,
    keyPrefix: 'forge:rl:',
    algorithm: 'sliding-window',
  });

  return createRateLimitMiddleware({
    store,
    windowMs: 60_000,
    max: 120,
    trustProxy: true,
  });
}
```

**PostgreSQL Store (No Redis) (`src/rate-limit-pg.ts`)**

```ts
import {
  createPostgresRateLimitStore,
  createRateLimitMiddleware,
  type PostgresRateLimitSqlLike,
} from '@forge-fr/security';

export async function createPgRateLimiter(sql: PostgresRateLimitSqlLike) {
  const store = createPostgresRateLimitStore({
    sql,
    tableName: 'forge_rate_limits',
    algorithm: 'sliding-window',
  });
  await store.ensureSchema();

  return createRateLimitMiddleware({
    store,
    windowMs: 60_000,
    max: 120,
  });
}
```

## Built-in defaults vs. optional packages vs. your duties

| Layer | Included Controls |
| --- | --- |
| Built-in Framework Defaults | 1 MiB body size limit (413), safe route params, JSON prototype key stripping, hidden 5xx details, safe log line breaks, SecretValue masking |
| Optional @forge-fr/security & @forge-fr/auth | Security headers (CSP/HSTS), strict CORS, CSRF checks, memory/Redis/Postgres sliding-window rate limiting, SSRF-safe fetch, Argon2id & WebCrypto PBKDF2, strict JWTs, RBAC/ABAC |
| Your App & Infrastructure Duties | Calling ownership and tenant checks on every data fetch, HTTPS/TLS, WAF/DDoS protection, secret rotation, and container isolation |

## Honest security boundaries

> **SECURITY: Security Is a Shared Responsibility**
>
> No framework can make an app secure by itself. Plugins run in the same process (capabilities prevent accidental coupling, not OS sandboxing). Schema validation checks data shape only — your services must still verify ownership and tenant access.
