# Transactional Mail

> Send XSS-safe transactional emails via Resend, Postmark, SendGrid, or Mailgun with automatic provider failover using @forge-fr/mail.

- **Section**: Advanced Features
- **Packages**: @forge-fr/mail, @forge-fr/core
- **Version**: v1.0.0
- **Updated**: 2026-12-03
- **HTML URL**: https://github.com/forge-fr/forgejs/docs/advanced/mail
- **Markdown URL**: https://github.com/forge-fr/forgejs/docs/advanced/mail.md
- **Source**: https://github.com/forge-fr/forgejs/blob/main/packages/mail/src/index.ts

## Typed HTML templates & multi-provider failover

@forge-fr/mail runs on pure Web Fetch across Node.js, Bun, and Edge workers with zero provider SDK bloat. Build typed templates with defineMailTemplate() and renderTransactionalLayout() (with built-in escapeHtml and safeUrl XSS/CRLF guards), and chain providers with createFallbackMailTransport().

**Template (`src/mail/templates.ts`)**

```ts
import { defineMailTemplate, renderTransactionalLayout } from '@forge-fr/mail';

export interface InvoiceReceiptProps {
  readonly customerName: string;
  readonly invoiceId: string;
  readonly amountFormatted: string;
  readonly receiptUrl: string;
}

export const invoicePaidTemplate = defineMailTemplate<InvoiceReceiptProps>({
  name: 'invoice-paid',
  subject: ({ invoiceId }) => `Payment receipt for invoice ${invoiceId}`,
  html: ({ customerName, invoiceId, amountFormatted, receiptUrl }, { escapeHtml, safeUrl }) =>
    renderTransactionalLayout({
      brandName: 'ForgeJS Billing',
      heading: `Thanks for your payment, ${customerName}`,
      previewText: `Invoice ${invoiceId} (${amountFormatted}) is paid.`,
      bodyHtml: `<p>Received <strong>${escapeHtml(amountFormatted)}</strong> for invoice <code>${escapeHtml(invoiceId)}</code>.</p>`,
      cta: { label: 'View Receipt', url: safeUrl(receiptUrl) },
      footerText: 'Sent via @forge-fr/mail.',
    }),
});
```

**Plugin + Failover (`src/mail/plugin.ts`)**

```ts
import { createKernel } from '@forge-fr/core';
import {
  MailTokens,
  createFallbackMailTransport,
  createMailPlugin,
  createPostmarkMailTransport,
  createResendMailTransport,
} from '@forge-fr/mail';
import { invoicePaidTemplate } from './templates.js';

const transport = createFallbackMailTransport({
  transports: [
    createResendMailTransport({ apiKey: process.env.RESEND_API_KEY ?? '' }),
    createPostmarkMailTransport({ serverToken: process.env.POSTMARK_SERVER_TOKEN ?? '' }),
  ],
  onFailover: (_err, failed, next) => {
    console.warn(`Mail transport ${failed} failed; failing over to ${next}`);
  },
});

const kernel = createKernel({
  plugins: [
    createMailPlugin({
      transport,
      defaultFrom: 'ForgeJS Billing <billing@forgejs.dev>',
    }),
  ],
});
await kernel.start();

const mailer = kernel.container.resolve(MailTokens.mailer);
await mailer.sendTemplate({
  to: 'ada@example.com',
  template: invoicePaidTemplate,
  props: {
    customerName: 'Ada Lovelace',
    invoiceId: 'inv_204',
    amountFormatted: '$49.00',
    receiptUrl: 'https://billing.example.com/receipts/inv_204',
  },
  idempotencyKey: 'invoice-inv_204',
});
```

- [Example: Production SaaS Webhooks + Mail](https://github.com/forge-fr/forgejs/tree/main/examples/production-saas-webhooks-mail) — SaaS billing starter wiring createMailPlugin(), defineMailTemplate(), and Resend/Postmark failover.
- [Example: Bun + PostgreSQL + Queue Worker](https://github.com/forge-fr/forgejs/tree/main/examples/bun-postgres-queue-worker) — Async welcome email delivery offloaded to a PostgreSQL background queue worker.

## Built-in mail transports

| Transport Factory | Provider / Use Case |
| --- | --- |
| createResendMailTransport({ apiKey }) | Resend REST API with native idempotency-key support |
| createPostmarkMailTransport({ serverToken }) | Postmark transactional outbound & message streams |
| createSendGridMailTransport({ apiKey }) | Twilio SendGrid v3 Mail Send API |
| createMailgunMailTransport({ apiKey, domain, region }) | Mailgun US/EU multipart API with attachments |
| createFallbackMailTransport({ transports }) | Automatic multi-provider failover chain |
| createMemoryMailTransport() / createConsoleMailTransport() | Deterministic test assertions & local development |
