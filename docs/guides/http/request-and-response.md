# Request & Response

> Safe size-limited body readers (1 MiB default), clean response helpers, built-in gzip/deflate compression, and ETag caching.

- **Section**: HTTP & API Development
- **Packages**: @forge-fr/http
- **Version**: v1.0.0
- **Updated**: 2026-11-28
- **HTML URL**: https://github.com/forge-fr/forgejs/docs/http/request-and-response
- **Markdown URL**: https://github.com/forge-fr/forgejs/docs/http/request-and-response.md
- **Source**: https://github.com/forge-fr/forgejs/blob/main/docs/http-and-validation.md

## Size-limited body readers, Node multipart streams & response helpers

- Built-in body readers (JSON, text, bytes, form URL-encoded, and multipart) enforce a 1 MiB default limit even when clients omit Content-Length.
- Requests larger than the limit stop streaming right away and return HTTP 413 Payload Too Large.
- For Node.js IncomingMessage or Express req streams, parseNodeMultipart(req, { verifyMagicBytes: true }) and readNodeMultipartStream() provide a zero-Multer one-liner with size bounds, filename sanitization, and magic-byte verification.
- Use ctx.json(), ctx.jsonString() (zero-stringify fast path for pre-serialized JSON), ctx.text(), ctx.html(), ctx.binary(), ctx.download(), ctx.stream(), ctx.empty(), and ctx.redirect() to build clean responses quickly.
- ctx.requestId is generated on demand when read or on errors (incoming ID headers are ignored unless trustRequestId: true).

## Built-in compression & ETag 304 caching

createCompressionMiddleware() compresses responses with standard Web CompressionStream (gzip or deflate) under safe size caps. createEtagMiddleware() generates SHA-256 ETags and returns 304 Not Modified when content has not changed.

**File: `src/http.ts`**

```ts
import {
  createCompressionMiddleware,
  createEtagMiddleware,
  createHttpApp,
} from '@forge-fr/http';

const app = createHttpApp();
app.use(createCompressionMiddleware({ thresholdBytes: 64, maxBytes: 1_048_576 }));
app.use(createEtagMiddleware());

app.get('/catalog', (ctx) =>
  ctx.json({ items: ['core', 'http', 'edge'], generatedAt: new Date().toISOString() }),
);
```

## Streaming multipart uploads & magic-byte checks

Process large file uploads without buffering the entire request in RAM using readMultipartStream(ctx.request) on any runtime (Node.js, Bun, or Edge), or parseNodeMultipart(req) for Node.js/Express streams. Pair with sanitizeUploadFilename() and verifyUploadMagicBytes() to prevent forged MIME types and directory traversal.

**Web Streams (Node / Bun / Edge) (`src/routes/upload.ts`)**

```ts
import {
  createHttpApp,
  readMultipartStream,
  sanitizeUploadFilename,
  verifyUploadMagicBytes,
} from '@forge-fr/http';

const app = createHttpApp();

app.post('/api/uploads', async (ctx) => {
  const uploaded: Array<{ name: string; size: number; mime: string }> = [];

  for await (const part of readMultipartStream(ctx.request, {
    maxFiles: 4,
    maxFileBytes: 5 * 1_048_576,
    allowedMimeTypes: ['image/png', 'image/jpeg', 'application/pdf'],
  })) {
    if (part.kind === 'file') {
      const bytes = await part.bytes();
      if (!verifyUploadMagicBytes(bytes, part.contentType)) {
        return ctx.json({ error: { code: 'INVALID_FILE_SIGNATURE', message: 'File signature mismatch' } }, { status: 415 });
      }
      uploaded.push({
        name: sanitizeUploadFilename(part.filename),
        size: bytes.byteLength,
        mime: part.contentType,
      });
    }
  }

  return ctx.json({ uploaded }, { status: 201 });
});
```

**Node.js / Express Helper (`src/node-upload.ts`)**

```ts
import { parseNodeMultipart } from '@forge-fr/http';
import type { IncomingMessage } from 'node:http';

export async function handleRawNodeUpload(req: IncomingMessage) {
  const { fields, files } = await parseNodeMultipart(req, {
    maxFiles: 3,
    maxFileBytes: 5 * 1_048_576,
    verifyMagicBytes: true,
  });

  return { fields, fileNames: files.map((f) => f.filename) };
}
```
