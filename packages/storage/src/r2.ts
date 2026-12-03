import { isSecretValue } from '@forge-fr/core';
import { StorageError, StorageObjectNotFoundError, StorageValidationError } from './errors.js';
import type {
  R2ObjectBodyLike,
  R2ObjectLike,
  R2PutOptionsLike,
  R2StorageOptions,
  StorageAdapter,
  StorageListOptions,
  StorageListResult,
  StorageObject,
  StorageObjectMetadata,
  StoragePutOptions,
  StorageSignedUrlOptions,
  StorageUploadData,
} from './types.js';
import {
  canonicalizeStorageKey,
  computeSha256Hex,
  sanitizeUserMetadata,
  toArrayBufferCopy,
  validateObjectUpload,
} from './validation.js';

function normalizeOptionalPrefix(rawPrefix: string | undefined): string {
  if (rawPrefix === undefined) {
    return '';
  }
  const trimmed = rawPrefix.replace(/\/+$/, '');
  if (trimmed.length === 0) {
    return '';
  }
  return canonicalizeStorageKey(trimmed);
}

function normalizePublicBaseUrl(
  rawUrl: string | undefined,
  allowInsecureHttp: boolean,
): string | undefined {
  if (rawUrl === undefined) {
    return undefined;
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new StorageValidationError('R2 publicBaseUrl must be a valid URL');
  }
  if (parsed.protocol !== 'https:' && !(allowInsecureHttp && parsed.protocol === 'http:')) {
    throw new StorageValidationError(
      'R2 publicBaseUrl must use https:// (set allowInsecureHttp: true for local development only)',
    );
  }
  return parsed.toString().replace(/\/+$/, '');
}

function mapR2Metadata(
  obj: R2ObjectLike,
  logicalKey: string,
  fallbackContentType = 'application/octet-stream',
): StorageObjectMetadata {
  const cleanMeta = sanitizeUserMetadata(obj.customMetadata);
  const uploaded =
    obj.uploaded instanceof Date
      ? obj.uploaded
      : typeof obj.uploaded === 'string'
        ? new Date(obj.uploaded)
        : new Date();
  const etag = (obj.etag || obj.httpEtag || '').replace(/^"+|"+$/g, '');

  return {
    key: logicalKey,
    size: obj.size,
    etag,
    contentType: obj.httpMetadata?.contentType ?? fallbackContentType,
    lastModified: Number.isNaN(uploaded.getTime()) ? new Date() : uploaded,
    ...(cleanMeta !== undefined ? { metadata: cleanMeta } : {}),
  };
}

function wrapR2BodyObject(
  metadata: StorageObjectMetadata,
  bodyObj: R2ObjectBodyLike,
): StorageObject {
  return {
    metadata,
    async arrayBuffer(): Promise<ArrayBuffer> {
      return bodyObj.arrayBuffer();
    },
    async bytes(): Promise<Uint8Array> {
      if (typeof bodyObj.bytes === 'function') {
        return new Uint8Array(await bodyObj.bytes());
      }
      return new Uint8Array(await bodyObj.arrayBuffer());
    },
    async text(): Promise<string> {
      return bodyObj.text();
    },
    stream(): ReadableStream<Uint8Array> {
      if (bodyObj.body) {
        return bodyObj.body;
      }
      return new ReadableStream<Uint8Array>({
        async start(controller) {
          try {
            const ab = await bodyObj.arrayBuffer();
            controller.enqueue(new Uint8Array(ab));
            controller.close();
          } catch (err) {
            controller.error(err);
          }
        },
      });
    },
  };
}

