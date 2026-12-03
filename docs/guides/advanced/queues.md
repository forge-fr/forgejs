# Queues & Background Jobs

> Run background jobs, cron schedules with distributed locks, transactional outbox relays, and durable event bridges via @forge-fr/queue.

- **Section**: Advanced Features
- **Packages**: @forge-fr/queue
- **Version**: v1.1.0
- **Updated**: 2026-12-03
- **HTML URL**: https://github.com/forge-fr/forgejs/docs/advanced/queues
- **Markdown URL**: https://github.com/forge-fr/forgejs/docs/advanced/queues.md
- **Source**: https://github.com/forge-fr/forgejs/blob/main/docs/infrastructure-and-cli.md

## Queue jobs and stop workers cleanly

@forge-fr/queue gives you the same API across createMemoryQueueAdapter(), createRedisQueueAdapter() (atomic Lua pop), and createPostgresQueueAdapter() (using PostgreSQL FOR UPDATE SKIP LOCKED).

**File: `src/worker.ts`**

```ts
import { createMemoryQueueAdapter, createQueueWorker } from '@forge-fr/queue';

const queue = createMemoryQueueAdapter({ maxQueueSize: 1_000 });

const worker = createQueueWorker<{ invoiceId: string }>(
  queue,
  async (job, ctx) => {
    if (ctx.signal.aborted) return;
    console.info('Rendering PDF for', job.payload.invoiceId);
  },
  { pollIntervalMs: 25, concurrency: 4 },
);

worker.start();
await queue.enqueue(
  'invoice.pdf',
  { invoiceId: 'inv_99' },
  { idempotencyKey: 'inv_99', priority: 10 },
);

// On SIGTERM, wait for active jobs to finish cleanly:
await worker.stop({ timeoutMs: 5_000 });
```

## Retries, backoff & Dead-Letter Queue (DLQ)

- Failed jobs automatically retry with increasing delays up to maxAttempts, then move to the Dead-Letter Queue.
- Inspect or re-run failed jobs anytime with adapter.listDeadLetters() and adapter.replayDeadLetter(id).
- Need recurring jobs or atomic DB-to-queue publishing? Use createJobScheduler(), createTransactionalOutbox(), and createDurableEventBridge() directly inside @forge-fr/queue.

- [Example: Bun + PostgreSQL + Queue Worker](https://github.com/forge-fr/forgejs/tree/main/examples/bun-postgres-queue-worker) — Deployable Bun API and standalone background worker using createPostgresQueueAdapter() + @forge-fr/mail.

## Cron Scheduler, Transactional Outbox & Durable Event Bridge

@forge-fr/queue includes three production reliability primitives out of the box: a 5/6-field cron scheduler with IANA timezones and distributed Redis/PostgreSQL lease locks, an atomic Transactional Outbox with SKIP LOCKED relay, and a Durable Event Bridge that persists @forge-fr/core EventDispatcher events into retriable queue jobs.

**Cron Job Scheduler (`src/scheduler.ts`)**

```ts
import {
  createJobScheduler,
  createPostgresQueueAdapter,
  createPostgresSchedulerLockAdapter,
  type PostgresQueueSqlLike,
} from '@forge-fr/queue';

export async function startBillingScheduler(sql: PostgresQueueSqlLike) {
  const queue = createPostgresQueueAdapter(sql);
  const lockAdapter = createPostgresSchedulerLockAdapter(sql);
  await queue.ensureSchema();
  await lockAdapter.ensureSchema();

  const scheduler = createJobScheduler({
    queue,
    lockAdapter,
    schedules: [
      {
        id: 'daily-billing-rollup',
        jobName: 'billing.rollup',
        cron: '0 2 * * *',
        timezone: 'Asia/Jakarta',
        payload: ({ scheduledAt }) => ({ runAt: new Date(scheduledAt).toISOString() }),
      },
    ],
  });

  scheduler.start();
  return scheduler;
}
```

**Transactional Outbox (`src/outbox.ts`)**

```ts
import {
  createPostgresQueueAdapter,
  createTransactionalOutbox,
  type PostgresQueueSqlLike,
} from '@forge-fr/queue';

export async function setupOutbox(sql: PostgresQueueSqlLike) {
  const queue = createPostgresQueueAdapter(sql);
  const outbox = createTransactionalOutbox({
    sql,
    queue,
    batchSize: 50,
    pollIntervalMs: 100,
  });

  await outbox.ensureSchema();
  outbox.startRelay();

  // Stage an outbox record inside the same DB transaction as your business write:
  // await outbox.enqueue('order.created', { orderId: 'ord_42' }, { tx });
  return outbox;
}
```

**Durable Event Bridge (`src/durable-events.ts`)**

```ts
import { createEventDispatcher } from '@forge-fr/core';
import { createDurableEventBridge, createMemoryQueueAdapter } from '@forge-fr/queue';

interface BillingEvents {
  'invoice.paid': { invoiceId: string; email: string };
}

const events = createEventDispatcher<BillingEvents>();
const queue = createMemoryQueueAdapter();

const bridge = createDurableEventBridge({ queue, events });

bridge.on(
  'invoice.paid',
  async (payload, ctx) => {
    console.info('Sending durable receipt for', payload.invoiceId, 'attempt', ctx.attempt);
  },
  { idempotencyKey: ({ invoiceId }) => `receipt:${invoiceId}` },
);

const worker = bridge.createWorker({ concurrency: 4 });
worker.start();

// Emitting an in-process domain event automatically enqueues a durable job
await events.emit('invoice.paid', { invoiceId: 'inv_204', email: 'ada@example.com' });
```
