#!/usr/bin/env node
/**
 * ForgeJS Automatic GitHub Release & Changelog Publisher
 *
 * Reads the synchronized release version from packages/core/package.json,
 * extracts the formatted changelog section from CHANGELOG.md, builds rich
 * GitHub Release notes (with 25-package npm + GitHub Packages install table
 * and compare diff link), tags v<version>, and creates/updates the GitHub Release
 * so the release version and changelog appear automatically on the repository page.
 *
 * Usage:
 *   node scripts/github-release.mjs --dry-run
 *   node scripts/github-release.mjs --notes-out release-notes.md --dry-run
 *   node scripts/github-release.mjs --publish --assets-dir dist-packages
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { TOPOLOGICAL_PUBLISH_ORDER } from './prepare-github-packages.mjs';

const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

async function fileExists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

function parseRepoSlugFromUrl(repoUrl) {
  if (typeof repoUrl !== 'string') return null;
  const match = /github\.com[:/]([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/i.exec(repoUrl.trim());
  if (!match) return null;
  return { owner: match[1], repo: match[2] };
}

/**
 * Extracts the Markdown body for a specific SemVer version from root CHANGELOG.md
 * (or Changesets package CHANGELOG.md).
 */
export function extractChangelogForVersion(changelogText, version) {
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const headingRe = new RegExp(`^##\\s+(?:\\[${escaped}\\]|${escaped})(?:\\s|$)[^\\n]*$`, 'm');
  const match = headingRe.exec(changelogText);
  if (!match) return '';

  const afterHeading = changelogText.slice(match.index + match[0].length);
  const nextHeading = /\n##\s+/.exec(afterHeading);
  const body = (nextHeading ? afterHeading.slice(0, nextHeading.index) : afterHeading).trim();
  return body;
}

/**
 * Finds the immediately preceding released version header below `currentVersion` in CHANGELOG.md.
 */
export function findPreviousVersion(changelogText, currentVersion) {
  const versionRe = /^##\s+\[(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\]/gm;
  const versions = [];
  let match;
  while ((match = versionRe.exec(changelogText)) !== null) {
    versions.push(match[1]);
  }
  const idx = versions.indexOf(currentVersion);
  if (idx >= 0 && idx + 1 < versions.length) {
    return versions[idx + 1];
  }
  if (idx === -1 && versions.length > 0 && versions[0] !== currentVersion) {
    return versions[0];
  }
  return null;
}

/**
 * Builds complete GitHub Release Markdown notes with changelog, install command,
 * synchronized 25-package links (npm + GitHub Packages), and Full Changelog compare URL.
 */
export function buildGithubReleaseNotes({
  version,
  owner,
  repo,
  scope,
  changelogBody,
  previousVersion = null,
  commits = [],
  packages = TOPOLOGICAL_PUBLISH_ORDER,
}) {
  const tag = `v${version}`;
  const repoUrl = `https://github.com/${owner}/${repo}`;
  const notesBody =
    changelogBody && changelogBody.trim().length > 0
      ? changelogBody.trim()
      : `- Synchronized release \`${tag}\` across all ${packages.length} \`${scope}/*\` packages.`;

  const packageRows = packages.map((slug) => {
    const pkgName = `${scope}/${slug}`;
    const npmUrl = `https://www.npmjs.com/package/${pkgName}/v/${version}`;
    const ghPkgUrl = `${repoUrl}/packages`;
    return `| \`${pkgName}\` | \`${version}\` | [npm](${npmUrl}) · [GitHub Packages](${ghPkgUrl}) |`;
  });

  const sections = [
    `## ForgeJS \`${tag}\``,
    '',
    `Synchronized release across all **${packages.length} \`${scope}/*\` packages** published to both **npm** (\`https://registry.npmjs.org\`) and **GitHub Packages** (\`https://npm.pkg.github.com\`).`,
    '',
    '### Install',
    '',
    '```bash',
    `npm install ${scope}/core@${version} ${scope}/http@${version} ${scope}/node@${version}`,
    '```',
    '',
    '### Changelog',
    '',
    notesBody,
    '',
    '<details>',
    `<summary>Published Packages (${packages.length} @ ${version})</summary>`,
    '',
    '| Package | Version | Registry |',
    '| :--- | :---: | :--- |',
    ...packageRows,
    '',
    '</details>',
    '',
  ];

  if (Array.isArray(commits) && commits.length > 0) {
    sections.push(
      previousVersion ? `### Commits Since \`v${previousVersion}\`` : '### Recent Commits',
      '',
      ...commits,
      '',
    );
  }

  if (previousVersion) {
    sections.push(
      `**Full Changelog:** [\`v${previousVersion}...${tag}\`](${repoUrl}/compare/v${previousVersion}...${tag})`,
      '',
    );
  }

  return sections.join('\n');
}

