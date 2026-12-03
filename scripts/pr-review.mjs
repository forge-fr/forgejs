#!/usr/bin/env node
/**
 * ForgeJS Automated Pull Request Code Review Engine
 *
 * Zero-dependency ESM static security, architecture boundary, code quality,
 * and open-source governance checker for incoming pull requests.
 *
 * Usage:
 *   node scripts/pr-review.mjs --base origin/main --head HEAD
 *   node scripts/pr-review.mjs --staged
 *   node scripts/pr-review.mjs --files packages/http/src/index.ts,packages/core/package.json
 *   node scripts/pr-review.mjs --markdown pr-review-report.md --json
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const STICKY_COMMENT_MARKER = '<!-- forgejs-automated-pr-review -->';

export const CONVENTIONAL_TITLE_RE =
  /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert|security)(\([a-z0-9_./-]+\))?!?: .{3,}/;

export const RULES = {
  'sec-forbidden-file': {
    id: 'sec-forbidden-file',
    category: 'security',
    severity: 'error',
    title: 'Sensitive or credential file committed',
    remediation: 'Remove the file from git, add it to .gitignore, and rotate any exposed credentials immediately.',
  },
  'sec-hardcoded-secret': {
    id: 'sec-hardcoded-secret',
    category: 'security',
    severity: 'error',
    title: 'Potential hardcoded secret or private key detected',
    remediation: 'Load secrets via environment variables or @forge-fr/config secret() and rotate the exposed credential.',
  },
  'sec-dynamic-code-exec': {
    id: 'sec-dynamic-code-exec',
    category: 'security',
    severity: 'error',
    title: 'Dynamic code execution (eval / new Function)',
    remediation: 'Replace eval() or new Function() with static logic or explicit parser/schema handling.',
  },
  'sec-shell-injection': {
    id: 'sec-shell-injection',
    category: 'security',
    severity: 'error',
    title: 'Potential OS command injection via shell interpolation',
    remediation: 'Use execFile / execFileSync / spawn with an explicit argument array instead of exec/execSync with interpolated strings.',
  },
  'sec-insecure-tls': {
    id: 'sec-insecure-tls',
    category: 'security',
    severity: 'error',
    title: 'TLS certificate verification disabled',
    remediation: 'Never disable TLS certificate validation in production code; configure proper CA bundles instead.',
  },
  'sec-jwt-alg-none': {
    id: 'sec-jwt-alg-none',
    category: 'security',
    severity: 'error',
    title: 'Insecure JWT algorithm "none" detected',
    remediation: 'Always enforce an explicit asymmetric or HMAC algorithm allowlist (e.g. EdDSA, ES256, RS256, HS256).',
  },
  'sec-weak-crypto': {
    id: 'sec-weak-crypto',
    category: 'security',
    severity: 'warning',
    title: 'Weak cryptographic hash algorithm (MD5 / SHA-1)',
    remediation: 'Use SHA-256/SHA-512 via Web Crypto (crypto.subtle) or Argon2id for passwords.',
  },
  'sec-insecure-random': {
    id: 'sec-insecure-random',
    category: 'security',
    severity: 'error',
    title: 'Non-cryptographic Math.random() used in security-critical package',
    remediation: 'Use crypto.getRandomValues() or crypto.randomUUID() from Web Crypto API.',
  },
  'sec-cors-wildcard-credentials': {
    id: 'sec-cors-wildcard-credentials',
    category: 'security',
    severity: 'error',
    title: 'Wildcard CORS origin combined with credentials: true',
    remediation: 'Specify an explicit origin allowlist whenever credentials: true is enabled.',
  },
  'sec-xss-sink': {
    id: 'sec-xss-sink',
    category: 'security',
    severity: 'error',
    title: 'Unsafe DOM/HTML injection sink detected',
    remediation: 'Use safe text/template escaping instead of innerHTML, document.write, or raw HTML injection.',
  },
  'sec-proto-pollution': {
    id: 'sec-proto-pollution',
    category: 'security',
    severity: 'error',
    title: 'Direct __proto__ mutation detected',
    remediation: 'Use Object.create(null) and explicit property allowlists to prevent prototype pollution.',
  },
  'sec-gh-actions-injection': {
    id: 'sec-gh-actions-injection',
    category: 'security',
    severity: 'error',
    title: 'Untrusted GitHub Actions expression interpolated directly inside run script',
    remediation: 'Pass untrusted event fields (PR title/body, issue title/body, head_ref) through step env: variables instead of ${{ ... }} inside run:.',
  },
  'arch-edge-node-import': {
    id: 'arch-edge-node-import',
    category: 'architecture',
    severity: 'error',
    title: 'Node.js-only API used inside Edge runtime module',
    remediation: 'Use WinterCG Web Standards APIs (Request, Response, crypto.subtle, TextEncoder) inside packages/edge/src/ and */edge.ts.',
  },
  'arch-bun-leak': {
    id: 'arch-bun-leak',
    category: 'architecture',
    severity: 'error',
    title: 'Unguarded Bun global used outside @forge-fr/bun',
    remediation: 'Keep Bun-specific APIs in packages/bun/ or guard feature detection with typeof Bun !== "undefined".',
  },
  'arch-nodenext-extension': {
    id: 'arch-nodenext-extension',
    category: 'architecture',
    severity: 'error',
    title: 'Relative import/export missing explicit .js extension (NodeNext ESM)',
    remediation: 'Add the .js extension to relative ESM imports/exports in packages/*/src/ (e.g. "./foo.js").',
  },
  'arch-zero-dep-core': {
    id: 'arch-zero-dep-core',
    category: 'architecture',
    severity: 'error',
    title: 'Zero-dependency core package gained runtime dependencies',
    remediation: '@forge-fr/core and @forge-fr/router must keep zero runtime dependencies to preserve minimal supply-chain surface.',
  },
  'arch-legacy-scope': {
    id: 'arch-legacy-scope',
    category: 'architecture',
    severity: 'error',
    title: 'Legacy @forgejs/* package scope detected',
    remediation: 'Use the canonical @forge-fr/* package scope across workspace manifests and source imports.',
  },
  'qual-debugger': {
    id: 'qual-debugger',
    category: 'quality',
    severity: 'error',
    title: 'Leftover debugger statement',
    remediation: 'Remove debugger statements before merging.',
  },
  'qual-focused-test': {
    id: 'qual-focused-test',
    category: 'quality',
    severity: 'error',
    title: 'Focused test (.only) would skip the rest of the test suite',
    remediation: 'Remove .only from describe/it/test calls before merging.',
  },
  'qual-ts-suppression': {
    id: 'qual-ts-suppression',
    category: 'quality',
    severity: 'warning',
    title: 'TypeScript suppression directive (@ts-ignore / @ts-nocheck)',
    remediation: 'Fix the underlying type error or use @ts-expect-error with a clear explanation.',
  },
  'qual-explicit-any': {
    id: 'qual-explicit-any',
    category: 'quality',
    severity: 'warning',
    title: 'Explicit "any" type introduced in library source',
    remediation: 'Prefer unknown with type narrowing or explicit generics to maintain strict TypeScript contracts.',
  },
  'qual-console-log': {
    id: 'qual-console-log',
    category: 'quality',
    severity: 'warning',
    title: 'Direct console.log() in library source',
    remediation: 'Use @forge-fr/logger or structured diagnostic hooks instead of raw console.log().',
  },
  'gov-pr-title': {
    id: 'gov-pr-title',
    category: 'governance',
    severity: 'warning',
    title: 'PR title does not follow Conventional Commits',
    remediation: 'Format the PR title as "<type>(<scope>): <summary>", e.g. "feat(http): add streaming body guard".',
  },
  'gov-missing-tests': {
    id: 'gov-missing-tests',
    category: 'governance',
    severity: 'warning',
    title: 'Package source modified without corresponding test updates',
    remediation: 'Add or update unit/integration tests covering the new behavior or bug fix.',
  },
  'gov-changelog-reminder': {
    id: 'gov-changelog-reminder',
    category: 'governance',
    severity: 'info',
    title: 'User-facing package code changed without CHANGELOG.md update',
    remediation: 'If this PR introduces a user-visible feature, fix, or breaking change, consider noting it in CHANGELOG.md.',
  },
  'gov-large-pr': {
    id: 'gov-large-pr',
    category: 'governance',
    severity: 'warning',
    title: 'Large pull request detected',
    remediation: 'Consider splitting large changes into smaller, focused PRs for faster and safer security review.',
  },
};

