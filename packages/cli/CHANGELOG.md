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

## 0.1.0 (2026-11-25)
- Initial release of `@forge-fr/cli`:
  - Cross-runtime CLI executable (`forge`) and programmatic `runCli()` runner for Node.js `v22+` and Bun `1.4+`.
  - Project scaffolding (`forge new`) with `minimal`, `api`, and `modular` TypeScript ESM starter templates.
  - Code generators (`forge generate module|controller|service`) with strict identifier & confined path validation.
  - Plugin registration (`forge plugin add`) with official `@forge-fr/*` catalog and safe `package.json` updates.
  - Cross-runtime lifecycle orchestration (`forge dev`, `forge build`, `forge start`, `forge test`) and diagnostics (`forge doctor`).

## [1.0.0] - 2026-11-27

### Added & Changed
- Added modular code generation (`forge generate resource|module|schema|repository|service|controller`) with singular/plural inflection, pre-flight collision detection, `--dry-run`, `--dir`, `--force`, and `forge.config.json` support.

