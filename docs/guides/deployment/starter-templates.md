# Deploy-Ready Starters

> Explore six runnable ForgeJS starter repositories for Docker, Cloudflare Workers D1, Bun workers, Realtime clusters, SaaS billing, and AI.

- **Section**: Testing & Production
- **Packages**: @forge-fr/http, @forge-fr/node, @forge-fr/bun, @forge-fr/edge
- **Version**: v1.1.0
- **Updated**: 2026-12-03
- **HTML URL**: https://github.com/forge-fr/forgejs/docs/deployment/starter-templates
- **Markdown URL**: https://github.com/forge-fr/forgejs/docs/deployment/starter-templates.md
- **Source**: https://github.com/forge-fr/forgejs/blob/main/examples/README.md

## Six production-ready examples in examples/

Every starter inside the ForgeJS repository is a self-contained TypeScript project with deployment configs (multi-stage Dockerfile, docker-compose.yml, wrangler.toml), health probes, and automated integration tests verified in CI.

| Starter Directory | Runtime & Deployment | Key ForgeJS Packages |
| --- | --- | --- |
| examples/node-docker-api | Node.js 22 LTS · Multi-stage Dockerfile | @forge-fr/http, @forge-fr/node, @forge-fr/security, @forge-fr/openapi, @forge-fr/logger |
| examples/cloudflare-workers-d1-drizzle | Cloudflare Workers · wrangler.toml | @forge-fr/edge, @forge-fr/database/edge (D1), @forge-fr/drizzle, @forge-fr/cache (KV), @forge-fr/storage/edge (R2) |
| examples/bun-postgres-queue-worker | Bun 1.4+ · Docker + PostgreSQL 16 | @forge-fr/bun, @forge-fr/database, @forge-fr/queue, @forge-fr/mail |
| examples/realtime-chat-cluster | Node.js / Cloudflare Durable Objects | @forge-fr/http/realtime (Redis Streams / PG / NATS / DO), @forge-fr/node |
| examples/production-saas-webhooks-mail | Node.js 22 LTS · Multi-stage Dockerfile | @forge-fr/webhooks, @forge-fr/mail, @forge-fr/core, @forge-fr/security |
| examples/ai-streaming-rpc-fullstack | Node.js 22 / Cloudflare Workers | @forge-fr/ai, @forge-fr/client, @forge-fr/http, @forge-fr/validation |

## Explore each starter on GitHub

Jump straight to the source code, deployment files, and README for any starter template in the official repository:

- [examples/node-docker-api](https://github.com/forge-fr/forgejs/tree/main/examples/node-docker-api) — Hardened Node.js 22 LTS REST API with multi-stage non-root Dockerfile, OpenAPI 3.1, and graceful shutdown.
- [examples/cloudflare-workers-d1-drizzle](https://github.com/forge-fr/forgejs/tree/main/examples/cloudflare-workers-d1-drizzle) — Zero-Node Edge Worker using D1 + Drizzle, Cloudflare KV cache, R2 object storage, and Edge logger.
- [examples/bun-postgres-queue-worker](https://github.com/forge-fr/forgejs/tree/main/examples/bun-postgres-queue-worker) — Bun HTTP API + PostgreSQL SKIP LOCKED background worker dispatching transactional mail.
- [examples/realtime-chat-cluster](https://github.com/forge-fr/forgejs/tree/main/examples/realtime-chat-cluster) — Horizontally scaled SSE + cluster presence rooms with Redis Streams, PG/NATS, and Durable Object handler.
- [examples/production-saas-webhooks-mail](https://github.com/forge-fr/forgejs/tree/main/examples/production-saas-webhooks-mail) — SaaS billing backend verifying Standard Webhooks with idempotency and sending receipt emails.
- [examples/ai-streaming-rpc-fullstack](https://github.com/forge-fr/forgejs/tree/main/examples/ai-streaming-rpc-fullstack) — End-to-end typed @forge-fr/client RPC + @forge-fr/ai SSE, Data Stream v1, OpenAI proxy, and tool loops.

## Run & verify starter tests locally

**File: `terminal`**

```bash
git clone https://github.com/forge-fr/forgejs.git
cd forgejs && npm install

# Run automated integration tests across all 6 starters
npx vitest run tests/examples/starters.test.ts
```
