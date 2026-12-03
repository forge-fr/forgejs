#!/usr/bin/env node
/**
 * ForgeJS Selective Reverse Sync (Public Repo -> Private Repo)
 *
 * Safely mirrors merged community/release changes from the public repository
 * (e.g. `forge-fr/forgejs`) back into the private monorepo WITHOUT touching
 * the private website (`src/`, `public/`, `index.html`, `server.ts`,
 * `vite.config.ts`, `wrangler.jsonc`, `package.json`, `.github/`, `tests/`).
 *
 * Security & Integrity Guarantees:
 *   - Strict directory/file allowlist (packages, non-generated examples,
 *     benchmarks, non-generated docs, .changeset, CHANGELOG.md)
 *   - Hard blocklist & realpath confinement preventing website modification
 *     or path traversal
 *   - Preserves private-only docs (`docs/id/github-private-to-org-sync.md`,
 *     `docs/id/cloudflare-workers-deploy.md`, `docs/id/two-way-sync.md`)
 *   - Excludes public-only generated examples (`examples/playground`,
 *     `examples/modular-backend`, `examples/quick-start`) and generated docs
 *     (`docs/INDEX.md`, `docs/guides/**`, `docs/api/**`,
 *     `docs/tutorials/playground-backend.md`)
 *
 * Usage:
 *   node scripts/sync-from-public.mjs --public-dir /tmp/public-repo --private-dir .
 *   node scripts/sync-from-public.mjs --public-dir /tmp/public-repo --private-dir . --dry-run --json
 */

import fs from 'node:fs/promises';
import path from 'node:path';

export const ALLOWED_SYNC_DIRS = ['packages', 'examples', 'benchmarks', 'docs', '.changeset'];
export const ALLOWED_SYNC_FILES = ['CHANGELOG.md'];

/**
 * Paths inside the public repo that are generated from the private website/portal
 * during Private -> Public export and MUST NOT be synced back into Private.
 */
export const PUBLIC_GENERATED_EXCLUDES = new Set([
  'examples/playground',
  'examples/modular-backend',
  'examples/quick-start',
  'docs/INDEX.md',
  'docs/guides',
  'docs/api',
  'docs/tutorials/playground-backend.md',
]);

/**
 * Files that exist ONLY inside the private repo under synced directories and
 * MUST NEVER be deleted during reverse sync cleanup.
 */
export const PRIVATE_PRESERVED_PATHS = new Set([
  'docs/id/github-private-to-org-sync.md',
  'docs/id/cloudflare-workers-deploy.md',
  'docs/id/two-way-sync.md',
]);

/**
 * Top-level paths in the private repo that are strictly protected (website,
 * Cloudflare deployment, private workflows, root configs, and test suites).
 */
export const PROTECTED_PRIVATE_ROOTS = new Set([
  'src',
  'public',
  'index.html',
  'server.ts',
  'vite.config.ts',
  'wrangler.jsonc',
  'metadata.json',
  'package.json',
  'package-lock.json',
  'README.md',
  '.github',
  'scripts',
  'tests',
  'tsconfig.json',
]);

const SKIP_BASENAMES = new Set(['node_modules', 'dist', '.git', 'tsconfig.tsbuildinfo']);

function toPosix(relPath) {
  return relPath.split(path.sep).join('/');
}

async function pathExists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

function isExcludedRelativePath(relPosix) {
  if (!relPosix || relPosix.startsWith('..') || path.isAbsolute(relPosix)) {
    return true;
  }
  const segments = relPosix.split('/');
  const rootSegment = segments[0] ?? '';
  if (PROTECTED_PRIVATE_ROOTS.has(rootSegment)) {
    return true;
  }
  for (const segment of segments) {
    if (SKIP_BASENAMES.has(segment) || segment.endsWith('.tgz')) {
      return true;
    }
  }
  for (const excluded of PUBLIC_GENERATED_EXCLUDES) {
    if (relPosix === excluded || relPosix.startsWith(`${excluded}/`)) {
      return true;
    }
  }
  return false;
}

function isPreservedPrivatePath(relPosix) {
  for (const preserved of PRIVATE_PRESERVED_PATHS) {
    if (relPosix === preserved || relPosix.startsWith(`${preserved}/`)) {
      return true;
    }
  }
  return false;
}

