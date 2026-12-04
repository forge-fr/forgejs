#!/usr/bin/env node
/**
 * ForgeJS New npm Package Bootstrapper (0.0.1-stage.0 or Direct 1.1.0 Publish)
 *
 * Detects `@forge-fr/*` packages that do not exist yet on public npm
 * (`https://registry.npmjs.org`) — currently `@forge-fr/client`,
 * `@forge-fr/webhooks`, `@forge-fr/mail`, and `@forge-fr/ai` — and prepares
 * or publishes their initial release so npm Trusted Publishing (OIDC) can be
 * linked or v1.1.0 can go live immediately.
 *
 * Modes:
 *   --mode stage   (default) Publishes temporary `0.0.1-stage.0` placeholders
 *                  under dist-tag `stage` without modifying workspace manifests
 *                  (note: npm forbids `0.0.0*` versions with HTTP 403), then
 *                  prints exact npmjs.com Trusted Publisher setup links.
 *   --mode direct  Builds and publishes the real workspace version (e.g. 1.1.0)
 *                  under `--tag latest` (or `--tag <distTag>`).
 *
 * Examples:
 *   node scripts/bootstrap-new-npm-packages.mjs --dry-run
 *   node scripts/bootstrap-new-npm-packages.mjs --mode stage
 *   node scripts/bootstrap-new-npm-packages.mjs --mode direct --include-cli
 */

import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { TOPOLOGICAL_PUBLISH_ORDER, buildAllPackages } from './prepare-github-packages.mjs';

const execFileAsync = promisify(execFile);

export const NPM_REGISTRY = 'https://registry.npmjs.org';
export const DEFAULT_NEW_PACKAGES = ['client', 'webhooks', 'mail', 'ai'];
export const DEFAULT_STAGE_VERSION = '0.0.1-stage.0';

async function checkNpmPackageStatus(pkgName, expectedVersion) {
  const url = `${NPM_REGISTRY}/${encodeURIComponent(pkgName)}`;
  const res = await fetch(url, {
    headers: { accept: 'application/vnd.npm.install-v1+json' },
  });
  if (res.status === 404) {
    return { exists: false, hasExpectedVersion: false, latest: null };
  }
  if (!res.ok) {
    throw new Error(`Failed to query npm registry for ${pkgName}: HTTP ${res.status}`);
  }
  const data = await res.json();
  const versions = Object.keys(data.versions ?? {});
  return {
    exists: true,
    hasExpectedVersion: versions.includes(expectedVersion),
    latest: data['dist-tags']?.latest ?? null,
  };
}

async function createTempNpmrc(rawToken, scope) {
  const token = typeof rawToken === 'string' ? rawToken.trim() : '';
  if (!token) {
    return { npmrcPath: null, cleanup: async () => {} };
  }
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'forge-bootstrap-npmrc-'));
  const npmrcPath = path.join(tmpDir, '.npmrc');
  const lines = [
    `${scope}:registry=${NPM_REGISTRY}`,
    `//registry.npmjs.org/:_authToken=${token}`,
    'always-auth=true',
    '',
  ];
  await fs.writeFile(npmrcPath, lines.join('\n'), { encoding: 'utf8', mode: 0o600 });
  return {
    npmrcPath,
    cleanup: () => fs.rm(tmpDir, { recursive: true, force: true }),
  };
}

function buildNpmEnv(npmrcPath) {
  const env = { ...process.env };
  if (npmrcPath) {
    env.NPM_CONFIG_USERCONFIG = npmrcPath;
  }
  return env;
}

