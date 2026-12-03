import { createKernel } from '@forge-fr/core';
import { createHttpApp } from '@forge-fr/http';
import { describe, expect, it } from 'vitest';
import {
  WebhookDeliveryError,
  WebhookTokens,
  WebhookVerificationError,
  bytesToBase64,
  createMemoryWebhookIdempotencyStore,
  createWebhookDispatcher,
  createWebhookHandler,
  createWebhooksPlugin,
  signStandardWebhook,
  signWebhookPayload,
  verifyGenericHmacWebhook,
  verifyGitHubWebhook,
  verifyStandardWebhook,
  verifyStripeWebhook,
  type WebhookDeadLetterRecord,
} from '../src/index.js';

describe('@forge-fr/webhooks — Inbound Verification, Replay Protection & Outbound Dispatch', () => {
  it('signs and verifies Standard Webhooks (including whsec_ secrets, secret rotation, and timestamp expiry)', async () => {
    const rawSecretBytes = new Uint8Array(32).fill(7);
    const whsecSecret = `whsec_${bytesToBase64(rawSecretBytes)}`;
    const payload = JSON.stringify({ id: 'evt_1', type: 'invoice.paid', amount: 4200 });
    const nowSec = 1_750_000_000;

    const signed = await signStandardWebhook(payload, whsecSecret, {
      id: 'msg_test_001',
      timestampSeconds: nowSec,
    });

    // Supports rotated secrets array (matches index 1)
    const verified = await verifyStandardWebhook(payload, signed.headers, {
      secret: ['whsec_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', whsecSecret],
      now: () => (nowSec + 20) * 1000,
    });
    expect(verified.provider).toBe('standard');
    expect(verified.deliveryId).toBe('msg_test_001');
    expect(verified.matchedSecretIndex).toBe(1);

    // Rejects tampered payload
    await expect(
      verifyStandardWebhook(`${payload} `, signed.headers, {
        secret: whsecSecret,
        now: () => nowSec * 1000,
      }),
    ).rejects.toThrow(WebhookVerificationError);

    // Rejects expired timestamp outside 300s window
    await expect(
      verifyStandardWebhook(payload, signed.headers, {
        secret: whsecSecret,
        toleranceSeconds: 60,
        now: () => (nowSec + 120) * 1000,
      }),
    ).rejects.toMatchObject({ code: 'WEBHOOK_TIMESTAMP_EXPIRED', statusCode: 401 });
  });

  it('verifies Stripe, GitHub, and generic HMAC webhooks', async () => {
    const body = '{"id":"evt_stripe_1","type":"payment_intent.succeeded"}';
    const ts = 1_750_000_500;

    // Stripe
    const stripeSig = await signWebhookPayload(`${ts}.${body}`, 'whsec_stripe_secret', 'hex');
    const stripeResult = await verifyStripeWebhook(
      body,
      { 'Stripe-Signature': `t=${ts},v1=${stripeSig}` },
      { secret: 'whsec_stripe_secret', now: () => ts * 1000 },
    );
    expect(stripeResult.provider).toBe('stripe');
    expect(stripeResult.timestampSeconds).toBe(ts);

    // GitHub
    const ghSig = await signWebhookPayload(body, 'gh_secret', 'hex');
    const ghResult = await verifyGitHubWebhook(
      body,
      { 'X-Hub-Signature-256': `sha256=${ghSig}`, 'X-GitHub-Delivery': 'deliv-99' },
      { secret: 'gh_secret' },
    );
    expect(ghResult.provider).toBe('github');
    expect(ghResult.deliveryId).toBe('deliv-99');

    // Generic HMAC with base64 + timestamp
    const customSig = await signWebhookPayload(`${ts}.${body}`, 'custom_key', 'base64');
    const genericResult = await verifyGenericHmacWebhook(
      body,
      { 'x-sig': `hmac:${customSig}`, 'x-ts': String(ts) },
      {
        secret: 'custom_key',
        signatureHeader: 'x-sig',
        signaturePrefix: 'hmac:',
        encoding: 'base64',
        timestampHeader: 'x-ts',
        now: () => ts * 1000,
      },
    );
    expect(genericResult.provider).toBe('hmac');
  });

  it('verifies raw HTTP bodies in ForgeJS routes, deduplicates replays, and strips prototype keys', async () => {
    const secret = 'super-secret-signing-key';
    const nowSec = 1_750_001_000;
    const idempotencyStore = createMemoryWebhookIdempotencyStore({ now: () => nowSec * 1000 });
    const handled: Array<{ id: string | null; amount: number; hasProto: boolean }> = [];

    const webhook = createWebhookHandler<{ 'order.created': { amount: number } }>({
      verifier: { provider: 'standard', secret, now: () => nowSec * 1000 },
      idempotencyStore,
    }).on('order.created', (event) => {
      const payload = event.payload as Record<string, unknown>;
      handled.push({
        id: event.id,
        amount: Number(payload['amount']),
        hasProto: Object.prototype.hasOwnProperty.call(payload, '__proto__'),
      });
    });

    const app = createHttpApp();
    app.post('/webhooks/orders', webhook.toRouteHandler());

    // Raw JSON with arbitrary formatting & __proto__ injection attempt
    const rawBody = '{\n  "type": "order.created",\n  "amount": 9900,\n  "__proto__": {"polluted": true}\n}';
    const signed = await signStandardWebhook(rawBody, secret, {
      id: 'msg_order_42',
      timestampSeconds: nowSec,
    });

    const first = await app.fetch(
      new Request('http://localhost/webhooks/orders', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...signed.headers },
        body: rawBody,
      }),
    );
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ received: true, duplicate: false, id: 'msg_order_42' });
    expect(handled).toEqual([{ id: 'msg_order_42', amount: 9900, hasProto: false }]);

    // Replay returns 200 duplicate without invoking listener again
    const replay = await app.fetch(
      new Request('http://localhost/webhooks/orders', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...signed.headers },
        body: rawBody,
      }),
    );
    expect(replay.status).toBe(200);
    expect(await replay.json()).toMatchObject({ received: true, duplicate: true });
    expect(handled).toHaveLength(1);

    // Invalid signature rejected with 401
    const bad = await app.fetch(
      new Request('http://localhost/webhooks/orders', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...signed.headers,
          'webhook-signature': 'v1,AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
        },
        body: rawBody,
      }),
    );
    expect(bad.status).toBe(401);
  });

  it('dispatches signed outbound webhooks with SSRF guards, retry backoff, and dead-letter callbacks', async () => {
    const deadLetters: WebhookDeadLetterRecord[] = [];
    const seenRequests: Array<{ headers: Headers; body: string }> = [];
    let callCount = 0;

    const dispatcher = createWebhookDispatcher({
      maxAttempts: 3,
      initialDelayMs: 5,
      sleep: async () => {},
      onDeadLetter: (rec) => {
        deadLetters.push(rec);
      },
      fetch: async (_input, init) => {
        callCount++;
        const headers = new Headers(init?.headers);
        const body = String(init?.body ?? '');
        seenRequests.push({ headers, body });
        if (callCount < 3) {
          return new Response('Temporary failure', { status: 503 });
        }
        return new Response('ok', { status: 202 });
      },
    });

    // SSRF guard blocks loopback & non-HTTPS by default
    await expect(
      dispatcher.send(
        { url: 'http://127.0.0.1:8080/hook', secret: 's' },
        { event: 'user.created', data: { id: 'u1' } },
      ),
    ).rejects.toThrow(WebhookDeliveryError);

    await expect(
      dispatcher.send(
        { url: 'https://169.254.169.254/latest/meta-data', secret: 's' },
        { event: 'user.created', data: { id: 'u1' } },
      ),
    ).rejects.toMatchObject({ code: 'WEBHOOK_TARGET_BLOCKED' });

    // Succeeds on attempt 3 after two 503s and verifies with verifyStandardWebhook!
    const receipt = await dispatcher.send(
      { url: 'https://hooks.example.com/events', secret: 'outbound-secret' },
      { event: 'invoice.paid', data: { invoiceId: 'inv_7' }, id: 'msg_out_7' },
    );
    expect(receipt.delivered).toBe(true);
    expect(receipt.status).toBe(202);
    expect(receipt.attempts).toHaveLength(3);
    expect(deadLetters).toHaveLength(0);

    const lastReq = seenRequests[seenRequests.length - 1]!;
    const verified = await verifyStandardWebhook(lastReq.body, lastReq.headers, {
      secret: 'outbound-secret',
    });
    expect(verified.deliveryId).toBe('msg_out_7');

    // Exhausted retries trigger dead-letter callback
    const failingDispatcher = createWebhookDispatcher({
      maxAttempts: 2,
      initialDelayMs: 1,
      sleep: async () => {},
      onDeadLetter: (rec) => {
        deadLetters.push(rec);
      },
      fetch: async () => new Response('Server error', { status: 500 }),
    });
    const failedReceipt = await failingDispatcher.send(
      { url: 'https://hooks.example.com/fail', secret: 's' },
      { event: 'job.failed', data: {} },
    );
    expect(failedReceipt.delivered).toBe(false);
    expect(deadLetters).toHaveLength(1);
    expect(deadLetters[0]?.event).toBe('job.failed');
  });

  it('registers WebhookTokens via createWebhooksPlugin inside Forge Kernel', async () => {
    const kernel = createKernel({
      plugins: [createWebhooksPlugin()],
    });
    await kernel.start();

    const dispatcher = kernel.container.resolve(WebhookTokens.dispatcher);
    const store = kernel.container.resolve(WebhookTokens.idempotencyStore);
    expect(typeof dispatcher.send).toBe('function');
    expect(await store.claim('msg_1', 60_000)).toBe(true);
    expect(await store.claim('msg_1', 60_000)).toBe(false);

    await kernel.dispose();
  });
});
