# @forge-fr/webhooks

Zero-external-dependency, Web Crypto (`crypto.subtle`) inbound & outbound webhooks engine for ForgeJS across Node.js, Bun, and WinterCG Edge runtimes.

## Features

- **Inbound Signature Verification**: Constant-time HMAC-SHA256 verification with secret rotation and replay window protection for Standard Webhooks (`webhook-id` / `webhook-timestamp` / `webhook-signature`), Stripe (`Stripe-Signature`), GitHub (`X-Hub-Signature-256`), and generic HMAC providers.
- **Raw-Body HTTP Handler & Middleware**: Reads bounded raw request bytes before JSON parsing, strips prototype pollution keys, enforces idempotency via pluggable `WebhookIdempotencyStore`, and routes verified events by type.
- **SSRF-Protected Outbound Dispatcher**: Signs outgoing payloads with Standard Webhooks or custom HMAC headers, blocks private/loopback targets by default, and retries transient `5xx`/`429` failures with exponential backoff + jitter and dead-letter callbacks.
- **ForgeJS DI Plugin**: `createWebhooksPlugin()` registers the outbound dispatcher and idempotency store into `ForgeApplication`.
