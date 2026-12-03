# Runtime Compatibility

> Honest runtime matrix separating what is tested locally (Node.js v22.23.5, Bun 1.4.4) from CI-configured targets.

- **Section**: Testing & Production
- **Packages**: @forge-fr/node, @forge-fr/bun, @forge-fr/edge
- **Version**: v1.1.0
- **Updated**: 2026-11-28
- **HTML URL**: https://github.com/forge-fr/forgejs/docs/deployment/runtime-compatibility
- **Markdown URL**: https://github.com/forge-fr/forgejs/docs/deployment/runtime-compatibility.md
- **Source**: https://github.com/forge-fr/forgejs/blob/main/RUNTIME_COMPATIBILITY.md

## Verified & configured runtime support

| Runtime | Supported Version | Local Verification | CI Matrix |
| --- | --- | --- | --- |
| Node.js 22 LTS | >= 22.18.0 | Tested locally (v22.23.5 — 25/25 workspace builds) | ubuntu · macos · windows |
| Bun 1.4+ | >= 1.4.0 | Tested locally (1.4.4 — 23/23 smoke) | ubuntu · macos (1.4.4) |
| Cloudflare / Edge | Web Fetch API | Unit & bundle verified (no local workerd/deno binary) | Included in Node & Bun jobs |
| Node.js 24 LTS | >= 22.18.0 | Not installed locally | ubuntu-latest (Node 24) |
| PostgreSQL 16 | postgres-js / Drizzle / Prisma | Skipped locally (no Docker daemon) | postgres:16-alpine service job |

## Mount on Express, Connect & Vite middlewares (@forge-fr/node)

Use toNodeHandler(app) for standalone http.createServer() handlers or createNodeMiddleware(app) when mounting a ForgeJS app inside Express, Connect, or vite.middlewares (delegating unmatched 404 routes to next() automatically).

**File: `server.ts`**

```ts
import express from 'express';
import { createHttpApp } from '@forge-fr/http';
import { createNodeMiddleware, toNodeHandler } from '@forge-fr/node';

const forgeApp = createHttpApp();
forgeApp.get('/api/health', (ctx) => ctx.json({ ok: true }));

// 1. Mount inside Express or Vite dev server (falls through on 404 via next())
const expressApp = express();
expressApp.use(createNodeMiddleware(forgeApp));

// 2. Or use directly with Node http.createServer(toNodeHandler(forgeApp))
export const nodeHandler = toNodeHandler(forgeApp);
```

## Cloudflare Workers & Deno Deploy (@forge-fr/edge)

**File: `src/edge.ts`**

```ts
import { createCloudflareWorkerHandler, createDenoHandler, getEdgeEnv } from '@forge-fr/edge';
import { createHttpApp } from '@forge-fr/http';

const app = createHttpApp();
app.get('/region', (ctx) => {
  const env = getEdgeEnv<{ readonly REGION: string }>(ctx.request);
  return ctx.json({ runtime: ctx.runtime, region: env?.REGION ?? 'local' });
});

export default createCloudflareWorkerHandler<{ readonly REGION: string }>(app, {
  trustCfConnectingIp: true,
});
export const denoHandler = createDenoHandler(app);
```
