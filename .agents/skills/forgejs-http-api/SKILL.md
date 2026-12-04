---
name: forgejs-http-api
description: Build strict-TypeScript HTTP APIs with @forge-fr/http, @forge-fr/validation, @forge-fr/openapi, and @forge-fr/testing.
---

# ForgeJS HTTP API Skill (v1.1.0)

## When to Use
Use this skill whenever creating routes, request validators, error handlers, OpenAPI specs, or HTTP tests in a ForgeJS app.

## Core Pattern
```ts
import { createHttpApp } from '@forge-fr/http';
import { validatedHandler } from '@forge-fr/validation';
import { createTestClient } from '@forge-fr/testing';
import { z } from 'zod';

export function buildApi() {
  const app = createHttpApp();

  app.get('/health', (ctx) => ctx.json({ ok: true }));

  app.post(
    '/projects',
    validatedHandler(
      {
        body: z.object({
          name: z.string().min(2).max(80),
          visibility: z.enum(['private', 'public']).default('private'),
        }),
      },
      (ctx, input) => ctx.json({ id: crypto.randomUUID(), ...input.body }, { status: 201 }),
    ),
  );

  return app;
}
```

## Guardrails
- Always return `ctx.json()`, `ctx.text()`, or `Response` — never mutate `res`.
- Always validate untrusted `body`, `query`, `params`, and `headers` with `validatedHandler()`.
- Write unit/integration tests using `createTestClient(app)` and always call `await client.close()`.
