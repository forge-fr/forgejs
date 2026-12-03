import 'reflect-metadata';
import http from 'node:http';
import { serve, createAdaptorServer } from '@hono/node-server';
import { BadRequestException, Body, Controller, Get, HttpCode, Module, Param, Post, Query, Req } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import { Elysia } from 'elysia';
import express from 'express';
import fastifyFactory from 'fastify';
import { Hono } from 'hono';
import { z } from 'zod';
import { createBunAdapter } from '../../packages/bun/dist/index.js';
import { createNoopLogger } from '../../packages/core/dist/index.js';
import { createHttpApp } from '../../packages/http/dist/index.js';
import { createNodeAdapter } from '../../packages/node/dist/index.js';
import { createRouter } from '../../packages/router/dist/index.js';
import { validatedHandler } from '../../packages/validation/dist/index.js';

export const BENCHMARK_FILLER_ROUTES = [
  ['GET', '/health'],
  ['GET', '/version'],
  ['GET', '/metrics'],
  ['GET', '/api/v1/status'],
  ['GET', '/api/v1/catalog'],
  ['GET', '/api/v1/catalog/:category'],
  ['GET', '/api/v1/orders'],
  ['GET', '/api/v1/orders/:orderId'],
  ['POST', '/api/v1/orders'],
  ['GET', '/api/v1/products/:productId/reviews'],
  ['GET', '/api/v1/tenants/:tenantId/settings'],
  ['GET', '/api/v1/tenants/:tenantId/members/:memberId'],
  ['GET', '/api/v1/reports/daily'],
  ['GET', '/api/v1/reports/monthly'],
  ['GET', '/api/v1/billing/invoices/:invoiceId'],
  ['GET', '/api/v1/notifications'],
  ['GET', '/api/v1/audit/events'],
  ['GET', '/api/v1/webhooks/:webhookId'],
];

const ItemBodySchema = z.object({
  name: z.string().min(1),
  count: z.number().int().nonnegative(),
});

function listenNodeServer(nodeServer, label) {
  return new Promise((resolve, reject) => {
    nodeServer.once('error', reject);
    nodeServer.listen(0, '127.0.0.1', () => {
      const address = nodeServer.address();
      if (address && typeof address === 'object') {
        resolve(address.port);
      } else {
        reject(new Error(`Failed to bind ${label} node server`));
      }
    });
  });
}

function closeNodeServer(nodeServer) {
  return new Promise((resolve) => {
    if (typeof nodeServer.closeAllConnections === 'function') {
      nodeServer.closeAllConnections();
    }
    nodeServer.close(() => resolve());
  });
}

function applyMethodDecorator(decorator, prototype, key) {
  const descriptor = Object.getOwnPropertyDescriptor(prototype, key);
  decorator(prototype, key, descriptor);
  Object.defineProperty(prototype, key, descriptor);
}

export function createForgeBenchmarkRouter() {
  const router = createRouter();
  for (const [method, routePath] of BENCHMARK_FILLER_ROUTES) {
    router.add(method, routePath, { tag: routePath });
  }
  router.add('GET', '/json', { tag: 'json' });
  router.add('GET', '/users/:id/posts', { tag: 'users-posts' });
  router.add('GET', '/mw/ping', { tag: 'mw-ping' });
  router.add('POST', '/items', { tag: 'items-create' });
  return router;
}

export function createForgeBenchmarkApp(options = {}) {
  const app = createHttpApp({
    logger: createNoopLogger(),
    ...(options.adapter ? { adapter: options.adapter } : {}),
  });

  for (const [method, routePath] of BENCHMARK_FILLER_ROUTES) {
    if (method === 'POST') {
      app.post(routePath, (ctx) => ctx.json({ route: routePath }));
    } else {
      app.get(routePath, (ctx) => ctx.json({ route: routePath }));
    }
  }

  app.get('/json', (ctx) => ctx.json({ ok: true, framework: 'forgejs' }));

  app.get('/users/:id/posts', (ctx) =>
    ctx.json({
      framework: 'forgejs',
      userId: ctx.params['id'] ?? '',
      limit: ctx.query['limit'] ?? '10',
    }),
  );

  const mwChain = Array.from({ length: 5 }, () => (ctx, next) => {
    const current = Number(ctx.getState('layers') ?? 0);
    ctx.setState('layers', current + 1);
    return next();
  });

  app.group(
    '/mw',
    (group) => {
      group.get('/ping', (ctx) =>
        ctx.json({
          framework: 'forgejs',
          layers: Number(ctx.getState('layers') ?? 0),
        }),
      );
    },
    { middleware: mwChain },
  );

  app.post(
    '/items',
    validatedHandler({ body: ItemBodySchema }, (ctx, validated) =>
      ctx.json({
        ok: true,
        framework: 'forgejs',
        item: validated.body,
      }),
    ),
  );

  return app;
}

