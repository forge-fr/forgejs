# `@forge-fr/client`

Zero-dependency **End-to-End Type-Safe RPC Client** for **ForgeJS** across browsers, Node.js, Bun, and WinterCG Edge runtimes.

## Features

- **Zero runtime dependencies** — frontend bundles never pull in server packages or Node builtins.
- **Full end-to-end inference** — automatically infers `params`, `query`, `headers`, `body`, and JSON `response` types from `@forge-fr/validation` (`validatedHandler()`), `@forge-fr/http` (`ctx.json()` / plain returns), `@forge-fr/openapi` (`validatedOpenApiHandler()`), or shared `defineContract()` definitions.
- **Dual calling styles** — ergonomic path proxy (`client.api.users[':id'].$get({ params: { id: '1' } })`) and flat template calls (`client.request('GET', '/api/users/:id', { params: { id: '1' } })`).
- **URL builder** — build type-safe URLs without issuing requests (`client.api.users[':id'].$url({ params, query })`).
- **Production fetch ergonomics** — structured `ForgeClientError` (parses ForgeJS `{ error: { code, message, details, requestId } }` envelopes), `.unwrap()`, timeouts, idempotent retries, dynamic/async headers, interceptors, and zero-socket in-memory testing (`fetch: app.fetch`).

## Quick Example

### Server (`server/routes.ts`)
```ts
import { createHttpApp } from '@forge-fr/http';
import { validatedHandler } from '@forge-fr/validation';
import { createTypedApp } from '@forge-fr/client';
import { z } from 'zod';

const httpApp = createHttpApp();

export const api = createTypedApp(httpApp)
  .get('/api/health', () => ({ ok: true as const }))
  .get(
    '/api/users/:id',
    validatedHandler(
      {
        params: z.object({ id: z.string() }),
        query: z.object({ verbose: z.enum(['true', 'false']).optional() }),
        response: z.object({ id: z.string(), name: z.string() }),
      },
      (_ctx, { params }) => ({ id: params.id, name: 'Ada Lovelace' }),
    ),
  )
  .post(
    '/api/users',
    validatedHandler(
      {
        body: z.object({ name: z.string().min(1) }),
        response: z.object({ id: z.string(), name: z.string() }),
      },
      (ctx, { body }) => ctx.json({ id: 'usr_1', name: body.name }, { status: 201 }),
    ),
  );

export type AppType = typeof api;
```

### Client (`client/api.ts`)
```ts
import { createClient, type InferResponse } from '@forge-fr/client';
import type { AppType } from '../server/routes.js';

const client = createClient<AppType>('https://api.example.com', {
  headers: () => ({ authorization: 'Bearer token' }),
  timeoutMs: 10_000,
});

const user = await client.api.users[':id']
  .$get({ params: { id: 'usr_1' }, query: { verbose: 'true' } })
  .then((res) => res.unwrap());

type CreatedUser = InferResponse<typeof client.api.users.$post>;
```
