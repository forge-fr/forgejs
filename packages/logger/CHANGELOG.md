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

## 0.1.0 (2026-11-25)

- Initial release of `@forge-fr/logger`:
  - Pino-backed `ForgeLogger` (`createPinoLogger`, `createMemoryLogSink`) with automatic recursive secret/PII redaction, credential URL redaction, and CRLF log-injection protection.
  - Request correlation ID & structured HTTP access logging middleware (`createCorrelationIdMiddleware`, `getCorrelationId`, `createRequestLoggingMiddleware`, `getRequestLogger`).
  - OpenTelemetry (`@opentelemetry/api`) tracing & metrics integration (`getActiveTraceContext`, `createOtelInstrumentation`, `createOtelHttpMiddleware`).
  - Production-safe liveness & readiness health endpoints (`createLivenessHandler`, `createReadinessHandler`, `registerHealthRoutes`) wired to `@forge-fr/core` `HealthRegistry`.
  - ForgeJS DI plugin (`createObservabilityPlugin`, `ObservabilityTokens`) with graceful log flush on shutdown.

## [1.0.0] - 2026-11-27

### Added & Changed
- Added dot-path redaction in `sanitizeLogContext`, typed `CorrelationIdKey` & `RequestLoggerKey`, `onError` + `onResponse` route pattern parity in `attachObservabilityHooks()`, and zero-Pino `@forge-fr/logger/edge` subpath.

