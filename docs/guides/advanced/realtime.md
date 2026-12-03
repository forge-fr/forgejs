# WebSockets & Server-Sent Events

> Add real-time WebSockets (app.ws()), Server-Sent Events, and horizontally scaled multi-node rooms with Redis Streams, PostgreSQL, NATS, and Durable Objects.

- **Section**: Advanced Features
- **Packages**: @forge-fr/http, @forge-fr/node, @forge-fr/bun, @forge-fr/edge
- **Version**: v1.1.0
- **Updated**: 2026-12-03
- **HTML URL**: https://github.com/forge-fr/forgejs/docs/advanced/realtime
- **Markdown URL**: https://github.com/forge-fr/forgejs/docs/advanced/realtime.md
- **Source**: https://github.com/forge-fr/forgejs/blob/main/docs/http-and-validation.md

## Authenticated WebSockets & SSE event streams

app.ws(path, handlers, options) checks the allowedOrigins list (blocking cross-site WebSocket hijacking) and runs your authenticate(ctx) function before accepting the WebSocket upgrade.

**File: `src/realtime.ts`**

```ts
import { createHttpApp, createSseResponse } from '@forge-fr/http';

const app = createHttpApp();

app.ws(
  '/ws/chat/:room',
  {
    authenticate(ctx) {
      return ctx.headers.get('authorization') === 'Bearer secret';
    },
    onOpen(ws) {
      ws.send(`joined:${ws.params['room']}`);
    },
    onMessage(ws, message) {
      ws.send(`echo:${String(message)}`);
    },
  },
  {
    allowedOrigins: ['https://app.example.com'],
    maxPayloadBytes: 64 * 1024,
  },
);

app.get('/events', () =>
  createSseResponse(async (stream) => {
    await stream.send({ event: 'ready', data: { ok: true } });
    stream.close();
  }),
);
```

## Horizontal scaling across nodes (@forge-fr/http/realtime)

When running multiple Node.js, Bun, or Edge instances behind a load balancer, createRealtimeHub() coordinates room broadcasts, global announcements, and distributed cluster presence across nodes via pluggable pub/sub adapters and presence stores.

| Adapter / Store | Factory (@forge-fr/http/realtime) | Best For |
| --- | --- | --- |
| Redis Streams Pub/Sub | createRedisStreamsRealtimePubSubAdapter() | Durable cross-node fanout surviving rolling deploys |
| PostgreSQL LISTEN/NOTIFY | createPostgresRealtimePubSubAdapter() | Multi-node clusters without deploying Redis |
| NATS Core Pub/Sub | createNatsRealtimePubSubAdapter() | Ultra-low-latency multi-region messaging |
| BroadcastChannel | createBroadcastChannelRealtimePubSubAdapter() | Same-host multi-worker threads & local clustering |
| Cloudflare Durable Objects | createDurableObjectRoomHandler() / PubSubAdapter | Edge WebSocket hibernation rooms at global scale |
| Cluster Presence Stores | createRedisRealtimePresenceStore() / createKvRealtimePresenceStore() | Shared room member rosters with TTL heartbeats |

**Redis Streams + Cluster Presence (`src/realtime-cluster.ts`)**

```ts
import { createHttpApp } from '@forge-fr/http';
import {
  createRealtimeHub,
  createRedisRealtimePresenceStore,
  createRedisStreamsRealtimePubSubAdapter,
} from '@forge-fr/http/realtime';

// Pass any ioredis / Redis-compatible client
export function createClusteredChat(redis: any) {
  const hub = createRealtimeHub({
    nodeId: process.env.HOSTNAME ?? 'node-1',
    pubSub: createRedisStreamsRealtimePubSubAdapter({
      client: redis,
      streamPrefix: 'chat:stream:',
      maxStreamLength: 2_000,
    }),
    presenceStore: createRedisRealtimePresenceStore({ client: redis }),
  });

  const app = createHttpApp();

  app.get('/api/rooms/:room/events', (ctx) =>
    hub.subscribeSse(ctx, {
      rooms: ctx.params['room'] ?? 'lobby',
      metadata: { user: String(ctx.query['user'] ?? 'guest'), nodeId: hub.nodeId },
    }),
  );

  app.post('/api/rooms/:room/messages', async (ctx) => {
    const body = await ctx.readJson<{ sender: string; text: string }>();
    await hub.broadcast(ctx.params['room'] ?? 'lobby', body, { event: 'chat.message' });
    return ctx.json({ ok: true }, { status: 202 });
  });

  app.get('/api/rooms/:room/presence', async (ctx) => {
    const members = await hub.getClusterPresence(ctx.params['room'] ?? 'lobby');
    return ctx.json({ count: members.length, members });
  });

  return { app, hub };
}
```

**Cloudflare Durable Object Room (`src/durable-object.ts`)**

```ts
import {
  createDurableObjectRoomHandler,
  type DurableObjectRoomHandler,
  type DurableObjectRoomMemberAttachment,
  type DurableObjectStateLike,
  type DurableObjectWebSocketLike,
} from '@forge-fr/http/realtime';

export class ChatRoomDurableObject {
  private readonly handler: DurableObjectRoomHandler;

  public constructor(state: DurableObjectStateLike, env: { ROOM_SHARED_SECRET?: string }) {
    this.handler = createDurableObjectRoomHandler({
      state,
      ...(env.ROOM_SHARED_SECRET ? { authSecret: env.ROOM_SHARED_SECRET } : {}),
    });
  }

  public acceptSocket(ws: DurableObjectWebSocketLike, attachment: DurableObjectRoomMemberAttachment) {
    this.handler.acceptSocket(ws, attachment);
  }

  public fetch(request: Request): Promise<Response> {
    return this.handler.fetch(request);
  }

  public webSocketClose(ws: DurableObjectWebSocketLike): void {
    this.handler.removeSocket(ws);
  }
}
```

- [Example: Horizontally Scaled Realtime Chat Cluster](https://github.com/forge-fr/forgejs/tree/main/examples/realtime-chat-cluster) — Multi-node SSE + presence cluster starter with Redis Streams / PostgreSQL / NATS and Durable Object room handler.

## SSE reconnect replay with Last-Event-ID

Use createSseEventBuffer() together with extractLastEventId(ctx) so browser EventSource clients that briefly drop offline automatically receive missed events in order on reconnect.

**File: `src/sse-replay.ts`**

```ts
import {
  createHttpApp,
  createSseEventBuffer,
  createSseResponse,
  extractLastEventId,
} from '@forge-fr/http';

const app = createHttpApp();
const buffer = createSseEventBuffer<{ status: string }>({
  maxEvents: 256,
  ttlMs: 5 * 60_000,
});

// Record events as your service produces them
buffer.append({ event: 'deploy', data: { status: 'building' } });
buffer.append({ event: 'deploy', data: { status: 'live' } });

app.get('/api/deployments/stream', (ctx) => {
  const lastEventId = extractLastEventId(ctx);
  return createSseResponse(async (stream) => {
    // Replays only events strictly newer than the client's Last-Event-ID
    buffer.replayTo(stream, lastEventId);
    stream.close();
  });
});
```
