# @forge-fr/storage

> Storage adapters for Memory, jailed local folders, S3-compatible buckets, and Cloudflare R2 bindings with MIME allowlists, magic-byte checks, and signed URLs.

- **Version**: v1.1.0
- **Layer**: Infrastructure
- **Category**: infrastructure
- **Tarball**: 22.5 kB (36 files)
- **Internal deps**: @forge-fr/core
- **Runtime deps**: zero runtime dependencies
- **Peer deps**: none
- **HTML URL**: https://github.com/forge-fr/forgejs/api/storage
- **Markdown URL**: https://github.com/forge-fr/forgejs/api/storage.md

## Installation

```bash
# Add once to .npmrc: @forge-fr:registry=https://npm.pkg.github.com
npm install @forge-fr/storage
```

## Plugin Metadata

- **Factory**: `createStoragePlugin`
- **Tokens**: `StorageTokens`
- **Health probe**: `storage`
- **Capabilities**: `di:register`, `health:register`

## Runtime & Error Semantics

- **Runtime**: Zero third-party runtime dependencies. Includes S3 Web Crypto SigV4, Edge-native Cloudflare R2 binding adapter, and @forge-fr/storage/edge subpath (excludes node:fs local adapter).
- **Errors**: Enforces key canonicalization, symlink confinement (StoragePathError), MIME allowlist + magic-byte checks (StorageValidationError), and HTTPS signed URL origins.

## Usage Example

```ts
import { createR2StorageAdapter } from '@forge-fr/storage/edge';

const storage = createR2StorageAdapter({
  bucket: env.UPLOADS,
  allowedMimeTypes: ['image/png', 'application/pdf'],
  verifyMagicBytes: true,
});
```

## Public Exports

### Storage Adapters, Validation & Plugin

- **Values**: `StorageError`, `StorageObjectNotFoundError`, `StoragePathError`, `StorageValidationError`, `canonicalizeStorageKey`, `computeSha256Hex`, `createStorageObject`, `sanitizeUserMetadata`, `toArrayBufferCopy`, `toUint8Array`, `validateObjectUpload`, `verifyMagicBytesForMime`, `createMemoryStorageAdapter`, `createLocalStorageAdapter`, `createS3StorageAdapter`, `createR2StorageAdapter`, `StorageTokens`, `createStoragePlugin`
- **Types**: `LocalStorageOptions`, `MemoryStorageOptions`, `R2BucketLike`, `R2HttpMetadataLike`, `R2ListOptionsLike`, `R2ObjectBodyLike`, `R2ObjectLike`, `R2ObjectsListLike`, `R2PutOptionsLike`, `R2StorageOptions`, `S3StorageOptions`, `StorageAdapter`, `StorageDriver`, `StorageListOptions`, `StorageListResult`, `StorageObject`, `StorageObjectMetadata`, `StoragePluginOptions`, `StoragePutOptions`, `StorageSignedUrlOptions`, `StorageUploadData`, `StorageValidationConfig`
