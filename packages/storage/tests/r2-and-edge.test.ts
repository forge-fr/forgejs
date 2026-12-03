import { describe, expect, it } from 'vitest';
import { secret } from '@forge-fr/core';
import {
  StorageObjectNotFoundError,
  StoragePathError,
  StorageValidationError,
  createR2StorageAdapter,
  type R2BucketLike,
  type R2ObjectBodyLike,
  type R2ObjectLike,
} from '@forge-fr/storage';
import * as StorageEdge from '@forge-fr/storage/edge';

function createInMemoryR2Bucket(): R2BucketLike {
  interface StoredEntry {
    key: string;
    bytes: Uint8Array;
    etag: string;
    uploaded: Date;
    httpMetadata?: { contentType?: string; cacheControl?: string };
    customMetadata?: Record<string, string>;
  }

  const store = new Map<string, StoredEntry>();

  function toMeta(entry: StoredEntry): R2ObjectLike {
    return {
      key: entry.key,
      size: entry.bytes.byteLength,
      etag: entry.etag,
      uploaded: entry.uploaded,
      ...(entry.httpMetadata ? { httpMetadata: entry.httpMetadata } : {}),
      ...(entry.customMetadata ? { customMetadata: entry.customMetadata } : {}),
    };
  }

  function toBody(entry: StoredEntry): R2ObjectBodyLike {
    return {
      ...toMeta(entry),
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(entry.bytes));
          controller.close();
        },
      }),
      async arrayBuffer() {
        const copy = new Uint8Array(entry.bytes.byteLength);
        copy.set(entry.bytes);
        return copy.buffer;
      },
      async bytes() {
        return new Uint8Array(entry.bytes);
      },
      async text() {
        return new TextDecoder().decode(entry.bytes);
      },
    };
  }

  return {
    async head(key) {
      const entry = store.get(key);
      return entry ? toMeta(entry) : null;
    },
    async get(key) {
      const entry = store.get(key);
      return entry ? toBody(entry) : null;
    },
    async put(key, value, options) {
      let bytes: Uint8Array;
      if (value === null) {
        bytes = new Uint8Array(0);
      } else if (typeof value === 'string') {
        bytes = new TextEncoder().encode(value);
      } else if (value instanceof ArrayBuffer) {
        bytes = new Uint8Array(value.slice(0));
      } else if (ArrayBuffer.isView(value)) {
        bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice();
      } else {
        const reader = value.getReader();
        const chunks: Uint8Array[] = [];
        let total = 0;
        for (;;) {
          const { done, value: chunk } = await reader.read();
          if (done) break;
          if (chunk) {
            chunks.push(chunk);
            total += chunk.byteLength;
          }
        }
        bytes = new Uint8Array(total);
        let offset = 0;
        for (const chunk of chunks) {
          bytes.set(chunk, offset);
          offset += chunk.byteLength;
        }
      }

      const entry: StoredEntry = {
        key,
        bytes,
        etag: `r2-${key.length}-${bytes.byteLength}`,
        uploaded: new Date(),
        ...(options?.httpMetadata ? { httpMetadata: { ...options.httpMetadata } } : {}),
        ...(options?.customMetadata ? { customMetadata: { ...options.customMetadata } } : {}),
      };
      store.set(key, entry);
      return toMeta(entry);
    },
    async delete(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) {
        store.delete(k);
      }
    },
    async list(options) {
      const prefix = options?.prefix ?? '';
      const limit = options?.limit ?? 1000;
      const offset = options?.cursor ? Number.parseInt(options.cursor, 10) : 0;

      const sorted = Array.from(store.values())
        .filter((e) => prefix.length === 0 || e.key.startsWith(prefix))
        .sort((a, b) => a.key.localeCompare(b.key));

      const slice = sorted.slice(offset, offset + limit).map(toMeta);
      const nextOffset = offset + slice.length;
      const truncated = nextOffset < sorted.length;

      return {
        objects: slice,
        truncated,
        ...(truncated ? { cursor: String(nextOffset) } : {}),
      };
    },
  };
}

