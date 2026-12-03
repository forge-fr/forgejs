import { createKernel } from '@forge-fr/core';
import { createHttpApp, type ForgeHttpApp } from '@forge-fr/http';
import {
  MailTokens,
  createMailPlugin,
  createMemoryMailTransport,
  type MailTransport,
} from '@forge-fr/mail';
import { createSecurityHeadersMiddleware } from '@forge-fr/security';
import {
  WebhookTokens,
  createMemoryWebhookIdempotencyStore,
  createWebhookHandler,
  createWebhooksPlugin,
  type WebhookIdempotencyStore,
} from '@forge-fr/webhooks';
import { invoicePaidTemplate } from './templates.js';

export interface BillingAppOptions {
  readonly webhookSecret: string;
  readonly mailTransport?: MailTransport;
  readonly idempotencyStore?: WebhookIdempotencyStore;
  readonly mailFrom?: string;
}

export interface InvoicePaidEvent {
  readonly type: 'invoice.paid';
  readonly invoiceId: string;
  readonly customerEmail: string;
  readonly customerName: string;
  readonly amountFormatted: string;
  readonly receiptUrl: string;
}

export async function buildSaasBillingApp(options: BillingAppOptions) {
  const mailTransport = options.mailTransport ?? createMemoryMailTransport();
  const idempotencyStore = options.idempotencyStore ?? createMemoryWebhookIdempotencyStore();

  const kernel = createKernel({
    plugins: [
      createWebhooksPlugin({ idempotencyStore }),
      createMailPlugin({
        transport: mailTransport,
        defaultFrom: options.mailFrom ?? 'ForgeJS Billing <billing@forgejs.dev>',
      }),
    ],
  });
  await kernel.start();

  const mailer = kernel.container.resolve(MailTokens.mailer);
  const store = kernel.container.resolve(WebhookTokens.idempotencyStore);

  const app: ForgeHttpApp = createHttpApp();
  app.use(createSecurityHeadersMiddleware());

  app.get('/healthz', (ctx) => ctx.json({ status: 'ok', service: 'saas-billing' }));

  const billingWebhook = createWebhookHandler<{ 'invoice.paid': InvoicePaidEvent }>({
    verifier: { provider: 'standard', secret: options.webhookSecret },
    idempotencyStore: store,
  }).on('invoice.paid', async (event) => {
    const data = event.payload;
    await mailer.sendTemplate({
      to: data.customerEmail,
      template: invoicePaidTemplate,
      props: {
        customerName: data.customerName,
        invoiceId: data.invoiceId,
        amountFormatted: data.amountFormatted,
        receiptUrl: data.receiptUrl,
      },
      idempotencyKey: `invoice-${data.invoiceId}`,
    });
  });

  app.post('/webhooks/billing', billingWebhook.toRouteHandler());

  return { app, kernel, mailer };
}
