# ForgeJS Coding Agent Guidelines (v1.1.0)

This repository uses **ForgeJS (`@forge-fr/*` v1.1.0)** — a strict TypeScript, pure-ESM backend framework built on Web Standards for Node.js (>=22.18.0), Bun (>=1.4.0), and Cloudflare Workers / Edge.

## Authoritative Documentation Endpoints (Prefer Over Guessing)

- Index: https://forgejs.web.id/llms.txt
- Remote Docs MCP (Streamable HTTP): https://forgejs.web.id/mcp
- Per-page Markdown: append `.md` to any docs or API URL (or send `Accept: text/markdown`), e.g.:
  - https://forgejs.web.id/docs/http/routing.md
  - https://forgejs.web.id/api/http.md
  - https://forgejs.web.id/api/client.md
  - https://forgejs.web.id/api/webhooks.md
  - https://forgejs.web.id/api/mail.md
  - https://forgejs.web.id/api/ai.md

## Hard Rules for Generated Code

1. **Always use the `@forge-fr/*` npm scope** (public npm registry — no private `.npmrc` required). Never import from `@forgejs/*`.
2. **Pure ESM & Strict TypeScript**: Use ESM imports with explicit `.js` extensions for relative paths when compiling with `NodeNext`. Never use `require()` or `module.exports`.
3. **Never write Express/Fastify/Hono handlers**:
   - Create apps with `createHttpApp()` from `@forge-fr/http`.
   - Handlers take a single `ctx` argument and return `ctx.json(...)`, `ctx.text(...)`, `ctx.stream(...)`, or a standard Web `Response`.
   - Validate `body`, `query`, `params`, and `headers` with `validatedHandler({ body, query, params }, (ctx, input) => ...)` from `@forge-fr/validation` (supports Zod v4, Valibot, and Standard Schema).
4. **Respect Runtime Boundaries**:
   - `@forge-fr/node`: Node.js HTTP/WebSocket servers, `toNodeHandler()`, `createNodeMiddleware()`, `attachProcessShutdown()`.
   - `@forge-fr/bun`: Native `Bun.serve()` adapter.
   - `@forge-fr/edge`: Zero `node:*` imports — Web Fetch APIs and Web Crypto only (Cloudflare Workers, Deno, Edge).
5. **Preserve OWASP ASVS 5.0.0 Security Defaults**:
   - Hash passwords with `@forge-fr/auth` (Argon2id on Node/Bun, Web Crypto PBKDF2/scrypt on Edge).
   - Always pin JWT signing algorithms explicitly (EdDSA, ES256, RS256, or HS256) and reject unsigned tokens.
   - Keep `ForgeError.expose = false` for unexpected 5xx errors so stack traces never leak to clients.
   - Verify raw webhook bodies with `@forge-fr/webhooks` before JSON parsing.
   - Use `@forge-fr/security` guards for rate limiting, CSRF Fetch Metadata, SSRF-safe outbound fetch, and confined storage paths.
6. **End-to-End Typed Client & AI Streaming**:
   - Use `createForgeClient<AppRoutes>()` from `@forge-fr/client` for type-safe frontend/service RPC calls.
   - Use `@forge-fr/ai` for unified SSE, AI Data Stream v1, OpenAI-compatible SSE, and bounded tool-calling loops.

## Minimal Verified Pattern

```ts
import { createHttpApp } from '@forge-fr/http';
import { attachProcessShutdown, createNodeAdapter } from '@forge-fr/node';
import { validatedHandler } from '@forge-fr/validation';
import { z } from 'zod';

const app = createHttpApp();

app.get('/health', (ctx) => ctx.json({ ok: true }));

app.post(
  '/tasks',
  validatedHandler(
    {
      body: z.object({
        title: z.string().min(1).max(160),
      }),
    },
    (ctx, input) => ctx.json({ created: true, title: input.body.title }, { status: 201 }),
  ),
);

const server = await app.listen({
  adapter: createNodeAdapter({ trustHostHeader: true }),
  host: '0.0.0.0',
  port: Number(process.env['PORT'] ?? 3000),
});

console.log(`Listening on ${server.url}`);
attachProcessShutdown(app, { exitOnComplete: true });
```
