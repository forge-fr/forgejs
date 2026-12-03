# Database Overview

> How ForgeJS handles PostgreSQL, SQLite/Turso, Cloudflare D1, MySQL, Neon HTTP, Drizzle, and Prisma with unified plugins and safe errors.

- **Section**: Database & Data Access
- **Packages**: @forge-fr/database, @forge-fr/drizzle, @forge-fr/prisma
- **Version**: v1.1.0
- **Updated**: 2026-12-03
- **HTML URL**: https://github.com/forge-fr/forgejs/docs/database/overview
- **Markdown URL**: https://github.com/forge-fr/forgejs/docs/database/overview.md
- **Source**: https://github.com/forge-fr/forgejs/blob/main/docs/data-and-auth.md

## Official database engines & ORM integrations

@forge-fr/database ships five first-class database adapters covering traditional TCP pools and zero-TCP serverless/edge runtimes behind the exact same DatabaseAdapter, UnitOfWork, health check, and error-normalization contracts.

> **NOTE: Using another ORM or database?**
>
> TypeORM, MikroORM, Sequelize, and Knex do not have official ForgeJS plugins. You can still plug in any database or ORM cleanly using the DatabaseAdapter interface and createDatabasePlugin().

| Engine / ORM | Package & Entrypoint | Factory / Plugin |
| --- | --- | --- |
| PostgreSQL (TCP pool) | @forge-fr/database | createPostgresAdapter / createPostgresPlugin |
| SQLite / LibSQL / Turso | @forge-fr/database | createSqliteAdapter / createSqlitePlugin |
| Cloudflare D1 (Edge) | @forge-fr/database/edge | createD1Adapter / createD1Plugin |
| MySQL / PlanetScale | @forge-fr/database | createMysqlAdapter / createMysqlPlugin |
| Neon Serverless HTTP | @forge-fr/database/edge | createNeonHttpAdapter / createNeonHttpPlugin |
| Drizzle ORM | @forge-fr/drizzle | createDrizzlePostgresPlugin / createDrizzleAdapter |
| Prisma ORM (v5–v7+) | @forge-fr/prisma | createPrismaPlugin / createPrismaAdapter |

- [Guide: SQLite, D1, MySQL & Neon HTTP](/docs/database/edge-and-multi-engine) — Full code examples for Turso/LibSQL, Cloudflare D1, MySQL/PlanetScale, and Neon HTTP.
- [Example: Cloudflare Workers + D1 + Drizzle](https://github.com/forge-fr/forgejs/tree/main/examples/cloudflare-workers-d1-drizzle) — Edge-ready Worker combining createD1Adapter(), Drizzle, Cloudflare KV cache, and R2 storage.
- [Example: Bun + PostgreSQL + Queue Worker](https://github.com/forge-fr/forgejs/tree/main/examples/bun-postgres-queue-worker) — Production Bun API with PostgreSQL SKIP LOCKED background workers and mail delivery.

## Safe URL masking & typed database errors

Database adapters hide passwords in connection URLs via redactDatabaseUrl() and turn raw PostgreSQL, MySQL, and SQLite/D1 driver errors into typed ForgeError classes (hidden from clients by default so SQL details never leak).

**File: `src/db/errors.ts`**

```ts
import assert from 'node:assert/strict';
import {
  DatabaseUniqueViolationError,
  normalizeDatabaseError,
  redactDatabaseUrl,
} from '@forge-fr/database';

const safeUrl = redactDatabaseUrl('postgres://admin:top_secret@db.internal:5432/prod');
assert.ok(safeUrl.includes('admin:[REDACTED]@db.internal:5432/prod'));

const normalized = normalizeDatabaseError({
  code: '23505',
  message: 'duplicate key value violates unique constraint',
});
assert.ok(normalized instanceof DatabaseUniqueViolationError);
assert.equal(normalized.expose, false);
```
