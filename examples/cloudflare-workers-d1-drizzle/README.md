# ForgeJS Cloudflare Workers + D1 + Drizzle + KV + R2 Starter

Zero-`node:*` WinterCG Edge starter wired to Cloudflare D1 (`@forge-fr/database/edge` + `@forge-fr/drizzle`), KV read-through caching (`@forge-fr/cache`), R2 object storage (`@forge-fr/storage/edge`), and Edge structured logging (`@forge-fr/logger/edge`).

## Quick Start

```bash
npm install
npm run db:migrate:local
npm run dev
```

## Deploy to Cloudflare Workers

```bash
wrangler d1 create forge-notes-db
wrangler kv namespace create CACHE
wrangler r2 bucket create forge-notes-assets
# Update database_id and kv id in wrangler.toml
npm run db:migrate:remote
npm run deploy
```
