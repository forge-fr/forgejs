# Migration Guide

> Concise side-by-side before/after migration guide from Express, Fastify, Hono, and NestJS to ForgeJS.

- **Section**: Getting Started
- **Packages**: @forge-fr/core, @forge-fr/http, @forge-fr/validation, @forge-fr/security, @forge-fr/node, @forge-fr/edge
- **Version**: v1.1.0
- **Updated**: 2026-12-03
- **HTML URL**: https://github.com/forge-fr/forgejs/docs/getting-started/migration
- **Markdown URL**: https://github.com/forge-fr/forgejs/docs/getting-started/migration.md
- **Source**: https://github.com/forge-fr/forgejs/blob/main/docs/quick-start.md

## Quick concept mapping

ForgeJS builds on standard Web Request/Response APIs with explicit TypeScript wiring instead of mutable req/res callbacks or class decorators. Use this table to map familiar primitives directly to ForgeJS.

| Concern | Express / Fastify / Hono / NestJS | ForgeJS Equivalent |
| --- | --- | --- |
| HTTP App & Routing | express() / fastify() / new Hono() / @Controller() | createHttpApp() from @forge-fr/http |
| Input Validation | req.body + manual Zod / JSON Schema / zValidator / class-validator DTO | validatedHandler({ body, query, params, response }, fn) |
| Middleware & Guards | app.use((req, res, next)) / preHandler / c, next / @UseGuards() | app.use(async (ctx, next) => ...) |
| Dependency Injection | app.locals / fastify.decorate / c.set / @Injectable() + @Module() | createToken<T>() + defineModule() + createKernel() |
| Security Headers | helmet() / @fastify/helmet / secureHeaders() | createSecurityHeadersMiddleware() from @forge-fr/security |
| Runtime Adapter | app.listen() / Bun.serve / export default app | createNodeAdapter(), createBunAdapter(), or createCloudflareWorkerHandler() |

## Migrating from Express

Replace mutable (req, res, next) callbacks, manual express.json() parsing, and helmet() with ctx.json(), validatedHandler(), and createSecurityHeadersMiddleware(). You return a Response instead of calling res.status().json().

> **TIP: Migrate incrementally inside an existing Express app**
>
> You do not need a big-bang rewrite. Wrap your ForgeJS app with createNodeMiddleware(app) from @forge-fr/node and mount it on a prefix (for example, expressApp.use("/v2", createNodeMiddleware(forgeApp))) while migrating routes one feature at a time.

**Before — Express (`express-server.ts`)**

```ts
import express from 'express';
import helmet from 'helmet';
import { z } from 'zod';

const app = express();
app.use(helmet());
app.use(express.json());

const CreateUser = z.object({ email: z.string().email() });

app.post('/users', (req, res, next) => {
  const parsed = CreateUser.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }
  res.status(201).json({ id: 'u_1', email: parsed.data.email });
});

app.listen(3000);
```

**After — ForgeJS (`forge-server.ts`)**

```ts
import { createHttpApp } from '@forge-fr/http';
import { attachProcessShutdown, createNodeAdapter } from '@forge-fr/node';
import { createSecurityHeadersMiddleware } from '@forge-fr/security';
import { validatedHandler } from '@forge-fr/validation';
import { z } from 'zod';

const app = createHttpApp();
app.use(createSecurityHeadersMiddleware());

const CreateUser = z.object({ email: z.string().email() });

app.post(
  '/users',
  validatedHandler({ body: CreateUser }, (ctx, { body }) =>
    ctx.json({ id: 'u_1', email: body.email }, { status: 201 }),
  ),
);

const server = createNodeAdapter(app, { port: 3000 });
await server.listen();
attachProcessShutdown({ close: () => server.close() });
```

## Migrating from Fastify

Swap fastify.register() + JSON Schema / TypeBox route schemas for createHttpApp(), definePlugin(), and validatedHandler() with Standard Schema (Zod v4 or Valibot). Validation errors automatically return consistent RFC 9457 Problem Details.

**Before — Fastify (`fastify-server.ts`)**

```ts
import Fastify from 'fastify';

const fastify = Fastify({ logger: true });

fastify.get(
  '/orders/:id',
  {
    schema: {
      params: {
        type: 'object',
        required: ['id'],
        properties: { id: { type: 'string', minLength: 3 } },
      },
    },
  },
  async (request, reply) => {
    const { id } = request.params as { id: string };
    return reply.code(200).send({ orderId: id, status: 'paid' });
  },
);

await fastify.listen({ port: 3000 });
```

**After — ForgeJS (`forge-server.ts`)**

