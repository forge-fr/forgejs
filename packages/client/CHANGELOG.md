# Changelog

## 1.1.0

### Minor Changes

- Production Ecosystem Expansion (`v1.1.0`) across all 25 `@forge-fr/*` packages:
  
  - **End-to-End Type-Safe RPC Client (`@forge-fr/client`):** Zero-codegen route contracts (`defineContract`, `defineRoute`), server registration (`mountContract`), and typed Fetch client (`createForgeClient`) with retries, timeouts, and interceptors.
  - **Multi-Engine Database & Edge-Native Storage/Cache (`@forge-fr/database`, `@forge-fr/cache`, `@forge-fr/storage`):** Added LibSQL/Turso, Cloudflare D1, MySQL/PlanetScale, and Neon HTTP SQL drivers, Cloudflare KV & Upstash Redis REST cache adapters, and Cloudflare R2 storage adapter.
  - **Horizontal Realtime Scaling (`@forge-fr/http/realtime`):** Added `RealtimeRoomHub`, distributed presence with TTL heartbeats, Redis Pub/Sub & BroadcastChannel backplanes, and backpressure guards.
  - **Production Ecosystem Plugins (`@forge-fr/webhooks`, `@forge-fr/mail`, `@forge-fr/ai`):** Added zero-dependency Web Crypto HMAC-SHA256 webhook verification & signed delivery, Fetch-native transactional mailer (Resend, Postmark, SendGrid, Console, Memory), and Edge-native AI SSE streaming, tool-calling, and structured JSON generation (OpenAI, Anthropic, Gemini, Mock).
  - **Node/Express Bridge, Core Hardening & OSS Automation:** Added `toNodeHandler` / `createNodeMiddleware`, Node multipart streaming (`parseNodeMultipart` / `readNodeMultipartStream`), `kernel.prepare()`, `interface`-compatible `EventMap`, numeric IDs in `@forge-fr/authorization`, deploy-ready starter templates (`examples/`), and automated PR security/boundary review (`npm run pr:review`).

All notable changes to `@forge-fr/client` will be documented in this file.

## [1.0.0]

### Added
- Zero-dependency End-to-End Type-Safe RPC Client (`createClient<AppType>(baseUrl, options)`).
- Chained typed route builder (`createTypedApp(httpApp)`) capturing `params`, `query`, `headers`, `body`, and `response` types directly from `@forge-fr/http` handlers, `@forge-fr/validation` `validatedHandler()`, and `@forge-fr/openapi` `validatedOpenApiHandler()`.
- Shared declarative contract helpers (`defineContract()`, `defineRoute()`, `mountContract()`) for schema-first backend/frontend sharing.
- Hierarchical path Proxy (`client.api.users[':id'].$get(...)`, `.$post(...)`, `.$url(...)`) plus direct template-string `client.request(method, path, init)`.
- Typed `TypedClientResponse<T>` with `.json()`, `.unwrap()`, and structured `ForgeClientError` parsing ForgeJS error envelopes.
- Built-in timeout (`timeoutMs`), idempotent retries with backoff, dynamic/async headers, request/response/error interceptors, and direct in-memory `fetch: app.fetch` transport.
