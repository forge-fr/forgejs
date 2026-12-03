import { createKernel } from '@forge-fr/core';
import { createHttpApp, type ForgeHttpApp } from '@forge-fr/http';
import {
  MailTokens,
  createMailPlugin,
  createMemoryMailTransport,
  type MailTransport,
} from '@forge-fr/mail';
import {
  QueueTokens,
  createMemoryQueueAdapter,
  createQueuePlugin,
  type QueueAdapter,
} from '@forge-fr/queue';
import { createSecurityHeadersMiddleware } from '@forge-fr/security';
import { validatedHandler } from '@forge-fr/validation';
import { z } from 'zod';
import { ORDER_FULFILLMENT_JOB, type OrderFulfillmentPayload } from './jobs.js';

export interface BunQueueAppOptions {
  readonly queue?: QueueAdapter;
  readonly mailTransport?: MailTransport;
  readonly mailFrom?: string;
}

export async function buildBunQueueApp(options: BunQueueAppOptions = {}) {
  const queue = options.queue ?? createMemoryQueueAdapter();
  const mailTransport = options.mailTransport ?? createMemoryMailTransport();
  const app: ForgeHttpApp = createHttpApp();
  app.use(createSecurityHeadersMiddleware());

  const kernel = createKernel({
    plugins: [
      createQueuePlugin({ queue }),
      createMailPlugin({
        transport: mailTransport,
        defaultFrom: options.mailFrom ?? 'ForgeJS Commerce <orders@forgejs.dev>',
      }),
    ],
  });
  await kernel.start();

  const resolvedQueue = kernel.container.resolve(QueueTokens.Queue);
  const mailer = kernel.container.resolve(MailTokens.mailer);

  app.get('/healthz', async (ctx) => {
    const health = await kernel.health.runAll();
    return ctx.json({ ...health, runtime: 'bun' }, { status: health.status === 'ok' ? 200 : 503 });
  });

  app.post(
    '/api/orders',
    validatedHandler(
      {
        body: z.object({
          customerEmail: z.string().email(),
          amountCents: z.number().int().positive(),
          currency: z.enum(['USD', 'EUR', 'IDR']).default('USD'),
        }),
      },
      async (ctx, { body }) => {
        const orderId = `ord_${crypto.randomUUID().slice(0, 8)}`;
        const payload: OrderFulfillmentPayload = {
          orderId,
          customerEmail: body.customerEmail,
          amountCents: body.amountCents,
          currency: body.currency,
        };
        const job = await resolvedQueue.enqueue(ORDER_FULFILLMENT_JOB, payload, {
          idempotencyKey: orderId,
          maxAttempts: 5,
          backoff: { type: 'exponential', delayMs: 500 },
        });
        return ctx.json({ orderId, jobId: job.id, status: 'queued' }, { status: 202 });
      },
    ),
  );

  app.get('/api/queue/stats', async (ctx) => {
    const stats = await resolvedQueue.stats();
    return ctx.json({ stats });
  });

  return { app, kernel, queue: resolvedQueue, mailer };
}
