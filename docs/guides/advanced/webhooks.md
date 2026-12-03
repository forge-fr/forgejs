# Webhooks & Signing

> Verify Stripe, GitHub, and Standard Webhooks signatures with replay protection, idempotency stores, and SSRF-safe outbound retries.

- **Section**: Advanced Features
- **Packages**: @forge-fr/webhooks, @forge-fr/http
- **Version**: v1.0.0
- **Updated**: 2026-12-03
- **HTML URL**: https://github.com/forge-fr/forgejs/docs/advanced/webhooks
- **Markdown URL**: https://github.com/forge-fr/forgejs/docs/advanced/webhooks.md
- **Source**: https://github.com/forge-fr/forgejs/blob/main/packages/webhooks/src/index.ts

## Verify inbound webhooks with constant-time HMAC & idempotency

@forge-fr/webhooks is a zero-dependency Web Crypto package supporting Stripe (Stripe-Signature), GitHub (X-Hub-Signature-256), Standard Webhooks v1 (Svix/Clerk/Resend), and custom HMAC schemes — with constant-time signature checks, timestamp tolerance windows, and pluggable idempotency deduplication.

**File: `src/webhooks/billing.ts`**

```ts
import { createKernel } from '@forge-fr/core';
import { createHttpApp } from '@forge-fr/http';
import {
  WebhookTokens,
  createMemoryWebhookIdempotencyStore,
  createWebhookHandler,
  createWebhooksPlugin,
} from '@forge-fr/webhooks';

interface InvoicePaidEvent {
  readonly type: 'invoice.paid';
  readonly invoiceId: string;
  readonly customerEmail: string;
}

const kernel = createKernel({
  plugins: [
    createWebhooksPlugin({
      idempotencyStore: createMemoryWebhookIdempotencyStore(),
    }),
  ],
});
await kernel.start();

const store = kernel.container.resolve(WebhookTokens.idempotencyStore);
const app = createHttpApp();

const billingWebhook = createWebhookHandler<{ 'invoice.paid': InvoicePaidEvent }>({
  // Switch provider to 'stripe' | 'github' | 'standard' | 'hmac'
  verifier: { provider: 'standard', secret: process.env.WEBHOOK_SECRET ?? '' },
  idempotencyStore: store,
}).on('invoice.paid', async (event) => {
  console.info('Mark invoice paid:', event.payload.invoiceId);
});

app.post('/webhooks/billing', billingWebhook.toRouteHandler());
```

- [Example: Production SaaS Billing (Webhooks + Mail)](https://github.com/forge-fr/forgejs/tree/main/examples/production-saas-webhooks-mail) — End-to-end starter verifying Standard Webhooks with idempotency and sending receipt emails via @forge-fr/mail.
- [API Reference: @forge-fr/webhooks](/api/webhooks) — Full export catalog including Stripe/GitHub/Standard verifiers and dispatcher options.

## Sign and deliver outbound webhooks with exponential backoff

Use createWebhookDispatcher() to send signed Standard Webhooks or HMAC payloads to customer endpoints. Private/loopback IP ranges and non-HTTPS URLs are blocked by default to prevent SSRF attacks, and exhausted retries route straight to your onDeadLetter hook.

**File: `src/webhooks/dispatcher.ts`**

```ts
import { createWebhookDispatcher } from '@forge-fr/webhooks';

const dispatcher = createWebhookDispatcher({
  maxAttempts: 4,
  initialDelayMs: 500,
  timeoutMs: 10_000,
  onDeadLetter: async (record) => {
    console.error('Webhook moved to DLQ:', record.id, record.url, record.lastError);
  },
});

const receipt = await dispatcher.send(
  {
    url: 'https://hooks.customer.example/forge',
    secret: process.env.CUSTOMER_WEBHOOK_SECRET ?? '',
    signingFormat: 'standard',
  },
  {
    event: 'invoice.paid',
    data: { invoiceId: 'inv_204', amountCents: 4900 },
  },
);
```
