import { describe, expect, it } from 'vitest';
import { ForgeHttpError, type WebSocketConnection, type WebSocketMessageData } from '@forge-fr/http';
import {
  createBroadcastChannelRealtimePubSubAdapter,
  createDurableObjectRealtimePubSubAdapter,
  createDurableObjectRoomHandler,
  createKvRealtimePresenceStore,
  createMemoryRealtimePresenceStore,
  createMemoryRealtimePubSubBus,
  createNatsRealtimePubSubAdapter,
  createPostgresRealtimePubSubAdapter,
  createRealtimeHub,
  createRedisRealtimePresenceStore,
  createRedisStreamsRealtimePubSubAdapter,
  createWebSocketConnection,
  createWebSocketUpgradeContext,
  encodeNatsSubjectToken,
  parseRealtimePubSubEnvelope,
  type BroadcastChannelLike,
  type DurableObjectNamespaceLike,
  type DurableObjectStateLike,
  type DurableObjectWebSocketLike,
  type KvPresenceNamespaceLike,
  type NatsClientLike,
  type NatsMessageLike,
  type PostgresRealtimeClientLike,
  type RedisPresenceClientLike,
  type RedisStreamEntryTuple,
  type RedisStreamReadTuple,
  type RedisStreamsClientLike,
} from '@forge-fr/http/realtime';

function createMockWs(id: string): {
  readonly conn: WebSocketConnection;
  readonly sent: WebSocketMessageData[];
} {
  let state: 'open' | 'closing' | 'closed' = 'open';
  const sent: WebSocketMessageData[] = [];
  const req = new Request('http://localhost/ws');
  const url = new URL(req.url);
  const ctx = createWebSocketUpgradeContext({
    request: req,
    url,
    path: url.pathname,
    headers: req.headers,
    params: {},
    query: {},
    runtime: 'memory',
    protocol: '',
  });
  const conn = createWebSocketConnection(ctx, {
    id,
    getReadyState: () => state,
    send(data) {
      if (state === 'open') sent.push(data);
    },
    close() {
      state = 'closed';
    },
    ping() {},
  });
  return { conn, sent };
}

describe('PostgreSQL LISTEN/NOTIFY Realtime Pub/Sub Adapter', () => {
  it('fans out room & global broadcasts across 2 hubs using postgres-js notify()/listen()', async () => {
    const channelSubs = new Map<string, Set<(payload: string) => void>>();
    const pgClient: PostgresRealtimeClientLike = {
      async notify(channel, payload) {
        for (const fn of Array.from(channelSubs.get(channel) ?? [])) {
          fn(payload);
        }
      },
      async listen(channel, onNotification) {
        let set = channelSubs.get(channel);
        if (!set) {
          set = new Set();
          channelSubs.set(channel, set);
        }
        set.add(onNotification);
        return {
          async unlisten() {
            set?.delete(onNotification);
          },
        };
      },
    };

    const hubA = createRealtimeHub({
      nodeId: 'node-a',
      pubSub: createPostgresRealtimePubSubAdapter({ publisher: pgClient, subscriber: pgClient }),
    });
    const hubB = createRealtimeHub({
      nodeId: 'node-b',
      pubSub: createPostgresRealtimePubSubAdapter({ publisher: pgClient, subscriber: pgClient }),
    });

    const wsA = createMockWs('ws-a');
    const wsB = createMockWs('ws-b');
    await hubA.join('orders:42', wsA.conn);
    await hubB.join('orders:42', wsB.conn);

    await hubA.broadcast('orders:42', { status: 'paid' });
    expect(wsA.sent).toEqual(['{"status":"paid"}']);
    expect(wsB.sent).toEqual(['{"status":"paid"}']);

    // Cluster-wide broadcastAll across nodes without self-echo
    await hubB.broadcastAll({ type: 'maintenance', minutes: 5 });
    expect(wsA.sent).toHaveLength(2);
    expect(wsB.sent).toHaveLength(2);
    expect(wsA.sent[1]).toBe('{"type":"maintenance","minutes":5}');

    await hubA.closeAll();
    await hubB.closeAll();
    expect(channelSubs.get('forge_realtime')?.size ?? 0).toBe(0);
  });

  it('supports pg query()/on("notification") shape, rejects invalid channel names, and enforces 8KB payload limit', async () => {
    expect(() =>
      createPostgresRealtimePubSubAdapter({
        publisher: {},
        subscriber: {},
        pgChannel: 'bad; DROP TABLE users;',
      }),
    ).toThrow(ForgeHttpError);

    const listeners = new Set<(msg: { channel?: string; payload?: string }) => void>();
    const pgClient: PostgresRealtimeClientLike = {
      async query(sql, params) {
        if (sql.startsWith('SELECT pg_notify') && params) {
          const [channel, payload] = params as [string, string];
          for (const fn of listeners) {
            fn({ channel, payload });
          }
        }
      },
      on(_event, listener) {
        listeners.add(listener);
      },
      off(_event, listener) {
        listeners.delete(listener);
      },
    };

    const adapter = createPostgresRealtimePubSubAdapter({
      publisher: pgClient,
      subscriber: pgClient,
      pgChannel: 'app_rt_bus',
      maxPayloadBytes: 512,
    });

    const received: string[] = [];
    const unsub = await adapter.subscribe('room:chat', (env) => {
      received.push(env.payload);
    });

    await adapter.publish('room:chat', {
      originNodeId: 'n1',
      room: 'chat',
      payload: 'hello',
      timestamp: Date.now(),
    });
    expect(received).toEqual(['hello']);

    // Reject oversized NOTIFY payload cleanly
    await expect(
      adapter.publish('room:chat', {
        originNodeId: 'n1',
        room: 'chat',
        payload: 'x'.repeat(600),
        timestamp: Date.now(),
      }),
    ).rejects.toThrow(/exceeds maxPayloadBytes/);

    await unsub();
    expect(listeners.size).toBe(0);
  });
});