function commandExists(cmd) {
  try {
    execFileSync(cmd, ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function collectCommitsSinceTag({ rootDir, previousVersion, maxCommits = 30 }) {
  try {
    const revRange = previousVersion ? `v${previousVersion}..HEAD` : 'HEAD';
    const args = ['log', revRange, '--no-merges', `-n`, String(maxCommits), '--pretty=format:- %s (`%h`)'];
    const raw = execFileSync('git', args, {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (!raw) return [];
    return raw
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

function ensureGitTag({ rootDir, tag, message, pushTag = true }) {
  const headSha = execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: rootDir,
    encoding: 'utf8',
  }).trim();

  let existingTagSha = '';
  try {
    existingTagSha = execFileSync('git', ['rev-list', '-n', '1', tag], {
      cwd: rootDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    existingTagSha = '';
  }

  const tagNeedsUpdate = !existingTagSha || (pushTag && existingTagSha !== headSha);
  if (tagNeedsUpdate) {
    execFileSync(
      'git',
      [
        '-c',
        'user.name=github-actions[bot]',
        '-c',
        'user.email=41898282+github-actions[bot]@users.noreply.github.com',
        'tag',
        '-fa',
        tag,
        '-m',
        message,
      ],
      {
        cwd: rootDir,
        stdio: 'inherit',
      },
    );
  }

  if (pushTag) {
    execFileSync('git', ['push', '--force', 'origin', `refs/tags/${tag}`], {
      cwd: rootDir,
      stdio: 'inherit',
    });
  }
}

async function collectAssetPaths(assetsDir) {
  if (!assetsDir || !(await fileExists(assetsDir))) return [];
  const entries = await fs.readdir(assetsDir, { withFileTypes: true });
  return entries
    .filter(
      (e) =>
        e.isFile() &&
        (e.name.endsWith('.tgz') || e.name === 'SHA256SUMS.txt' || e.name === 'release-manifest.json'),
    )
    .map((e) => path.join(assetsDir, e.name))
    .sort();
}

async function publishViaGitHubRestApi({ owner, repo, tag, title, notes, prerelease, token }) {
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
    'Content-Type': 'application/json',
  };

  const getRes = await fetch(`https://api.github.com/repos/${owner}/${repo}/releases/tags/${encodeURIComponent(tag)}`, {
    headers,
  });

  if (getRes.ok) {
    const existing = await getRes.json();
    const patchRes = await fetch(`https://api.github.com/repos/${owner}/${repo}/releases/${existing.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        name: title,
        body: notes,
        prerelease,
      }),
    });
    if (!patchRes.ok) {
      throw new Error(`GitHub REST API failed to update release ${tag}: HTTP ${patchRes.status}`);
    }
    return { action: 'updated', url: (await patchRes.json()).html_url };
  }

  const createRes = await fetch(`https://api.github.com/repos/${owner}/${repo}/releases`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      tag_name: tag,
      name: title,
      body: notes,
      draft: false,
      prerelease,
      make_latest: prerelease ? 'false' : 'true',
    }),
  });
  if (!createRes.ok) {
    throw new Error(`GitHub REST API failed to create release ${tag}: HTTP ${createRes.status}`);
  }
  return { action: 'created', url: (await createRes.json()).html_url };
}

/**
 * Generates release notes and optionally tags + creates/updates the GitHub Release.
 */
export async function publishGithubRelease({
  rootDir = process.cwd(),
  version = '',
  owner = '',
  repo = '',
  assetsDir = '',
  notesOut = '',
  publish = false,
  dryRun = true,
  pushTag = true,
} = {}) {
  const coreManifest = JSON.parse(
    await fs.readFile(path.join(rootDir, 'packages', 'core', 'package.json'), 'utf8'),
  );
  const resolvedVersion = (version || coreManifest.version || '').trim();
  if (!SEMVER_RE.test(resolvedVersion)) {
    throw new Error(`Invalid SemVer release version "${resolvedVersion}".`);
  }

  const scope =
    typeof coreManifest.name === 'string' && coreManifest.name.includes('/')
      ? coreManifest.name.split('/')[0]
      : '@forge-fr';

  const envRepo = process.env.GITHUB_REPOSITORY?.split('/');
  const parsedFromManifest = parseRepoSlugFromUrl(coreManifest.repository?.url);
  const resolvedOwner = (owner || envRepo?.[0] || parsedFromManifest?.owner || 'forge-fr').trim();
  const resolvedRepo = (repo || envRepo?.[1] || parsedFromManifest?.repo || 'forgejs').trim();

  const tag = `v${resolvedVersion}`;
  const title = `ForgeJS ${tag}`;
  const prerelease = resolvedVersion.includes('-');

  let changelogBody = '';
  let previousVersion = null;
  const rootChangelogPath = path.join(rootDir, 'CHANGELOG.md');
  if (await fileExists(rootChangelogPath)) {
    const rootChangelog = await fs.readFile(rootChangelogPath, 'utf8');
    changelogBody = extractChangelogForVersion(rootChangelog, resolvedVersion);
    previousVersion = findPreviousVersion(rootChangelog, resolvedVersion);

    // Fallback to [Unreleased] when previewing release notes prior to running version-packages
    if (!changelogBody) {
      changelogBody = extractChangelogForVersion(rootChangelog, 'Unreleased');
    }
  }

  if (!changelogBody) {
    const coreChangelogPath = path.join(rootDir, 'packages', 'core', 'CHANGELOG.md');
    if (await fileExists(coreChangelogPath)) {
      const coreChangelog = await fs.readFile(coreChangelogPath, 'utf8');
      changelogBody = extractChangelogForVersion(coreChangelog, resolvedVersion);
    }
  }

  const commits = collectCommitsSinceTag({
    rootDir,
    previousVersion,
  });

  const notes = buildGithubReleaseNotes({
    version: resolvedVersion,
    owner: resolvedOwner,
    repo: resolvedRepo,
    scope,
    changelogBody,
    previousVersion,
    commits,
    packages: TOPOLOGICAL_PUBLISH_ORDER,
  });

  if (notesOut) {
    await fs.writeFile(path.resolve(rootDir, notesOut), notes, 'utf8');
  }

  const assets = await collectAssetPaths(assetsDir ? path.resolve(rootDir, assetsDir) : '');
  const result = {
    version: resolvedVersion,
    tag,
    title,
    prerelease,
    owner: resolvedOwner,
    repo: resolvedRepo,
    scope,
    previousVersion,
    assetCount: assets.length,
    published: false,
    dryRun: dryRun || !publish,
    releaseUrl: `https://github.com/${resolvedOwner}/${resolvedRepo}/releases/tag/${tag}`,
    notes,
  };

  if (publish && !dryRun) {
    ensureGitTag({
      rootDir,
      tag,
      message: `Release ${title}`,
      pushTag,
    });

    const notesTmpPath = path.join(rootDir, '.github-release-notes.tmp.md');
    await fs.writeFile(notesTmpPath, notes, 'utf8');

    try {
      if (commandExists('gh')) {
        let releaseExists = false;
        try {
          execFileSync('gh', ['release', 'view', tag, '--repo', `${resolvedOwner}/${resolvedRepo}`], {
            cwd: rootDir,
            stdio: 'ignore',
          });
          releaseExists = true;
        } catch {
          releaseExists = false;
        }

        if (releaseExists) {
          execFileSync(
            'gh',
            [
              'release',
              'edit',
              tag,
              '--repo',
              `${resolvedOwner}/${resolvedRepo}`,
              '--title',
              title,
              '--notes-file',
              notesTmpPath,
            ],
            { cwd: rootDir, stdio: 'inherit' },
          );
          if (assets.length > 0) {
            execFileSync(
              'gh',
              ['release', 'upload', tag, '--repo', `${resolvedOwner}/${resolvedRepo}`, '--clobber', ...assets],
              { cwd: rootDir, stdio: 'inherit' },
            );
          }
        } else {
          const createArgs = [
            'release',
            'create',
            tag,
            '--repo',
            `${resolvedOwner}/${resolvedRepo}`,
            '--title',
            title,
            '--notes-file',
            notesTmpPath,
          ];
          if (prerelease) {
            createArgs.push('--prerelease');
          }
          if (assets.length > 0) {
            createArgs.push(...assets);
          }
          execFileSync('gh', createArgs, { cwd: rootDir, stdio: 'inherit' });
        }
        result.published = true;
      } else {
        const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '';
        if (!token) {
          throw new Error('Neither "gh" CLI nor GH_TOKEN/GITHUB_TOKEN is available to publish the GitHub Release.');
        }
        const apiResult = await publishViaGitHubRestApi({
          owner: resolvedOwner,
          repo: resolvedRepo,
          tag,
          title,
          notes,
          prerelease,
          token,
        });
        result.published = true;
        result.releaseUrl = apiResult.url ?? result.releaseUrl;
      }
    } finally {
      await fs.rm(notesTmpPath, { force: true });
    }

    if (process.env.GITHUB_STEP_SUMMARY) {
      const summaryLines = [
        `## GitHub Release Published: ${title}`,
        '',
        `- **Tag:** \`${tag}\``,
        `- **Release URL:** ${result.releaseUrl}`,
        `- **Attached Assets:** \`${assets.length}\` files`,
        '',
      ].join('\n');
      await fs.appendFile(process.env.GITHUB_STEP_SUMMARY, summaryLines, 'utf8');
    }
  }

  return result;
}

function parseCliArgs(argv) {
  const opts = {
    version: '',
    owner: '',
    repo: '',
    assetsDir: '',
    notesOut: '',
    publish: false,
    dryRun: false,
    pushTag: true,
    json: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--version' && argv[i + 1]) opts.version = argv[++i];
    else if (arg === '--owner' && argv[i + 1]) opts.owner = argv[++i];
    else if (arg === '--repo' && argv[i + 1]) opts.repo = argv[++i];
    else if (arg === '--assets-dir' && argv[i + 1]) opts.assetsDir = argv[++i];
    else if (arg === '--notes-out' && argv[i + 1]) opts.notesOut = argv[++i];
    else if (arg === '--publish') opts.publish = true;
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--no-push-tag') opts.pushTag = false;
    else if (arg === '--json') opts.json = true;
  }

  if (!opts.publish) {
    opts.dryRun = true;
  }
  return opts;
}

const isDirectEntry =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);

if (isDirectEntry) {
  const opts = parseCliArgs(process.argv.slice(2));
  const result = await publishGithubRelease(opts);
  if (opts.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    process.stdout.write(`${result.notes}\n`);
  }
}
