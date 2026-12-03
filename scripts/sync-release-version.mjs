#!/usr/bin/env node
/**
 * ForgeJS Post-Changeset Version & Root Changelog Synchronizer
 *
 * Runs immediately after `changeset version` to keep all 25 @forge-fr/* packages,
 * internal dependency ranges, source constants (FORGE_CORE_VERSION, CLI_VERSION,
 * CLI starter templates, official plugin versions), and root CHANGELOG.md in 100% parity.
 *
 * Usage:
 *   node scripts/sync-release-version.mjs
 *   node scripts/sync-release-version.mjs --version 1.1.0 --date 2026-12-03
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { TOPOLOGICAL_PUBLISH_ORDER } from './prepare-github-packages.mjs';

const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

const PLUGIN_VERSION_FILES = [
  'packages/ai/src/plugin.ts',
  'packages/auth/src/plugin.ts',
  'packages/authorization/src/plugin.ts',
  'packages/cache/src/plugin.ts',
  'packages/config/src/plugin.ts',
  'packages/database/src/plugin.ts',
  'packages/logger/src/plugin.ts',
  'packages/logger/src/edge.ts',
  'packages/mail/src/plugin.ts',
  'packages/openapi/src/plugin.ts',
  'packages/queue/src/plugin.ts',
  'packages/security/src/plugin.ts',
  'packages/storage/src/plugin.ts',
  'packages/webhooks/src/plugin.ts',
];

async function fileExists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Extracts the release notes block for `version` from a Changesets-generated package CHANGELOG.md.
 */
export function extractPackageChangelogForVersion(changelogText, version) {
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const headerRe = new RegExp(`^##\\s+${escaped}\\b[^\\n]*$`, 'm');
  const match = headerRe.exec(changelogText);
  if (!match) return '';

  const afterHeader = changelogText.slice(match.index + match[0].length);
  const nextHeading = /\n##\s+/.exec(afterHeader);
  const rawSection = (nextHeading ? afterHeader.slice(0, nextHeading.index) : afterHeader).trim();
  return rawSection;
}

/**
 * Promotes `## [Unreleased]` content (or falls back to Changesets package changelog entries)
 * into a dated `## [<version>] — YYYY-MM-DD` section at the top of root `CHANGELOG.md`.
 */
