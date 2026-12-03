import { defineMailTemplate, renderTransactionalLayout, type Mailer } from '@forge-fr/mail';
import { createQueueWorker, type QueueAdapter, type QueueWorker } from '@forge-fr/queue';

export interface OrderFulfillmentPayload {
  readonly orderId: string;
  readonly customerEmail: string;
  readonly amountCents: number;
  readonly currency: string;
}

export const ORDER_FULFILLMENT_JOB = 'orders.fulfill';

export const orderReceiptTemplate = defineMailTemplate<OrderFulfillmentPayload>({
  name: 'order-receipt',
  subject: ({ orderId }) => `Order Confirmed: ${orderId}`,
  html: ({ orderId, amountCents, currency }, { escapeHtml }) =>
    renderTransactionalLayout({
      brandName: 'ForgeJS Commerce',
      heading: `Order ${orderId} confirmed`,
      bodyHtml: `<p>We received your payment of <strong>${escapeHtml((amountCents / 100).toFixed(2))} ${escapeHtml(currency)}</strong>.</p>`,
      footerText: 'Processed asynchronously by ForgeJS Queue Worker.',
    }),
});

export interface FulfillmentWorkerOptions {
  readonly queue: QueueAdapter;
  readonly mailer: Mailer;
  readonly concurrency?: number;
  readonly onProcessed?: (payload: OrderFulfillmentPayload) => void;
}

export function createOrderFulfillmentWorker(options: FulfillmentWorkerOptions): QueueWorker {
  return createQueueWorker<OrderFulfillmentPayload>(
    options.queue,
    async (job) => {
      if (job.name !== ORDER_FULFILLMENT_JOB) {
        return;
      }
      await options.mailer.sendTemplate({
        to: job.payload.customerEmail,
        template: orderReceiptTemplate,
        props: job.payload,
        idempotencyKey: `receipt-${job.payload.orderId}`,
      });
      options.onProcessed?.(job.payload);
    },
    {
      concurrency: options.concurrency ?? 4,
      pollIntervalMs: 25,
    },
  );
}
