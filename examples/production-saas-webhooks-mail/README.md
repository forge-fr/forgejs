# ForgeJS Production SaaS Billing Starter (Webhooks + Failover Mailer)

End-to-end billing backend combining `@forge-fr/webhooks` (constant-time Standard Webhooks raw-body verification + replay idempotency) and `@forge-fr/mail` (Resend -> Postmark automatic failover + auto-escaped HTML/text templates).

## Quick Start

```bash
cp .env.example .env
npm install
npm run dev
```