async function hmacSha256Hex(secret: string, payload: string): Promise<string> {
  const keyBytes = new TextEncoder().encode(secret);
  const cryptoKey = await globalThis.crypto.subtle.importKey(
    'raw',
    toArrayBufferCopy(keyBytes),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await globalThis.crypto.subtle.sign(
    'HMAC',
    cryptoKey,
    toArrayBufferCopy(new TextEncoder().encode(payload)),
  );
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Creates an Edge-native Cloudflare R2 `StorageAdapter` backed directly by a
 * Cloudflare Workers `R2Bucket` binding with zero Node built-ins or external dependencies.
 * Enforces ForgeJS key canonicalization, MIME allowlists, magic-byte verification,
 * `maxObjectBytes`, and prototype-safe metadata sanitization.
 */
export function createR2StorageAdapter(options: R2StorageOptions): StorageAdapter {
  if (!options.bucket) {
    throw new StorageValidationError('R2 storage adapter requires a bucket binding');
  }

  const bucket = options.bucket;
  const keyPrefix = normalizeOptionalPrefix(options.keyPrefix);
  const baseUrl = normalizePublicBaseUrl(
    options.publicBaseUrl,
    options.allowInsecureHttp === true,
  );
  const signingSecretRaw =
    options.signingKey !== undefined
      ? isSecretValue(options.signingKey)
        ? options.signingKey.reveal()
        : options.signingKey
      : undefined;

  if (signingSecretRaw !== undefined && signingSecretRaw.trim().length === 0) {
    throw new StorageValidationError('R2 signingKey must not be empty');
  }

  function toBucketKey(logicalKey: string): string {
    return keyPrefix.length > 0 ? `${keyPrefix}/${logicalKey}` : logicalKey;
  }

  function fromBucketKey(bucketKey: string): string {
    if (keyPrefix.length === 0) {
      return bucketKey;
    }
    const prefixWithSlash = `${keyPrefix}/`;
    return bucketKey.startsWith(prefixWithSlash)
      ? bucketKey.slice(prefixWithSlash.length)
      : bucketKey;
  }

  const adapter: StorageAdapter = {
    driver: 'r2',

    async connect(): Promise<void> {
      // Native R2 bindings are managed by the Workers runtime.
    },

    async disconnect(): Promise<void> {
      // Native R2 bindings require no explicit teardown.
    },

    async ping(): Promise<boolean> {
      try {
        await bucket.list({ limit: 1 });
        return true;
      } catch {
        return false;
      }
    },

    async put(
      key: string,
      data: StorageUploadData,
      putOptions?: StoragePutOptions,
    ): Promise<StorageObjectMetadata> {
      const validated = await validateObjectUpload(key, data, putOptions, options);
      const bucketKey = toBucketKey(validated.key);

      const r2PutOptions: R2PutOptionsLike = {
        httpMetadata: {
          contentType: validated.contentType,
          ...(putOptions?.cacheControl !== undefined
            ? { cacheControl: putOptions.cacheControl }
            : {}),
        },
        ...(validated.metadata !== undefined
          ? { customMetadata: { ...validated.metadata } }
          : {}),
      };

      try {
        const stored = await bucket.put(bucketKey, validated.bytes, r2PutOptions);
        if (stored) {
          return mapR2Metadata(stored, validated.key, validated.contentType);
        }
        const fallbackEtag = await computeSha256Hex(validated.bytes);
        return {
          key: validated.key,
          size: validated.bytes.byteLength,
          etag: fallbackEtag,
          contentType: validated.contentType,
          lastModified: new Date(),
          ...(validated.metadata !== undefined ? { metadata: validated.metadata } : {}),
        };
      } catch (err) {
        if (err instanceof StorageError) {
          throw err;
        }
        throw new StorageError(
          `R2 put failed for key "${validated.key}": ${err instanceof Error ? err.message : String(err)}`,
          { details: { key: validated.key } },
        );
      }
    },

    async get(key: string): Promise<StorageObject> {
      const canonical = canonicalizeStorageKey(key);
      const bucketKey = toBucketKey(canonical);

      let obj: R2ObjectBodyLike | null;
      try {
        obj = await bucket.get(bucketKey);
      } catch (err) {
        if (err instanceof StorageError) {
          throw err;
        }
        throw new StorageError(
          `R2 get failed for key "${canonical}": ${err instanceof Error ? err.message : String(err)}`,
          { details: { key: canonical } },
        );
      }

      if (!obj) {
        throw new StorageObjectNotFoundError(canonical);
      }

      const metadata = mapR2Metadata(obj, canonical);
      return wrapR2BodyObject(metadata, obj);
    },

    async head(key: string): Promise<StorageObjectMetadata | undefined> {
      const canonical = canonicalizeStorageKey(key);
      const bucketKey = toBucketKey(canonical);
      try {
        const obj = await bucket.head(bucketKey);
        return obj ? mapR2Metadata(obj, canonical) : undefined;
      } catch (err) {
        if (err instanceof StorageError) {
          throw err;
        }
        throw new StorageError(
          `R2 head failed for key "${canonical}": ${err instanceof Error ? err.message : String(err)}`,
          { details: { key: canonical } },
        );
      }
    },

    async exists(key: string): Promise<boolean> {
      const meta = await adapter.head(key);
      return meta !== undefined;
    },

    async delete(key: string): Promise<boolean> {
      const canonical = canonicalizeStorageKey(key);
      const bucketKey = toBucketKey(canonical);
      try {
        const existing = await bucket.head(bucketKey);
        if (!existing) {
          return false;
        }
        await bucket.delete(bucketKey);
        return true;
      } catch (err) {
        if (err instanceof StorageError) {
          throw err;
        }
        throw new StorageError(
          `R2 delete failed for key "${canonical}": ${err instanceof Error ? err.message : String(err)}`,
          { details: { key: canonical } },
        );
      }
    },

    async list(listOptions: StorageListOptions = {}): Promise<StorageListResult> {
      const logicalPrefix = listOptions.prefix ?? '';
      const combinedPrefix =
        keyPrefix.length > 0
          ? logicalPrefix.length > 0
            ? `${keyPrefix}/${logicalPrefix}`
            : `${keyPrefix}/`
          : logicalPrefix;

      try {
        const result = await bucket.list({
          ...(combinedPrefix.length > 0 ? { prefix: combinedPrefix } : {}),
          ...(listOptions.cursor !== undefined ? { cursor: listOptions.cursor } : {}),
          ...(listOptions.limit !== undefined ? { limit: listOptions.limit } : {}),
          include: ['httpMetadata', 'customMetadata'],
        });

        const objects = result.objects.map((obj) =>
          mapR2Metadata(obj, fromBucketKey(obj.key)),
        );

        return {
          objects,
          ...(result.truncated && result.cursor !== undefined
            ? { nextCursor: result.cursor }
            : {}),
        };
      } catch (err) {
        if (err instanceof StorageError) {
          throw err;
        }
        throw new StorageError(
          `R2 list failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },

    ...(baseUrl !== undefined && signingSecretRaw !== undefined
      ? {
          async getSignedUrl(
            key: string,
            signedOptions: StorageSignedUrlOptions = {},
          ): Promise<string> {
            const canonical = canonicalizeStorageKey(key);
            const expiresIn = signedOptions.expiresInSeconds ?? 300;
            if (!Number.isFinite(expiresIn) || expiresIn <= 0) {
              throw new StorageValidationError('expiresInSeconds must be a positive number');
            }
            const method = signedOptions.method ?? 'GET';
            const expiresAt = Math.floor(Date.now() / 1000) + Math.trunc(expiresIn);
            const encodedKey = toBucketKey(canonical)
              .split('/')
              .map((seg) => encodeURIComponent(seg))
              .join('/');
            const signature = await hmacSha256Hex(
              signingSecretRaw,
              `${method}:${toBucketKey(canonical)}:${expiresAt}`,
            );
            return `${baseUrl}/${encodedKey}?method=${method}&expires=${expiresAt}&signature=${signature}`;
          },
        }
      : {}),
  };

  return adapter;
}
