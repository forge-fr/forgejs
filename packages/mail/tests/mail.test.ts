import { createKernel } from '@forge-fr/core';
import { describe, expect, it } from 'vitest';
import {
  MailTokens,
  MailValidationError,
  createFallbackMailTransport,
  createMailPlugin,
  createMailer,
  createMailgunMailTransport,
  createMemoryMailTransport,
  createPostmarkMailTransport,
  createResendMailTransport,
  createSendGridMailTransport,
  defineMailTemplate,
  renderTransactionalLayout,
} from '../src/index.js';

describe('@forge-fr/mail — Transactional Mailer, Templates & Edge Transports', () => {
  it('validates headers against CRLF injection, escapes templates, and generates plain-text fallbacks', async () => {
    const memory = createMemoryMailTransport();
    const mailer = createMailer({
      transport: memory,
      defaultFrom: 'ForgeJS <noreply@forgejs.dev>',
    });

    const welcomeTemplate = defineMailTemplate<{ name: string; verifyUrl: string }>({
      name: 'welcome',
      subject: ({ name }) => `Welcome to ForgeJS, ${name}!`,
      html: ({ name, verifyUrl }, { escapeHtml, safeUrl }) =>
        renderTransactionalLayout({
          brandName: 'ForgeJS',
          heading: `Hello ${name}`,
          bodyHtml: `<p>Thanks for joining, <strong>${escapeHtml(name)}</strong>.</p>`,
          cta: { label: 'Verify Account', url: safeUrl(verifyUrl) },
        }),
    });

    const res = await mailer.sendTemplate({
      to: 'dev@example.com',
      template: welcomeTemplate,
      props: { name: '<b>Budhi</b>', verifyUrl: 'https://forgejs.dev/verify?t=123' },
    });
    expect(res.provider).toBe('memory');
    expect(res.accepted).toEqual(['dev@example.com']);

    const sent = memory.findByRecipient('dev@example.com');
    expect(sent).toHaveLength(1);
    expect(sent[0]?.message.html).toContain('&lt;b&gt;Budhi&lt;/b&gt;');
    expect(sent[0]?.message.text).toContain('Verify Account (https://forgejs.dev/verify?t=123)');

    // Rejects CRLF header injection in subject & custom headers
    await expect(
      mailer.send({
        to: 'dev@example.com',
        subject: 'Hello\r\nBcc: attacker@evil.com',
        text: 'Body',
      }),
    ).rejects.toThrow(MailValidationError);

    await expect(
      mailer.send({
        to: 'dev@example.com',
        subject: 'Safe subject',
        text: 'Body',
        headers: { 'X-Custom': 'ok\nInjected: yes' },
      }),
    ).rejects.toThrow(MailValidationError);

    // Neutralizes javascript: CTA URLs inside templates
    const xssRendered = welcomeTemplate.render({
      name: 'Alice',
      verifyUrl: 'javascript:alert(1)',
    });
    expect(xssRendered.html).not.toContain('javascript:');
  });

  it('sends via Resend, Postmark, SendGrid, and Mailgun HTTP APIs cleanly', async () => {
    const calls: Array<{ url: string; headers: Headers }> = [];
    const mockFetch: typeof globalThis.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      calls.push({ url, headers: new Headers(init?.headers) });
      return new Response(JSON.stringify({ id: 'msg_123', MessageID: 'pm_123' }), {
        status: 200,
        headers: { 'content-type': 'application/json', 'x-message-id': 'sg_123' },
      });
    };

    const transports = [
      createResendMailTransport({ apiKey: 're_key', fetch: mockFetch }),
      createPostmarkMailTransport({ serverToken: 'pm_token', fetch: mockFetch }),
      createSendGridMailTransport({ apiKey: 'sg_key', fetch: mockFetch }),
      createMailgunMailTransport({ apiKey: 'mg_key', domain: 'mg.example.com', fetch: mockFetch }),
    ];

    for (const transport of transports) {
      const mailer = createMailer({ transport, defaultFrom: 'app@example.com' });
      const result = await mailer.send({
        to: 'user@example.com',
        subject: 'Receipt',
        html: '<p>Thank you</p>',
        idempotencyKey: 'idem-1',
        attachments: [{ filename: 'receipt.txt', content: 'Paid', contentType: 'text/plain' }],
      });
      expect(result.provider).toBe(transport.name);
    }

    expect(calls.map((c) => c.url)).toEqual([
      'https://api.resend.com/emails',
      'https://api.postmarkapp.com/email',
      'https://api.sendgrid.com/v3/mail/send',
      'https://api.mailgun.net/v3/mg.example.com/messages',
    ]);
    expect(calls[0]?.headers.get('idempotency-key')).toBe('idem-1');
  });

  it('automatically fails over to backup transport and integrates with ForgeApplication DI', async () => {
    const failovers: string[] = [];
    const primary = createResendMailTransport({
      apiKey: 're_bad',
      fetch: async () => new Response('Service Unavailable', { status: 503 }),
    });
    const backup = createMemoryMailTransport();
    const failoverTransport = createFallbackMailTransport({
      transports: [primary, backup],
      onFailover: (_err, failed, next) => failovers.push(`${failed}->${next}`),
    });

    const kernel = createKernel({
      plugins: [
        createMailPlugin({
          transport: failoverTransport,
          defaultFrom: 'ops@forgejs.dev',
        }),
      ],
    });
    await kernel.start();

    const mailer = kernel.container.resolve(MailTokens.mailer);
    const result = await mailer.send({
      to: 'customer@example.com',
      subject: 'Failover Test',
      text: 'Delivered by backup',
    });

    expect(result.provider).toBe('memory');
    expect(failovers).toEqual(['resend->memory']);
    expect(backup.getSent()).toHaveLength(1);

    await kernel.dispose();
  });
});
