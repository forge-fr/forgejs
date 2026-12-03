# @forge-fr/mail

Zero-external-dependency, Edge-native transactional mailer & template engine for ForgeJS across Node.js, Bun, and Cloudflare Workers / WinterCG Edge runtimes.

## Features

- **Edge-Native HTTP Transports**: Built-in adapters for Resend, Postmark, SendGrid, Mailgun, Memory (testing), Console (local dev), and multi-provider Failover (`createFallbackMailTransport`).
- **Security Hardened**: Strict email format validation, CRLF header injection rejection on subject, addresses, and custom headers, plus HTML escaping and URL sanitization helpers.
- **Dual-Part Templates**: `defineMailTemplate()` and `renderTransactionalLayout()` render escaped HTML alongside automatic plain-text fallbacks.
- **ForgeJS DI Plugin**: `createMailPlugin()` registers `MailTokens.mailer` and `MailTokens.transport` into `ForgeApplication`.