export function promoteRootChangelog(
  rootChangelogText,
  { version, date = new Date().toISOString().slice(0, 10), fallbackNotes = '' },
) {
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const alreadyPresentRe = new RegExp(`^##\\s+\\[${escaped}\\]`, 'm');
  if (alreadyPresentRe.test(rootChangelogText)) {
    return { updated: false, content: rootChangelogText };
  }

  const unreleasedHeaderRe = /^##\s+\[Unreleased\]\s*$/m;
  const unreleasedMatch = unreleasedHeaderRe.exec(rootChangelogText);

  if (unreleasedMatch) {
    const startOfBody = unreleasedMatch.index + unreleasedMatch[0].length;
    const remainder = rootChangelogText.slice(startOfBody);
    const nextVersionMatch = /\n(##\s+\[[^\]]+\][^\n]*)/.exec(remainder);

    const unreleasedBody = (
      nextVersionMatch ? remainder.slice(0, nextVersionMatch.index) : remainder
    ).trim();
    const restAfterUnreleased = nextVersionMatch ? remainder.slice(nextVersionMatch.index + 1) : '';

    const releaseBody =
      unreleasedBody.length > 0
        ? unreleasedBody
        : fallbackNotes.trim() || `- Synchronized release \`v${version}\` across all 25 workspace packages.`;

    const prefix = rootChangelogText.slice(0, unreleasedMatch.index);
    const nextContent = [
      prefix.trimEnd(),
      prefix.trimEnd() ? '\n\n' : '',
      '## [Unreleased]\n\n',
      `## [${version}] — ${date}\n\n`,
      `${releaseBody}\n`,
      restAfterUnreleased ? `\n${restAfterUnreleased.replace(/^\n+/, '')}` : '',
    ].join('');

    return { updated: true, content: nextContent };
  }

  const releaseBody =
    fallbackNotes.trim() || `- Synchronized release \`v${version}\` across all 25 workspace packages.`;
  const nextContent = [
    '# Changelog\n\n',
    '## [Unreleased]\n\n',
    `## [${version}] — ${date}\n\n`,
    `${releaseBody}\n\n`,
    rootChangelogText.replace(/^#\s+Changelog\s*\n+/i, ''),
  ].join('');

  return { updated: true, content: nextContent };
}

async function replaceIfChanged(filePath, transformFn) {
  if (!(await fileExists(filePath))) return false;
  const current = await fs.readFile(filePath, 'utf8');
  const next = transformFn(current);
  if (next !== current) {
    await fs.writeFile(filePath, next, 'utf8');
    return true;
  }
  return false;
}

/**
 * Synchronizes all workspace manifests, source version constants, and root CHANGELOG.md
 * to the canonical version (defaulting to `packages/core/package.json`).
 */
export async function syncReleaseVersion({
  rootDir = process.cwd(),
  version = '',
  date = new Date().toISOString().slice(0, 10),
} = {}) {
  const coreManifestPath = path.join(rootDir, 'packages', 'core', 'package.json');
  const coreManifest = JSON.parse(await fs.readFile(coreManifestPath, 'utf8'));
  const targetVersion = (version || coreManifest.version || '').trim();

  if (!SEMVER_RE.test(targetVersion)) {
    throw new Error(`Invalid SemVer release version "${targetVersion}".`);
  }

  const scope =
    typeof coreManifest.name === 'string' && coreManifest.name.includes('/')
      ? coreManifest.name.split('/')[0]
      : '@forge-fr';

  const updatedFiles = [];

  // 1. Synchronize all 25 package.json versions & internal workspace dependency ranges
  for (const dir of TOPOLOGICAL_PUBLISH_ORDER) {
    const manifestPath = path.join(rootDir, 'packages', dir, 'package.json');
    if (!(await fileExists(manifestPath))) continue;
    const raw = await fs.readFile(manifestPath, 'utf8');
    const parsed = JSON.parse(raw);

    parsed.version = targetVersion;
    for (const depField of ['dependencies', 'peerDependencies', 'optionalDependencies', 'devDependencies']) {
      const deps = parsed[depField];
      if (!deps || typeof deps !== 'object') continue;
      for (const depName of Object.keys(deps)) {
        if (depName.startsWith(`${scope}/`)) {
          deps[depName] = `^${targetVersion}`;
        }
      }
    }

    const serialized = `${JSON.stringify(parsed, null, 2)}\n`;
    if (serialized !== raw) {
      await fs.writeFile(manifestPath, serialized, 'utf8');
      updatedFiles.push(`packages/${dir}/package.json`);
    }
  }

  // 1b. Synchronize internal scope dependency ranges across examples/*/package.json if present
  const examplesDir = path.join(rootDir, 'examples');
  if (await fileExists(examplesDir)) {
    const exampleEntries = await fs.readdir(examplesDir, { withFileTypes: true });
    for (const entry of exampleEntries) {
      if (!entry.isDirectory()) continue;
      const exManifestPath = path.join(examplesDir, entry.name, 'package.json');
      if (!(await fileExists(exManifestPath))) continue;
      const raw = await fs.readFile(exManifestPath, 'utf8');
      const parsed = JSON.parse(raw);
      for (const depField of ['dependencies', 'peerDependencies', 'optionalDependencies', 'devDependencies']) {
        const deps = parsed[depField];
        if (!deps || typeof deps !== 'object') continue;
        for (const depName of Object.keys(deps)) {
          if (depName.startsWith(`${scope}/`)) {
            deps[depName] = `^${targetVersion}`;
          }
        }
      }
      const serialized = `${JSON.stringify(parsed, null, 2)}\n`;
      if (serialized !== raw) {
        await fs.writeFile(exManifestPath, serialized, 'utf8');
        updatedFiles.push(`examples/${entry.name}/package.json`);
      }
    }
  }

  // 2. Synchronize root monorepo package.json version (only for public monorepo manifest)
  const rootPkgPath = path.join(rootDir, 'package.json');
  if (await fileExists(rootPkgPath)) {
    const rawRootPkg = await fs.readFile(rootPkgPath, 'utf8');
    const parsedRootPkg = JSON.parse(rawRootPkg);
    if (typeof parsedRootPkg.name === 'string' && parsedRootPkg.name.endsWith('/monorepo')) {
      parsedRootPkg.version = targetVersion;
      const serializedRoot = `${JSON.stringify(parsedRootPkg, null, 2)}\n`;
      if (serializedRoot !== rawRootPkg) {
        await fs.writeFile(rootPkgPath, serializedRoot, 'utf8');
        updatedFiles.push('package.json');
      }
    }
  }

  // 3. Synchronize FORGE_CORE_VERSION in packages/core/src/plugins.ts
  if (
    await replaceIfChanged(path.join(rootDir, 'packages', 'core', 'src', 'plugins.ts'), (src) =>
      src.replace(
        /export const FORGE_CORE_VERSION = '[^']+';/,
        `export const FORGE_CORE_VERSION = '${targetVersion}';`,
      ),
    )
  ) {
    updatedFiles.push('packages/core/src/plugins.ts');
  }

  // 4. Synchronize CLI version, official plugin versionRange, and starter templates
  if (
    await replaceIfChanged(path.join(rootDir, 'packages', 'cli', 'src', 'runner.ts'), (src) =>
      src.replace(/const CLI_VERSION = '[^']+';/, `const CLI_VERSION = '${targetVersion}';`),
    )
  ) {
    updatedFiles.push('packages/cli/src/runner.ts');
  }

  if (
    await replaceIfChanged(path.join(rootDir, 'packages', 'cli', 'src', 'safety.ts'), (src) =>
      src.replace(/versionRange:\s*'\^[^']+'/, `versionRange: '^${targetVersion}'`),
    )
  ) {
    updatedFiles.push('packages/cli/src/safety.ts');
  }

  if (
    await replaceIfChanged(path.join(rootDir, 'packages', 'cli', 'src', 'templates.ts'), (src) =>
      src.replace(/(\[pkgSpec\('[^']+'\)\]:\s*)'\^[^']+'/g, `$1'^${targetVersion}'`),
    )
  ) {
    updatedFiles.push('packages/cli/src/templates.ts');
  }

  // 5. Synchronize official plugin `version` declarations
  for (const relPath of PLUGIN_VERSION_FILES) {
    const absPath = path.join(rootDir, relPath);
    if (
      await replaceIfChanged(absPath, (src) =>
        src
          .replace(/(version:\s*options\.version\s*\?\?\s*)'[^']+'/, `$1'${targetVersion}'`)
          .replace(/(\bversion:\s*)'\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?'/, `$1'${targetVersion}'`),
      )
    ) {
      updatedFiles.push(relPath);
    }
  }

  // 6. Synchronize README.md heading version badge (`vX.Y.Z`) if present
  if (
    await replaceIfChanged(path.join(rootDir, 'README.md'), (md) =>
      md.replace(
        /(# ForgeJS \(`[^`]+` · `)v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(`\))/,
        `$1v${targetVersion}$2`,
      ),
    )
  ) {
    updatedFiles.push('README.md');
  }

  // 6b. Synchronize website version metadata (`SITE_CONFIG.version` & `index.html` JSON-LD) if present
  if (
    await replaceIfChanged(path.join(rootDir, 'src', 'website', 'data', 'siteConfig.ts'), (src) =>
      src.replace(
        /(version:\s*)'\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?'/,
        `$1'${targetVersion}'`,
      ),
    )
  ) {
    updatedFiles.push('src/website/data/siteConfig.ts');
  }

  if (
    await replaceIfChanged(path.join(rootDir, 'index.html'), (html) =>
      html.replace(
        /("softwareVersion":\s*")\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(")/,
        `$1${targetVersion}$2`,
      ),
    )
  ) {
    updatedFiles.push('index.html');
  }

  // 7. Promote root CHANGELOG.md from [Unreleased] or Changesets package CHANGELOG.md
  const rootChangelogPath = path.join(rootDir, 'CHANGELOG.md');
  if (await fileExists(rootChangelogPath)) {
    let fallbackNotes = '';
    const coreChangelogPath = path.join(rootDir, 'packages', 'core', 'CHANGELOG.md');
    if (await fileExists(coreChangelogPath)) {
      const coreCl = await fs.readFile(coreChangelogPath, 'utf8');
      fallbackNotes = extractPackageChangelogForVersion(coreCl, targetVersion);
    }

    const currentRootCl = await fs.readFile(rootChangelogPath, 'utf8');
    const promoted = promoteRootChangelog(currentRootCl, {
      version: targetVersion,
      date,
      fallbackNotes,
    });
    if (promoted.updated) {
      await fs.writeFile(rootChangelogPath, promoted.content, 'utf8');
      updatedFiles.push('CHANGELOG.md');
    }
  }

  return {
    version: targetVersion,
    scope,
    date,
    packageCount: TOPOLOGICAL_PUBLISH_ORDER.length,
    updatedFiles,
  };
}

function parseArgs(argv) {
  const opts = { version: '', date: new Date().toISOString().slice(0, 10) };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--version' && argv[i + 1]) opts.version = argv[++i];
    else if (argv[i] === '--date' && argv[i + 1]) opts.date = argv[++i];
  }
  return opts;
}

const isDirectEntry =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);

if (isDirectEntry) {
  const opts = parseArgs(process.argv.slice(2));
  const summary = await syncReleaseVersion(opts);
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
}