```ts
import { createHttpApp } from '@forge-fr/http';
import { createNodeAdapter } from '@forge-fr/node';
import { validatedHandler } from '@forge-fr/validation';
import { z } from 'zod';

const app = createHttpApp();

app.get(
  '/orders/:id',
  validatedHandler(
    { params: z.object({ id: z.string().min(3) }) },
    (ctx, { params }) =>
      ctx.json({ orderId: params.id, status: 'paid' }),
  ),
);

const server = createNodeAdapter(app, { port: 3000 });
await server.listen();
```

## Migrating from Hono

Because both Hono and ForgeJS run on Web Standards (Request/Response), migrating edge routes is nearly 1-to-1: rename c to ctx, replace zValidator() with validatedHandler(), and export via createCloudflareWorkerHandler(app) from @forge-fr/edge.

**Before — Hono (Cloudflare Workers) (`hono-worker.ts`)**

```ts
import { Hono } from 'hono';
import { zValidator } from '@hono/zod-validator';
import { z } from 'zod';

const app = new Hono();

const QuerySchema = z.object({
  q: z.string().min(1),
});

app.get('/search', zValidator('query', QuerySchema), (c) => {
  const { q } = c.req.valid('query');
  return c.json({ query: q, results: [] });
});

export default app;
```

**After — ForgeJS (Cloudflare Workers) (`forge-worker.ts`)**

```ts
import { createCloudflareWorkerHandler } from '@forge-fr/edge';
import { createHttpApp } from '@forge-fr/http';
import { validatedHandler } from '@forge-fr/validation';
import { z } from 'zod';

const app = createHttpApp();

const QuerySchema = z.object({
  q: z.string().min(1),
});

app.get(
  '/search',
  validatedHandler({ query: QuerySchema }, (ctx, { query }) =>
    ctx.json({ query: query.q, results: [] }),
  ),
);

export default createCloudflareWorkerHandler(app);
```

## Migrating from NestJS

Replace @Injectable(), @Controller(), @Module(), and reflect-metadata with plain TypeScript tokens (createToken<T>()) and defineModule(). You keep strict modular encapsulation and lifecycle hooks with zero decorators and faster cold starts.

**Before — NestJS (`tasks.nestjs.ts`)**

```ts
import { Controller, Get, Injectable, Module } from '@nestjs/common';

@Injectable()
class TasksService {
  list() {
    return [{ id: 't_1', title: 'Ship v1.1' }];
  }
}

@Controller('tasks')
class TasksController {
  constructor(private readonly tasks: TasksService) {}

  @Get()
  findAll() {
    return { items: this.tasks.list() };
  }
}

@Module({
  controllers: [TasksController],
  providers: [TasksService],
})
export class TasksModule {}
```

**After — ForgeJS (`tasks.forge.ts`)**

```ts
import { createKernel, createToken, defineModule } from '@forge-fr/core';
import { createHttpApp } from '@forge-fr/http';

interface TasksService {
  list(): { id: string; title: string }[];
}

const TasksServiceToken = createToken<TasksService>('tasks.service');

export const TasksModule = defineModule({
  name: 'tasks',
  exports: [TasksServiceToken],
  setup(ctx) {
    ctx.register(TasksServiceToken, () => ({
      list: () => [{ id: 't_1', title: 'Ship v1.1' }],
    }));
  },
});

const kernel = createKernel({ modules: [TasksModule] });
await kernel.start();

const app = createHttpApp();
const tasks = await kernel.resolve(TasksServiceToken);
app.get('/tasks', (ctx) => ctx.json({ items: tasks.list() }));
```

## 5-step migration checklist

- Enable ESM ("type": "module") on Node.js >= 22.18.0 or Bun >= 1.4.0 and install @forge-fr/http, @forge-fr/validation, and your target adapter from public npm.
- Start incrementally: mount new ForgeJS routes inside an existing Node/Express server via createNodeMiddleware(app) or toNodeHandler(app).
- Move manual req.body / req.query checks into validatedHandler({ body, query, params, response }) so unexpected fields are stripped automatically.
- Replace ad-hoc auth, helmet, and rate-limit libraries with @forge-fr/auth and @forge-fr/security defaults.
- Swap Supertest for createTestClient(app) from @forge-fr/testing to run full HTTP integration tests in memory without binding a port.

- [Quick Start](/docs/getting-started/quick-start) — Run your first validated ForgeJS server on Node.js, Bun, or Edge.
- [AI Coding Agents & Remote MCP](/ai-agents) — Connect /mcp or drop AGENTS.md so your coding agent migrates routes accurately.