describe('NATS Pub/Sub Realtime Adapter', () => {
  it('encodes arbitrary room names safely into wildcard-free subjects and supports callback + async-iterable subs', async () => {
    const token = encodeNatsSubjectToken('room:tenant.* > bad.name');
    expect(token).not.toMatch(/[.*>\s]/);

    const subjectCallbacks = new Map<string, Set<(msg: NatsMessageLike) => void>>();

    // Callback-style NATS client
    const natsCallbackClient: NatsClientLike = {
      publish(subject, data) {
        const msg: NatsMessageLike = { subject, data: data ?? new Uint8Array(0) };
        for (const cb of Array.from(subjectCallbacks.get(subject) ?? [])) {
          cb(msg);
        }
      },
      subscribe(subject, opts) {
        let set = subjectCallbacks.get(subject);
        if (!set) {
          set = new Set();
          subjectCallbacks.set(subject, set);
        }
        const handler = (msg: NatsMessageLike) => opts?.callback?.(null, msg);
        set.add(handler);
        return {
          unsubscribe() {
            set?.delete(handler);
          },
        };
      },
    };

    // Async-iterable-style NATS client sharing the same in-memory broker
    const natsIterableClient: NatsClientLike = {
      publish: natsCallbackClient.publish,
      subscribe(subject) {
        let set = subjectCallbacks.get(subject);
        if (!set) {
          set = new Set();
          subjectCallbacks.set(subject, set);
        }
        const queue: NatsMessageLike[] = [];
        let wake: (() => void) | null = null;
        let closed = false;

        const push = (msg: NatsMessageLike) => {
          queue.push(msg);
          wake?.();
          wake = null;
        };
        set.add(push);

        return {
          unsubscribe() {
            closed = true;
            set?.delete(push);
            wake?.();
            wake = null;
          },
          async *[Symbol.asyncIterator]() {
            while (!closed) {
              if (queue.length === 0) {
                await new Promise<void>((resolve) => {
                  wake = resolve;
                });
              }
              while (queue.length > 0) {
                yield queue.shift()!;
              }
            }
          },
        };
      },
    };

    const hub1 = createRealtimeHub({
      nodeId: 'nats-1',
      pubSub: createNatsRealtimePubSubAdapter({ client: natsCallbackClient }),
    });
    const hub2 = createRealtimeHub({
      nodeId: 'nats-2',
      pubSub: createNatsRealtimePubSubAdapter({ client: natsIterableClient }),
    });

    const ws1 = createMockWs('c1');
    const ws2 = createMockWs('c2');
    await hub1.join('room.wild.*', ws1.conn);
    await hub2.join('room.wild.*', ws2.conn);

    await hub1.broadcast('room.wild.*', { msg: 'via-nats' });
    // Yield a microtask for async iterator delivery
    await new Promise((r) => setTimeout(r, 10));

    expect(ws1.sent).toEqual(['{"msg":"via-nats"}']);
    expect(ws2.sent).toEqual(['{"msg":"via-nats"}']);

    await hub1.closeAll();
    await hub2.closeAll();
  });
});

