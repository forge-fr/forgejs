import {
  createCloudflareKvCacheAdapter,
  type CloudflareKvNamespaceLike,
} from '@forge-fr/cache';
import {
  createD1Adapter,
  type D1DatabaseLike,
} from '@forge-fr/database/edge';
import { createDrizzleAdapter } from '@forge-fr/drizzle';
import { createHttpApp, type ForgeHttpApp } from '@forge-fr/http';
import { createEdgeLogger } from '@forge-fr/logger/edge';
import { createSecurityHeadersMiddleware } from '@forge-fr/security';
import {
  createR2StorageAdapter,
  type R2BucketLike,
} from '@forge-fr/storage/edge';
import { validatedHandler } from '@forge-fr/validation';
import { z } from 'zod';
import type { NoteRow } from './schema.js';

export interface WorkerBindings {
  readonly DB: D1DatabaseLike;
  readonly CACHE: CloudflareKvNamespaceLike;
  readonly ASSETS?: R2BucketLike;
  readonly ENVIRONMENT?: string;
}

/**
 * Pure Web Standard Edge HTTP app bound to Cloudflare D1 + Drizzle adapter,
 * KV read-through cache, R2 object storage, and Edge structured logger.
 */
export function createWorkerApp(bindings: WorkerBindings): ForgeHttpApp {
  const app = createHttpApp();
  const logger = createEdgeLogger({
    base: { service: 'forge-d1-drizzle', env: bindings.ENVIRONMENT ?? 'edge' },
  });

  const d1Adapter = createD1Adapter({ binding: bindings.DB });
  const drizzleAdapter = createDrizzleAdapter({
    name: 'd1-drizzle',
    connect: async () => {
      await d1Adapter.connect();
      return d1Adapter.client;
    },
    disconnect: async () => {
      await d1Adapter.disconnect();
    },
    ping: async () => {
      const res = await d1Adapter.ping();
      if (!res.ok) {
        throw new Error(res.error ?? 'D1 ping failed');
      }
    },
  });

  let connectPromise: Promise<void> | null = null;
  const ensureConnected = async (): Promise<void> => {
    if (drizzleAdapter.state === 'connected') return;
    connectPromise ??= drizzleAdapter.connect();
    await connectPromise;
  };

  const cache = createCloudflareKvCacheAdapter({
    namespace: bindings.CACHE,
    keyPrefix: 'notes:',
  });

  const storage = bindings.ASSETS
    ? createR2StorageAdapter({ bucket: bindings.ASSETS, keyPrefix: 'uploads/' })
    : null;

  app.use(createSecurityHeadersMiddleware());

  app.get('/healthz', async (ctx) => {
    await ensureConnected();
    const dbPing = await drizzleAdapter.ping();
    return ctx.json({
      status: dbPing.ok ? 'ok' : 'degraded',
      runtime: 'cloudflare-workers',
      database: dbPing,
      r2Enabled: storage !== null,
    });
  });

  app.get('/api/notes', async (ctx) => {
    await ensureConnected();
    const notes = await cache.getOrSet<NoteRow[]>(
      'list',
      async () => {
        const rows = await d1Adapter.client.query<NoteRow>(
          'SELECT id, title, body, created_at FROM notes ORDER BY created_at DESC LIMIT 50',
        );
        return [...rows];
      },
      { ttlMs: 30_000 },
    );
    return ctx.json({ notes });
  });

  app.post(
    '/api/notes',
    validatedHandler(
      {
        body: z.object({
          title: z.string().min(2).max(120),
          body: z.string().min(1).max(4000),
        }),
      },
      async (ctx, { body }) => {
        await ensureConnected();
        const id = `note_${crypto.randomUUID().slice(0, 8)}`;
        const createdAt = new Date().toISOString();

        await d1Adapter.client.execute(
          'INSERT INTO notes (id, title, body, created_at) VALUES (?, ?, ?, ?)',
          [id, body.title, body.body, createdAt],
        );
        await cache.delete('list');
        logger.info('note.created', { id });

        return ctx.json(
          { note: { id, title: body.title, body: body.body, created_at: createdAt } },
          { status: 201 },
        );
      },
    ),
  );

  app.post('/api/attachments/:name', async (ctx) => {
    if (!storage) {
      return ctx.json({ error: { code: 'STORAGE_UNCONFIGURED', message: 'R2 binding missing' } }, { status: 503 });
    }
    const name = ctx.params['name'] ?? 'file.txt';
    const bytes = new Uint8Array(await ctx.request.arrayBuffer());
    const stored = await storage.put(name, bytes, {
      contentType: ctx.headers.get('content-type') ?? 'text/plain',
    });
    return ctx.json({ stored }, { status: 201 });
  });

  return app;
}