function assertConfinedPath(baseDir, candidatePath) {
  const resolvedBase = path.resolve(baseDir);
  const resolvedCandidate = path.resolve(candidatePath);
  if (
    resolvedCandidate !== resolvedBase &&
    !resolvedCandidate.startsWith(`${resolvedBase}${path.sep}`)
  ) {
    throw new Error(`Refusing out-of-bounds path "${candidatePath}" outside "${baseDir}".`);
  }
  return resolvedCandidate;
}

function isTextFile(filePath) {
  const base = path.basename(filePath);
  return (
    /\.(ts|tsx|mts|cts|js|mjs|cjs|json|jsonc|md|yml|yaml|toml|sql|txt|example|ini)$/i.test(filePath) ||
    base === 'LICENSE' ||
    base === 'Dockerfile' ||
    base === '.dockerignore'
  );
}

function normalizeScopeIfNeeded(content, fromScope, toScope) {
  if (!fromScope || !toScope || fromScope === toScope) {
    return content;
  }
  return content
    .replaceAll(`${fromScope}/`, `${toScope}/`)
    .replaceAll(`'${fromScope}'`, `'${toScope}'`)
    .replaceAll(`"${fromScope}"`, `"${toScope}"`)
    .replaceAll(`${fromScope}:`, `${toScope}:`);
}

async function collectFiles(rootDir, subDir) {
  const startAbs = assertConfinedPath(rootDir, path.join(rootDir, subDir));
  if (!(await pathExists(startAbs))) {
    return new Map();
  }

  const collected = new Map();

  async function walk(currentAbs) {
    const entries = await fs.readdir(currentAbs, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isSymbolicLink()) {
        // Ignore symlinks for security during cross-repo mirror
        continue;
      }
      const nextAbs = assertConfinedPath(rootDir, path.join(currentAbs, entry.name));
      const relPosix = toPosix(path.relative(rootDir, nextAbs));
      if (isExcludedRelativePath(relPosix)) {
        continue;
      }
      if (entry.isDirectory()) {
        await walk(nextAbs);
      } else if (entry.isFile()) {
        collected.set(relPosix, nextAbs);
      }
    }
  }

  await walk(startAbs);
  return collected;
}

async function removeEmptyDirs(dirAbs, stopAtAbs) {
  let current = path.resolve(dirAbs);
  const boundary = path.resolve(stopAtAbs);
  while (current !== boundary && current.startsWith(`${boundary}${path.sep}`)) {
    try {
      const entries = await fs.readdir(current);
      if (entries.length > 0) break;
      await fs.rmdir(current);
      current = path.dirname(current);
    } catch {
      break;
    }
  }
}

/**
 * Selectively mirrors allowlisted directories/files from `publicDir` into `privateDir`
 * while guaranteeing all website files, generated artifacts, and private-only docs remain untouched.
 */
