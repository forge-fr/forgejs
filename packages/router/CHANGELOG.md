# Changelog — @forge-fr/router

## 1.1.0

### Minor Changes

- Production Ecosystem Expansion (`v1.1.0`) across all 25 `@forge-fr/*` packages:
  
  - **End-to-End Type-Safe RPC Client (`@forge-fr/client`):** Zero-codegen route contracts (`defineContract`, `defineRoute`), server registration (`mountContract`), and typed Fetch client (`createForgeClient`) with retries, timeouts, and interceptors.
  - **Multi-Engine Database & Edge-Native Storage/Cache (`@forge-fr/database`, `@forge-fr/cache`, `@forge-fr/storage`):** Added LibSQL/Turso, Cloudflare D1, MySQL/PlanetScale, and Neon HTTP SQL drivers, Cloudflare KV & Upstash Redis REST cache adapters, and Cloudflare R2 storage adapter.
  - **Horizontal Realtime Scaling (`@forge-fr/http/realtime`):** Added `RealtimeRoomHub`, distributed presence with TTL heartbeats, Redis Pub/Sub & BroadcastChannel backplanes, and backpressure guards.
  - **Production Ecosystem Plugins (`@forge-fr/webhooks`, `@forge-fr/mail`, `@forge-fr/ai`):** Added zero-dependency Web Crypto HMAC-SHA256 webhook verification & signed delivery, Fetch-native transactional mailer (Resend, Postmark, SendGrid, Console, Memory), and Edge-native AI SSE streaming, tool-calling, and structured JSON generation (OpenAI, Anthropic, Gemini, Mock).
  - **Node/Express Bridge, Core Hardening & OSS Automation:** Added `toNodeHandler` / `createNodeMiddleware`, Node multipart streaming (`parseNodeMultipart` / `readNodeMultipartStream`), `kernel.prepare()`, `interface`-compatible `EventMap`, numeric IDs in `@forge-fr/authorization`, deploy-ready starter templates (`examples/`), and automated PR security/boundary review (`npm run pr:review`).

## [1.0.0] - 2026-11-27

### Added & Changed
- Synchronized `@forge-fr/router` to `1.0.0` General Availability.

## [0.1.0] — Milestone 2.1 (2026-11-25)

### Added
- Standalone radix-tree HTTP router (`createRouter`) with zero runtime dependencies and zero Node/Bun-specific imports.
- Support for `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS`, `HEAD`, `all()`, and configurable `autoHead` fallback.
- Static, constrained parameter (`:id{\d+}` / predicate constraints), dynamic parameter (`:id`), and wildcard tail (`*path`) matching with backtracking and deterministic precedence.
- Nested route groups (`group()`) composing prefixes, route-level middleware chains, and route metadata.
- Discriminated `match()` results (`found`, `method_not_allowed` with RFC `allowHeader`, `not_found`) and `routes()` introspection.
- Security protections: null-prototype `params`, forbidden `__proto__`/`constructor`/`prototype` param names, safe percent-decoding, and duplicate route rejection (`RouterError`).