const CODE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts']);
const WORKFLOW_EXTENSIONS = new Set(['.yml', '.yaml']);

const FORBIDDEN_FILE_PATTERNS = [
  /(?:^|\/)\.env(?:\.[a-z0-9_-]+)?$/i,
  /(?:^|\/)\.npmrc$/i,
  /\.(?:pem|key|p12|pfx|jks|keystore)$/i,
  /(?:^|\/)(?:id_rsa|id_ed25519|id_ecdsa)(?:\.pub)?$/i,
  /(?:^|\/)(?:service[-_]?account|credentials)\.json$/i,
];

const ALLOWED_TEMPLATE_SUFFIX_RE = /\.(?:example|sample|template|dist)$/i;

const PLACEHOLDER_SECRET_RE =
  /(?:example|dummy|placeholder|changeme|your[_-]|replace[_-]|fake|mock|test[_-]?secret|xxxx|0000|<[^>]+>|\$\{[^}]+\})/i;

const SECRET_PATTERNS = [
  { label: 'AWS Access Key ID', regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { label: 'GitHub Personal Access Token', regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/ },
  { label: 'GitHub Fine-Grained Token', regex: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/ },
  { label: 'Stripe Live Secret Key', regex: /\b(?:sk|rk)_live_[0-9A-Za-z]{16,}\b/ },
  { label: 'OpenAI Project API Key', regex: /\bsk-proj-[A-Za-z0-9_-]{20,}\b/ },
  { label: 'Anthropic API Key', regex: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/ },
  { label: 'Google API Key', regex: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { label: 'Slack Token', regex: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/ },
  {
    label: 'Private Key PEM Block',
    regex: new RegExp('-----BEGIN ' + '(?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----'),
  },
  {
    label: 'Hardcoded Secret Assignment',
    regex:
      /\b(?:api[_-]?key|secret[_-]?key|private[_-]?key|access[_-]?token|client[_-]?secret|db_password|database_password|jwt_secret)\s*[:=]\s*['"`]([A-Za-z0-9/+_=.-]{18,})['"`]/i,
    validateMatch: (match) => !PLACEHOLDER_SECRET_RE.test(match[1] ?? ''),
  },
];

const UNTRUSTED_GH_CONTEXT_RE =
  /\$\{\{\s*github\.(?:event\.(?:pull_request\.(?:title|body|head\.ref|head\.label)|issue\.(?:title|body)|comment\.body|review\.body|commits\[[^\]]+\]\.message)|head_ref)\s*\}\}/;

function normalizeRepoPath(filePath) {
  return filePath.replace(/\\/g, '/').replace(/^\.\//, '');
}

function isTestFile(filePath) {
  const norm = normalizeRepoPath(filePath);
  return (
    norm.startsWith('tests/') ||
    norm.includes('/tests/') ||
    norm.includes('/__tests__/') ||
    /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(norm)
  );
}

function isCommentLine(trimmed) {
  return (
    trimmed.startsWith('//') ||
    trimmed.startsWith('/*') ||
    trimmed.startsWith('*') ||
    trimmed.startsWith('#')
  );
}

function isSuppressed(lines, lineIndex, ruleId) {
  // Never allow casually suppressing secret leaks or forbidden files
  if (ruleId === 'sec-hardcoded-secret' || ruleId === 'sec-forbidden-file') {
    return false;
  }
  const current = lines[lineIndex] ?? '';
  const prev = lineIndex > 0 ? lines[lineIndex - 1] ?? '' : '';
  const token = `pr-review-ignore: ${ruleId}`;
  return current.includes(token) || prev.includes(token);
}

/**
 * Parses unified git diff output (`git diff -U0`) and returns a map of
 * normalized repo paths -> Set of 1-based added/modified line numbers.
 */
export function parseDiffAddedLines(diffText) {
  const map = new Map();
  let currentFile = null;
  let currentNewLine = 0;

  for (const rawLine of diffText.split(/\r?\n/)) {
    if (rawLine.startsWith('+++ b/')) {
      currentFile = normalizeRepoPath(rawLine.slice(6));
      if (!map.has(currentFile)) {
        map.set(currentFile, new Set());
      }
      continue;
    }
    if (rawLine.startsWith('+++ /dev/null')) {
      currentFile = null;
      continue;
    }
    if (rawLine.startsWith('@@ ')) {
      const match = /@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(rawLine);
      if (match) {
        currentNewLine = Number.parseInt(match[1], 10);
      }
      continue;
    }
    if (!currentFile) continue;

    if (rawLine.startsWith('+') && !rawLine.startsWith('+++')) {
      map.get(currentFile).add(currentNewLine);
      currentNewLine += 1;
    } else if (!rawLine.startsWith('-') && !rawLine.startsWith('\\')) {
      currentNewLine += 1;
    }
  }

  return map;
}

export function validatePrTitle(title) {
  if (!title || !title.trim()) return { valid: true, skipped: true };
  const trimmed = title.trim();
  // Allow GitHub automated merge / revert / dependabot titles cleanly
  if (trimmed.startsWith('Merge ') || trimmed.startsWith('Revert ')) {
    return { valid: true, skipped: false };
  }
  return {
    valid: CONVENTIONAL_TITLE_RE.test(trimmed),
    skipped: false,
  };
}

function createFinding(ruleId, { file = null, line = null, message, excerpt = null } = {}) {
  const rule = RULES[ruleId];
  if (!rule) {
    throw new Error(`Unknown pr-review rule: ${ruleId}`);
  }
  return {
    ruleId: rule.id,
    category: rule.category,
    severity: rule.severity,
    title: rule.title,
    file,
    line,
    message: message ?? rule.title,
    remediation: rule.remediation,
    excerpt: excerpt ? excerpt.trim().slice(0, 140) : null,
  };
}

/**
 * Inspects a single file's path and content, optionally restricted to a Set of added line numbers.
 */
export function analyzeFileContent(filePath, content, { addedLines = null } = {}) {
  const findings = [];
  const normPath = normalizeRepoPath(filePath);
  const ext = path.extname(normPath).toLowerCase();
  const testFile = isTestFile(normPath);
  const isRuleEngineSelf = normPath === 'scripts/pr-review.mjs';

  // 1. Forbidden sensitive files
  if (!ALLOWED_TEMPLATE_SUFFIX_RE.test(normPath)) {
    for (const pattern of FORBIDDEN_FILE_PATTERNS) {
      if (pattern.test(normPath)) {
        findings.push(
          createFinding('sec-forbidden-file', {
            file: normPath,
            line: 1,
            message: `Sensitive file "${normPath}" must not be committed to version control.`,
          }),
        );
        break;
      }
    }
  }

  if (typeof content !== 'string') {
    return findings;
  }

  // 2. Zero-dependency core package manifest guard & legacy scope guard on package.json
  if (normPath.endsWith('/package.json') || normPath === 'package.json') {
    try {
      const parsed = JSON.parse(content);
      if (normPath === 'packages/core/package.json' || normPath === 'packages/router/package.json') {
        const deps = parsed.dependencies && typeof parsed.dependencies === 'object'
          ? Object.keys(parsed.dependencies)
          : [];
        if (deps.length > 0) {
          findings.push(
            createFinding('arch-zero-dep-core', {
              file: normPath,
              line: 1,
              message: `${parsed.name ?? normPath} must have zero runtime dependencies, found: ${deps.join(', ')}.`,
            }),
          );
        }
      }
      if (normPath.startsWith('packages/')) {
        const rawLower = content;
        if (rawLower.includes('"@forgejs/')) {
          findings.push(
            createFinding('arch-legacy-scope', {
              file: normPath,
              line: 1,
              message: `Manifest "${normPath}" references legacy "@forgejs/*" scope instead of "@forge-fr/*".`,
            }),
          );
        }
      }
    } catch {
      // Malformed JSON will be caught by build/lint
    }
  }

  const lines = content.split(/\r?\n/);
  const shouldCheckLine = (lineNum) => addedLines === null || addedLines.has(lineNum);

  // 3. GitHub Actions workflow injection check
  if (normPath.startsWith('.github/workflows/') && WORKFLOW_EXTENSIONS.has(ext)) {
    let inRunBlock = false;
    let runIndent = 0;

    for (let i = 0; i < lines.length; i += 1) {
      const lineNum = i + 1;
      const line = lines[i];
      const indent = line.length - line.trimStart().length;
      const trimmed = line.trim();

      const runMatch = /^(?:-\s+)?run:\s*(.*)$/.exec(trimmed);
      if (runMatch) {
        const inlineCmd = runMatch[1].trim();
        if (inlineCmd === '|' || inlineCmd === '|-' || inlineCmd === '>' || inlineCmd === '>-' || inlineCmd === '') {
          inRunBlock = true;
          runIndent = indent;
        } else {
          inRunBlock = false;
          if (shouldCheckLine(lineNum) && UNTRUSTED_GH_CONTEXT_RE.test(inlineCmd) && !isSuppressed(lines, i, 'sec-gh-actions-injection')) {
            findings.push(
              createFinding('sec-gh-actions-injection', {
                file: normPath,
                line: lineNum,
                message: 'Untrusted GitHub event expression interpolated directly into shell run command.',
                excerpt: line,
              }),
            );
          }
        }
        continue;
      }

      if (inRunBlock) {
        if (trimmed !== '' && indent <= runIndent) {
          inRunBlock = false;
        } else if (
          shouldCheckLine(lineNum) &&
          UNTRUSTED_GH_CONTEXT_RE.test(line) &&
          !isSuppressed(lines, i, 'sec-gh-actions-injection')
        ) {
          findings.push(
            createFinding('sec-gh-actions-injection', {
              file: normPath,
              line: lineNum,
              message: 'Untrusted GitHub event expression interpolated directly inside run: block.',
              excerpt: line,
            }),
          );
        }
      }
    }
  }

  // 4. Secret scanning across all non-binary text files (skip test fixtures and this rule engine's own regex definitions)
  if (!testFile && !isRuleEngineSelf) {
    for (let i = 0; i < lines.length; i += 1) {
      const lineNum = i + 1;
      if (!shouldCheckLine(lineNum)) continue;
      const line = lines[i];

      for (const secretRule of SECRET_PATTERNS) {
        const match = secretRule.regex.exec(line);
        if (match) {
          if (secretRule.validateMatch && !secretRule.validateMatch(match)) {
            continue;
          }
          findings.push(
            createFinding('sec-hardcoded-secret', {
              file: normPath,
              line: lineNum,
              message: `Detected ${secretRule.label}.`,
              excerpt: `${line.trim().slice(0, 48)}… [redacted]`,
            }),
          );
          break;
        }
      }
    }
  }

  if (!CODE_EXTENSIONS.has(ext)) {
    return findings;
  }

  const isPackageSrc = /^packages\/[^/]+\/src\//.test(normPath);
  const isEdgeModule =
    normPath.startsWith('packages/edge/src/') ||
    /^packages\/[^/]+\/src\/(?:.*\/)?edge\.[cm]?[jt]s$/.test(normPath);
  const isSecurityPackageSrc =
    /^packages\/(?:auth|authorization|security|webhooks)\/src\//.test(normPath);
  const isBunPackage = normPath.startsWith('packages/bun/');
  const isCliOrLoggerSrc =
    normPath.startsWith('packages/cli/src/') || normPath.startsWith('packages/logger/src/');

  // 5. Line-by-line code security, architecture, and quality analysis
  for (let i = 0; i < lines.length; i += 1) {
    const lineNum = i + 1;
    if (!shouldCheckLine(lineNum)) continue;

    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) continue;

    // TypeScript suppression check (explicitly inspect comments!)
    if (
      !testFile &&
      !isRuleEngineSelf &&
      /\/\/\s*@ts-(?:ignore|nocheck)\b/.test(line) &&
      !isSuppressed(lines, i, 'qual-ts-suppression')
    ) {
      findings.push(
        createFinding('qual-ts-suppression', {
          file: normPath,
          line: lineNum,
          message: 'Avoid @ts-ignore / @ts-nocheck; fix types or use @ts-expect-error with justification.',
          excerpt: line,
        }),
      );
    }

    if (isCommentLine(trimmed)) continue;

    // 5a. Quality: debugger & .only()
    if (/\bdebugger\b\s*;?/.test(trimmed) && !isRuleEngineSelf && !isSuppressed(lines, i, 'qual-debugger')) {
      findings.push(
        createFinding('qual-debugger', {
          file: normPath,
          line: lineNum,
          excerpt: line,
        }),
      );
    }

    if (testFile && /\b(?:describe|it|test)\.only\s*\(/.test(line) && !isSuppressed(lines, i, 'qual-focused-test')) {
      findings.push(
        createFinding('qual-focused-test', {
          file: normPath,
          line: lineNum,
          excerpt: line,
        }),
      );
    }

    // 5b. Security rules (skip tests and rule engine's own regex definitions)
    if (!testFile && !isRuleEngineSelf) {
      if (/(?:^|[^\w.$])(?:eval\s*\(|new\s+Function\s*\()/.test(line) && !isSuppressed(lines, i, 'sec-dynamic-code-exec')) {
        findings.push(
          createFinding('sec-dynamic-code-exec', {
            file: normPath,
            line: lineNum,
            excerpt: line,
          }),
        );
      }

      if (
        /\bexec(?:Sync)?\s*\(\s*(?:`[^`]*\$\{|[^,)]*\+)/.test(line) &&
        !isSuppressed(lines, i, 'sec-shell-injection')
      ) {
        findings.push(
          createFinding('sec-shell-injection', {
            file: normPath,
            line: lineNum,
            excerpt: line,
          }),
        );
      }

      if (
        (/(?:rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0)/.test(line)) &&
        !isSuppressed(lines, i, 'sec-insecure-tls')
      ) {
        findings.push(
          createFinding('sec-insecure-tls', {
            file: normPath,
            line: lineNum,
            excerpt: line,
          }),
        );
      }

      if (
        /\balg(?:orithm)?s?\s*[:=]\s*\[?\s*['"]none['"]/i.test(line) &&
        !isSuppressed(lines, i, 'sec-jwt-alg-none')
      ) {
        findings.push(
          createFinding('sec-jwt-alg-none', {
            file: normPath,
            line: lineNum,
            excerpt: line,
          }),
        );
      }

      if (
        /\bcreateHash\s*\(\s*['"](?:md5|sha1)['"]\s*\)/i.test(line) &&
        !isSuppressed(lines, i, 'sec-weak-crypto')
      ) {
        findings.push(
          createFinding('sec-weak-crypto', {
            file: normPath,
            line: lineNum,
            excerpt: line,
          }),
        );
      }

      if (
        isSecurityPackageSrc &&
        /\bMath\.random\s*\(/.test(line) &&
        !isSuppressed(lines, i, 'sec-insecure-random')
      ) {
        findings.push(
          createFinding('sec-insecure-random', {
            file: normPath,
            line: lineNum,
            message: 'Math.random() is not cryptographically secure in auth/security/webhooks source.',
            excerpt: line,
          }),
        );
      }

      if (
        /(?:\.innerHTML\s*=|\bdocument\.write\s*\(|\bdangerouslySetInnerHTML\b)/.test(line) &&
        !isSuppressed(lines, i, 'sec-xss-sink')
      ) {
        findings.push(
          createFinding('sec-xss-sink', {
            file: normPath,
            line: lineNum,
            excerpt: line,
          }),
        );
      }

      if (
        isPackageSrc &&
        /(?:\.__proto__\s*=|\[['"]__proto__['"]\]\s*=)/.test(line) &&
        !isSuppressed(lines, i, 'sec-proto-pollution')
      ) {
        findings.push(
          createFinding('sec-proto-pollution', {
            file: normPath,
            line: lineNum,
            excerpt: line,
          }),
        );
      }
    }

    // 5c. ForgeJS Architecture & Runtime Boundaries
    if (isEdgeModule && !isSuppressed(lines, i, 'arch-edge-node-import')) {
      if (
        /(?:from\s+['"]node:|require\s*\(\s*['"]node:|\bprocess\.env\b|\bBuffer\.(?:from|alloc|concat|isBuffer)\b)/.test(
          line,
        )
      ) {
        findings.push(
          createFinding('arch-edge-node-import', {
            file: normPath,
            line: lineNum,
            message: 'Node.js-specific API detected inside Edge runtime module.',
            excerpt: line,
          }),
        );
      }
    }

    if (
      isPackageSrc &&
      !isBunPackage &&
      /\bBun\.\w+/.test(line) &&
      !/typeof\s+Bun\b/.test(line) &&
      !isSuppressed(lines, i, 'arch-bun-leak')
    ) {
      // Allow if guarded within 3 lines above by `typeof Bun`
      const nearby = lines.slice(Math.max(0, i - 3), i + 1).join('\n');
      if (!/typeof\s+Bun\b/.test(nearby) && !/globalThis\s+as\s+.*Bun/.test(nearby)) {
        findings.push(
          createFinding('arch-bun-leak', {
            file: normPath,
            line: lineNum,
            excerpt: line,
          }),
        );
      }
    }

    if (isPackageSrc && !isSuppressed(lines, i, 'arch-nodenext-extension')) {
      const importMatch = /^\s*(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"](\.\.?\/[^'"]+)['"]/.exec(
        line,
      );
      if (importMatch) {
        const spec = importMatch[1];
        if (!/\.(?:[cm]?js|json)$/.test(spec)) {
          findings.push(
            createFinding('arch-nodenext-extension', {
              file: normPath,
              line: lineNum,
              message: `Relative import "${spec}" must end with ".js" under NodeNext ESM resolution.`,
              excerpt: line,
            }),
          );
        }
      }
    }

    if (isPackageSrc && !isSuppressed(lines, i, 'arch-legacy-scope')) {
      if (/from\s+['"]@forgejs\//.test(line) || /import\s*\(\s*['"]@forgejs\//.test(line)) {
        findings.push(
          createFinding('arch-legacy-scope', {
            file: normPath,
            line: lineNum,
            message: 'Replace legacy "@forgejs/*" import with "@forge-fr/*".',
            excerpt: line,
          }),
        );
      }
    }

    // 5d. Library code quality checks
    if (isPackageSrc && !testFile) {
      if (/(?::\s*any\b|\bas\s+any\b)/.test(line) && !isSuppressed(lines, i, 'qual-explicit-any')) {
        findings.push(
          createFinding('qual-explicit-any', {
            file: normPath,
            line: lineNum,
            excerpt: line,
          }),
        );
      }

      if (
        !isCliOrLoggerSrc &&
        /\bconsole\.log\s*\(/.test(line) &&
        !isSuppressed(lines, i, 'qual-console-log')
      ) {
        findings.push(
          createFinding('qual-console-log', {
            file: normPath,
            line: lineNum,
            excerpt: line,
          }),
        );
      }
    }
  }

  // 6. Multi-line CORS wildcard + credentials check
  if (!testFile && !isRuleEngineSelf) {
    for (let i = 0; i < lines.length; i += 1) {
      const lineNum = i + 1;
      if (!shouldCheckLine(lineNum)) continue;
      if (/origin\s*:\s*['"]\*['"]/.test(lines[i])) {
        const windowStart = Math.max(0, i - 5);
        const windowEnd = Math.min(lines.length, i + 6);
        const windowText = lines.slice(windowStart, windowEnd).join('\n');
        if (
          /credentials\s*:\s*true/.test(windowText) &&
          !isSuppressed(lines, i, 'sec-cors-wildcard-credentials')
        ) {
          findings.push(
            createFinding('sec-cors-wildcard-credentials', {
              file: normPath,
              line: lineNum,
              excerpt: lines[i],
            }),
          );
        }
      }
    }
  }

  return findings;
}

/**
 * Reviews a full set of changed files (from git diff or direct file inputs) plus PR metadata.
 */
export function reviewPullRequest({
  files = [],
  prTitle = '',
  prBody = '',
  maxChangedFiles = 30,
  maxAddedLines = 1000,
} = {}) {
  const findings = [];
  const normalizedFiles = files.map((entry) => ({
    ...entry,
    path: normalizeRepoPath(entry.path),
  }));

  let totalAddedLines = 0;
  for (const entry of normalizedFiles) {
    const fileFindings = analyzeFileContent(entry.path, entry.content, {
      addedLines: entry.addedLines ?? null,
    });
    findings.push(...fileFindings);
    if (entry.addedLines instanceof Set) {
      totalAddedLines += entry.addedLines.size;
    } else if (typeof entry.content === 'string') {
      totalAddedLines += entry.content.split(/\r?\n/).length;
    }
  }

  // Governance checks
  if (prTitle) {
    const titleCheck = validatePrTitle(prTitle);
    if (!titleCheck.valid) {
      findings.push(
        createFinding('gov-pr-title', {
          message: `PR title "${prTitle}" does not match Conventional Commits (e.g. "feat(http): ...").`,
        }),
      );
    }
  }

  const changedPkgSrc = normalizedFiles.some((f) => /^packages\/[^/]+\/src\//.test(f.path));
  const changedTests = normalizedFiles.some((f) => isTestFile(f.path));
  const changedChangelog = normalizedFiles.some(
    (f) => f.path === 'CHANGELOG.md' || f.path.endsWith('/CHANGELOG.md'),
  );

  if (changedPkgSrc && !changedTests) {
    findings.push(
      createFinding('gov-missing-tests', {
        message: 'Changes under packages/*/src/ were detected without any added or modified test files.',
      }),
    );
  }

  if (changedPkgSrc && !changedChangelog) {
    findings.push(
      createFinding('gov-changelog-reminder', {
        message: 'Changes under packages/*/src/ did not update CHANGELOG.md.',
      }),
    );
  }

  const isLarge = normalizedFiles.length > maxChangedFiles || totalAddedLines > maxAddedLines;
  if (isLarge) {
    findings.push(
      createFinding('gov-large-pr', {
        message: `PR touches ${normalizedFiles.length} file(s) and ${totalAddedLines} added line(s) (recommended threshold: <= ${maxChangedFiles} files / <= ${maxAddedLines} lines).`,
      }),
    );
  }

  const summary = {
    filesReviewed: normalizedFiles.length,
    totalAddedLines,
    errors: findings.filter((f) => f.severity === 'error').length,
    warnings: findings.filter((f) => f.severity === 'warning').length,
    infos: findings.filter((f) => f.severity === 'info').length,
    passed: findings.every((f) => f.severity !== 'error'),
    hasPrBody: Boolean(prBody && prBody.trim().length > 0),
  };

  return { summary, findings };
}

/**
 * Formats review output as a clean GitHub-flavored Markdown report for PR comments and Job Summaries.
 */
export function formatMarkdownReport(result, { prTitle = '' } = {}) {
  const { summary, findings } = result;
  const statusHeadline = summary.passed
    ? 'PASSED — Automated security, boundary, and quality checks succeeded'
    : `CHANGES REQUESTED — ${summary.errors} blocking issue(s) found`;

  const lines = [
    STICKY_COMMENT_MARKER,
    '## ForgeJS Automated PR Code Review',
    '',
    `**Status:** ${statusHeadline}`,
    '',
    '| Metric | Value |',
    '| :--- | :---: |',
    `| Files Reviewed | \`${summary.filesReviewed}\` |`,
    `| Blocking Errors | \`${summary.errors}\` |`,
    `| Warnings | \`${summary.warnings}\` |`,
    `| Informational Notes | \`${summary.infos}\` |`,
    '',
  ];

  if (prTitle) {
    lines.push(`**PR Title Checked:** \`${prTitle.replace(/`/g, "'")}\``, '');
  }

  if (findings.length === 0) {
    lines.push(
      'All automated security (OWASP ASVS 5.0.0), secret-leak, runtime boundary, and code hygiene checks passed with zero findings.',
      '',
    );
    return lines.join('\n');
  }

  const groups = [
    { severity: 'error', heading: 'Blocking Issues (Must Fix Before Merge)' },
    { severity: 'warning', heading: 'Warnings (Recommended Improvements)' },
    { severity: 'info', heading: 'Governance Reminders' },
  ];

  for (const group of groups) {
    const items = findings.filter((f) => f.severity === group.severity);
    if (items.length === 0) continue;

    lines.push(`### ${group.heading}`, '');
    lines.push('| Rule | Location | Details | Remediation |');
    lines.push('| :--- | :--- | :--- | :--- |');
    for (const item of items) {
      const location = item.file
        ? item.line
          ? `\`${item.file}:${item.line}\``
          : `\`${item.file}\``
        : '_PR metadata_';
      const detail = item.message.replace(/\|/g, '\\|');
      const fix = item.remediation.replace(/\|/g, '\\|');
      lines.push(`| \`${item.ruleId}\` | ${location} | ${detail} | ${fix} |`);
    }
    lines.push('');
  }

  lines.push(
    '---',
    '_Run locally before pushing: `npm run pr:review -- --staged` or `npm run pr:review -- --base origin/main --head HEAD`._',
    '',
  );

  return lines.join('\n');
}

function runGit(args, cwd) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
}

function collectFilesFromGit({ rootDir, base, head, staged }) {
  const diffArgs = staged
    ? ['diff', '--cached', '--unified=0', '--diff-filter=ACMR']
    : ['diff', '--unified=0', '--diff-filter=ACMR', `${base}...${head}`];

  let diffOutput = '';
  try {
    diffOutput = runGit(diffArgs, rootDir);
  } catch {
    if (!staged) {
      // Fallback to two-dot diff when shallow clone lacks merge-base
      diffOutput = runGit(['diff', '--unified=0', '--diff-filter=ACMR', base, head], rootDir);
    } else {
      throw new Error('Failed to compute git diff for staged changes.');
    }
  }

  const addedLinesByFile = parseDiffAddedLines(diffOutput);
  const files = [];

  for (const [relPath, addedLines] of addedLinesByFile.entries()) {
    const absPath = path.join(rootDir, relPath);
    let content = null;
    if (fs.existsSync(absPath) && fs.statSync(absPath).isFile()) {
      const buf = fs.readFileSync(absPath);
      // Skip binary files containing NUL bytes
      if (!buf.includes(0)) {
        content = buf.toString('utf8');
      }
    }
    files.push({
      path: relPath,
      content,
      addedLines,
    });
  }

  return files;
}

function collectExplicitFiles({ rootDir, filePaths }) {
  const files = [];
  for (const rawPath of filePaths) {
    const relPath = normalizeRepoPath(rawPath);
    const absPath = path.resolve(rootDir, relPath);
    let content = null;
    if (fs.existsSync(absPath) && fs.statSync(absPath).isFile()) {
      const buf = fs.readFileSync(absPath);
      if (!buf.includes(0)) {
        content = buf.toString('utf8');
      }
    }
    files.push({
      path: relPath,
      content,
      addedLines: null,
    });
  }
  return files;
}

function parseCliArgs(argv) {
  const opts = {
    base: process.env.PR_REVIEW_BASE || '',
    head: process.env.PR_REVIEW_HEAD || 'HEAD',
    staged: false,
    files: [],
    prTitle: process.env.PR_TITLE || '',
    prBody: process.env.PR_BODY || '',
    markdownOut: '',
    json: false,
    noFail: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--base' && argv[i + 1]) opts.base = argv[++i];
    else if (arg === '--head' && argv[i + 1]) opts.head = argv[++i];
    else if (arg === '--staged') opts.staged = true;
    else if (arg === '--files' && argv[i + 1]) {
      opts.files.push(
        ...argv[++i]
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      );
    } else if (arg === '--pr-title' && argv[i + 1] !== undefined) opts.prTitle = argv[++i];
    else if (arg === '--pr-body' && argv[i + 1] !== undefined) opts.prBody = argv[++i];
    else if (arg === '--markdown' && argv[i + 1]) opts.markdownOut = argv[++i];
    else if (arg === '--json') opts.json = true;
    else if (arg === '--no-fail') opts.noFail = true;
  }

  return opts;
}

const isDirectEntry =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);

if (isDirectEntry) {
  const rootDir = process.cwd();
  const opts = parseCliArgs(process.argv.slice(2));

  let files = [];
  if (opts.files.length > 0) {
    files = collectExplicitFiles({ rootDir, filePaths: opts.files });
  } else if (opts.staged) {
    files = collectFilesFromGit({ rootDir, base: '', head: '', staged: true });
  } else if (opts.base) {
    files = collectFilesFromGit({ rootDir, base: opts.base, head: opts.head, staged: false });
  } else {
    // Default local developer ergonomics: inspect staged changes, or fallback to HEAD~1..HEAD if unstaged
    try {
      files = collectFilesFromGit({ rootDir, base: '', head: '', staged: true });
      if (files.length === 0) {
        files = collectFilesFromGit({ rootDir, base: 'HEAD~1', head: 'HEAD', staged: false });
      }
    } catch {
      files = [];
    }
  }

  const result = reviewPullRequest({
    files,
    prTitle: opts.prTitle,
    prBody: opts.prBody,
  });

  const markdown = formatMarkdownReport(result, { prTitle: opts.prTitle });

  if (opts.markdownOut) {
    fs.writeFileSync(path.resolve(rootDir, opts.markdownOut), markdown, 'utf8');
  }

  if (opts.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    process.stdout.write(`${markdown}\n`);
  }

  if (!result.summary.passed && !opts.noFail) {
    process.exitCode = 1;
  }
}
