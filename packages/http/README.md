# @forge-fr/http

Web Standards HTTP engine for **ForgeJS**, built on standard `Request`, `Response`, `Headers`, `URL`, `ReadableStream`, and `AbortSignal` with zero Node.js or Bun runtime-specific imports.

## Features

- **`createHttpApp()`** unifying `@forge-fr/core` (7-stage kernel, DI, modules) and `@forge-fr/router` (radix-tree matching, groups, RFC 405 `Allow`).
- **`ForgeContext`** with lazy request-scoped DI (`ctx.resolve()`), symbol-backed `ContextKey<T>` typed state, null-prototype `params` and `query`, correlation `requestId`, child `logger`, and ergonomic response builders (`json`, `jsonString`, `text`, `html`, `bytes`, `binary`, `download`, `empty`, `redirect`, `stream`, `sse`).
- **Deterministic Tiered Middleware:** `global → module → group → route` sorted by ascending numeric priority with registration-order tie-breaking, double-`next()` detection (`ForgeMiddlewareError`), and post-commit mutation protection (`ResponseCommittedError`).
- **7 HTTP Lifecycle Hooks:** `onRequest`, `preValidation`, `preHandler`, `preSerialization`, `onSend`, `onError`, and `onResponse`.
- **Bounded Body, Streaming Multipart & Node Stream Uploads:** Streaming byte enforcement (`413 PayloadTooLargeError`), prototype-pollution key stripping for JSON/forms, strict field/file/size limits with magic-byte validation (`verifyUploadMagicBytes()`), plus zero-dependency Node `IncomingMessage` helpers (`readNodeMultipartStream()`, `parseNodeMultipart()`, `nodeRequestToWebRequest()`) as an alternative to `multer`.
- **Content Negotiation & SSE:** RFC 9110 `Accept` quality/specificity negotiation (`ctx.accepts()`) and CRLF-safe Server-Sent Events (`ctx.sse()`).
- **Native Edge & Cloudflare Workers `Response`:** Automatically emits true native `globalThis.Response` instances on Bun, Deno, and Cloudflare Workers (`workerd`), and exports `toNativeResponse()` to normalize any `FastResponse` cleanly across strict WebIDL boundaries.

## Usage

```ts
import { createHttpApp, parseNodeMultipart } from '@forge-fr/http';

const app = createHttpApp();

app.get('/users/:id', (ctx) => {
  return ctx.json({ id: ctx.params.id });
});

// Zero-stringify fast path when sending pre-serialized JSON payloads:
app.get('/health', (ctx) => {
  return ctx.jsonString('{"ok":true}');
});

await app.start();
const response = await app.fetch(new Request('http://localhost/users/42'));

// Or parse multipart uploads directly from Node IncomingMessage / Express req:
// const { fields, files } = await parseNodeMultipart(req, {
//   maxFileBytes: 2 * 1024 * 1024,
//   allowedExtensions: ['.png', '.webp'],
//   verifyMagicBytes: true,
// });
```

## License

MIT