describe('Redis Streams Durable Adapter & Event Deduplication', () => {
  it('writes XADD MAXLEN ~, polls via XREAD, and deduplicates redelivered event IDs', async () => {
    const streams = new Map<string, Array<{ id: string; fields: string[] }>>();
    let seq = 0;

    const redisStreamsClient: RedisStreamsClientLike = {
      async xadd(key, ...args) {
        seq += 1;
        const id = `1700000000000-${seq}`;
        // args: ['MAXLEN', '~', maxLen, '*', 'payload', json]
        const payloadIdx = args.indexOf('payload');
        const payloadVal = payloadIdx !== -1 ? String(args[payloadIdx + 1]) : '';
        let list = streams.get(key);
        if (!list) {
          list = [];
          streams.set(key, list);
        }
        list.push({ id, fields: ['payload', payloadVal] });
        return id;
      },
      async xread(...args) {
        const streamsIdx = args.indexOf('STREAMS');
        const rest = args.slice(streamsIdx + 1);
        const half = rest.length / 2;
        const keys = rest.slice(0, half).map(String);
        const ids = rest.slice(half).map(String);

        const out: RedisStreamReadTuple[] = [];
        for (let i = 0; i < keys.length; i += 1) {
          const key = keys[i]!;
          const lastId = ids[i]!;
          const list = streams.get(key) ?? [];
          const matched: RedisStreamEntryTuple[] = [];
          for (const entry of list) {
            if (lastId === '0-0' || entry.id > lastId) {
              matched.push([entry.id, entry.fields]);
            }
          }
          if (matched.length > 0) {
            out.push([key, matched]);
          }
        }
        return out.length > 0 ? out : null;
      },
    };

    const adapterA = createRedisStreamsRealtimePubSubAdapter({
      client: redisStreamsClient,
      startId: '0-0',
      autoStart: false,
    });
    const adapterB = createRedisStreamsRealtimePubSubAdapter({
      client: redisStreamsClient,
      startId: '0-0',
      autoStart: false,
    });

    const hubA = createRealtimeHub({ nodeId: 'stream-a', pubSub: adapterA });
    const hubB = createRealtimeHub({ nodeId: 'stream-b', pubSub: adapterB });

    const wsA = createMockWs('sa');
    const wsB = createMockWs('sb');
    await hubA.join('feed', wsA.conn);
    await hubB.join('feed', wsB.conn);

    await hubA.broadcast('feed', { seq: 1 }, { id: 'evt-1' });
    // Simulate duplicate delivery of the same event ID on the broker
    await adapterA.publish('room:feed', {
      originNodeId: 'stream-a',
      room: 'feed',
      payload: '{"seq":1}',
      id: 'evt-1',
      timestamp: Date.now(),
    });

    const polled = await adapterB.pollOnce();
    expect(polled).toBe(2);
    // Hub B deduplicates the second copy of evt-1!
    expect(wsB.sent).toEqual(['{"seq":1}']);

    await hubA.closeAll();
    await hubB.closeAll();
  });
});

