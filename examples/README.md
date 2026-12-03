# ForgeJS Deploy-Ready Starter Templates (`examples/`)

This directory contains **6 self-contained, production-structured starter templates** demonstrating real-world ForgeJS deployments across Node.js, Bun, Docker, and Cloudflare Workers.

Every starter in this repository is:
- **100% Pure ESM TypeScript** with strict typing and zero hardcoded secrets (`.env.example` placeholders only).
- **Deploy-Ready** with real multi-stage `Dockerfile`, `docker-compose.yml`, `wrangler.toml`, and SQL migrations.
- **Continuously Tested** by the executable integration suite in `tests/examples/starters.test.ts`.

---

## Starter Matrix

| Starter | Runtime & Deploy Target | Key ForgeJS Packages | Highlights |
| --- | --- | --- | --- |
| [`node-docker-api`](./node-docker-api) | Node.js 22 · Multi-stage Alpine Docker + Compose | `@forge-fr/core`, `@forge-fr/config`, `@forge-fr/http`, `@forge-fr/node`, `@forge-fr/openapi`, `@forge-fr/security`, `@forge-fr/validation` | 3-stage non-root Alpine `Dockerfile`, `/healthz` + `/readyz` probes, OpenAPI 3.1 + Swagger UI, graceful POSIX shutdown |
| [`cloudflare-workers-d1-drizzle`](./cloudflare-workers-d1-drizzle) | Cloudflare Workers · D1 + KV + R2 (`wrangler.toml`) | `@forge-fr/edge`, `@forge-fr/http`, `@forge-fr/database/edge`, `@forge-fr/drizzle`, `@forge-fr/cache`, `@forge-fr/storage/edge`, `@forge-fr/logger/edge`, `@forge-fr/validation` | Zero `node:*` imports, D1 SQLite migrations (`migrations/0001_init.sql`), KV read-through cache, R2 uploads |
| [`bun-postgres-queue-worker`](./bun-postgres-queue-worker) | Bun 1.4 · Multi-stage Docker + PostgreSQL 17 Compose | `@forge-fr/core`, `@forge-fr/http`, `@forge-fr/bun`, `@forge-fr/database`, `@forge-fr/queue`, `@forge-fr/mail`, `@forge-fr/security`, `@forge-fr/validation` | Separate API + Postgres `SKIP LOCKED` Queue Worker containers, idempotent jobs, automated email receipts |
| [`realtime-chat-cluster`](./realtime-chat-cluster) | Node.js Cluster (Docker Compose) + Cloudflare Durable Objects | `@forge-fr/http`, `@forge-fr/http/realtime`, `@forge-fr/node`, `@forge-fr/security`, `@forge-fr/validation` | Multi-node pub/sub fan-out, TTL-leased cluster presence, `broadcastAll`, Hibernation WebSocket Durable Object |
| [`production-saas-webhooks-mail`](./production-saas-webhooks-mail) | Node.js 22 · Multi-stage Alpine Docker | `@forge-fr/core`, `@forge-fr/http`, `@forge-fr/node`, `@forge-fr/webhooks`, `@forge-fr/mail`, `@forge-fr/security` | Standard Webhooks raw-body HMAC verification, replay idempotency, Resend → Postmark automatic mail failover, XSS-safe templates |
| [`ai-streaming-rpc-fullstack`](./ai-streaming-rpc-fullstack) | Dual Deploy: Node.js Docker **and** Cloudflare Workers | `@forge-fr/ai`, `@forge-fr/client`, `@forge-fr/http`, `@forge-fr/node`, `@forge-fr/edge`, `@forge-fr/security`, `@forge-fr/validation` | Unified AI SSE, AI Data Stream v1, OpenAI-compatible SSE, bounded `runAiToolLoop`, end-to-end typed `createTypedApp` + `createClient` |

---

## Quick Start

Pick any starter, copy it outside the monorepo (or run directly), install dependencies, and start:

```bash
# 1. Copy a starter template
cp -r examples/node-docker-api my-forge-api
cd my-forge-api

# 2. Configure environment variables
cp .env.example .env

# 3. Install & run locally
npm install
npm run dev
```

### Containerized Deployment (Docker Compose)

```bash
# Node.js API
cd examples/node-docker-api
docker compose up --build

# Bun API + Dedicated Postgres Queue Worker
cd examples/bun-postgres-queue-worker
docker compose up --build

# Multi-node Realtime Cluster
cd examples/realtime-chat-cluster
docker compose up --build
```

### Edge Deployment (Cloudflare Workers)

```bash
# D1 + Drizzle + KV + R2 Edge API
cd examples/cloudflare-workers-d1-drizzle
npx wrangler d1 migrations apply forge-notes-db --local
npx wrangler dev

# AI Streaming + Typed RPC on Workers
cd examples/ai-streaming-rpc-fullstack
npx wrangler dev
```

---

## Running the Integration Verification Suite

From the repository root, run the executable test suite covering all 6 starter applications and their deployment manifests:

```bash
npx vitest run tests/examples/starters.test.ts
```
