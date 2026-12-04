#!/usr/bin/env node
/**
 * ForgeJS Unified Dual-Registry Release Orchestrator (npm + GitHub Packages + GitHub Release)
 *
 * Called automatically by Changesets (`changesets/action@v1` -> `npm run release:publish`)
 * or manually via GitHub Actions `workflow_dispatch` / tag push:
 *   1. Validates all 25 @forge-fr/* packages in topological order
 *   2. Publishes to public npm (https://registry.npmjs.org with OIDC provenance)
 *   3. Publishes to GitHub Packages (https://npm.pkg.github.com)
 *   4. Packs all 25 .tgz tarballs + SHA256SUMS.txt
 *   5. Creates/updates the GitHub Release (tag v<version> + CHANGELOG.md + assets)
 *
 * Already-published package versions on a target registry are skipped idempotently.
 */

import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  TOPOLOGICAL_PUBLISH_ORDER,
  buildAllPackages,
  packGithubPackagesBundle,
} from './prepare-github-packages.mjs';
import { verifyWorkspace } from './verify-workspace.mjs';
import { publishGithubRelease } from './github-release.mjs';

const execFileAsync = promisify(execFile);

export const NPM_REGISTRY = 'https://registry.npmjs.org';
export const GITHUB_PACKAGES_REGISTRY = 'https://npm.pkg.github.com';

async function isVersionPublished({ name, version, registry, userconfig }) {
  const args = ['view', `${name}@${version}`, 'version', '--registry', registry];
  if (userconfig) {
    args.push('--userconfig', userconfig);
  }
  try {
    const { stdout } = await execFileAsync('npm', args);
    return stdout.trim() === version;
  } catch {
    return false;
  }
}

async function createTempNpmrc(registry, token, scope) {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'forge-npmrc-'));
  const npmrcPath = path.join(tmpDir, '.npmrc');
  const registryHost = registry.replace(/^https?:/, '').replace(/\/+$/, '');
  const lines = [
    `${scope}:registry=${registry}`,
    ...(token ? [`${registryHost}/:_authToken=${token}`] : []),
    'always-auth=true',
    '',
  ];
  await fs.writeFile(npmrcPath, lines.join('\n'), { encoding: 'utf8', mode: 0o600 });
  return {
    npmrcPath,
    cleanup: () => fs.rm(tmpDir, { recursive: true, force: true }),
  };
}

async function publishToRegistry({
  rootDir,
  registry,
  token,
  scope,
  distTag,
  provenance,
  dryRun,
  continueOnPackageError = false,
}) {
  const { npmrcPath, cleanup } = await createTempNpmrc(registry, token, scope);
  const results = [];

  try {
    for (let i = 0; i < TOPOLOGICAL_PUBLISH_ORDER.length; i += 1) {
      const dir = TOPOLOGICAL_PUBLISH_ORDER[i];
      const pkgDir = path.join(rootDir, 'packages', dir);
      const manifest = JSON.parse(await fs.readFile(path.join(pkgDir, 'package.json'), 'utf8'));
      const { name, version } = manifest;

      if (!dryRun) {
        const alreadyExists = await isVersionPublished({
          name,
          version,
          registry,
          userconfig: npmrcPath,
        });
        if (alreadyExists) {
          console.error(
            `[skip ${i + 1}/${TOPOLOGICAL_PUBLISH_ORDER.length}] ${name}@${version} already exists on ${registry}`,
          );
          results.push({ dir, name, version, registry, status: 'skipped' });
          continue;
        }
      }

      const args = [
        'publish',
        pkgDir,
        '--registry',
        registry,
        '--userconfig',
        npmrcPath,
        '--tag',
        distTag,
      ];

      if (registry === NPM_REGISTRY) {
        args.push('--access', 'public');
        args.push(provenance && !dryRun ? '--provenance' : '--provenance=false');
      } else {
        args.push('--provenance=false');
      }

      if (dryRun) {
        args.push('--dry-run');
      }

      console.error(
        `[publish ${i + 1}/${TOPOLOGICAL_PUBLISH_ORDER.length}] ${name}@${version} -> ${registry} (tag=${distTag}, dryRun=${dryRun})`,
      );
      try {
        await execFileAsync('npm', args, { cwd: rootDir });
        results.push({
          dir,
          name,
          version,
          registry,
          status: dryRun ? 'dry-run' : 'published',
        });
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        if (!continueOnPackageError) {
          throw err;
        }
        console.error(
          `::warning::Failed to publish ${name}@${version} to ${registry}: ${errMsg}. Continuing with remaining packages...`,
        );
        results.push({
          dir,
          name,
          version,
          registry,
          status: 'failed',
          error: errMsg,
        });
      }
    }
  } finally {
    await cleanup();
  }

  return results;
}

