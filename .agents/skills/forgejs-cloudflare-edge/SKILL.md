---
name: forgejs-cloudflare-edge
description: Build portable WinterCG Edge and Cloudflare Workers APIs with @forge-fr/edge without Node.js built-ins.
---

# ForgeJS Cloudflare Workers & Edge Skill (v1.1.0)

## Rules
1. Import `createEdgeAdapter` and `createCloudflareWorkerHandler` from `@forge-fr/edge`.
2. **Never import `node:*` modules** (e.g. `node:fs`, `node:http`, `node:crypto`) or native binaries like `@node-rs/argon2` inside Worker entrypoints. Use Web Crypto (`crypto.subtle`) and Web Fetch APIs.
3. Access bindings (`env.DB`, `env.KV`, `env.R2`) cleanly from the Worker `fetch(request, env, ctx)` entrypoint.

## Core Pattern
```ts
import { createHttpApp } from '@forge-fr/http';
import { createCloudflareWorkerHandler, createEdgeAdapter } from '@forge-fr/edge';

const app = createHttpApp({ adapter: createEdgeAdapter() });
app.get('/health', (ctx) => ctx.json({ ok: true, runtime: 'edge' }));

export default createCloudflareWorkerHandler(app, {
  runtime: 'edge',
  trustCfConnectingIp: true,
});
```
