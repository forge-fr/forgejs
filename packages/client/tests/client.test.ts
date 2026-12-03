import { describe, expect, expectTypeOf, it } from 'vitest';
import * as v from 'valibot';
import { z } from 'zod';
import { ForbiddenError, NotFoundError } from '@forge-fr/core';
import { createHttpApp } from '@forge-fr/http';
import { createNodeAdapter } from '@forge-fr/node';
import { validatedOpenApiHandler } from '@forge-fr/openapi';
import { validatedHandler } from '@forge-fr/validation';
import {
  buildRequestUrl,
  createClient,
  createTypedApp,
  defineContract,
  defineRoute,
  ForgeClientError,
  ForgeClientParamError,
  ForgeClientTimeoutError,
  interpolatePath,
  mountContract,
  type ExtractPathParams,
  type InferRequest,
  type InferResponse,
} from '../src/index.js';

describe('@forge-fr/client — End-to-End Type-Safe RPC Client', () => {
  describe('createTypedApp + createClient (In-Memory fetch: app.fetch)', () => {
    it('infers params, query, headers, body, and JSON responses end-to-end across Zod, Valibot, OpenAPI, and plain handlers', async () => {
      const httpApp = createHttpApp();

      const api = createTypedApp(httpApp)
        .get('/', () => ({ service: 'forge-rpc' as const, version: '1.0.0' }))
        .get('/health', (ctx) => ctx.json({ ok: true as const, uptime: 42 }))
        .group('/api/v1', (v1) =>
          v1
            .get(
              '/users/:id',
              validatedHandler(
                {
                  params: z.object({ id: z.string().min(1) }),
                  query: z.object({
                    includeRole: z.enum(['true', 'false']).optional(),
                  }),
                  headers: z.object({
                    'x-tenant': z.string().min(1),
                  }),
                  response: z.object({
                    id: z.string(),
                    name: z.string(),
                    tenant: z.string(),
                    role: z.string().optional(),
                  }),
                },
                (_ctx, { params, query, headers }) => ({
                  id: params.id,
                  name: 'Ada Lovelace',
                  tenant: headers['x-tenant'],
                  ...(query.includeRole === 'true' ? { role: 'architect' } : {}),
                }),
              ),
            )
            .post(
              '/users',
              validatedOpenApiHandler(
                {
                  summary: 'Create user',
                  body: z.object({
                    name: z.string().min(2),
                    email: z.string().email(),
                  }),
                  response: z.object({
                    id: z.string(),
                    name: z.string(),
                    email: z.string(),
                  }),
                },
                (ctx, { body }) =>
                  ctx.json({ id: 'usr_99', name: body.name, email: body.email }, { status: 201 }),
              ),
            )
            .patch(
              '/users/:id',
              validatedHandler(
                {
                  params: v.object({ id: v.string() }),
                  body: v.object({ name: v.pipe(v.string(), v.minLength(2)) }),
                },
                (ctx, { params, body }) =>
                  ctx.json({ updated: true as const, id: params.id, name: body.name }),
              ),
            )
            .delete('/users/:id', (ctx) => ctx.empty(204)),
        )
        .get('/orders/:orderId{\\d+}', (ctx) =>
          ctx.json({ orderId: ctx.params['orderId'] ?? '' }),
        )
        .get('/files/*filepath', (ctx) =>
          ctx.json({ filepath: ctx.params['filepath'] ?? '' }),
        );

      type AppType = typeof api;

      const client = createClient<AppType>('http://forge.local', {
        fetch: api.fetch,
      });

      // Compile-time type checks
      expectTypeOf<InferResponse<typeof client.$get>>().toEqualTypeOf<{
        service: 'forge-rpc';
        version: string;
      }>();
      expectTypeOf<InferResponse<typeof client.health.$get>>().toEqualTypeOf<{
        ok: true;
        uptime: number;
      }>();
      expectTypeOf<InferResponse<typeof client.api.v1.users.$post>>().toEqualTypeOf<{
        id: string;
        name: string;
        email: string;
      }>();
      expectTypeOf<InferRequest<typeof client.api.v1.users.$post>['body']>().toEqualTypeOf<{
        name: string;
        email: string;
      }>();
      expectTypeOf<
        ExtractPathParams<'/orgs/:orgId/items/:itemId{\\d+}'>
      >().toEqualTypeOf<{ orgId: string; itemId: string }>();

      // 1. Root & static GET (zero arguments)
      const rootData = await client.$get().then((r) => r.unwrap());
      expect(rootData).toEqual({ service: 'forge-rpc', version: '1.0.0' });

      const healthRes = await client.health.$get();
      expect(healthRes.status).toBe(200);
      expect(await healthRes.json()).toEqual({ ok: true, uptime: 42 });

      // 2. Group route with Zod params, query, headers, response
      const user = await client.api.v1.users[':id']
        .$get({
          params: { id: 'usr_42' },
          query: { includeRole: 'true' },
          headers: { 'x-tenant': 'acme' },
        })
        .then((r) => r.unwrap());
      expect(user).toEqual({
        id: 'usr_42',
        name: 'Ada Lovelace',
        tenant: 'acme',
        role: 'architect',
      });

      // 3. validatedOpenApiHandler POST
      const createdRes = await client.api.v1.users.$post({
        body: { name: 'Grace Hopper', email: 'grace@forgejs.dev' },
      });
      expect(createdRes.status).toBe(201);
      expect(await createdRes.unwrap()).toEqual({
        id: 'usr_99',
        name: 'Grace Hopper',
        email: 'grace@forgejs.dev',
      });

      // 4. Valibot v1 PATCH without explicit response schema (inferred from ctx.json)
      const patched = await client.api.v1.users[':id']
        .$patch({
          params: { id: 'usr_99' },
          body: { name: 'Rear Admiral Grace' },
        })
        .then((r) => r.unwrap());
      expect(patched).toEqual({
        updated: true,
        id: 'usr_99',
        name: 'Rear Admiral Grace',
      });
      expectTypeOf(patched).toEqualTypeOf<{ updated: true; id: string; name: string }>();

      // 5. 204 No Content DELETE
      const deletedRes = await client.api.v1.users[':id'].$delete({
        params: { id: 'usr_99' },
      });
      expect(deletedRes.status).toBe(204);
      expect(await deletedRes.unwrap()).toBeUndefined();

      // 6. Regex-constrained route param & wildcard route
      const order = await client.orders[':orderId']
        .$get({ params: { orderId: '1024' } })
        .then((r) => r.unwrap());
      expect(order).toEqual({ orderId: '1024' });

      const file = await client.files['*filepath']
        .$get({ params: { filepath: 'guides/rpc client/intro.md' } })
        .then((r) => r.unwrap());
      expect(file).toEqual({ filepath: 'guides/rpc client/intro.md' });

      // 7. Flat client.request() and URL builders
      const flatUser = await client
        .request('GET', '/api/v1/users/:id', {
          params: { id: 'usr_flat' },
          headers: { 'x-tenant': 'beta' },
        })
        .then((r) => r.unwrap());
      expect(flatUser).toEqual({
        id: 'usr_flat',
        name: 'Ada Lovelace',
        tenant: 'beta',
      });

      expect(
        client.api.v1.users[':id'].$url({
          params: { id: 'usr_42' },
          query: { includeRole: 'true' },
        }),
      ).toBe('http://forge.local/api/v1/users/usr_42?includeRole=true');

      expect(
        client.url('/api/v1/users/:id', {
          params: { id: 'usr_42' },
          query: { includeRole: 'false' },
        }),
      ).toBe('http://forge.local/api/v1/users/usr_42?includeRole=false');
    });

    it('preserves group middleware execution when using createTypedApp().group()', async () => {
      const httpApp = createHttpApp();
      const api = createTypedApp(httpApp).group(
        '/admin',
        (admin) => admin.get('/stats', () => ({ activeUsers: 12 })),
        {
          middleware: [
            async (ctx, next) => {
              if (ctx.headers.get('x-admin-key') !== 'secret-key') {
                throw new ForbiddenError('Admin key required');
              }
              return next();
            },
          ],
        },
      );

      const client = createClient<typeof api>('http://forge.local', {
        fetch: api.fetch,
      });

      const denied = await client.admin.stats.$get();
      expect(denied.status).toBe(403);
      await expect(denied.unwrap()).rejects.toMatchObject({
        name: 'ForgeClientError',
        status: 403,
        code: 'FORBIDDEN',
        message: 'Admin key required',
      });

      const allowed = await client.admin.stats
        .$get({ headers: { 'x-admin-key': 'secret-key' } })
        .then((r) => r.unwrap());
      expect(allowed).toEqual({ activeUsers: 12 });
    });
  });

  describe('Live Node.js HTTP Server Integration (@forge-fr/node)', () => {
    it('executes typed RPC requests over a real TCP loopback socket', async () => {
      const httpApp = createHttpApp({ adapter: createNodeAdapter() });
      const api = createTypedApp(httpApp).post(
        '/api/echo/:channel',
        validatedHandler(
          {
            params: z.object({ channel: z.string() }),
            body: z.object({ text: z.string() }),
            response: z.object({ channel: z.string(), echoed: z.string() }),
          },
          (_ctx, { params, body }) => ({
            channel: params.channel,
            echoed: body.text.toUpperCase(),
          }),
        ),
      );

      const address = await httpApp.listen({ port: 0, host: '127.0.0.1' });
      try {
        const client = createClient<typeof api>(address.url);
        const result = await client.api.echo[':channel']
          .$post({
            params: { channel: 'general' },
            body: { text: 'hello forge' },
          })
          .then((r) => r.unwrap());
        expect(result).toEqual({ channel: 'general', echoed: 'HELLO FORGE' });
      } finally {
        await httpApp.close();
      }
    });
  });

  describe('Schema-First Contract Workflow (defineContract + mountContract)', () => {
    it('shares a zero-dependency contract between backend and client with automatic validation', async () => {
      const tasksContract = defineContract(
        {
          list: defineRoute({
            method: 'GET',
            path: '/tasks',
            query: z.object({ status: z.enum(['open', 'done']).optional() }),
            response: z.object({
              items: z.array(z.object({ id: z.string(), title: z.string(), status: z.string() })),
            }),
          }),
          create: defineRoute({
            method: 'POST',
            path: '/tasks',
            body: z.object({ title: z.string().min(3) }),
            response: z.object({ id: z.string(), title: z.string(), status: z.string() }),
          }),
          getById: defineRoute({
            method: 'GET',
            path: '/tasks/:id',
            params: z.object({ id: z.string() }),
            response: z.object({ id: z.string(), title: z.string(), status: z.string() }),
          }),
        },
        { prefix: '/v2' },
      );

      const store: Array<{ id: string; title: string; status: string }> = [
        { id: 't_1', title: 'Ship RPC client', status: 'open' },
      ];

      const httpApp = createHttpApp();
      mountContract(httpApp, tasksContract, {
        list: (_ctx, { query }) => ({
          items: query.status ? store.filter((t) => t.status === query.status) : store,
        }),
        create: (_ctx, { body }) => {
          const item = { id: `t_${store.length + 1}`, title: body.title, status: 'open' };
          store.push(item);
          return item;
        },
        getById: (_ctx, { params }) => {
          const found = store.find((t) => t.id === params.id);
          if (!found) {
            throw new NotFoundError(`Task ${params.id} not found`);
          }
          return found;
        },
      });

      const client = createClient<typeof tasksContract>('http://forge.local', {
        fetch: httpApp.fetch,
      });

      const created = await client.v2.tasks
        .$post({ body: { title: 'Write docs' } })
        .then((r) => r.unwrap());
      expect(created).toEqual({ id: 't_2', title: 'Write docs', status: 'open' });

      const listed = await client.v2.tasks
        .$get({ query: { status: 'open' } })
        .then((r) => r.unwrap());
      expect(listed.items).toHaveLength(2);

      // Invalid payload rejected with structured 422 VALIDATION_ERROR envelope
      const invalidRes = await client.v2.tasks.$post({ body: { title: 'x' } });
      expect(invalidRes.status).toBe(422);
      await expect(invalidRes.unwrap()).rejects.toMatchObject({
        status: 422,
        code: 'VALIDATION_ERROR',
      });

      // Missing resource throws structured 404 NOT_FOUND
      await expect(
        client.v2.tasks[':id'].$get({ params: { id: 'missing' } }).then((r) => r.unwrap()),
      ).rejects.toMatchObject({
        status: 404,
        code: 'NOT_FOUND',
      });
    });
  });

  describe('Error Handling, Timeouts, Retries, Dynamic Headers, Interceptors & Bodies', () => {
    it('supports throwOnError: true, dynamic async headers, and lifecycle interceptors', async () => {
      const httpApp = createHttpApp();
      const api = createTypedApp(httpApp)
        .get('/whoami', (ctx) =>
          ctx.json({
            auth: ctx.headers.get('authorization'),
            trace: ctx.headers.get('x-trace'),
          }),
        )
        .get('/boom', () => {
          throw new NotFoundError('Resource missing');
        });

      const events: string[] = [];
      let tokenCounter = 0;

      const client = createClient<typeof api>('http://forge.local', {
        fetch: api.fetch,
        throwOnError: true,
        headers: async () => {
          tokenCounter += 1;
          return { authorization: `Bearer tok_${tokenCounter}` };
        },
        onRequest(ctx) {
          ctx.headers.set('x-trace', `trace-${ctx.attempt}`);
          events.push(`req:${ctx.method}:${ctx.path}`);
        },
        onResponse(ctx) {
          events.push(`res:${ctx.response.status}`);
        },
        onError(ctx) {
          events.push(`err:${ctx.error instanceof ForgeClientError ? ctx.error.code : 'other'}`);
        },
      });

      const who = await client.whoami.$get().then((r) => r.json());
      expect(who).toEqual({ auth: 'Bearer tok_1', trace: 'trace-1' });

      await expect(client.boom.$get()).rejects.toBeInstanceOf(ForgeClientError);
      expect(events).toEqual([
        'req:GET:/whoami',
        'res:200',
        'req:GET:/boom',
        'res:404',
        'err:NOT_FOUND',
      ]);
    });

    it('retries idempotent GET requests on 503 and does not retry POST by default', async () => {
      let getAttempts = 0;
      let postAttempts = 0;

      const flakyFetch = async (input: Request | string | URL): Promise<Response> => {
        const req = input instanceof Request ? input : new Request(input);
        if (req.method === 'GET') {
          getAttempts += 1;
          if (getAttempts < 3) {
            return new Response(
              JSON.stringify({ error: { code: 'UNAVAILABLE', message: 'Retry me' } }),
              { status: 503, headers: { 'content-type': 'application/json' } },
            );
          }
          return new Response(JSON.stringify({ attempts: getAttempts }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        postAttempts += 1;
        return new Response(
          JSON.stringify({ error: { code: 'UNAVAILABLE', message: 'Do not duplicate POST' } }),
          { status: 503, headers: { 'content-type': 'application/json' } },
        );
      };

      const api = createTypedApp(createHttpApp())
        .get('/items', () => ({ attempts: 0 }))
        .post('/items', () => ({ created: true }));

      const client = createClient<typeof api>('http://forge.local', {
        fetch: flakyFetch,
        retries: { maxRetries: 2, baseDelayMs: 5 },
      });

      const getData = await client.items.$get().then((r) => r.unwrap());
      expect(getData).toEqual({ attempts: 3 });
      expect(getAttempts).toBe(3);

      const postRes = await client.items.$post();
      expect(postRes.status).toBe(503);
      expect(postAttempts).toBe(1);
    });

    it('aborts slow requests and throws ForgeClientTimeoutError when timeoutMs elapses', async () => {
      const slowFetch = (input: Request | string | URL): Promise<Response> => {
        const req = input instanceof Request ? input : new Request(input);
        return new Promise((_resolve, reject) => {
          req.signal.addEventListener('abort', () => {
            reject(req.signal.reason ?? new DOMException('Aborted', 'AbortError'));
          });
        });
      };

      const api = createTypedApp(createHttpApp()).get('/slow', () => ({ ok: true }));
      const client = createClient<typeof api>('http://forge.local', {
        fetch: slowFetch,
        timeoutMs: 25,
      });

      await expect(client.slow.$get()).rejects.toBeInstanceOf(ForgeClientTimeoutError);
    });

    it('sends FormData without forcing application/json content-type', async () => {
      const httpApp = createHttpApp();
      const api = createTypedApp(httpApp).post('/upload', async (ctx) => {
        const form = await ctx.request.formData();
        const title = form.get('title');
        return ctx.json({ title: typeof title === 'string' ? title : '' });
      });

      const client = createClient<typeof api>('http://forge.local', {
        fetch: api.fetch,
      });

      const fd = new FormData();
      fd.set('title', 'quarterly-report');

      const result = await client.upload.$post({ body: fd }).then((r) => r.unwrap());
      expect(result).toEqual({ title: 'quarterly-report' });
    });
  });

  describe('Security Hardening & URL Builder Edge Cases', () => {
    it('encodes path parameters and blocks traversal, slashes, backslashes, NUL bytes, and missing params', () => {
      expect(interpolatePath('/users/:id', { id: 'a b+c' })).toBe('/users/a%20b%2Bc');
      expect(interpolatePath('/orders/:id{\\d+}', { id: 42 })).toBe('/orders/42');
      expect(interpolatePath('/files/*path', { path: 'a/b c/d.txt' })).toBe('/files/a/b%20c/d.txt');

      expect(() => interpolatePath('/users/:id', {})).toThrow(ForgeClientParamError);
      expect(() => interpolatePath('/users/:id', { id: '..' })).toThrow(ForgeClientParamError);
      expect(() => interpolatePath('/users/:id', { id: '.' })).toThrow(ForgeClientParamError);
      expect(() => interpolatePath('/users/:id', { id: '../admin' })).toThrow(ForgeClientParamError);
      expect(() => interpolatePath('/users/:id', { id: 'a\\b' })).toThrow(ForgeClientParamError);
      expect(() => interpolatePath('/users/:id', { id: 'abc\0def' })).toThrow(ForgeClientParamError);
      expect(() => interpolatePath('/files/*path', { path: 'docs/../secret.env' })).toThrow(
        ForgeClientParamError,
      );
      expect(() => interpolatePath('/files/*path', { path: 'docs/\0secret' })).toThrow(
        ForgeClientParamError,
      );
    });

    it('preserves baseUrl path prefixes and filters prototype-pollution keys in query params', () => {
      const poisonedQuery = JSON.parse(
        '{"page":2,"__proto__":{"polluted":"1"},"constructor":"bad","tag":["a","b"]}',
      ) as Record<string, unknown>;

      const url = buildRequestUrl('https://api.example.com/tenant-a/', '/items/:id', {
        params: { id: 'item-1' },
        query: poisonedQuery,
      });

      expect(url).toBe('https://api.example.com/tenant-a/items/item-1?page=2&tag=a&tag=b');
      expect(buildRequestUrl('https://api.example.com/tenant-a/', '/')).toBe(
        'https://api.example.com/tenant-a',
      );
      expect(buildRequestUrl('https://api.example.com/', '/')).toBe('https://api.example.com/');
    });

    it('prevents thenable coercion and prototype access on the RPC proxy', () => {
      const api = createTypedApp(createHttpApp()).get('/ping', () => ({ pong: true }));
      const client = createClient<typeof api>('http://forge.local', { fetch: api.fetch });
      const raw = client as unknown as Record<string, unknown>;

      expect(raw['then']).toBeUndefined();
      expect(raw['__proto__']).toBeUndefined();
      expect(raw['constructor']).toBeUndefined();
      expect(raw['prototype']).toBeUndefined();
    });
  });
});
