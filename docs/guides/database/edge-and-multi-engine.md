# SQLite, D1, MySQL & Neon

> Connect ForgeJS to SQLite, Turso LibSQL, Cloudflare D1, MySQL, PlanetScale, and Neon Serverless HTTP with unified adapters and plugins.

- **Section**: Database & Data Access
- **Packages**: @forge-fr/database, @forge-fr/drizzle
- **Version**: v1.1.0
- **Updated**: 2026-12-03
- **HTML URL**: https://github.com/forge-fr/forgejs/docs/database/edge-and-multi-engine
- **Markdown URL**: https://github.com/forge-fr/forgejs/docs/database/edge-and-multi-engine.md
- **Source**: https://github.com/forge-fr/forgejs/blob/main/packages/database/src/index.ts

## SQLite, LibSQL & Turso (createSqliteAdapter / createSqlitePlugin)

Use createSqliteAdapter() or createSqlitePlugin() for local embedded SQLite files (file:./app.db), in-memory test databases (:memory:), or remote Turso/LibSQL clusters (libsql://...). SQLite error codes (SQLITE_CONSTRAINT_UNIQUE, SQLITE_CONSTRAINT_FOREIGNKEY, SQLITE_BUSY) are mapped automatically to typed ForgeJS database errors.

**File: `src/db/sqlite.ts`**

```ts
import { createKernel, secret } from '@forge-fr/core';
import { createSqlitePlugin, DefaultDatabaseTokens } from '@forge-fr/database';

const kernel = createKernel({
  plugins: [
    [
      createSqlitePlugin(),
      {
        url: secret(process.env.TURSO_DATABASE_URL ?? 'file:./local.db'),
        authToken: process.env.TURSO_AUTH_TOKEN
          ? secret(process.env.TURSO_AUTH_TOKEN)
          : undefined,
      },
    ],
  ],
});

await kernel.start();
const db = kernel.container.resolve(DefaultDatabaseTokens.adapter);
const { rows } = await db.client.execute(
  'SELECT id, email FROM users WHERE active = ? LIMIT 20',
  [1],
);
```

## Cloudflare D1 at the Edge (@forge-fr/database/edge)

Import createD1Adapter() from the pure WinterCG @forge-fr/database/edge subpath inside Cloudflare Workers. It wraps your env.DB D1Database binding with parameterized query(), queryOne(), execute(), atomic batch transactions, and Drizzle compatibility — with zero Node.js built-ins.

**File: `src/worker-db.ts`**

```ts
import { createD1Adapter, type D1DatabaseLike } from '@forge-fr/database/edge';

export async function listAndInsertNote(envDb: D1DatabaseLike, title: string, body: string) {
  const d1 = createD1Adapter({ binding: envDb });
  await d1.connect();

  await d1.client.execute(
    'INSERT INTO notes (id, title, body, created_at) VALUES (?, ?, ?, ?)',
    [crypto.randomUUID(), title, body, new Date().toISOString()],
  );

  return d1.client.query<{ id: string; title: string }>(
    'SELECT id, title FROM notes ORDER BY created_at DESC LIMIT 20',
  );
}
```

- [Example: Cloudflare Workers + D1 + Drizzle + KV + R2](https://github.com/forge-fr/forgejs/tree/main/examples/cloudflare-workers-d1-drizzle) — Full deployable Worker starter with wrangler.toml, D1 schema, Drizzle adapter, KV cache, and R2.

## MySQL / PlanetScale & Neon Serverless HTTP

Use createMysqlAdapter() / createMysqlPlugin() for MySQL 8+ and PlanetScale connection pools (mapping ER_DUP_ENTRY / 1062 and foreign-key errors automatically), or createNeonHttpAdapter() / createNeonHttpPlugin() for zero-TCP PostgreSQL queries over HTTPS fetch in Edge workers.

**MySQL / PlanetScale (`src/db/mysql.ts`)**

```ts
import { createKernel, secret } from '@forge-fr/core';
import { createMysqlPlugin, DefaultDatabaseTokens } from '@forge-fr/database';

const kernel = createKernel({
  plugins: [
    [
      createMysqlPlugin(),
      {
        url: secret(process.env.MYSQL_URL ?? 'mysql://user:pass@localhost:3306/app'),
        connectionLimit: 15,
      },
    ],
  ],
});

await kernel.start();
const mysql = kernel.container.resolve(DefaultDatabaseTokens.adapter);
const health = await mysql.ping();
```

**Neon Serverless HTTP (Edge) (`src/db/neon.ts`)**

```ts
import { secret } from '@forge-fr/core';
import { createNeonHttpAdapter } from '@forge-fr/database/edge';

const neon = createNeonHttpAdapter({
  url: secret(process.env.NEON_DATABASE_URL ?? ''),
  timeoutMs: 10_000,
});

await neon.connect();

const { rows } = await neon.client.query<{ id: string; email: string }>(
  'SELECT id, email FROM users WHERE org_id = $1 LIMIT 25',
  ['org_1'],
);

// Atomic HTTP batch transaction (no persistent TCP socket required)
await neon.transaction(async (tx) => {
  tx.add('UPDATE accounts SET balance = balance - $1 WHERE id = $2', [500, 'acc_a']);
  tx.add('UPDATE accounts SET balance = balance + $1 WHERE id = $2', [500, 'acc_b']);
});
```
