---
"@forge-fr/core": minor
"@forge-fr/config": minor
"@forge-fr/router": minor
"@forge-fr/http": minor
"@forge-fr/testing": minor
"@forge-fr/node": minor
"@forge-fr/bun": minor
"@forge-fr/edge": minor
"@forge-fr/validation": minor
"@forge-fr/database": minor
"@forge-fr/drizzle": minor
"@forge-fr/prisma": minor
"@forge-fr/auth": minor
"@forge-fr/authorization": minor
"@forge-fr/security": minor
"@forge-fr/logger": minor
"@forge-fr/cache": minor
"@forge-fr/queue": minor
"@forge-fr/storage": minor
"@forge-fr/openapi": minor
"@forge-fr/client": minor
"@forge-fr/webhooks": minor
"@forge-fr/mail": minor
"@forge-fr/ai": minor
"@forge-fr/cli": minor
---

Production Ecosystem Expansion (`v1.1.0`) across all 25 `@forge-fr/*` packages:

- **End-to-End Type-Safe RPC Client (`@forge-fr/client`):** Zero-codegen route contracts (`defineContract`, `defineRoute`), server registration (`mountContract`), and typed Fetch client (`createForgeClient`) with retries, timeouts, and interceptors.
- **Multi-Engine Database & Edge-Native Storage/Cache (`@forge-fr/database`, `@forge-fr/cache`, `@forge-fr/storage`):** Added LibSQL/Turso, Cloudflare D1, MySQL/PlanetScale, and Neon HTTP SQL drivers, Cloudflare KV & Upstash Redis REST cache adapters, and Cloudflare R2 storage adapter.
- **Horizontal Realtime Scaling (`@forge-fr/http/realtime`):** Added `RealtimeRoomHub`, distributed presence with TTL heartbeats, Redis Pub/Sub & BroadcastChannel backplanes, and backpressure guards.
- **Production Ecosystem Plugins (`@forge-fr/webhooks`, `@forge-fr/mail`, `@forge-fr/ai`):** Added zero-dependency Web Crypto HMAC-SHA256 webhook verification & signed delivery, Fetch-native transactional mailer (Resend, Postmark, SendGrid, Console, Memory), and Edge-native AI SSE streaming, tool-calling, and structured JSON generation (OpenAI, Anthropic, Gemini, Mock).
- **Node/Express Bridge, Core Hardening & OSS Automation:** Added `toNodeHandler` / `createNodeMiddleware`, Node multipart streaming (`parseNodeMultipart` / `readNodeMultipartStream`), `kernel.prepare()`, `interface`-compatible `EventMap`, numeric IDs in `@forge-fr/authorization`, deploy-ready starter templates (`examples/`), and automated PR security/boundary review (`npm run pr:review`).
