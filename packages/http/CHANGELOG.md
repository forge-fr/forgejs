# Changelog

## 1.1.0

### Minor Changes

- Production Ecosystem Expansion (`v1.1.0`) across all 25 `@forge-fr/*` packages:
  
  - **End-to-End Type-Safe RPC Client (`@forge-fr/client`):** Zero-codegen route contracts (`defineContract`, `defineRoute`), server registration (`mountContract`), and typed Fetch client (`createForgeClient`) with retries, timeouts, and interceptors.
  - **Multi-Engine Database & Edge-Native Storage/Cache (`@forge-fr/database`, `@forge-fr/cache`, `@forge-fr/storage`):** Added LibSQL/Turso, Cloudflare D1, MySQL/PlanetScale, and Neon HTTP SQL drivers, Cloudflare KV & Upstash Redis REST cache adapters, and Cloudflare R2 storage adapter.
  - **Horizontal Realtime Scaling (`@forge-fr/http/realtime`):** Added `RealtimeRoomHub`, distributed presence with TTL heartbeats, Redis Pub/Sub & BroadcastChannel backplanes, and backpressure guards.
  - **Production Ecosystem Plugins (`@forge-fr/webhooks`, `@forge-fr/mail`, `@forge-fr/ai`):** Added zero-dependency Web Crypto HMAC-SHA256 webhook verification & signed delivery, Fetch-native transactional mailer (Resend, Postmark, SendGrid, Console, Memory), and Edge-native AI SSE streaming, tool-calling, and structured JSON generation (OpenAI, Anthropic, Gemini, Mock).
  - **Node/Express Bridge, Core Hardening & OSS Automation:** Added `toNodeHandler` / `createNodeMiddleware`, Node multipart streaming (`parseNodeMultipart` / `readNodeMultipartStream`), `kernel.prepare()`, `interface`-compatible `EventMap`, numeric IDs in `@forge-fr/authorization`, deploy-ready starter templates (`examples/`), and automated PR security/boundary review (`npm run pr:review`).

### Patch Changes

- Updated dependencies
  - @forge-fr/core@1.1.0
  - @forge-fr/router@1.1.0

## 0.1.0 — 2026-11-25

- Initial release of `@forge-fr/http` (Milestone 2.2):
  - `createHttpApp()` integrating `@forge-fr/core` ApplicationKernel and `@forge-fr/router`.
  - `HttpRuntimeAdapter` contract (`ListenOptions`, `ServerAddress`, `RuntimeRequestMeta`, `FetchHandler`).
  - `ForgeContext` with lazy request-scoped DI, CRLF header validation, post-commit response guard, and response helpers (`json`, `text`, `html`, `bytes`, `empty`, `redirect`, `stream`, `sse`).
  - Deterministic middleware engine (`global → module → group → route`) with double-`next()` detection (`NEXT_ALREADY_CALLED`).
  - Bounded streaming body/JSON/URL-encoded/multipart parsers, RFC 9110 `Accept` negotiation, and SSE streaming.

## [1.0.0] - 2026-11-27

### Added & Changed
- Added symbol-backed `createContextKey<T>()` (`ctx.set/get/has/require`), streaming `ctx.body.multipartStream()`, magic-byte MIME checks, `ctx.formData()`, `ctx.binary()`, RFC 6266 `ctx.download()`, and the `@forge-fr/http/realtime` (`createRealtimeHub`, `createMemoryPubSubAdapter`, SSE `extractLastEventId`) subpath.

