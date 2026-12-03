# @forge-fr/webhooks

> Edge-safe inbound webhook verification (Standard Webhooks, Stripe, GitHub, HMAC), replay/idempotency guards, and SSRF-protected outbound webhook delivery with retry backoff.

- **Version**: v1.1.0
- **Layer**: Infrastructure
- **Category**: infrastructure
- **Tarball**: 12.4 kB (28 files)
- **Internal deps**: @forge-fr/core, @forge-fr/http
- **Runtime deps**: zero runtime dependencies
- **Peer deps**: none
- **HTML URL**: https://github.com/forge-fr/forgejs/api/webhooks
- **Markdown URL**: https://github.com/forge-fr/forgejs/api/webhooks.md

## Installation

```bash
# Add once to .npmrc: @forge-fr:registry=https://npm.pkg.github.com
npm install @forge-fr/webhooks
```

## Plugin Metadata

- **Factory**: `createWebhooksPlugin`
- **Tokens**: `WebhookTokens`
- **Health probe**: `N/A`
- **Capabilities**: `di:register`

## Runtime & Error Semantics

- **Runtime**: Zero third-party runtime dependencies and zero node:* or Bun globals. Uses Web Crypto (crypto.subtle) HMAC-SHA256 and Fetch across Node.js >=22.18.0, Bun >=1.4.0, and WinterCG Edge.
- **Errors**: Throws WebhookVerificationError (400/401) on missing headers, invalid signatures, or expired timestamps, WebhookReplayError (409) when onDuplicate="error", and WebhookDeliveryError (403/502) on SSRF-blocked or failed outbound targets.

## Usage Example

```ts
import { createHttpApp } from '@forge-fr/http';
import { createWebhookHandler, createMemoryWebhookIdempotencyStore } from '@forge-fr/webhooks';

const app = createHttpApp();
const billingWebhook = createWebhookHandler({
  verifier: { provider: 'standard', secret: process.env.WEBHOOK_SECRET! },
  idempotencyStore: createMemoryWebhookIdempotencyStore(),
}).on('invoice.paid', async (event) => {
  console.log('Verified invoice event:', event.id, event.payload);
});

app.post('/webhooks/billing', billingWebhook.toRouteHandler());
```

## Public Exports

### Inbound Verification & Signing

- **Values**: `DEFAULT_WEBHOOK_TOLERANCE_SECONDS`, `computeHmacSha256`, `constantTimeEqualBytes`, `signWebhookPayload`, `signStandardWebhook`, `verifyStandardWebhook`, `verifyStripeWebhook`, `verifyGitHubWebhook`, `verifyGenericHmacWebhook`, `bytesToHex`, `hexToBytes`, `bytesToBase64`, `base64ToBytes`
- **Types**: `WebhookProviderPreset`, `WebhookDigestEncoding`, `WebhookSigningSecretInput`, `VerifyStandardWebhookOptions`, `VerifyStripeWebhookOptions`, `VerifyGitHubWebhookOptions`, `VerifyGenericHmacOptions`, `VerifiedWebhookSignature`, `SignStandardWebhookOptions`, `SignedStandardWebhookHeaders`

### HTTP Handler, Idempotency, Outbound Dispatcher & Plugin

- **Values**: `DEFAULT_WEBHOOK_IDEMPOTENCY_TTL_MS`, `DEFAULT_WEBHOOK_MAX_BODY_BYTES`, `WEBHOOK_EVENT_KEY`, `createMemoryWebhookIdempotencyStore`, `createWebhookVerificationMiddleware`, `createWebhookHandler`, `safeParseWebhookJson`, `createWebhookDispatcher`, `createWebhooksPlugin`, `WebhookTokens`, `WebhookVerificationError`, `WebhookReplayError`, `WebhookDeliveryError`
- **Types**: `WebhookErrorCode`, `WebhookIdempotencyStore`, `MemoryWebhookIdempotencyStore`, `MemoryWebhookIdempotencyStoreOptions`, `WebhookVerifierConfig`, `VerifiedWebhookEvent`, `WebhookVerifyMiddlewareOptions`, `WebhookEventListener`, `WebhookRouterBuilder`, `WebhookDispatchTarget`, `WebhookDispatchInput`, `WebhookDeliveryAttempt`, `WebhookDeliveryReceipt`, `WebhookDeadLetterRecord`, `WebhookDispatcherOptions`, `WebhookDispatcher`, `WebhooksPluginConfig`, `WebhooksPluginOptions`
