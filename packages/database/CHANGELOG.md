# Changelog — @forge-fr/database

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

## [1.0.0] - 2026-11-27

### Added & Changed
- Added `UnitOfWork<TTx>` (`createUnitOfWork`, `uow.run()`), `TransactionContext<TTx>` (`.afterCommit()`, `.afterRollback()`), `defineRepository()`, and lazy dynamic `postgres` driver loading for Edge bundle portability.

## [0.1.0] — Phase 4 Milestone 4.1 (2026-11-25)

- Initial release of `@forge-fr/database`:
  - Normalized database error taxonomy (`DatabaseError`, `DatabaseConnectionError`, `DatabaseUniqueViolationError`, `DatabaseForeignKeyViolationError`, `DatabaseNotNullViolationError`, `DatabaseCheckViolationError`, `DatabaseSerializationError`, `DatabaseTimeoutError`) with PostgreSQL SQLSTATE + network error mapping (`normalizeDatabaseError`) and credential redaction (`redactDatabaseUrl`).
  - Core `DatabaseAdapter<TClient, TTxClient>` contract, `runInTransaction()` helper, and `createMigrationCoordinator()` with deterministic ordering, checksum tracking, and hooks (`beforeMigrate`, `afterMigrate`, `beforeRollback`, `afterRollback`).
  - First-class ForgeJS plugin factories (`createDatabasePlugin`, `createPostgresPlugin`) with capability-scoped DI exports (`di:register`) and live `kernel.health` checks (`health:register`).
  - Native PostgreSQL (`postgres-js`) adapter (`createPostgresAdapter`) supporting `SecretValue` URLs, Standard Schema v1 config validation, strict isolation-level allowlist transactions, `ping()` health probes, and graceful pool drain on shutdown.
