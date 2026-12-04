# ForgeJS Documentation

Every `ts forge-example` code snippet in this documentation (**24 snippets across 10 files**) is type-checked (`tsc --noEmit`) and executed on both **Node.js (`v22.23.5`)** and **Bun (`1.4.4`)** (`48 / 48` verified runs) via `scripts/verify-docs-examples.mjs`.

- **Website & Interactive Playground:** [https://forgejs.web.id](https://forgejs.web.id)
- **Public Repository (`@forge-fr/*`):** [https://github.com/forge-fr/forgejs](https://github.com/forge-fr/forgejs)

## English Documentation (Primary)

1. [Quick Start](./quick-start.md) — Start with a simple HTTP API or a modular DI app, and test routes in memory with `createTestClient`, `createTestKernel`, and `createTestApp`.
2. [Architecture, DI, Modules & Plugins](./architecture.md) — Learn how `ApplicationKernel` (`prepare()` / `resolve()`), typed tokens, `@forge-fr/config`, private modules (`defineModule()` with `controllers` & `metadata`), `interface` `EventMap`, and permission-checked plugins (`definePlugin()`) work together.
3. [HTTP Engine, Validation, OpenAPI 3.1 & WebSockets](./http-and-validation.md) — Fast routing, `ContextKey<T>` typed state, Express/Vite bridge (`toNodeHandler()` / `createNodeMiddleware()`), `parseNodeMultipart()` / `readNodeMultipartStream()`, Zod/Valibot validation, auto-discovered OpenAPI 3.1 & Swagger UI, and `@forge-fr/http/realtime` (`RealtimeHub`).
4. [Database, ORM, Authentication & Authorization](./data-and-auth.md) — PostgreSQL, Drizzle, and Prisma with `UnitOfWork` (`.afterCommit()` / `.afterRollback()`), Argon2id & Edge Web Crypto password hashing, JWTs, sessions, RBAC/ABAC, ownership checks (`string | number` IDs & custom messages), and tenant isolation.
5. [Security & Observability](./security-and-observability.md) — `createSecurityMiddleware` composer, headers, CORS, CSRF, sliding-window & Redis/Postgres rate limiting, SSRF guards, dot-path redacted Pino & `@forge-fr/logger/edge` logging, OpenTelemetry, and health probes.
6. [Infrastructure Plugins, CLI & Edge Runtimes](./infrastructure-and-cli.md) — Caching (`@forge-fr/cache`), background job queues & cron scheduler / transactional outbox / durable event bridge (`@forge-fr/queue`), file storage (`@forge-fr/storage`), modular CRUD code generator (`@forge-fr/cli`), and `@forge-fr/edge` (Cloudflare Workers / Deno).

## Dokumentasi Bahasa Indonesia

1. [Panduan Memulai Cepat (Quick Start)](./id/quick-start.md)
2. [Arsitektur Inti, Optimasi Hot-Path, DI & Sistem Plugin](./id/architecture.md)
3. [Panduan Keamanan & OWASP ASVS 5.0.0](./id/security.md)

## Deploy-Ready Starter Templates (`examples/`)

- [Starter Templates Index](../examples/README.md) — Six complete runnable starters (`node-docker-api`, `cloudflare-workers-d1-drizzle`, `bun-postgres-queue-worker`, `realtime-chat-cluster`, `production-saas-webhooks-mail`, `ai-streaming-rpc-fullstack`) verified by `tests/examples/starters.test.ts`.

## Release & Verification Summary (`v1.0.0` + `[Unreleased]`)

- **Workspace & Ecosystem Scope:** All **25 `@forge-fr/*` packages** (`20/25` zero third-party runtime dependencies, **15 official plugins**) synchronized at `v1.0.0` for public npm (`registry.npmjs.org`) and GitHub Packages (`npm.pkg.github.com`), covering End-to-End Type-Safe RPC (`@forge-fr/client`), multi-engine Edge DB/KV/R2 drivers (`@forge-fr/database`, `@forge-fr/cache`, `@forge-fr/storage`), horizontal Realtime room/presence scaling (`@forge-fr/http/realtime`), and production plugins (`@forge-fr/webhooks`, `@forge-fr/mail`, `@forge-fr/ai`). See [`CHANGELOG.md`](../CHANGELOG.md) for details.
- **Node.js `v22.23.5` Benchmarks (vs. Elysia, Hono, Fastify, NestJS Fastify, Express):** `#1` in-process Static JSON (`306,148 ops/sec`, `2.18x` Elysia, `2.35x` Hono, `12.0x` Fastify, `16.6x` NestJS, `44.7x` Express), `#1` in-process 5-Middleware Chain (`247,782 ops/sec`), `#1` in-process Zod Validated POST (`49,161 ops/sec`), `#1` live HTTP 5-Middleware Chain (`4,625.94 req/s`), `3,837.23 req/s` live HTTP Static JSON, and `191.45 ms` isolated cold start (faster than Express, Elysia, Fastify, and NestJS).
- **Bun `1.4.4` Benchmarks (vs. Elysia, Hono, Fastify, NestJS Fastify, Express):** `#1` live HTTP Param + Query (`6,534.87 req/s`), `759,025 ops/sec` in-process Static JSON (`1.60x` Hono, `22.0x` Fastify), `417,336 ops/sec` in-process 5-Middleware (`2.14x` Hono), `72.70 ms` isolated cold start (`1.82x` faster than Elysia, `3.55x` faster than Fastify), lowest Bun loaded RSS (`194.64 MB`), and ahead of Fastify, NestJS, and Express across all 4 live HTTP scenarios (`5,947.27 req/s` static JSON, `6,534.87 req/s` param+query, `6,228.92 req/s` 5-middleware, `5,550.66 req/s` Zod POST — ahead of Elysia with lowest `11.23 ms` p99).
- [Full Reproducible Benchmark Results (Node 22 & Bun 1.4)](../benchmarks/RESULTS.md)
- [Verification Matrix & Test Results (`465 passed / 4 skipped` across `89` Vitest files, `75/75` boundary checks, `25/25` workspace builds, `24/24` doc snippets / `48/48` Node & Bun runs)](../TEST_RESULTS.md)
