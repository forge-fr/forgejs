# @forge-fr/bun

> Bun server adapter powered by Bun.serve() with native routes static-route dispatch (staticRoutes: true default), WebSockets, in-flight request draining, and graceful shutdown.

- **Version**: v1.0.0
- **Layer**: Adapter Layer
- **Category**: runtime
- **Tarball**: 11.9 kB (16 files)
- **Internal deps**: @forge-fr/http
- **Runtime deps**: zero runtime dependencies
- **Peer deps**: none
- **HTML URL**: https://github.com/forge-fr/forgejs/api/bun
- **Markdown URL**: https://github.com/forge-fr/forgejs/api/bun.md

## Installation

```bash
# Add once to .npmrc: @forge-fr:registry=https://npm.pkg.github.com
npm install @forge-fr/bun
```

## Runtime & Error Semantics

- **Runtime**: Requires Bun >=1.4.0 (verified locally on Bun 1.4.4). Automatically selects pure-HTTP mode when no WebSocket routes exist and compiles parameterless routes directly into Bun.serve({ routes }) (staticRoutes: true by default; pass { staticRoutes: false } to opt out).
- **Errors**: Enforces maxRequestBodySize and clamped idleTimeout while draining active integer inFlightCount during shutdown.

## Usage Example

```ts
import { createHttpApp } from '@forge-fr/http';
import { createBunAdapter, attachProcessShutdown } from '@forge-fr/bun';

const app = createHttpApp();
app.get('/health', (ctx) => ctx.json({ ok: true }));

const server = await app.listen(createBunAdapter({ staticRoutes: true }), { host: '127.0.0.1', port: 3000 });
attachProcessShutdown(server);
```

## Public Exports

### Bun Runtime Adapter & Shutdown

- **Values**: `BunAdapter`, `createBunAdapter`, `attachProcessShutdown`
- **Types**: `BunAdapterOptions`, `BunRouteHandlerLike`, `BunServeLike`, `BunServeOptionsLike`, `BunServerLike`, `BunSocketAddressLike`, `ProcessLike`, `ProcessShutdownHandle`, `ProcessShutdownOptions`, `ProcessShutdownTarget`, `ShutdownSignal`