function normalizeRepository(repository) {
  if (!repository || typeof repository !== 'object') {
    return repository;
  }
  const url = typeof repository.url === 'string' ? repository.url.trim() : '';
  if (url.startsWith('https://') && url.endsWith('.git')) {
    return { ...repository, url: `git+${url}` };
  }
  return repository;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRateLimitError(err) {
  const combined = `${err?.stderr ?? ''}\n${err?.stdout ?? ''}\n${err?.message ?? ''}`;
  return /\bE429\b|\b429\s+Too Many Requests\b|rate limit/i.test(combined);
}

async function execNpmWithRateLimitRetry(args, { cwd, env, retries = 2, label = 'npm publish' }) {
  let attempt = 0;
  while (true) {
    try {
      return await execFileAsync('npm', args, { cwd, env });
    } catch (err) {
      if (isRateLimitError(err) && attempt < retries) {
        attempt += 1;
        const waitSec = 30 * attempt;
        console.error(
          `[bootstrap] npm HTTP 429 rate limit hit for ${label}. Waiting ${waitSec}s before retry ${attempt}/${retries}...`,
        );
        await sleep(waitSec * 1000);
        continue;
      }
      throw err;
    }
  }
}

async function verifyNpmAuth({ cwd, npmrcPath }) {
  const args = ['whoami', '--registry', NPM_REGISTRY];
  if (npmrcPath) {
    args.push('--userconfig', npmrcPath);
  }
  try {
    const { stdout } = await execFileAsync('npm', args, {
      cwd,
      env: buildNpmEnv(npmrcPath),
    });
    return stdout.trim();
  } catch (err) {
    const detail = `${err?.stderr ?? ''}`.trim() || err?.message || 'Unknown auth error';
    throw new Error(
      `npm authentication failed (npm whoami). Verify NPM_TOKEN (must be a Granular Access Token with Read & Write access to @forge-fr and Bypass 2FA enabled for CI) or run 'npm login' locally. Details: ${detail}`,
    );
  }
}

async function publishStagePlaceholder({
  pkgDir,
  manifest,
  stageVersion,
  npmrcPath,
  dryRun,
  retries,
}) {
  if (/^0\.0\.0(?:[-+]|$)/.test(stageVersion)) {
    throw new Error(
      `Invalid stageVersion "${stageVersion}": npm registry forbids publishing 0.0.0 / 0.0.0-* versions (HTTP 403). Use e.g. "${DEFAULT_STAGE_VERSION}".`,
    );
  }
  const stageDir = await fs.mkdtemp(path.join(os.tmpdir(), `forge-stage-${manifest.name.replace(/[^a-z0-9]/gi, '-')}-`));
  try {
    const stageManifest = {
      name: manifest.name,
      version: stageVersion,
      description: manifest.description,
      license: manifest.license ?? 'MIT',
      type: 'module',
      repository: normalizeRepository(manifest.repository),
      homepage: manifest.homepage,
      bugs: manifest.bugs,
      publishConfig: {
        access: 'public',
      },
    };

    await fs.writeFile(
      path.join(stageDir, 'package.json'),
      `${JSON.stringify(stageManifest, null, 2)}\n`,
      'utf8',
    );
    await fs.writeFile(
      path.join(stageDir, 'README.md'),
      `# ${manifest.name}\n\nInitial staging placeholder for npm Trusted Publishing (OIDC) bootstrap. Real releases are published automatically from GitHub Actions.\n`,
      'utf8',
    );
    const licenseSrc = path.join(pkgDir, 'LICENSE');
    try {
      await fs.copyFile(licenseSrc, path.join(stageDir, 'LICENSE'));
    } catch {
      // Optional
    }

    const args = [
      'publish',
      stageDir,
      '--registry',
      NPM_REGISTRY,
      '--access',
      'public',
      '--tag',
      'stage',
      '--provenance=false',
    ];
    if (npmrcPath) {
      args.push('--userconfig', npmrcPath);
    }
    if (dryRun) {
      args.push('--dry-run');
    }

    await execNpmWithRateLimitRetry(args, {
      cwd: stageDir,
      env: buildNpmEnv(npmrcPath),
      retries: dryRun ? 0 : retries,
      label: `${manifest.name}@${stageVersion}`,
    });
    return {
      name: manifest.name,
      version: stageVersion,
      tag: 'stage',
      status: dryRun ? 'dry-run' : 'published',
      trustedPublisherUrl: `https://www.npmjs.com/package/${manifest.name}/access`,
    };
  } finally {
    await fs.rm(stageDir, { recursive: true, force: true });
  }
}

async function publishDirectPackage({ rootDir, pkgDir, manifest, distTag, npmrcPath, dryRun, retries }) {
  const args = [
    'publish',
    pkgDir,
    '--registry',
    NPM_REGISTRY,
    '--access',
    'public',
    '--tag',
    distTag,
    '--provenance=false',
  ];
  if (npmrcPath) {
    args.push('--userconfig', npmrcPath);
  }
  if (dryRun) {
    args.push('--dry-run');
  }

  await execNpmWithRateLimitRetry(args, {
    cwd: rootDir,
    env: buildNpmEnv(npmrcPath),
    retries: dryRun ? 0 : retries,
    label: `${manifest.name}@${manifest.version}`,
  });
  return {
    name: manifest.name,
    version: manifest.version,
    tag: distTag,
    status: dryRun ? 'dry-run' : 'published',
    trustedPublisherUrl: `https://www.npmjs.com/package/${manifest.name}/access`,
  };
}

/**
 * Inspects npm registry and bootstraps missing packages in topological order.
 */
export async function bootstrapNewNpmPackages({
  rootDir = process.cwd(),
  mode = 'stage',
  stageVersion = DEFAULT_STAGE_VERSION,
  packages = [],
  includeUnpublishedVersion = false,
  distTag = 'latest',
  dryRun = false,
  skipBuild = false,
  delayMs = 5000,
  retries = 2,
} = {}) {
  if (mode !== 'stage' && mode !== 'direct') {
    throw new Error(`Invalid --mode "${mode}". Use "stage" or "direct".`);
  }

  const candidateDirs =
    packages.length > 0
      ? TOPOLOGICAL_PUBLISH_ORDER.filter((dir) => packages.includes(dir))
      : [...TOPOLOGICAL_PUBLISH_ORDER];

  const missingOnNpm = [];
  const missingCurrentVersion = [];
  let scope = '@forge-fr';

  for (const dir of candidateDirs) {
    const pkgDir = path.join(rootDir, 'packages', dir);
    const manifest = JSON.parse(await fs.readFile(path.join(pkgDir, 'package.json'), 'utf8'));
    if (typeof manifest.name === 'string' && manifest.name.includes('/')) {
      scope = manifest.name.split('/')[0];
    }

    const status = await checkNpmPackageStatus(manifest.name, manifest.version);
    if (!status.exists) {
      missingOnNpm.push({ dir, pkgDir, manifest, status });
    } else if (!status.hasExpectedVersion) {
      missingCurrentVersion.push({ dir, pkgDir, manifest, status });
    }
  }

  const targets =
    mode === 'direct' && includeUnpublishedVersion
      ? [...missingOnNpm, ...missingCurrentVersion]
      : [...missingOnNpm];

  if (mode === 'direct' && !skipBuild && targets.length > 0) {
    await buildAllPackages(rootDir);
  }

  const token = process.env.NPM_TOKEN || process.env.NODE_AUTH_TOKEN || '';
  const { npmrcPath, cleanup } = await createTempNpmrc(token, scope);
  const results = [];
  let npmUser = null;

  try {
    if (!dryRun && targets.length > 0) {
      npmUser = await verifyNpmAuth({ cwd: rootDir, npmrcPath });
      console.error(`[bootstrap] Authenticated to npm as "${npmUser}"`);
    }

    for (let i = 0; i < targets.length; i += 1) {
      const target = targets[i];
      if (i > 0 && !dryRun && delayMs > 0) {
        console.error(`[bootstrap] Waiting ${delayMs}ms before next package to respect npm rate limits...`);
        await sleep(delayMs);
      }
      console.error(
        `[bootstrap ${i + 1}/${targets.length}] ${target.manifest.name} (mode=${mode}, dryRun=${dryRun})`,
      );
      try {
        if (mode === 'stage') {
          results.push(
            await publishStagePlaceholder({
              pkgDir: target.pkgDir,
              manifest: target.manifest,
              stageVersion,
              npmrcPath,
              dryRun,
              retries,
            }),
          );
        } else {
          results.push(
            await publishDirectPackage({
              rootDir,
              pkgDir: target.pkgDir,
              manifest: target.manifest,
              distTag,
              npmrcPath,
              dryRun,
              retries,
            }),
          );
        }
      } catch (err) {
        if (isRateLimitError(err)) {
          throw new Error(
            `npm returned HTTP 429 Too Many Requests while creating ${target.manifest.name} (npm's "as user undefined" text is a known npm registry quirk on rate-limited PUT requests — authenticated user was "${npmUser ?? 'unknown'}"). ` +
              'This usually happens right after publishing 20+ packages in a short window or from a shared GitHub Actions runner IP. ' +
              'Wait 15-30 minutes and re-run this workflow, OR run locally from your own IP: `npm login && npm run packages:bootstrap-npm -- --mode stage`.',
          );
        }
        throw err;
      }
    }
  } finally {
    await cleanup();
  }

  const summary = {
    mode,
    dryRun,
    scope,
    npmUser,
    detectedNewPackages: missingOnNpm.map((t) => t.manifest.name),
    detectedOutdatedPackages: missingCurrentVersion.map((t) => ({
      name: t.manifest.name,
      publishedLatest: t.status.latest,
      workspaceVersion: t.manifest.version,
    })),
    processedCount: results.length,
    results,
    nextSteps:
      mode === 'stage'
        ? [
            'Open each trustedPublisherUrl below on npmjs.com and add GitHub Actions Trusted Publisher (org: forge-fr, repo: forgejs, workflow: release.yml).',
            'Re-run Actions -> Release (Changesets) on main to publish v1.1.0 with full OIDC provenance for all 25 packages.',
          ]
        : [
            'Optionally link GitHub Actions Trusted Publisher (forge-fr/forgejs, release.yml) on each trustedPublisherUrl for future OIDC releases.',
          ],
  };

  if (process.env.GITHUB_STEP_SUMMARY) {
    const rows = results
      .map(
        (r) =>
          `| \`${r.name}\` | \`${r.version}\` (\`${r.tag}\`) | \`${r.status}\` | [Configure Trusted Publisher](${r.trustedPublisherUrl}) |`,
      )
      .join('\n');
    const md = [
      `## Bootstrap New npm Packages (\`${mode}\`${dryRun ? ' · DRY RUN' : ''})`,
      '',
      rows
        ? `| Package | Version | Status | Trusted Publisher Setup |\n| :--- | :---: | :---: | :--- |\n${rows}`
        : '_All checked `@forge-fr/*` packages already exist on npm._',
      '',
      ...(summary.detectedOutdatedPackages.length > 0
        ? [
            `Pending version updates (will publish automatically on next Release run): ${summary.detectedOutdatedPackages.map((p) => `\`${p.name}@${p.workspaceVersion}\``).join(', ')}`,
            '',
          ]
        : []),
    ].join('\n');
    await fs.appendFile(process.env.GITHUB_STEP_SUMMARY, md, 'utf8');
  }

  return summary;
}

function parseCliArgs(argv) {
  const envPackages = (process.env.BOOTSTRAP_PACKAGES || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const parsedDelay = Number(process.env.BOOTSTRAP_DELAY_MS ?? '5000');
  const parsedRetries = Number(process.env.BOOTSTRAP_RETRIES ?? '2');

  const opts = {
    mode: process.env.BOOTSTRAP_MODE || 'stage',
    stageVersion: process.env.BOOTSTRAP_STAGE_VERSION || DEFAULT_STAGE_VERSION,
    packages: envPackages,
    includeUnpublishedVersion: process.env.BOOTSTRAP_INCLUDE_OUTDATED === 'true',
    distTag: process.env.BOOTSTRAP_DIST_TAG || 'latest',
    dryRun: process.env.BOOTSTRAP_DRY_RUN === 'true',
    skipBuild: false,
    delayMs: Number.isFinite(parsedDelay) && parsedDelay >= 0 ? parsedDelay : 5000,
    retries: Number.isFinite(parsedRetries) && parsedRetries >= 0 ? parsedRetries : 2,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--mode' && argv[i + 1]) opts.mode = argv[++i];
    else if (arg === '--stage-version' && argv[i + 1]) opts.stageVersion = argv[++i];
    else if (arg === '--packages' && argv[i + 1]) {
      opts.packages = argv[++i]
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (arg === '--include-unpublished' || arg === '--include-cli') {
      opts.includeUnpublishedVersion = true;
    } else if (arg === '--tag' && argv[i + 1]) {
      opts.distTag = argv[++i];
    } else if (arg === '--delay-ms' && argv[i + 1]) {
      opts.delayMs = Number(argv[++i]);
    } else if (arg === '--retries' && argv[i + 1]) {
      opts.retries = Number(argv[++i]);
    } else if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--skip-build') {
      opts.skipBuild = true;
    }
  }

  return opts;
}

const isDirectEntry =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);

if (isDirectEntry) {
  const opts = parseCliArgs(process.argv.slice(2));
  const summary = await bootstrapNewNpmPackages(opts);
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
}