describe('Cloudflare R2 Edge-native StorageAdapter', () => {
  const PNG_HEADER = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);

  it('supports put, get, head, exists, delete, keyPrefix isolation, and cursor-paginated list', async () => {
    const bucket = createInMemoryR2Bucket();
    const storage = createR2StorageAdapter({
      bucket,
      keyPrefix: 'tenants/acme',
      allowedMimeTypes: ['image/png', 'text/plain'],
      verifyMagicBytes: true,
      maxObjectBytes: 1024,
    });

    await storage.connect();
    expect(storage.driver).toBe('r2');
    expect(await storage.ping()).toBe(true);

    const putMeta = await storage.put('avatars/logo.png', PNG_HEADER, {
      contentType: 'image/png',
      metadata: { owner: 'u_42', ['__proto__']: 'evil' } as Record<string, string>,
    });

    expect(putMeta.key).toBe('avatars/logo.png');
    expect(putMeta.size).toBe(PNG_HEADER.byteLength);
    expect(putMeta.contentType).toBe('image/png');
    expect(putMeta.metadata).toEqual({ owner: 'u_42' });
    // Verify prefix is applied inside R2 bucket
    expect(await bucket.head('tenants/acme/avatars/logo.png')).not.toBeNull();

    expect(await storage.exists('avatars/logo.png')).toBe(true);
    const obj = await storage.get('avatars/logo.png');
    expect(Array.from(await obj.bytes())).toEqual(Array.from(PNG_HEADER));

    // Stream read
    const reader = obj.stream().getReader();
    const first = await reader.read();
    expect(first.done).toBe(false);
    expect(first.value?.byteLength).toBe(PNG_HEADER.byteLength);

    await storage.put('notes/a.txt', 'alpha', { contentType: 'text/plain' });
    await storage.put('notes/b.txt', 'beta', { contentType: 'text/plain' });

    const page1 = await storage.list({ prefix: 'notes/', limit: 1 });
    expect(page1.objects.map((o) => o.key)).toEqual(['notes/a.txt']);
    expect(page1.nextCursor).toBeDefined();

    const page2 = await storage.list({ prefix: 'notes/', limit: 1, cursor: page1.nextCursor! });
    expect(page2.objects.map((o) => o.key)).toEqual(['notes/b.txt']);
    expect(page2.nextCursor).toBeUndefined();

    expect(await storage.delete('notes/a.txt')).toBe(true);
    expect(await storage.delete('notes/a.txt')).toBe(false);
    await expect(storage.get('notes/a.txt')).rejects.toBeInstanceOf(StorageObjectNotFoundError);

    await storage.disconnect();
  });

  it('enforces key traversal protection, MIME allowlist, magic bytes, and maxObjectBytes', async () => {
    const bucket = createInMemoryR2Bucket();
    const storage = createR2StorageAdapter({
      bucket,
      allowedMimeTypes: ['image/png'],
      verifyMagicBytes: true,
      maxObjectBytes: 16,
    });

    await expect(storage.put('../escape.png', PNG_HEADER, { contentType: 'image/png' }))
      .rejects.toBeInstanceOf(StoragePathError);

    await expect(storage.put('doc.txt', 'hello', { contentType: 'text/plain' }))
      .rejects.toBeInstanceOf(StorageValidationError);

    await expect(storage.put('spoof.png', '<html>alert(1)</html>', { contentType: 'image/png' }))
      .rejects.toBeInstanceOf(StorageValidationError);

    await expect(storage.put('huge.png', new Uint8Array(64), { contentType: 'image/png' }))
      .rejects.toBeInstanceOf(StorageValidationError);
  });

  it('generates HMAC-SHA256 signed URLs with HTTPS enforcement', async () => {
    const bucket = createInMemoryR2Bucket();

    expect(() =>
      createR2StorageAdapter({
        bucket,
        publicBaseUrl: 'http://assets.example.com',
        signingKey: secret('sign-secret'),
      }),
    ).toThrow(StorageValidationError);

    const storage = createR2StorageAdapter({
      bucket,
      keyPrefix: 'prod',
      publicBaseUrl: 'https://assets.example.com/',
      signingKey: secret('r2-signing-key'),
    });

    const signed = await storage.getSignedUrl!('invoices/2026/inv 1.pdf', {
      expiresInSeconds: 120,
      method: 'GET',
    });
    expect(signed).toMatch(
      /^https:\/\/assets\.example\.com\/prod\/invoices\/2026\/inv%201\.pdf\?method=GET&expires=\d+&signature=[0-9a-f]{64}$/,
    );
  });
});

describe('@forge-fr/storage/edge subpath export', () => {
  it('exposes R2, S3, and Memory adapters while excluding node:fs createLocalStorageAdapter', () => {
    expect(typeof StorageEdge.createR2StorageAdapter).toBe('function');
    expect(typeof StorageEdge.createS3StorageAdapter).toBe('function');
    expect(typeof StorageEdge.createMemoryStorageAdapter).toBe('function');
    expect('createLocalStorageAdapter' in StorageEdge).toBe(false);
  });
});