export function createHonoBenchmarkApp() {
  const app = new Hono();

  for (const [method, routePath] of BENCHMARK_FILLER_ROUTES) {
    app.on(method, routePath, (c) => c.json({ route: routePath }));
  }

  app.get('/json', (c) => c.json({ ok: true, framework: 'hono' }));

  app.get('/users/:id/posts', (c) =>
    c.json({
      framework: 'hono',
      userId: c.req.param('id'),
      limit: c.req.query('limit') ?? '10',
    }),
  );

  for (let i = 0; i < 5; i += 1) {
    app.use('/mw/*', async (c, next) => {
      const current = Number(c.get('layers') ?? 0);
      c.set('layers', current + 1);
      await next();
    });
  }

  app.get('/mw/ping', (c) =>
    c.json({
      framework: 'hono',
      layers: Number(c.get('layers') ?? 0),
    }),
  );

  app.post('/items', async (c) => {
    const raw = await c.req.json();
    const parsed = ItemBodySchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ ok: false, error: 'Validation failed' }, 400);
    }
    return c.json({
      ok: true,
      framework: 'hono',
      item: parsed.data,
    });
  });

  return app;
}

export function createFastifyBenchmarkApp() {
  const app = fastifyFactory({ logger: false });

  for (const [method, routePath] of BENCHMARK_FILLER_ROUTES) {
    app.route({
      method,
      url: routePath,
      handler: async () => ({ route: routePath }),
    });
  }

  app.get('/json', async () => ({ ok: true, framework: 'fastify' }));

  app.get('/users/:id/posts', async (request) => ({
    framework: 'fastify',
    userId: request.params.id,
    limit: request.query.limit ?? '10',
  }));

  app.register(async function mwScope(instance) {
    for (let i = 0; i < 5; i += 1) {
      instance.addHook('onRequest', async (request) => {
        request.forgeLayers = (request.forgeLayers ?? 0) + 1;
      });
    }
    instance.get('/ping', async (request) => ({
      framework: 'fastify',
      layers: request.forgeLayers ?? 0,
    }));
  }, { prefix: '/mw' });

  app.post('/items', async (request, reply) => {
    const parsed = ItemBodySchema.safeParse(request.body);
    if (!parsed.success) {
      reply.code(400);
      return { ok: false, error: 'Validation failed' };
    }
    return {
      ok: true,
      framework: 'fastify',
      item: parsed.data,
    };
  });

  return app;
}

export function createElysiaBenchmarkApp() {
  const mwLayers = new WeakMap();
  const app = new Elysia();

  for (const [method, routePath] of BENCHMARK_FILLER_ROUTES) {
    if (method === 'POST') {
      app.post(routePath, () => ({ route: routePath }));
    } else {
      app.get(routePath, () => ({ route: routePath }));
    }
  }

  app.get('/json', () => ({ ok: true, framework: 'elysia' }));

  app.get('/users/:id/posts', ({ params, query }) => ({
    framework: 'elysia',
    userId: params.id,
    limit: query.limit ?? '10',
  }));

  app.group('/mw', (group) => {
    let chain = group;
    for (let i = 0; i < 5; i += 1) {
      chain = chain.onBeforeHandle(({ request }) => {
        mwLayers.set(request, (mwLayers.get(request) ?? 0) + 1);
      });
    }
    return chain.get('/ping', ({ request }) => ({
      framework: 'elysia',
      layers: mwLayers.get(request) ?? 0,
    }));
  });

  app.post(
    '/items',
    ({ body }) => ({
      ok: true,
      framework: 'elysia',
      item: body,
    }),
    {
      body: ItemBodySchema,
    },
  );

  return app;
}

export async function createNestFastifyBenchmarkApp() {
  class BenchmarkController {
    json() {
      return { ok: true, framework: 'nestjs' };
    }

    userPosts(id, limit) {
      return {
        framework: 'nestjs',
        userId: id,
        limit: limit ?? '10',
      };
    }

    mwPing(req) {
      return {
        framework: 'nestjs',
        layers: req.raw?.forgeLayers ?? req.forgeLayers ?? 0,
      };
    }

    createItem(body) {
      const parsed = ItemBodySchema.safeParse(body);
      if (!parsed.success) {
        throw new BadRequestException({ ok: false, error: 'Validation failed' });
      }
      return {
        ok: true,
        framework: 'nestjs',
        item: parsed.data,
      };
    }
  }

  BENCHMARK_FILLER_ROUTES.forEach(([method, routePath], index) => {
    const key = `filler_${index}`;
    BenchmarkController.prototype[key] = () => ({ route: routePath });
    applyMethodDecorator(
      method === 'POST' ? Post(routePath) : Get(routePath),
      BenchmarkController.prototype,
      key,
    );
  });

  Controller()(BenchmarkController);
  applyMethodDecorator(Get('/json'), BenchmarkController.prototype, 'json');
  applyMethodDecorator(Get('/users/:id/posts'), BenchmarkController.prototype, 'userPosts');
  Param('id')(BenchmarkController.prototype, 'userPosts', 0);
  Query('limit')(BenchmarkController.prototype, 'userPosts', 1);
  applyMethodDecorator(Get('/mw/ping'), BenchmarkController.prototype, 'mwPing');
  Req()(BenchmarkController.prototype, 'mwPing', 0);
  applyMethodDecorator(Post('/items'), BenchmarkController.prototype, 'createItem');
  applyMethodDecorator(HttpCode(200), BenchmarkController.prototype, 'createItem');
  Body()(BenchmarkController.prototype, 'createItem', 0);

  const mwClasses = Array.from({ length: 5 }, () => {
    return class NestBenchmarkLayerMiddleware {
      use(req, _res, next) {
        req.forgeLayers = (req.forgeLayers ?? 0) + 1;
        next();
      }
    };
  });

  class BenchmarkModule {
    configure(consumer) {
      consumer.apply(...mwClasses).forRoutes('mw/ping');
    }
  }

  Module({ controllers: [BenchmarkController] })(BenchmarkModule);

  const app = await NestFactory.create(
    BenchmarkModule,
    new FastifyAdapter({ logger: false }),
    { logger: false },
  );
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}

