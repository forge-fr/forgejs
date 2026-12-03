# @forge-fr/mail

> Edge-native transactional mailer with Resend, Postmark, SendGrid, Mailgun, Memory, Console, and Failover transports, CRLF header injection guards, and type-safe HTML/text templates.

- **Version**: v1.0.0
- **Layer**: Infrastructure
- **Category**: infrastructure
- **Tarball**: 11.8 kB (24 files)
- **Internal deps**: @forge-fr/core
- **Runtime deps**: zero runtime dependencies
- **Peer deps**: none
- **HTML URL**: https://github.com/forge-fr/forgejs/api/mail
- **Markdown URL**: https://github.com/forge-fr/forgejs/api/mail.md

## Installation

```bash
# Add once to .npmrc: @forge-fr:registry=https://npm.pkg.github.com
npm install @forge-fr/mail
```

## Plugin Metadata

- **Factory**: `createMailPlugin`
- **Tokens**: `MailTokens`
- **Health probe**: `N/A`
- **Capabilities**: `di:register`

## Runtime & Error Semantics

- **Runtime**: Zero third-party runtime dependencies and zero node:* or Bun globals. All production transports (Resend, Postmark, SendGrid, Mailgun) use standard Web Fetch and run identically on Node.js, Bun, and Cloudflare Workers.
- **Errors**: Throws MailValidationError (400) on invalid addresses or CRLF/NUL header injection attempts, and MailTransportError (502) when upstream HTTP mail APIs reject delivery.

## Usage Example

```ts
import { createMailer, createResendMailTransport, defineMailTemplate, renderTransactionalLayout } from '@forge-fr/mail';

const mailer = createMailer({
  transport: createResendMailTransport({ apiKey: process.env.RESEND_API_KEY! }),
  defaultFrom: 'ForgeJS <noreply@forgejs.dev>',
});

const welcome = defineMailTemplate<{ name: string }>({
  name: 'welcome',
  subject: ({ name }) => `Welcome to ForgeJS, ${name}!`,
  html: ({ name }, { escapeHtml }) =>
    renderTransactionalLayout({ brandName: 'ForgeJS', heading: `Hi ${name}`, bodyHtml: `<p>Welcome, ${escapeHtml(name)}!</p>` }),
});

await mailer.sendTemplate({ to: 'dev@example.com', template: welcome, props: { name: 'Ada' } });
```

## Public Exports

### Mailer, Templates & DI Plugin

- **Values**: `createMailer`, `normalizeMailAddress`, `defineMailTemplate`, `renderTransactionalLayout`, `escapeHtml`, `sanitizeMailUrl`, `htmlToPlainText`, `createMailPlugin`, `MailTokens`, `MailValidationError`, `MailTransportError`
- **Types**: `MailErrorCode`, `MailAddressObject`, `MailAddressInput`, `MailAttachment`, `MailMessage`, `NormalizedMailAttachment`, `NormalizedMailMessage`, `MailSendResult`, `MailTransport`, `RenderedMailContent`, `MailTemplate`, `DefineMailTemplateOptions`, `MailTemplateHelpers`, `TransactionalLayoutOptions`, `MailerOptions`, `SendTemplateMessageOptions`, `Mailer`, `MailPluginConfig`, `MailPluginOptions`

### Edge-Native Provider Transports

- **Values**: `createMemoryMailTransport`, `createConsoleMailTransport`, `createResendMailTransport`, `createPostmarkMailTransport`, `createSendGridMailTransport`, `createMailgunMailTransport`, `createFallbackMailTransport`, `formatMailAddress`
- **Types**: `MemoryMailRecord`, `MemoryMailTransport`, `ConsoleMailTransportOptions`, `ResendMailTransportOptions`, `PostmarkMailTransportOptions`, `SendGridMailTransportOptions`, `MailgunMailTransportOptions`, `FallbackMailTransportOptions`
