import { ForgeHttpError } from '@forge-fr/http';
import { describe, expect, it } from 'vitest';
import { BunAdapter, createBunAdapter, type BunServerLike, type BunServeLike } from '../src/index.js';

describe('@forge-fr/bun — Native Bun HTTP Adapter', () => {
  it('fails explicitly with BUN_RUNTIME_REQUIRED when listen() is called outside Bun', async () => {
    const adapter = createBunAdapter();
    await expect(
      adapter.listen(() => new Response('ok'), { port: 0 }),
    ).rejects.toMatchObject({
      code: 'BUN_RUNTIME_REQUIRED',
    });
  });

  it('wires Bun.serve options, requestIP remoteAddress, AbortSignal shutdown, and graceful stop(false)', async () => {
    let capturedFetch: ((req: Request, server: BunServerLike) => Promise<Response> | Response) | null =
      null;
    let capturedOptions: Record<string, unknown> | null = null;
    const stopCalls: boolean[] = [];

    const fakeServer: BunServerLike = {
      hostname: '127.0.0.1',
      port: 43210,
      url: new URL('http://127.0.0.1:43210/'),
      requestIP() {
        return { address: '127.0.0.1', family: 'IPv4', port: 55000 };
      },
      async stop(closeActiveConnections = false) {
        stopCalls.push(closeActiveConnections);
      },
    };

    const fakeServe: BunServeLike = (options) => {
      capturedOptions = options as unknown as Record<string, unknown>;
      capturedFetch = options.fetch;
      return fakeServer;
    };

    const adapter = new BunAdapter({ serve: fakeServe });
    const shutdownController = new AbortController();

    const addr = await adapter.listen(
      (req, meta) =>
        Response.json({
          path: new URL(req.url).pathname,
          ip: meta?.remoteAddress ?? null,
          runtime: meta?.runtime ?? null,
        }),
      {
        host: '127.0.0.1',
        port: 0,
        maxBodyBytes: 2048,
        requestTimeoutMs: 15_000,
        signal: shutdownController.signal,
      },
    );

    expect(addr).toEqual({
      host: '127.0.0.1',
      port: 43210,
      protocol: 'http',
      url: 'http://127.0.0.1:43210',
    });
    expect(capturedOptions?.maxRequestBodySize).toBe(2048);
    expect(capturedOptions?.idleTimeout).toBe(15);

    expect(capturedFetch).not.toBeNull();
    const response = await capturedFetch!(new Request('http://127.0.0.1:43210/ping'), fakeServer);
    expect(await response.json()).toEqual({
      path: '/ping',
      ip: '127.0.0.1',
      runtime: 'bun',
    });

    // Double listen must throw
    await expect(adapter.listen(() => new Response('x'), { port: 0 })).rejects.toBeInstanceOf(
      ForgeHttpError,
    );

    // AbortSignal triggers graceful stop(false)
    shutdownController.abort();
    await new Promise((r) => setTimeout(r, 20));
    expect(stopCalls).toEqual([false]);
    expect(adapter.isListening).toBe(false);
  });

  it('registers static routes on Bun.serve({ routes }) when staticRoutes is enabled and respects staticRoutes: false', async () => {
    const { createHttpApp } = await import('@forge-fr/http');
    const { createNoopLogger } = await import('@forge-fr/core');

    const capturedServeOptions: Record<string, unknown>[] = [];
    const fakeServer: BunServerLike = {
      hostname: '127.0.0.1',
      port: 43211,
      requestIP() {
        return { address: '127.0.0.1', family: 'IPv4', port: 55001 };
      },
      async stop() {},
    };
    const fakeServe: BunServeLike = (options) => {
      capturedServeOptions.push(options as unknown as Record<string, unknown>);
      return fakeServer;
    };

    const app = createHttpApp({
      adapter: new BunAdapter({ serve: fakeServe }),
      logger: createNoopLogger(),
    });
    app.get('/health', (ctx) => ctx.json({ ok: true }));
    app.get('/users/:id', (ctx) => ctx.json({ id: ctx.params.id }));

    await app.listen({ port: 0, host: '127.0.0.1' });

    const routesMap = capturedServeOptions[0]?.routes as Record<
      string,
      Record<string, (req: Request, srv: BunServerLike) => Promise<Response> | Response>
    >;
    expect(routesMap).toBeDefined();
    expect(typeof routesMap['/health']?.GET).toBe('function');
    expect(routesMap['/users/:id']).toBeUndefined();

    const healthRes = await routesMap['/health']!.GET!(
      new Request('http://127.0.0.1:43211/health'),
      fakeServer,
    );
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toEqual({ ok: true });
    await app.dispose();

    // Opt-out via staticRoutes: false
    const appOptOut = createHttpApp({
      adapter: new BunAdapter({ serve: fakeServe, staticRoutes: false }),
      logger: createNoopLogger(),
    });
    appOptOut.get('/health', (ctx) => ctx.json({ ok: true }));
    await appOptOut.listen({ port: 0, host: '127.0.0.1' });
    expect(capturedServeOptions[1]?.routes).toBeUndefined();
    await appOptOut.dispose();
  });
});
