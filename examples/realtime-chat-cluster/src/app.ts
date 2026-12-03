import { createHttpApp, type ForgeHttpApp } from '@forge-fr/http';
import {
  createMemoryRealtimePresenceStore,
  createRealtimeHub,
  type RealtimeHub,
  type RealtimePresenceStore,
  type RealtimePubSubAdapter,
} from '@forge-fr/http/realtime';
import { createSecurityHeadersMiddleware } from '@forge-fr/security';
import { validatedHandler } from '@forge-fr/validation';
import { z } from 'zod';

export interface RealtimeClusterAppOptions {
  readonly nodeId?: string;
  readonly pubSub?: RealtimePubSubAdapter;
  readonly presenceStore?: RealtimePresenceStore;
}

export function createRealtimeClusterApp(options: RealtimeClusterAppOptions = {}): {
  readonly app: ForgeHttpApp;
  readonly hub: RealtimeHub;
} {
  const app = createHttpApp();
  app.use(createSecurityHeadersMiddleware());

  const presenceStore = options.presenceStore ?? createMemoryRealtimePresenceStore();
  const hub = createRealtimeHub({
    ...(options.nodeId ? { nodeId: options.nodeId } : {}),
    ...(options.pubSub ? { pubSub: options.pubSub } : {}),
    presenceStore,
    presenceHeartbeatMs: 0,
  });

  app.get('/healthz', (ctx) => ctx.json({ status: 'ok', nodeId: hub.nodeId }));

  app.get('/api/rooms/:room/events', async (ctx) => {
    const room = ctx.params['room'] ?? 'lobby';
    const rawUser = ctx.query['user'];
    const user = Array.isArray(rawUser) ? (rawUser[0] ?? 'guest') : (rawUser ?? 'guest');
    return hub.subscribeSse(ctx, {
      rooms: room,
      metadata: { user, nodeId: hub.nodeId },
    });
  });

  app.post(
    '/api/rooms/:room/messages',
    validatedHandler(
      {
        params: z.object({ room: z.string().min(1).max(64) }),
        body: z.object({
          sender: z.string().min(1).max(64),
          text: z.string().min(1).max(2000),
        }),
      },
      async (ctx, { params, body }) => {
        const result = await hub.broadcast(
          params.room,
          { sender: body.sender, text: body.text, nodeId: hub.nodeId },
          { event: 'chat.message' },
        );
        return ctx.json({ ok: true, result }, { status: 202 });
      },
    ),
  );

  app.post(
    '/api/announcements',
    validatedHandler(
      { body: z.object({ text: z.string().min(1).max(1000) }) },
      async (ctx, { body }) => {
        const results = await hub.broadcastAll(
          { text: body.text, fromNode: hub.nodeId },
          { event: 'system.announcement' },
        );
        return ctx.json({ ok: true, roomsNotified: results.length }, { status: 202 });
      },
    ),
  );

  app.get('/api/rooms/:room/presence', async (ctx) => {
    const room = ctx.params['room'] ?? 'lobby';
    const members = await hub.getClusterPresence(room);
    return ctx.json({ room, count: members.length, members });
  });

  return { app, hub };
}