export async function syncFromPublicRepo({
  publicDir,
  privateDir = process.cwd(),
  fromScope = '@forge-fr',
  toScope = '@forge-fr',
  dryRun = false,
} = {}) {
  if (!publicDir) {
    throw new Error('Missing required --public-dir path.');
  }

  const resolvedPublic = path.resolve(publicDir);
  const resolvedPrivate = path.resolve(privateDir);

  if (!(await pathExists(resolvedPublic))) {
    throw new Error(`Public repository directory does not exist: ${resolvedPublic}`);
  }
  if (!(await pathExists(resolvedPrivate))) {
    throw new Error(`Private repository directory does not exist: ${resolvedPrivate}`);
  }

  const added = [];
  const updated = [];
  const deleted = [];
  const preserved = [];

  // 1. Sync allowlisted directories (add/update + safe deletion of removed public files)
  for (const dirName of ALLOWED_SYNC_DIRS) {
    const publicFiles = await collectFiles(resolvedPublic, dirName);
    const privateFiles = await collectFiles(resolvedPrivate, dirName);

    // Add or update files present in public
    for (const [relPosix, srcAbs] of publicFiles.entries()) {
      const destAbs = assertConfinedPath(resolvedPrivate, path.join(resolvedPrivate, relPosix));
      const existed = await pathExists(destAbs);

      let nextBuffer;
      if (isTextFile(srcAbs)) {
        const rawText = await fs.readFile(srcAbs, 'utf8');
        const normalized = normalizeScopeIfNeeded(rawText, fromScope, toScope);
        nextBuffer = Buffer.from(normalized, 'utf8');
      } else {
        nextBuffer = await fs.readFile(srcAbs);
      }

      if (existed) {
        const currentBuffer = await fs.readFile(destAbs);
        if (Buffer.compare(currentBuffer, nextBuffer) === 0) {
          continue;
        }
        if (!dryRun) {
          await fs.mkdir(path.dirname(destAbs), { recursive: true });
          await fs.writeFile(destAbs, nextBuffer);
        }
        updated.push(relPosix);
      } else {
        if (!dryRun) {
          await fs.mkdir(path.dirname(destAbs), { recursive: true });
          await fs.writeFile(destAbs, nextBuffer);
        }
        added.push(relPosix);
      }
    }

    // Delete files removed in public (strictly preserving private-only files)
    for (const [relPosix, destAbs] of privateFiles.entries()) {
      if (publicFiles.has(relPosix)) continue;
      if (isPreservedPrivatePath(relPosix)) {
        preserved.push(relPosix);
        continue;
      }
      if (!dryRun) {
        await fs.unlink(destAbs);
        await removeEmptyDirs(path.dirname(destAbs), path.join(resolvedPrivate, dirName));
      }
      deleted.push(relPosix);
    }
  }

  // 2. Sync allowlisted single root files (e.g. CHANGELOG.md)
  for (const fileName of ALLOWED_SYNC_FILES) {
    const srcAbs = assertConfinedPath(resolvedPublic, path.join(resolvedPublic, fileName));
    if (!(await pathExists(srcAbs))) continue;
    const destAbs = assertConfinedPath(resolvedPrivate, path.join(resolvedPrivate, fileName));
    const rawText = await fs.readFile(srcAbs, 'utf8');
    const normalized = normalizeScopeIfNeeded(rawText, fromScope, toScope);
    const nextBuffer = Buffer.from(normalized, 'utf8');

    if (await pathExists(destAbs)) {
      const currentBuffer = await fs.readFile(destAbs);
      if (Buffer.compare(currentBuffer, nextBuffer) === 0) continue;
      if (!dryRun) {
        await fs.writeFile(destAbs, nextBuffer);
      }
      updated.push(fileName);
    } else {
      if (!dryRun) {
        await fs.writeFile(destAbs, nextBuffer);
      }
      added.push(fileName);
    }
  }

  added.sort();
  updated.sort();
  deleted.sort();
  preserved.sort();

  return {
    publicDir: resolvedPublic,
    privateDir: resolvedPrivate,
    dryRun,
    hasChanges: added.length + updated.length + deleted.length > 0,
    counts: {
      added: added.length,
      updated: updated.length,
      deleted: deleted.length,
      preserved: preserved.length,
    },
    added,
    updated,
    deleted,
    preserved,
  };
}

function parseCliArgs(argv) {
  const opts = {
    publicDir: '',
    privateDir: process.cwd(),
    fromScope: '@forge-fr',
    toScope: '@forge-fr',
    dryRun: false,
    json: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--public-dir' && argv[i + 1]) opts.publicDir = argv[++i];
    else if (arg === '--private-dir' && argv[i + 1]) opts.privateDir = argv[++i];
    else if (arg === '--from-scope' && argv[i + 1]) opts.fromScope = argv[++i];
    else if (arg === '--to-scope' && argv[i + 1]) opts.toScope = argv[++i];
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--json') opts.json = true;
  }

  return opts;
}

const isDirectEntry =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);

if (isDirectEntry) {
  const opts = parseCliArgs(process.argv.slice(2));
  const summary = await syncFromPublicRepo(opts);
  if (opts.json) {
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  } else {
    process.stdout.write(
      [
        `ForgeJS Reverse Sync (${summary.dryRun ? 'DRY RUN' : 'APPLIED'})`,
        `  Added:     ${summary.counts.added}`,
        `  Updated:   ${summary.counts.updated}`,
        `  Deleted:   ${summary.counts.deleted}`,
        `  Preserved: ${summary.counts.preserved}`,
        '',
      ].join('\n'),
    );
  }
}
