import { attachProcessShutdown, createBunAdapter } from '@forge-fr/bun';
import { createPostgresQueueAdapter, type PostgresQueueSqlLike } from '@forge-fr/queue';
import postgres from 'postgres';
import { buildBunQueueApp } from './app.js';

const databaseUrl = process.env['DATABASE_URL'];
let queue;
let closeDb: (() => Promise<void>) | null = null;

if (databaseUrl) {
  const sql = postgres(databaseUrl);
  const pgSql: PostgresQueueSqlLike = {
    async query<T = Record<string, unknown>>(text: string, params: readonly unknown[] = []) {
      const rows = (await sql.unsafe(text, [...params] as never[])) as unknown as T[];
      return { rows, rowCount: rows.length };
    },
  };
  const pgQueue = createPostgresQueueAdapter({ sql: pgSql, tableName: 'forge_jobs' });
  await pgQueue.ensureSchema();
  queue = pgQueue;
  closeDb = async () => {
    await sql.end();
  };
}

const { app, kernel } = await buildBunQueueApp({
  ...(queue ? { queue } : {}),
  mailFrom: process.env['MAIL_FROM'] ?? 'orders@forgejs.dev',
});

const adapter = createBunAdapter();
const port = Number(process.env['PORT'] ?? 3000);
const host = process.env['HOST'] ?? '0.0.0.0';
const address = await adapter.listen(app, { host, port });

console.log(`ForgeJS Bun API listening at http://${address.host}:${address.port}`);

attachProcessShutdown({
  async close() {
    await adapter.close();
    await kernel.dispose();
    if (closeDb) await closeDb();
  },
});
