/**
 * Edge-safe entrypoint for `@forge-fr/storage/edge`.
 * Excludes `createLocalStorageAdapter` (`node:fs` / `node:path`) so bundles
 * targeting Cloudflare Workers, Deno Deploy, and Vercel Edge stay 100% Web-Standard.
 */
export {
  StorageError,
  StorageObjectNotFoundError,
  StoragePathError,
  StorageValidationError,
} from './errors.js';

export {
  canonicalizeStorageKey,
  computeSha256Hex,
  createStorageObject,
  sanitizeUserMetadata,
  toArrayBufferCopy,
  toUint8Array,
  validateObjectUpload,
  verifyMagicBytesForMime,
} from './validation.js';

export { createMemoryStorageAdapter } from './memory.js';
export { createS3StorageAdapter } from './s3.js';
export { createR2StorageAdapter } from './r2.js';
export { StorageTokens, createStoragePlugin, type StoragePluginOptions } from './plugin.js';

export type {
  MemoryStorageOptions,
  R2BucketLike,
  R2HttpMetadataLike,
  R2ListOptionsLike,
  R2ObjectBodyLike,
  R2ObjectLike,
  R2ObjectsListLike,
  R2PutOptionsLike,
  R2StorageOptions,
  S3StorageOptions,
  StorageAdapter,
  StorageDriver,
  StorageListOptions,
  StorageListResult,
  StorageObject,
  StorageObjectMetadata,
  StoragePutOptions,
  StorageSignedUrlOptions,
  StorageUploadData,
  StorageValidationConfig,
} from './types.js';
