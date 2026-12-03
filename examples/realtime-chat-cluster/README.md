# ForgeJS Horizontally Scalable Realtime Chat & Cluster Presence Starter

Multi-node realtime backend built on `@forge-fr/http/realtime` featuring:
- Cross-node `RealtimeHub` fan-out (`broadcast` + `broadcastAll`) with remote event-ID deduplication
- Cluster-wide TTL-leased presence (`getClusterPresence`)
- SSE room streaming with `Last-Event-ID` replay
- Drop-in Cloudflare Durable Objects Hibernation WebSocket room class (`src/durable-object.ts` + `wrangler.toml`)

## Quick Start

```bash
npm install
npm run dev
```

## Multi-Node Docker Compose

```bash
docker compose up --build
```