export async function runDualRelease({
  rootDir = process.cwd(),
  distTag = '',
  dryRun = false,
  publishNpm = true,
  publishGithub = true,
  createGithubRelease = true,
  skipBuild = false,
  outDir = 'dist-packages',
} = {}) {
  if (!skipBuild) {
    await buildAllPackages(rootDir);
  }

  const workspace = await verifyWorkspace(rootDir);
  const version = workspace.version;
  const scope = workspace.canonicalScope;
  const resolvedTag = distTag || (version.includes('-') ? 'next' : 'latest');

  const summary = {
    version,
    scope,
    distTag: resolvedTag,
    dryRun,
    npm: [],
    npmWarning: null,
    githubPackages: [],
    bundle: null,
    githubRelease: null,
  };

  const npmToken = process.env.NPM_TOKEN || process.env.NODE_AUTH_TOKEN || '';
  const ghToken = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
  const useOidcProvenance = Boolean(process.env.ACTIONS_ID_TOKEN_REQUEST_URL);

  if (publishNpm) {
    if (!dryRun && !npmToken && !useOidcProvenance) {
      const msg =
        'Skipped public npm publish: configure NPM_TOKEN secret or npm Trusted Publishing (OIDC) to enable npmjs.org publishing.';
      if (!publishGithub) {
        throw new Error(msg);
      }
      console.error(`::warning::${msg}`);
      summary.npmWarning = msg;
    } else {
      try {
        summary.npm = await publishToRegistry({
          rootDir,
          registry: NPM_REGISTRY,
          token: npmToken,
          scope,
          distTag: resolvedTag,
          provenance: useOidcProvenance,
          dryRun,
          continueOnPackageError: true,
        });
        const failedNpm = summary.npm.filter((r) => r.status === 'failed');
        if (failedNpm.length > 0) {
          summary.npmWarning = `${failedNpm.length} package(s) failed on npm (${failedNpm.map((r) => r.name).join(', ')}). Run 'npm run packages:bootstrap-npm' if these are brand-new packages needing initial publish / Trusted Publisher setup.`;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!publishGithub) {
          throw err;
        }
        console.error(
          `::warning::Public npm publish failed (${msg}). Continuing to publish v${version} to GitHub Packages and create GitHub Release.`,
        );
        summary.npmWarning = msg;
      }
    }
  }

  if (publishGithub) {
    if (!dryRun && !ghToken) {
      throw new Error('Cannot publish to GitHub Packages: GITHUB_TOKEN / GH_TOKEN is not set.');
    }
    summary.githubPackages = await publishToRegistry({
      rootDir,
      registry: GITHUB_PACKAGES_REGISTRY,
      token: ghToken,
      scope,
      distTag: resolvedTag,
      provenance: false,
      dryRun,
    });
  }

  const resolvedOutDir = path.resolve(rootDir, outDir);
  summary.bundle = await packGithubPackagesBundle({
    rootDir,
    outDir: resolvedOutDir,
  });

  if (createGithubRelease) {
    summary.githubRelease = await publishGithubRelease({
      rootDir,
      version,
      assetsDir: resolvedOutDir,
      publish: !dryRun,
      dryRun,
    });
  }

  if (process.env.GITHUB_STEP_SUMMARY) {
    const publishedNpmCount = summary.npm.filter((r) => r.status === 'published').length;
    const skippedNpmCount = summary.npm.filter((r) => r.status === 'skipped').length;
    const failedNpm = summary.npm.filter((r) => r.status === 'failed');
    const publishedGhCount = summary.githubPackages.filter((r) => r.status === 'published').length;
    const skippedGhCount = summary.githubPackages.filter((r) => r.status === 'skipped').length;
    const lines = [
      `## ForgeJS Release Summary (\`v${version}\`)`,
      '',
      `- **Version:** \`${version}\` (\`${resolvedTag}\`)`,
      `- **npm:** ${publishedNpmCount} published, ${skippedNpmCount} already published${failedNpm.length > 0 ? `, ${failedNpm.length} failed (${failedNpm.map((r) => `\`${r.name}\``).join(', ')})` : ''}${summary.npmWarning && failedNpm.length === 0 ? ` · Warning: ${summary.npmWarning}` : ''}`,
      `- **GitHub Packages:** ${publishedGhCount} published, ${skippedGhCount} already published`,
      ...(summary.githubRelease ? [`- **GitHub Release:** ${summary.githubRelease.releaseUrl}`] : []),
      ...(failedNpm.length > 0
        ? [
            '',
            '### Action Required for New npm Packages',
            ...failedNpm.map(
              (r) =>
                `- \`${r.name}\`: Run \`npm run packages:bootstrap-npm -- --mode stage\` (or \`--mode direct\`), then link Trusted Publisher at https://www.npmjs.com/package/${r.name}/access`,
            ),
          ]
        : []),
      '',
    ].join('\n');
    await fs.appendFile(process.env.GITHUB_STEP_SUMMARY, lines, 'utf8');
  }

  return summary;
}

function parseCliArgs(argv) {
  const opts = {
    distTag: process.env.RELEASE_DIST_TAG || '',
    dryRun: process.env.RELEASE_DRY_RUN === 'true',
    publishNpm: process.env.RELEASE_PUBLISH_NPM !== 'false',
    publishGithub: process.env.RELEASE_PUBLISH_GITHUB !== 'false',
    createGithubRelease: process.env.RELEASE_CREATE_GITHUB_RELEASE !== 'false',
    skipBuild: false,
    outDir: 'dist-packages',
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--tag' && argv[i + 1]) opts.distTag = argv[++i];
    else if (arg === '--no-npm') opts.publishNpm = false;
    else if (arg === '--no-github-packages') opts.publishGithub = false;
    else if (arg === '--no-github-release') opts.createGithubRelease = false;
    else if (arg === '--skip-build') opts.skipBuild = true;
    else if (arg === '--out-dir' && argv[i + 1]) opts.outDir = argv[++i];
  }

  return opts;
}

const isDirectEntry =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);

if (isDirectEntry) {
  const opts = parseCliArgs(process.argv.slice(2));
  const summary = await runDualRelease(opts);
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
}
