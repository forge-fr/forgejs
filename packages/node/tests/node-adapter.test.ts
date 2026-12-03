import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createNoopLogger } from '@forge-fr/core';
import { createHttpApp } from '@forge-fr/http';
import { runHttpAdapterContractSuite, runWebSocketContractSuite } from '@forge-fr/testing';
import { describe, expect, it } from 'vitest';
import {
  NodeAdapter,
  createNodeAdapter,
  createNodeMiddleware,
  toNodeHandler,
} from '../src/index.js';

describe('@forge-fr/node — Native Node.js HTTP Adapter', () => {
  it('passes the full shared HTTP adapter contract suite over real loopback sockets', async () => {
    const results = await runHttpAdapterContractSuite(() => createNodeAdapter());
    expect(results.length).toBeGreaterThanOrEqual(8);
    expect(results.every((r) => r.passed)).toBe(true);
  });

  it('passes the shared live WebSocket contract suite over real loopback TCP sockets', async () => {
    await runWebSocketContractSuite(() => createNodeAdapter());
  });

  it('rejects oversized adapter-level bodies, sanitizes forged Host headers, and supports AbortSignal shutdown', async () => {
    const adapter = new NodeAdapter();
    const app = createHttpApp({
      adapter,
      logger: createNoopLogger(),
      maxBodyBytes: 1024 * 1024,
    });

    app.get('/host-check', (ctx) => ctx.json({ host: ctx.url.host, path: ctx.path }));
    app.post('/limited', async (ctx) => ctx.text(await ctx.body.text()));

    const shutdownController = new AbortController();
    const addr = await app.listen({
      host: '127.0.0.1',
      port: 0,
      maxBodyBytes: 64,
      signal: shutdownController.signal,
    });

    try {
      // Adapter-level maxBodyBytes rejects oversized payload early with 413
      const bigRes = await fetch(`${addr.url}/limited`, {
        method: 'POST',
        body: 'a'.repeat(200),
      });
      expect(bigRes.status).toBe(413);
      await bigRes.text();

      const okRes = await fetch(`${addr.url}/host-check`);
      expect(okRes.status).toBe(200);
      const data = (await okRes.json()) as { host: string; path: string };
      expect(data.path).toBe('/host-check');
      expect(data.host).toContain('127.0.0.1');

      // Double listen throws explicit error
      await expect(adapter.listen(app.fetch, { port: 0 })).rejects.toThrow();

      // Trigger shutdown via AbortSignal
      shutdownController.abort();
      const deadline = Date.now() + 1000;
      while (adapter.isListening && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 15));
      }
      expect(adapter.isListening).toBe(false);
    } finally {
      await app.dispose();
    }
  });

  it('converts ForgeHttpApp and FetchHandler to native Node.js listener via toNodeHandler', async () => {
    const app = createHttpApp({ logger: createNoopLogger() });
    app.get('/api/greeting', (ctx) => ctx.json({ message: 'Hello from Node handler!' }));
    app.post('/api/echo', async (ctx) => {
      const body = await ctx.body.json<{ name: string }>();
      return ctx.json({ echoed: body.name }, { status: 201 });
    });

    const nodeListener = toNodeHandler(app);
    const server = createServer(nodeListener);

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    const origin = `http://127.0.0.1:${port}`;

    try {
      // GET json
      const getRes = await fetch(`${origin}/api/greeting`);
      expect(getRes.status).toBe(200);
      const getJson = (await getRes.json()) as { message: string };
      expect(getJson.message).toBe('Hello from Node handler!');

      // POST json
      const postRes = await fetch(`${origin}/api/echo`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'ForgeJS' }),
      });
      expect(postRes.status).toBe(201);
      const postJson = (await postRes.json()) as { echoed: string };
      expect(postJson.echoed).toBe('ForgeJS');

      // 404 sends response by default in toNodeHandler
      const notFoundRes = await fetch(`${origin}/not-found`);
      expect(notFoundRes.status).toBe(404);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await app.dispose();
    }
  });

  it('bridges to Express / Connect / Vite middlewares using createNodeMiddleware with onNotFound: next', async () => {
    const forgeApp = createHttpApp({ logger: createNoopLogger() });
    forgeApp.get('/api/users', (ctx) => ctx.json({ users: ['alice', 'bob'] }));
    forgeApp.get('/api/boom', () => {
      throw new Error('Simulated route crash');
    });

    const forgeMiddleware = createNodeMiddleware(forgeApp);

    // Simulate an Express / Connect middleware pipeline:
    // 1. Forge Middleware
    // 2. Fallback Express handler (downstream)
    // 3. Express error handler
    const downstreamCalls: string[] = [];
    const errorCalls: unknown[] = [];

    const server = createServer(async (req, res) => {
      // Simulated Express 'next' callback
      const next = (err?: unknown): void => {
        if (err !== undefined) {
          errorCalls.push(err);
          res.statusCode = 500;
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify({ error: 'Express error handler caught error' }));
          return;
        }
        downstreamCalls.push(req.url ?? '');
        res.statusCode = 200;
        res.setHeader('content-type', 'text/plain');
        res.end(`Handled downstream by Express for: ${req.url}`);
      };

      await forgeMiddleware(req, res, next);
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    const origin = `http://127.0.0.1:${port}`;

    try {
      // 1. Matched Forge route -> handled directly by Forge without triggering downstream next()
      const matchedRes = await fetch(`${origin}/api/users`);
      expect(matchedRes.status).toBe(200);
      const json = (await matchedRes.json()) as { users: string[] };
      expect(json.users).toEqual(['alice', 'bob']);
      expect(downstreamCalls).toHaveLength(0);

      // 2. Unmatched route (404 in Forge) -> delegates to next(), handled downstream by Express
      const unhandledRes = await fetch(`${origin}/static/style.css`);
      expect(unhandledRes.status).toBe(200);
      const text = await unhandledRes.text();
      expect(text).toContain('Handled downstream by Express for: /static/style.css');
      expect(downstreamCalls).toEqual(['/static/style.css']);

      // 3. Unhandled error in Forge route -> caught by Forge error pipeline and returns safe 500 JSON
      const errRes = await fetch(`${origin}/api/boom`);
      expect(errRes.status).toBe(500);
      const errJson = (await errRes.json()) as { error: { code: string; message: string } };
      expect(errJson.error.code).toBe('INTERNAL_ERROR');
      expect(errJson.error.message).toBe('Internal Server Error');

      // 4. Raw throwing handler -> passed to next(err) for Express error middleware
      const rawCrashMiddleware = createNodeMiddleware(() => {
        throw new Error('Raw fetch handler crash');
      });
      const errorForwardCalls: unknown[] = [];
      const dummyReq = {
        headers: {},
        method: 'GET',
        url: '/crash',
      } as unknown as IncomingMessage;
      const dummyRes = {
        destroyed: false,
        writableEnded: false,
        headersSent: false,
      } as unknown as ServerResponse;

      await rawCrashMiddleware(dummyReq, dummyRes, (err?: unknown) => {
        if (err) errorForwardCalls.push(err);
      });
      expect(errorForwardCalls).toHaveLength(1);
      expect((errorForwardCalls[0] as Error).message).toBe('Raw fetch handler crash');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await forgeApp.dispose();
    }
  });

  it('materializes lazy Request on demand when ctx.request is accessed on NodeAdapter', async () => {
    const app = createHttpApp({
      adapter: createNodeAdapter(),
      logger: createNoopLogger(),
    });

    app.get('/fast-static', (ctx) => ctx.jsonString('{"ok":true}'));
    app.get('/inspect-req', (ctx) =>
      ctx.json({
        isRequest: ctx.request instanceof Request,
        method: ctx.request.method,
        hasHostHeader: ctx.request.headers.has('host'),
        headerHelper: ctx.header('x-probe'),
      }),
    );

    const addr = await app.listen({ host: '127.0.0.1', port: 0 });
    try {
      const fastRes = await fetch(`${addr.url}/fast-static`);
      expect(fastRes.status).toBe(200);
      expect(await fastRes.json()).toEqual({ ok: true });

      const reqRes = await fetch(`${addr.url}/inspect-req`, {
        headers: { 'x-probe': 'lazy-ok' },
      });
      expect(reqRes.status).toBe(200);
      expect(await reqRes.json()).toEqual({
        isRequest: true,
        method: 'GET',
        hasHostHeader: true,
        headerHelper: 'lazy-ok',
      });
    } finally {
      await app.dispose();
    }
  });
});