export function createExpressBenchmarkApp() {
  const app = express();

  for (const [method, routePath] of BENCHMARK_FILLER_ROUTES) {
    if (method === 'POST') {
      app.post(routePath, (_req, res) => res.json({ route: routePath }));
    } else {
      app.get(routePath, (_req, res) => res.json({ route: routePath }));
    }
  }

  app.get('/json', (_req, res) => res.json({ ok: true, framework: 'express' }));

  app.get('/users/:id/posts', (req, res) =>
    res.json({
      framework: 'express',
      userId: req.params.id,
      limit: typeof req.query.limit === 'string' ? req.query.limit : '10',
    }),
  );

  const mwChain = Array.from({ length: 5 }, () => (req, _res, next) => {
    req.forgeLayers = (req.forgeLayers ?? 0) + 1;
    next();
  });
  app.use('/mw', ...mwChain);
  app.get('/mw/ping', (req, res) =>
    res.json({
      framework: 'express',
      layers: req.forgeLayers ?? 0,
    }),
  );

  app.post('/items', express.json(), (req, res) => {
    const parsed = ItemBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ ok: false, error: 'Validation failed' });
    }
    return res.json({
      ok: true,
      framework: 'express',
      item: parsed.data,
    });
  });

  return app;
}

export async function startFrameworkServer(framework, runtime) {
  if (framework === 'forgejs') {
    const adapter = runtime === 'bun' ? createBunAdapter() : createNodeAdapter();
    const app = createForgeBenchmarkApp({ adapter });
    const addr = await app.listen({ host: '127.0.0.1', port: 0 });
    return {
      url: addr.url,
      close: () => app.close(2000),
    };
  }

  if (framework === 'hono') {
    const app = createHonoBenchmarkApp();
    if (runtime === 'bun') {
      const server = globalThis.Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        fetch: app.fetch,
      });
      return {
        url: `http://127.0.0.1:${server.port}`,
        close: async () => {
          await server.stop(true);
        },
      };
    }

    const nodeServer = createAdaptorServer({ fetch: app.fetch });
    const port = await listenNodeServer(nodeServer, 'Hono');
    return {
      url: `http://127.0.0.1:${port}`,
      close: () => closeNodeServer(nodeServer),
    };
  }

  if (framework === 'fastify') {
    const app = createFastifyBenchmarkApp();
    const url = await app.listen({ host: '127.0.0.1', port: 0 });
    return {
      url,
      close: () => {
        app.server?.closeAllConnections?.();
        return app.close();
      },
    };
  }

  if (framework === 'elysia') {
    const app = createElysiaBenchmarkApp();
    if (runtime === 'bun') {
      const server = await new Promise((resolve) => {
        app.listen({ hostname: '127.0.0.1', port: 0 }, (srv) => resolve(srv));
      });
      return {
        url: `http://127.0.0.1:${server.port}`,
        close: async () => {
          await server.stop(true);
        },
      };
    }

    const nodeServer = createAdaptorServer({ fetch: app.fetch });
    const port = await listenNodeServer(nodeServer, 'Elysia');
    return {
      url: `http://127.0.0.1:${port}`,
      close: () => closeNodeServer(nodeServer),
    };
  }

  if (framework === 'nestjs') {
    const nestApp = await createNestFastifyBenchmarkApp();
    await nestApp.listen(0, '127.0.0.1');
    const address = nestApp.getHttpServer().address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;
    return {
      url: `http://127.0.0.1:${port}`,
      close: () => {
        nestApp.getHttpServer()?.closeAllConnections?.();
        return nestApp.close();
      },
    };
  }

  if (framework === 'express') {
    const app = createExpressBenchmarkApp();
    const nodeServer = http.createServer(app);
    const port = await listenNodeServer(nodeServer, 'Express');
    return {
      url: `http://127.0.0.1:${port}`,
      close: () => closeNodeServer(nodeServer),
    };
  }

  throw new Error(`Unsupported benchmark framework: ${framework}`);
}

export { serve };