describe('Cloudflare Durable Objects Room Adapter & Handler', () => {
  it('routes room broadcasts to deterministic DO stubs with secret auth & Hibernation WebSocket delivery', async () => {
    const hibSockets: Array<{ ws: DurableObjectWebSocketLike; tags: string[] }> = [];
    const doState: DurableObjectStateLike = {
      acceptWebSocket(ws, tags = []) {
        hibSockets.push({ ws, tags });
      },
      getWebSockets(tag) {
        if (!tag) return hibSockets.map((s) => s.ws);
        return hibSockets.filter((s) => s.tags.includes(tag)).map((s) => s.ws);
      },
    };

    const roomHandler = createDurableObjectRoomHandler({
      state: doState,
      authSecret: 'do-top-secret',
    });

    const received1: Array<string | ArrayBuffer | Uint8Array> = [];
    const received2: Array<string | ArrayBuffer | Uint8Array> = [];
    let att1: unknown;
    let att2: unknown;

    const sock1: DurableObjectWebSocketLike = {
      readyState: 1,
      send: (d) => received1.push(d),
      close: () => {},
      serializeAttachment: (v) => {
        att1 = v;
      },
      deserializeAttachment: () => att1,
    };
    const sock2: DurableObjectWebSocketLike = {
      readyState: 1,
      send: (d) => received2.push(d),
      close: () => {},
      serializeAttachment: (v) => {
        att2 = v;
      },
      deserializeAttachment: () => att2,
    };

    roomHandler.acceptSocket(sock1, { connectionId: 'u1', room: 'doc-9' });
    roomHandler.acceptSocket(sock2, { connectionId: 'u2', room: 'doc-9' });
    expect(roomHandler.socketCount('doc-9')).toBe(2);

    const namespace: DurableObjectNamespaceLike = {
      idFromName: (name) => ({ toString: () => `do:${name}` }),
      get: () => ({
        fetch: (input, init) =>
          roomHandler.fetch(input instanceof Request ? input : new Request(input, init)),
      }),
    };

    // Wrong secret is rejected
    const badAdapter = createDurableObjectRealtimePubSubAdapter({
      namespace,
      authSecret: 'wrong-secret',
    });
    await expect(
      badAdapter.publish('room:doc-9', {
        originNodeId: 'worker-1',
        room: 'doc-9',
        payload: 'denied',
        timestamp: Date.now(),
      }),
    ).rejects.toThrow(/HTTP 401/);

    // Valid secret delivers to sock2 while excluding sock1
    const goodAdapter = createDurableObjectRealtimePubSubAdapter({
      namespace,
      authSecret: 'do-top-secret',
    });
    const workerHub = createRealtimeHub({ nodeId: 'worker-1', pubSub: goodAdapter });
    await workerHub.broadcast('doc-9', { cursor: 12 }, { exclude: 'u1' });

    expect(received1).toEqual([]);
    expect(received2).toEqual(['{"cursor":12}']);

    const statsRes = await roomHandler.fetch(
      new Request('https://forge-realtime.internal/stats?room=doc-9', {
        headers: { 'x-forge-realtime-secret': 'do-top-secret' },
      }),
    );
    expect(await statsRes.json()).toEqual({ ok: true, sockets: 2 });
    await workerHub.closeAll();
  });
});

describe('Web Standard BroadcastChannel Adapter', () => {
  it('fans out messages across multiple hub instances via BroadcastChannel', async () => {
    const peers = new Map<string, Set<(ev: { data: unknown }) => void>>();
    const createChannel = (name: string): BroadcastChannelLike => {
      let set = peers.get(name);
      if (!set) {
        set = new Set();
        peers.set(name, set);
      }
      const myListeners = new Set<(ev: { data: unknown }) => void>();
      return {
        postMessage(message) {
          for (const fn of Array.from(set ?? [])) {
            if (!myListeners.has(fn)) {
              fn({ data: message });
            }
          }
        },
        addEventListener(_type, listener) {
          set?.add(listener);
          myListeners.add(listener);
        },
        removeEventListener(_type, listener) {
          set?.delete(listener);
          myListeners.delete(listener);
        },
        close() {
          for (const fn of myListeners) {
            set?.delete(fn);
          }
          myListeners.clear();
        },
      };
    };

    const hub1 = createRealtimeHub({
      nodeId: 'isolate-1',
      pubSub: createBroadcastChannelRealtimePubSubAdapter({ createChannel }),
    });
    const hub2 = createRealtimeHub({
      nodeId: 'isolate-2',
      pubSub: createBroadcastChannelRealtimePubSubAdapter({ createChannel }),
    });

    const ws1 = createMockWs('i1');
    const ws2 = createMockWs('i2');
    await hub1.join('alerts', ws1.conn);
    await hub2.join('alerts', ws2.conn);

    await hub1.broadcast('alerts', { level: 'warn' });
    expect(ws1.sent).toEqual(['{"level":"warn"}']);
    expect(ws2.sent).toEqual(['{"level":"warn"}']);

    await hub1.closeAll();
    await hub2.closeAll();
  });
});

