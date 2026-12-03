# ForgeJS Bun 1.4 + PostgreSQL + Queue Worker Starter

High-throughput Bun API paired with a dedicated PostgreSQL-backed background Queue Worker (`SKIP LOCKED` semantics, exponential backoff, DLQ) and `@forge-fr/mail` receipt delivery.

## Quick Start (Local)

```bash
cp .env.example .env
bun install
bun run dev:api
# In a second terminal:
bun run dev:worker
```

## Full Stack with Docker Compose (API + Worker + PostgreSQL 17)

```bash
docker compose up --build
curl -X POST http://localhost:3000/api/orders \
  -H 'content-type: application/json' \
  -d '{"customerEmail":"ada@example.com","amountCents":4900,"currency":"USD"}'
```
