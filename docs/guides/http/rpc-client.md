# Type-Safe RPC Client

> Share end-to-end typed HTTP contracts between your ForgeJS backend and frontend or SDK clients with zero codegen via @forge-fr/client.

- **Section**: HTTP & API Development
- **Packages**: @forge-fr/client, @forge-fr/http, @forge-fr/validation
- **Version**: v1.0.0
- **Updated**: 2026-12-03
- **HTML URL**: https://github.com/forge-fr/forgejs/docs/http/rpc-client
- **Markdown URL**: https://github.com/forge-fr/forgejs/docs/http/rpc-client.md
- **Source**: https://github.com/forge-fr/forgejs/blob/main/packages/client/src/index.ts

## End-to-end inference with createTypedApp() & createClient()

@forge-fr/client is a zero-dependency Web Fetch RPC client that infers exact path parameters, query parameters, JSON request bodies, and typed responses directly from your ForgeJS server routes — with zero build-time codegen.

Wrap any ForgeHttpApp with createTypedApp(app) and chain validatedHandler() routes, then export only `type AppType = typeof typedApp` to your frontend, mobile app, or internal SDK.

**Server (Typed App) (`src/app.ts`)**

```ts
import { createTypedApp } from '@forge-fr/client';
import { createHttpApp } from '@forge-fr/http';
import { validatedHandler } from '@forge-fr/validation';
import { z } from 'zod';

const httpApp = createHttpApp();

export const app = createTypedApp(httpApp)
  .get('/healthz', (ctx) => ctx.json({ status: 'ok' as const }))
  .post(
    '/api/prompts/analyze',
    validatedHandler(
      {
        body: z.object({ prompt: z.string().min(1).max(4000) }),
        response: z.object({
          wordCount: z.number(),
          estimatedTokens: z.number(),
          ready: z.boolean(),
        }),
      },
      (ctx, { body }) => {
        const wordCount = body.prompt.trim().split(/\s+/).filter(Boolean).length;
        return ctx.json({
          wordCount,
          estimatedTokens: Math.ceil(wordCount * 1.3),
          ready: true,
        });
      },
    ),
  );

export type AppType = typeof app;
```

**Client (Browser / Node / Edge) (`src/client.ts`)**

```ts
import { createClient, ForgeClientError } from '@forge-fr/client';
import type { AppType } from './app.js';

const api = createClient<AppType>('https://api.example.com', {
  timeoutMs: 10_000,
  retries: { attempts: 2, delayMs: 250 },
  headers: () => ({ authorization: `Bearer ${getAccessToken()}` }),
});

// Path, method, request body, and response JSON are all type-checked
const res = await api['/api/prompts/analyze'].$post({
  body: { prompt: 'Summarize quarterly revenue trends' },
});

if (res.ok) {
  const data = await res.json();
  console.info(data.wordCount, data.estimatedTokens, data.ready);
}

// Or throw a typed ForgeClientError automatically on non-2xx responses:
try {
  const parsed = await api['/api/prompts/analyze'].$post({
    body: { prompt: 'Hello ForgeJS' },
    throwOnError: true,
  });
  console.info(await parsed.json());
} catch (err) {
  if (err instanceof ForgeClientError) {
    console.error(err.status, err.code, err.requestId);
  }
}
```

- [Example: AI Streaming + Type-Safe RPC Fullstack](https://github.com/forge-fr/forgejs/tree/main/examples/ai-streaming-rpc-fullstack) — Runnable starter combining createTypedApp(), createClient<AppType>(), and @forge-fr/ai streaming.
- [API Reference: @forge-fr/client](/api/client) — Full export catalog for createClient, createTypedApp, defineContract, and error classes.

## Contract-first APIs with defineContract() & mountContract()

For monorepos where frontend and backend share a lightweight contract package without importing server runtime code, define routes once with defineContract() and defineRoute(), then mount handlers on the server with mountContract().

**File: `packages/contracts/src/users.ts`**

```ts
import { createClient, defineContract, defineRoute, mountContract } from '@forge-fr/client';
import { createHttpApp } from '@forge-fr/http';
import { z } from 'zod';

export const usersContract = defineContract({
  getUser: defineRoute({
    method: 'GET',
    path: '/api/users/:id',
    params: z.object({ id: z.string().uuid() }),
    response: z.object({ id: z.string(), email: z.string().email() }),
  }),
});

// Server: validates params/query/headers/body/response via Standard Schema v1
const serverApp = mountContract(createHttpApp(), usersContract, {
  getUser: (_ctx, { params }) => ({ id: params.id, email: 'ada@forgejs.dev' }),
});

// Client: zero runtime dependency on server code
const client = createClient<typeof usersContract>('https://api.example.com');
const userUrl = client['/api/users/:id'].$url({ params: { id: '550e8400-e29b-41d4-a716-446655440000' } });
```

## Built-in client resilience & error parsing

- Parses ForgeJS structured error envelopes ({ error: { code, message, details, requestId } }) into typed ForgeClientError instances.
- Supports per-request timeouts (ForgeClientTimeoutError), AbortSignal cancellation, and configurable retry backoff for idempotent requests.
- Provides onRequest / onResponse / onError interceptors and dynamic async headers() factories for refreshing bearer tokens.
- Works everywhere Web Fetch exists — browsers, React/Vue/Svelte apps, Node.js 22+, Bun, Deno, and Cloudflare Workers.