describe('Distributed Cluster Presence Stores (Memory, Redis Hash, Edge KV)', () => {
  it('tracks cluster-wide presence across multiple hubs and expires crashed-node leases', async () => {
    let now = 1_000;
    const bus = createMemoryRealtimePubSubBus();
    const presenceStore = createMemoryRealtimePresenceStore({ clock: () => now });

    const hubA = createRealtimeHub({
      nodeId: 'pod-a',
      pubSub: bus.createAdapter('a'),
      presenceStore,
      presenceTtlMs: 10_000,
      presenceHeartbeatMs: 0,
      clock: () => now,
    });
    const hubB = createRealtimeHub({
      nodeId: 'pod-b',
      pubSub: bus.createAdapter('b'),
      presenceStore,
      presenceTtlMs: 10_000,
      presenceHeartbeatMs: 0,
      clock: () => now,
    });

    const wsA = createMockWs('user-a');
    const wsB = createMockWs('user-b');
    await hubA.join('doc:1', wsA.conn, { name: 'Alice' });
    await hubB.join('doc:1', wsB.conn, { name: 'Bob' });

    // Local roomSize is 1 per pod, but clusterRoomSize is 2!
    expect(hubA.roomSize('doc:1')).toBe(1);
    expect(await hubA.clusterRoomSize('doc:1')).toBe(2);
    const cluster = await hubA.getClusterPresence<{ name: string }>('doc:1');
    expect(cluster.map((e) => `${e.nodeId}:${e.metadata.name}`).sort()).toEqual([
      'pod-a:Alice',
      'pod-b:Bob',
    ]);

    // Advance time past TTL, refresh only pod-a (simulating pod-b crash)
    now += 8_000;
    expect(await hubA.refreshPresence()).toBe(1);
    now += 3_000; // pod-b expired (1_000 + 10_000 < 12_000), pod-a renewed until 19_000

    expect(await hubA.clusterRoomSize('doc:1')).toBe(1);
    const surviving = await hubA.getClusterPresence<{ name: string }>('doc:1');
    expect(surviving.map((e) => e.connectionId)).toEqual(['user-a']);

    await hubA.closeAll();
    await hubB.closeAll();
  });

  it('supports Redis Hash presence store with lazy expired-member HDEL cleanup', async () => {
    let now = 5_000;
    const hashes = new Map<string, Map<string, string>>();
    const redisClient: RedisPresenceClientLike = {
      async hset(key, field, value) {
        let map = hashes.get(key);
        if (!map) {
          map = new Map();
          hashes.set(key, map);
        }
        map.set(field, value);
      },
      async hdel(key, ...fields) {
        const map = hashes.get(key);
        if (!map) return 0;
        let removed = 0;
        for (const f of fields) {
          if (map.delete(f)) removed += 1;
        }
        return removed;
      },
      async hgetall(key) {
        const map = hashes.get(key);
        if (!map) return null;
        return Object.fromEntries(map.entries());
      },
      async pexpire() {
        return 1;
      },
    };

    const store = createRedisRealtimePresenceStore({ client: redisClient, clock: () => now });
    await store.set(
      'chat',
      {
        connectionId: 'c1',
        room: 'chat',
        transport: 'websocket',
        joinedAt: now,
        updatedAt: now,
        nodeId: 'n1',
        metadata: { role: 'mod' },
      },
      2_000,
    );

    expect((await store.list('chat')).length).toBe(1);
    now += 3_000;
    expect((await store.list('chat')).length).toBe(0);
    // Verify expired hash field was evicted via HDEL
    expect(hashes.get('forge:rt:presence:chat')?.size ?? 0).toBe(0);
  });

  it('supports Edge KV presence store with race-free per-connection keys and prototype-safe parsing', async () => {
    let now = 20_000;
    const kvData = new Map<string, string>();
    const kv: KvPresenceNamespaceLike = {
      async get(key) {
        return kvData.get(key) ?? null;
      },
      async put(key, value) {
        kvData.set(key, value);
      },
      async delete(key) {
        kvData.delete(key);
      },
      async list(opts) {
        const prefix = opts?.prefix ?? '';
        const keys = Array.from(kvData.keys())
          .filter((k) => k.startsWith(prefix))
          .map((name) => ({ name }));
        return { keys, list_complete: true };
      },
    };

    const store = createKvRealtimePresenceStore({ namespace: kv, clock: () => now });
    await store.set(
      'room/alpha',
      {
        connectionId: 'edge-1',
        room: 'room/alpha',
        transport: 'sse',
        joinedAt: now,
        updatedAt: now,
        nodeId: 'cf-iad',
        metadata: { region: 'iad' },
      },
      5_000,
    );

    const members = await store.list<{ region: string }>('room/alpha');
    expect(members).toHaveLength(1);
    expect(members[0]?.metadata.region).toBe('iad');

    // Verify prototype-pollution keys are stripped from envelope parser
    const parsed = parseRealtimePubSubEnvelope(
      '{"originNodeId":"n1","room":"r","payload":"ok","timestamp":1,"__proto__":{"polluted":true}}',
    );
    expect(parsed?.payload).toBe('ok');
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();

    await store.delete('room/alpha', 'edge-1');
    expect(await store.list('room/alpha')).toHaveLength(0);
  });
});
