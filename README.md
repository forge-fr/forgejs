# ForgeJS (`@forge-fr/*` · `v1.1.0`)

[![CI](https://github.com/forge-fr/forgejs/actions/workflows/ci.yml/badge.svg)](https://github.com/forge-fr/forgejs/actions/workflows/ci.yml)
[![Release](https://github.com/forge-fr/forgejs/actions/workflows/release.yml/badge.svg)](https://github.com/forge-fr/forgejs/actions/workflows/release.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Runtimes](https://img.shields.io/badge/Runtimes-Node%20%3E%3D22.18%20%7C%20Bun%20%3E%3D1.4%20%7C%20Edge-0f766e.svg)](#runtime-support)
[![Security: OWASP ASVS 5.0.0](https://img.shields.io/badge/Security-OWASP%20ASVS%205.0.0-1d4ed8.svg)](./SECURITY.md)

A modern, strict-TypeScript backend framework built on standard Web APIs. Write your API once and run it on **Node.js (`>=22.18.0`)**, **Bun (`>=1.4.0`)**, or **Cloudflare Workers / Edge** with clean modular structure, built-in validation, and safe OWASP ASVS 5.0.0 defaults.

- **Website & Documentation:** [https://forgejs.web.id](https://forgejs.web.id)
- **Live Interactive Playground:** [https://forgejs.web.id/playground](https://forgejs.web.id/playground)
- **9-Step Backend Tutorial:** [Build a Production Backend Step by Step](./docs/tutorials/playground-backend.md)
- **Documentation Hub (EN & ID):** [Documentation Index](./docs/INDEX.md)
- **AI Coding Agents & Remote MCP:** [https://forgejs.web.id/ai-agents](https://forgejs.web.id/ai-agents) · Remote MCP: `https://forgejs.web.id/mcp` · [`AGENTS.md`](./AGENTS.md) · [`.agents/skills/`](./.agents/skills) · [`context7.json`](./context7.json)
- **AI / LLM Docs Feed:** [`llms.txt`](./llms.txt) (or [`llm.txt`](./llm.txt)) · [`llms-full.txt`](./llms-full.txt) (or [`llm-full.txt`](./llm-full.txt))

---

## Install `@forge-fr/*` Packages

Install directly from the **public npm registry** — no extra `.npmrc` configuration or tokens required:

```bash
npm install @forge-fr/core @forge-fr/http @forge-fr/node @forge-fr/validation zod
```

### Optional: GitHub Packages Mirror

All 25 `@forge-fr/*` packages are also mirrored to **GitHub Packages** (`https://npm.pkg.github.com`). If your organization prefers GitHub Packages, point the `@forge-fr` scope in `.npmrc` (see [`.npmrc.github.example`](./.npmrc.github.example)):

```ini
@forge-fr:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}
```

> Need GitHub Packages mirror instructions? Read [`docs/id/github-packages-publishing.md`](./docs/id/github-packages-publishing.md).

### Automated Releases (Changesets · npm + GitHub Packages + GitHub Releases)

This public repository uses **Changesets** ([`.changeset/`](./.changeset/README.md)) and [(`.github/workflows/release.yml`)](./.github/workflows/release.yml) to version and publish all 25 `@forge-fr/*` packages in lockstep to **both** public npm (`https://registry.npmjs.org` with OIDC provenance) and **GitHub Packages** (`https://npm.pkg.github.com`), then automatically creates a **GitHub Release** with full formatted [`CHANGELOG.md`](./CHANGELOG.md) notes and `.tgz` + `SHA256SUMS.txt` assets:

1. Configure `NPM_TOKEN` (npm Automation Token for `@forge-fr`) in **Settings → Secrets and variables → Actions** (or configure npm Trusted Publisher OIDC on npmjs.com for `forge-fr/forgejs`).
2. Add a changeset (`npm run changeset`) in your PR. Merging to `main` automatically opens a **"chore(release): version packages"** PR bumping all 25 packages and updating `CHANGELOG.md`.
3. Merging the **"Version Packages"** PR (or triggering **Actions → Release (Changesets · npm & GitHub) → Run workflow**) publishes all 25 packages to npm + GitHub Packages and publishes the GitHub Release automatically.

---

## Quick Example

```ts forge-example
import assert from 'node:assert/strict';
import { createHttpApp } from '@forge-fr/http';
import { createTestClient } from '@forge-fr/testing';
import { validatedHandler } from '@forge-fr/validation';
import { z } from 'zod';

const app = createHttpApp();

app.get('/health', (ctx) => ctx.json({ ok: true, runtime: 'forgejs' }));

app.post(
  '/users',
  validatedHandler(
    {
      body: z.object({
        email: z.string().email(),
        role: z.enum(['member', 'admin']).default('member'),
      }),
    },
    (ctx, input) => ctx.json({ created: true, user: input.body }, { status: 201 }),
  ),
);

const client = createTestClient(app);
const health = await client.get('/health');
assert.equal(health.status, 200);
assert.deepEqual(await health.json(), { ok: true, runtime: 'forgejs' });

const created = await client.post('/users', {
  json: { email: 'ada@example.com' },
});
assert.equal(created.status, 201);
assert.deepEqual(await created.json(), {
  created: true,
  user: { email: 'ada@example.com', role: 'member' },
});

await client.close();
```

### Runnable Examples & Deploy-Ready Starters

Browse the full starter matrix in [`examples/README.md`](./examples/README.md):

- [Node.js Docker API (`examples/node-docker-api`)](./examples/node-docker-api/README.md) — 3-stage non-root Alpine `Dockerfile`, `docker-compose.yml`, `/healthz` & `/readyz`, OpenAPI 3.1 + Swagger UI
- [Cloudflare Workers + D1 + Drizzle + KV + R2 (`examples/cloudflare-workers-d1-drizzle`)](./examples/cloudflare-workers-d1-drizzle/README.md) — Zero-`node:*` Edge API with D1 SQL migrations, KV read-through cache, and R2 uploads
- [Bun + PostgreSQL + Queue Worker (`examples/bun-postgres-queue-worker`)](./examples/bun-postgres-queue-worker/README.md) — Dedicated API + Postgres `SKIP LOCKED` background worker containers on Bun `1.4` with automated mail receipts
- [Horizontal Realtime Chat Cluster (`examples/realtime-chat-cluster`)](./examples/realtime-chat-cluster/README.md) — Multi-node pub/sub fan-out, TTL-leased presence, Docker Compose cluster, and Cloudflare Hibernation Durable Objects
- [Production SaaS Webhooks & Mailer (`examples/production-saas-webhooks-mail`)](./examples/production-saas-webhooks-mail/README.md) — Standard Webhooks HMAC raw-body verification, replay protection, and Resend → Postmark failover mail templates
- [AI Streaming + End-to-End Typed RPC (`examples/ai-streaming-rpc-fullstack`)](./examples/ai-streaming-rpc-fullstack/README.md) — Unified AI SSE, AI Data Stream v1, OpenAI-compatible SSE, bounded tool loop, and typed `@forge-fr/client` (Node Docker + Cloudflare Workers)
- [Playground Backend API (Node.js & Cloudflare Workers)](./examples/playground/README.md) — Production-style multi-tenant backend powering the live Playground API (`auth`, `security`, `tasks`, `attachments`, `webhooks`, `realtime`, `system`) on `@forge-fr/node` and `@forge-fr/edge`
- [Modular Multi-Tenant Backend](./examples/modular-backend/README.md) — Core multi-tenant backend modules (`src/` layout) on Node.js
- [Quick Start Minimal Server](./examples/quick-start/README.md) — Minimal HTTP routing + Zod schema validation

---

## Packages (`25 / 25` Monorepo Architecture)

| Layer | Packages & API Reference |
| :--- | :--- |
| **Core & Kernel** | [`@forge-fr/core`](./docs/api/core.md) · [`@forge-fr/config`](./docs/api/config.md) · [`@forge-fr/router`](./docs/api/router.md) · [`@forge-fr/http`](./docs/api/http.md) |
| **Runtime Adapters** | [`@forge-fr/node`](./docs/api/node.md) · [`@forge-fr/bun`](./docs/api/bun.md) · [`@forge-fr/edge`](./docs/api/edge.md) |
| **Validation & Data** | [`@forge-fr/validation`](./docs/api/validation.md) · [`@forge-fr/database`](./docs/api/database.md) · [`@forge-fr/drizzle`](./docs/api/drizzle.md) · [`@forge-fr/prisma`](./docs/api/prisma.md) · [`@forge-fr/openapi`](./docs/api/openapi.md) |
| **Auth & Security** | [`@forge-fr/auth`](./docs/api/auth.md) · [`@forge-fr/authorization`](./docs/api/authorization.md) · [`@forge-fr/security`](./docs/api/security.md) |
| **Observability & Infra** | [`@forge-fr/logger`](./docs/api/logger.md) · [`@forge-fr/cache`](./docs/api/cache.md) · [`@forge-fr/queue`](./docs/api/queue.md) · [`@forge-fr/storage`](./docs/api/storage.md) · [`@forge-fr/webhooks`](./docs/api/webhooks.md) · [`@forge-fr/mail`](./docs/api/mail.md) · [`@forge-fr/ai`](./docs/api/ai.md) |
| **Tooling & CLI** | [`@forge-fr/testing`](./docs/api/testing.md) · [`@forge-fr/client`](./docs/api/client.md) · [`@forge-fr/cli`](./docs/api/cli.md) |

---

## Runtime Support

- **Node.js `>=22.18.0`**: Runs directly on Node's built-in HTTP and WebSocket servers via `@forge-fr/node`, or mounts seamlessly onto `http.Server`, Express, Connect, and Vite (`vite.middlewares`) using `toNodeHandler()` and `createNodeMiddleware()`, with zero-dep `IncomingMessage` multipart upload streaming (`parseNodeMultipart()` / `readNodeMultipartStream()`).
- **Bun `>=1.4.0`**: Runs natively on `Bun.serve()` for HTTP and WebSockets via `@forge-fr/bun`.
- **Cloudflare Workers & Edge**: Runs on standard Web Fetch APIs (`Request` / `Response` / `WebSocketPair`) via `@forge-fr/edge`.
- **Ergonomic Core & Auth**: Supports `kernel.prepare()` / `kernel.resolve()`, co-located `controllers` & `metadata` on `defineModule()`, `interface`-compatible `EventMap`, array `ValidationError` details, `string | number` IDs with custom error messages in `@forge-fr/authorization`, and `./package.json` exports across all 25 packages.

---

## Performance Highlights (Reproducible Benchmarks)

Measured head-to-head with [`benchmarks/run-all.mjs`](./benchmarks/run-all.mjs) on identical 24-route tables against **Elysia `1.4.32`**, **Hono `4.13.22`**, **Fastify `5.12.8`**, **NestJS Fastify `12.6.3`**, and **Express `4.21.2`** (full methodology & raw numbers in [`benchmarks/RESULTS.md`](./benchmarks/RESULTS.md)):

| Benchmark Scenario | Node · ForgeJS | Node · Elysia | Node · Hono | Node · Fastify | Node · NestJS | Node · Express | Bun · ForgeJS | Bun · Elysia | Bun · Hono | Bun · Fastify | Bun · NestJS | Bun · Express |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **In-Process Static JSON (`fetch`/`handle`/`inject`)** | **`306,148 ops/s` (#1)** | `140,463` | `130,076` | `25,455` | `18,413` | `6,852` | `759,025 ops/s` | **`900,146`** | `475,506` | `34,544` | `27,131` | `23,635` |
| **In-Process 5-Middleware Chain (`/mw/ping`)** | **`247,782 ops/s` (#1)** | `119,704` | `97,269` | `24,425` | `14,187` | `8,042` | `417,336 ops/s` | **`623,294`** | `195,052` | `37,219` | `23,866` | `24,576` |
| **In-Process Zod Validated POST (`/items`)** | **`49,161 ops/s` (#1)** | `43,313` | `42,701` | `13,569` | `10,675` | `4,212` | `80,480 ops/s` | `179,456` | **`204,867`** | `20,783` | `14,759` | `12,457` |
| **Live HTTP `GET /json` (`c=24` keep-alive)** | `3,837.23 req/s` | **`4,026.93`** | `3,925.11` | `3,870.83` | `3,412.18` | `2,166.74` | `5,947.27 req/s` | **`6,987.42`** | `6,291.22` | `5,022.95` | `4,501.26` | `4,277.16` |
| **Live HTTP `GET /users/:id/posts?limit=15`** | `3,805.28 req/s` | `3,998.15` | `3,787.69` | **`4,135.02`** | `3,580.91` | `2,271.36` | **`6,534.87 req/s` (#1)** | `6,254.69` | `6,222.75` | `4,689.70` | `4,132.81` | `3,600.79` |
| **Live HTTP `GET /mw/ping` (5-Middleware)** | **`4,625.94 req/s` (#1)** | `4,488.38` | `4,244.77` | `4,577.14` | `3,552.14` | `2,246.65` | `6,228.92 req/s` | **`7,098.36`** | `5,992.08` | `4,538.23` | `3,954.61` | `2,610.99` |
| **Live HTTP `POST /items` (Zod Validation)** | `3,614.32 req/s` | `2,238.24` | `3,587.74` | **`3,671.84`** | `3,216.83` | `1,963.57` | `5,550.66 req/s` | `5,434.48` | **`5,674.06`** | `3,925.69` | `3,434.11` | `2,838.13` |
| **Isolated Cold Start Median (`5` subprocesses)** | `191.45 ms` | `374.43 ms` | **`180.85 ms`** | `378.14 ms` | `900.78 ms` | `261.41 ms` | `72.70 ms` | `132.49 ms` | **`60.79 ms`** | `257.85 ms` | `515.83 ms` | `155.36 ms` |

- **Node.js `v22.23.5`:** `#1` across all 3 in-process microbenchmarks (`2.18x` Elysia, `2.35x` Hono, `12.0x` Fastify, `16.6x` NestJS, `44.7x` Express on static JSON), `#1` live HTTP 5-Middleware (`4,625.94 req/s`), and `191.45 ms` isolated cold start.
- **Bun `1.4.4`:** `#1` live HTTP Param+Query (`6,534.87 req/s`), `759,025 ops/s` in-process Static JSON (`1.60x` Hono, `22.0x` Fastify), `72.70 ms` isolated cold start (`1.82x` faster than Elysia, `3.55x` faster than Fastify, `7.10x` faster than NestJS), lowest Bun loaded RSS (`194.64 MB`), and faster than Fastify, NestJS, and Express across all 4 live HTTP scenarios (plus ahead of Elysia on live Zod POST with lowest `11.23 ms` p99).

Reproduce locally:

```bash
npm install
npm run build
npm run bench
```

---

## Documentation (English & Bahasa Indonesia)

- **Portal & Full Corpus Index:** [`docs/INDEX.md`](./docs/INDEX.md) · [`docs/README.md`](./docs/README.md) · [Live Docs Portal](https://forgejs.web.id/docs/getting-started/introduction)
- **English Guides:** [Quick Start](./docs/quick-start.md) · [Architecture & Plugins](./docs/architecture.md) · [HTTP, Validation, OpenAPI & WebSockets](./docs/http-and-validation.md) · [Database, Auth & Authorization](./docs/data-and-auth.md) · [Security & Observability](./docs/security-and-observability.md) · [Cache, Queue, Storage, CLI & Edge](./docs/infrastructure-and-cli.md)
- **Hands-On Tutorial:** [Build a Production Modular Backend (9 Steps)](./docs/tutorials/playground-backend.md) · [Interactive Stepper](https://forgejs.web.id/docs/tutorials/playground-backend)
- **Panduan Bahasa Indonesia:** [Memulai Cepat](./docs/id/quick-start.md) · [Arsitektur & Plugin](./docs/id/architecture.md) · [Keamanan (OWASP ASVS 5.0.0)](./docs/id/security.md) · [Publikasi GitHub Packages](./docs/id/github-packages-publishing.md)

---

## Community, Governance & Security

- **Contributing & Automated PR Review:** Read [`CONTRIBUTING.md`](./CONTRIBUTING.md), our [`CODE_OF_CONDUCT.md`](./CODE_OF_CONDUCT.md), and run `npm run pr:review` locally before opening a pull request.
- **Governance & Maintainers:** See [`GOVERNANCE.md`](./GOVERNANCE.md) and [`MAINTAINERS.md`](./MAINTAINERS.md) for RFC process, release cadence, and package ownership.
- **Bug Reports & Feature Requests:** [Open a GitHub Issue](https://github.com/forge-fr/forgejs/issues/new/choose).
- **Support:** See [`SUPPORT.md`](./SUPPORT.md) for documentation pointers and troubleshooting steps.
- **Security Vulnerabilities:** Read [`SECURITY.md`](./SECURITY.md) and report vulnerabilities privately via [GitHub Private Vulnerability Reporting](https://github.com/forge-fr/forgejs/security/advisories/new) — please **do not** disclose security issues in public issues.
- **Changelog & License:** [`CHANGELOG.md`](./CHANGELOG.md) · [`LICENSE` (MIT)](./LICENSE)
