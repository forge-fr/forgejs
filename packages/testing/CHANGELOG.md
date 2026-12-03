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
  - @forge-fr/http@1.1.0

## 0.1.0 — 2026-11-25

- Phase 3 — Milestone 3.2:
  - Added `createPluginTestHarness()` for isolated plugin testing with dependency wiring, Standard Schema config validation, strict `resolveExport()` verification, and `health()` checks.
- Phase 2 — Milestone 2.3:
  - Added shared 8-case `runHttpAdapterContractSuite()` for dual-runtime HTTP adapter verification.
- Initial release of `@forge-fr/testing` (Milestone 2.2):
  - `MemoryAdapter` conforming to `HttpRuntimeAdapter`.
  - `createTestClient()` ergonomic in-process HTTP test client.
  - `overrideProvider()` DI provider override helper.

## [1.0.0] - 2026-11-27

### Added & Changed
- Added `createTestKernel()` and `createTestApp()` with typed DI token overrides, `overrideValue()`, `Symbol.asyncDispose`, and `TestClient` multipart, SSE (`getSse()`), and cookie-jar (`withCookies()`) helpers.

