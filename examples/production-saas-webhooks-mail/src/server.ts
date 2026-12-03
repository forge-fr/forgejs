import {
  createConsoleMailTransport,
  createFallbackMailTransport,
  createPostmarkMailTransport,
  createResendMailTransport,
  type MailTransport,
} from '@forge-fr/mail';
import { attachProcessShutdown, createNodeAdapter } from '@forge-fr/node';
import { buildSaasBillingApp } from './app.js';

const transports: MailTransport[] = [];
if (process.env['RESEND_API_KEY']) {
  transports.push(createResendMailTransport({ apiKey: process.env['RESEND_API_KEY'] }));
}
if (process.env['POSTMARK_SERVER_TOKEN']) {
  transports.push(createPostmarkMailTransport({ serverToken: process.env['POSTMARK_SERVER_TOKEN'] }));
}
if (transports.length === 0) {
  transports.push(createConsoleMailTransport());
}

const mailTransport =
  transports.length > 1 ? createFallbackMailTransport({ transports }) : transports[0]!;

const webhookSecret = process.env['WEBHOOK_SIGNING_SECRET'] ?? 'dev-local-webhook-secret';
const { app, kernel } = await buildSaasBillingApp({
  webhookSecret,
  mailTransport,
  mailFrom: process.env['MAIL_FROM'] ?? 'billing@forgejs.dev',
});

const adapter = createNodeAdapter();
const address = await adapter.listen(app, {
  host: process.env['HOST'] ?? '0.0.0.0',
  port: Number(process.env['PORT'] ?? 3000),
});

console.log(`ForgeJS SaaS Billing API listening at http://${address.host}:${address.port}`);

attachProcessShutdown({
  async close() {
    await adapter.close();
    await kernel.dispose();
  },
});
