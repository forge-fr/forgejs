import { attachProcessShutdown } from '@forge-fr/bun';
import { createConsoleMailTransport, createMailer } from '@forge-fr/mail';
import {
  createMemoryQueueAdapter,
  createPostgresQueueAdapter,
  type PostgresQueueSqlLike,
} from '@forge-fr/queue';
import postgres from 'postgres';
import { createOrderFulfillmentWorker } from './jobs.js';

const databaseUrl = process.env['DATABASE_URL'];
let closeDb: (() => Promise<void>) | null = null;
let queue = createMemoryQueueAdapter();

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

const mailer = createMailer({
  transport: createConsoleMailTransport(),
  defaultFrom: process.env['MAIL_FROM'] ?? 'orders@forgejs.dev',
});

const worker = createOrderFulfillmentWorker({
  queue,
  mailer,
  concurrency: Number(process.env['QUEUE_CONCURRENCY'] ?? 8),
  onProcessed: (payload) => {
    console.log(`Fulfilled order ${payload.orderId} for ${payload.customerEmail}`);
  },
});

worker.start();
console.log('ForgeJS Bun Queue Worker running...');

attachProcessShutdown({
  async close() {
    await worker.stop({ timeoutMs: 10_000 });
    await mailer.close();
    if (closeDb) await closeDb();
  },
});
