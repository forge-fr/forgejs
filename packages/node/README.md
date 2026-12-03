# @forge-fr/node

Native Node.js (`node:http`) runtime adapter for **ForgeJS**.

## Features

- Translates Node.js `IncomingMessage` / `ServerResponse` to and from Web Standards `Request` / `Response` with zero third-party runtime dependencies.
- **`toNodeHandler()` & `createNodeMiddleware()`:** Mount any `ForgeHttpApp` or Fetch handler directly onto `http.createServer()`, Express (`app.use('/api', createNodeMiddleware(forgeApp))`), Connect, or Vite `vite.middlewares` (`onNotFound: 'next'` fallback).
- Backpressure-safe `ReadableStream` piping for chunked responses and Server-Sent Events (SSE).
- Multi-value `Set-Cookie` preservation (`headers.getSetCookie()`).
- Client disconnect/abort propagation to `ctx.signal`.
- Adapter-level `maxBodyBytes` enforcement and sanitized `Host` header handling.
- Graceful connection draining (`closeIdleConnections()` + timeout fallback to `closeAllConnections()`).

## Usage

### Standalone Node.js Server

```ts
import { createHttpApp } from '@forge-fr/http';
import { createNodeAdapter } from '@forge-fr/node';

const app = createHttpApp({ adapter: createNodeAdapter() });
app.get('/health', (ctx) => ctx.json({ ok: true }));

const addr = await app.listen({ port: 3000, host: '127.0.0.1' });
console.log(`Listening on ${addr.url}`);
```

### Mounting on Express, `http.Server`, or `vite.middlewares`

```ts
import { createServer } from 'node:http';
import { createHttpApp } from '@forge-fr/http';
import { createNodeMiddleware, toNodeHandler } from '@forge-fr/node';

const forgeApp = createHttpApp();
forgeApp.get('/api/health', (ctx) => ctx.json({ ok: true }));
await forgeApp.start();

// Raw http.Server
const server = createServer(toNodeHandler(forgeApp));

// Express / Connect / Vite dev server middleware (passes 404s to next())
const expressOrViteMiddleware = createNodeMiddleware(forgeApp, { useOriginalUrl: true });
```

## License

MIT
