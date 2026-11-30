#!/usr/bin/env node
/* global process, console */
// Enforces section 3 of docs/testing-guide.md for every test file in the repository:
//   - a test file is never named after a round, fix or task (`*.roundN.*`, `*.fixN.*`, `*.rN.*`);
//   - a test file uses one of the allowed suffixes and lives in that suffix's location
//     (UT/IT/UI next to the target under `src/`, API e2e in `apps/api/test/`,
//     Web e2e in `apps/web/e2e/`);
//   - a test file has no `it.skip` / `it.todo` / `it.only` (or `test.*`, `describe.*`) and no
//     empty test body;
//   - a test is never proved by a stub-only assertion (`toBeTypeOf`, `toBeDefined`,
//     `toBeTruthy`, `toBeFalsy`, `expect(true)`) as its only assertion.
//
// Files named after a round, fix or task are frozen in `scripts/test-structure.allow.json` until
// they are consolidated into target-named files. The allowlist may only shrink: an entry that no
// longer names a forbidden file is itself a failure.
//
// Prints every violation and exits 1 when there is any. No dependencies.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, posix, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const IGNORED_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  'coverage',
  '.git',
  '.turbo',
  'storybook-static',
  'test-results',
  'playwright-report',
  'backstop_data',
]);

/** Round, fix or task naming: `*.round3.*`, `*.fix1.*`, `*.r2.*`, `*.new.*`, `*.task7.*`. */
export const FORBIDDEN_NAME = /\.(?:round|fix|r|task|new)\d*\./i;

/** A file that carries tests (ut, it, api-e2e, web-e2e, ui) or a story (ui). */
const TEST_FILE =
  /\.(?:test|pg\.test|scenarios\.test|concurrency\.pg\.test|e2e-spec|spec|stories)\.(?:[cm]?[jt]sx?)$/;
const STORY_FILE = /\.stories\.(?:[cm]?[jt]sx?)$/;
const UNIT_FILE = /\.(?:test|scenarios\.test)\.(?:[cm]?[jt]sx?)$/;
const INTEGRATION_FILE = /\.(?:pg\.test|concurrency\.pg\.test)\.(?:[cm]?[jt]sx?)$/;
const API_E2E_FILE = /\.e2e-spec\.(?:[cm]?[jt]sx?)$/;
const WEB_E2E_FILE = /\.spec\.(?:[cm]?[jt]sx?)$/;

/** Every test/story file under `root`, as repo-relative POSIX paths. */
export function collectTestFiles(root) {
  const out = [];
  const walk = (dir) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir)) {
      if (IGNORED_DIRS.has(entry)) continue;
      const full = join(dir, entry);
      const stat = statSync(full);
      if (stat.isDirectory()) walk(full);
      else {
        const rel = relative(root, full).split(sep).join(posix.sep);
        if (TEST_FILE.test(rel)) out.push(rel);
      }
    }
  };
  walk(join(root, 'apps'));
  walk(join(root, 'packages'));
  walk(join(root, 'tools'));
  walk(join(root, 'scripts'));
  return out.sort();
}

/**
 * Where a test file is allowed to live, by suffix (docs/testing-guide.md §3).
 * `null` means the suffix is unknown.
 */
export function layerOf(file) {
  const parts = file.split('/');
  // `scripts/*.test.mjs` holds the node:test suites for the repo's own checkers (`test:scripts`).
  if (file.startsWith('scripts/')) {
    return UNIT_FILE.test(file) ? 'scripts' : null;
  }
  if (STORY_FILE.test(file)) {
    return parts.includes('src') ? 'ui' : null;
  }
  if (API_E2E_FILE.test(file)) {
    return file.startsWith('apps/api/test/') ? 'api-e2e' : null;
  }
  if (WEB_E2E_FILE.test(file)) {
    return file.startsWith('apps/web/e2e/') ? 'web-e2e' : null;
  }
  if (INTEGRATION_FILE.test(file)) {
    return parts.includes('src') ? 'it' : null;
  }
  if (UNIT_FILE.test(file)) {
    return parts.includes('src') ? 'ut' : null;
  }
  return null;
}

/** Masks comments and string/expression contents with spaces, keeping every index stable. */
function maskNonCode(source) {
  const out = source.split('');
  let i = 0;
  let mode = 'code';
  let quote = '';
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (mode === 'code') {
      if (ch === '/' && next === '/') {
        mode = 'line';
        out[i] = ' ';
        out[i + 1] = ' ';
        i += 2;
        continue;
      }
      if (ch === '/' && next === '*') {
        mode = 'block';
        out[i] = ' ';
        out[i + 1] = ' ';
        i += 2;
        continue;
      }
      if (ch === "'" || ch === '"' || ch === '`') {
        mode = 'string';
        quote = ch;
        out[i] = ' ';
        i += 1;
        continue;
      }
      i += 1;
      continue;
    }
    if (mode === 'line') {
      if (ch === '\n') mode = 'code';
      out[i] = ch === '\n' ? '\n' : ' ';
      i += 1;
      continue;
    }
    if (mode === 'block') {
      if (ch === '*' && next === '/') {
        mode = 'code';
        out[i] = ' ';
        out[i + 1] = ' ';
        i += 2;
        continue;
      }
      out[i] = ch === '\n' ? '\n' : ' ';
      i += 1;
      continue;
    }
    // Inside a literal (including a template literal's text).
    if (ch === '\\') {
      out[i] = ' ';
      if (i + 1 < out.length) out[i + 1] = source[i + 1] === '\n' ? '\n' : ' ';
      i += 2;
      continue;
    }
    if (ch === quote) {
      mode = 'code';
      out[i] = ' ';
      i += 1;
      continue;
    }
    out[i] = ch === '\n' ? '\n' : ' ';
    i += 1;
  }
  return out.join('');
}

// `\b` alone would also match a RegExp's `.test(` — the lookbehind keeps real calls only.
const CALL =
  /(?<![.\w$])(it|test|describe)((?:\.(?:only|skip|todo|fails|concurrent|sequential|skipIf|runIf))*)\(/g;
/** Matchers that assert nothing about a value (docs/testing-guide.md §4). */
const STUB_MATCHER = /\.(?:toBeTypeOf|toBeDefined|toBeTruthy|toBeFalsy)\s*\(/;
/** `expect(true)` / `expect(false)` says nothing about the code under test. */
const STUB_LITERAL = /^expect\s*\(\s*(?:true|false)\s*\)/;
const ASSERTION = /\bexpect\s*\(|\bassert\s*[.(]/;

/**
 * Splits a source into test/describe calls with their body. Calls are located on the masked text so
 * a test-shaped string inside a fixture or a template is never mistaken for a real test; bodies and
 * titles are sliced from the original source.
 */
export function parseTests(source) {
  const masked = maskNonCode(source);
  const calls = [];
  for (const match of masked.matchAll(CALL)) {
    const kind = match[1];
    const modifiers = match[2] ?? '';
    const openIndex = match.index + match[0].length - 1;
    const body = sliceBalanced(source, openIndex);
    if (body === null) continue;
    calls.push({ kind, modifiers, body, index: match.index, openIndex });
  }
  return calls;
}

/** Returns the text between a `(` and its matching `)`, or null when unbalanced. */
function sliceBalanced(source, openIndex) {
  let depth = 0;
  let mode = 'code';
  let quote = '';
  for (let i = openIndex; i < source.length; i += 1) {
    const ch = source[i];
    if (mode === 'code') {
      if (ch === "'" || ch === '"') {
        mode = 'string';
        quote = ch;
        continue;
      }
      if (ch === '`') {
        mode = 'template';
        continue;
      }
      if (ch === '(') depth += 1;
      if (ch === ')') {
        depth -= 1;
        if (depth === 0) return source.slice(openIndex + 1, i);
      }
      continue;
    }
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (ch === quote) {
      mode = 'code';
      continue;
    }
    if (mode === 'template' && ch === '`') mode = 'code';
  }
  return null;
}

/** Title of one call: the first string literal argument, taken from the original source. */
function titleOf(source, call) {
  const tail = source.slice(call.openIndex + 1, call.openIndex + 400);
  const match = /^\s*(['"`])((?:\\.|(?!\1)[\s\S])*?)\1/.exec(tail);
  return match ? match[2] : '';
}

/** True when the call's body has no assertion at all (an empty test body). */
function isEmptyBody(body) {
  const withoutArrow = body.replace(/^\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>\s*/s, '');
  return withoutArrow.replace(/[\s{}]/g, '').length === 0;
}

/** Assertions in one body (masked), with the stub-only ones marked. */
function assertionsOf(body) {
  const matches = [...body.matchAll(/\bexpect\s*\(/g)];
  return matches.map((match) => {
    const start = match.index;
    const end = body.indexOf(';', start);
    const statement = body.slice(start, end === -1 ? body.length : end + 1);
    const head = statement.trimStart();
    return { statement, stub: STUB_LITERAL.test(head) || STUB_MATCHER.test(statement) };
  });
}

/** Every violation in one test file's source. */
export function checkFile(file, source) {
  const gaps = [];
  const layer = layerOf(file);
  if (layer === null) {
    gaps.push(`DISALLOWED location or suffix: ${file}`);
  }

  const bare = file.slice(file.lastIndexOf('/') + 1);
  if (FORBIDDEN_NAME.test(bare)) gaps.push(`ROUND-NAMED file: ${file}`);

  if (layer === 'ut' || layer === 'it' || layer === 'ui') {
    // `src/**` files must sit next to their target: a test file inside `test/` support folders
    // is a double or harness, never a test (docs/testing-guide.md §3).
    if (/(?:^|\/)src\/(?:test|support)\//.test(file)) {
      gaps.push(`DISALLOWED location: ${file} (test support modules are not test files)`);
    }
  }

  const masked = maskNonCode(source);
  const calls = parseTests(source);
  for (const call of calls) {
    const title = titleOf(source, call);
    const where = `${file}: ${call.kind}${call.modifiers}('${title}')`;
    if (/\.(?:only|skip|todo)\b/.test(call.modifiers)) {
      gaps.push(`SKIPPED or focused test: ${where}`);
      continue;
    }
    if (call.kind === 'describe') continue;
    // The callback is inspected on the masked text: a test-shaped string inside a fixture is data.
    const bodyStart = call.openIndex + 1;
    const maskedBody = masked.slice(bodyStart, bodyStart + call.body.length);
    const arrow = maskedBody.indexOf('=>');
    const callback =
      arrow === -1 ? maskedBody.slice(maskedBody.indexOf('function')) : maskedBody.slice(arrow + 2);
    if (isEmptyBody(callback)) {
      gaps.push(`EMPTY test body: ${where}`);
      continue;
    }
    if (!ASSERTION.test(callback)) {
      gaps.push(`NO assertion: ${where}`);
      continue;
    }
    const assertions = assertionsOf(callback);
    if (assertions.length > 0 && assertions.every((assertion) => assertion.stub)) {
      gaps.push(`STUB-ONLY assertion: ${where}`);
    }
  }

  return gaps;
}

/** Reads and checks the allowlist file; returns { allowed:Set, gaps:string[] }. */
export function readAllowlist(root, fileName = 'scripts/test-structure.allow.json') {
  const path = join(root, fileName);
  const gaps = [];
  if (!existsSync(path)) return { allowed: new Set(), gaps };
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return { allowed: new Set(), gaps: [`INVALID allowlist JSON: ${fileName}`] };
  }
  const files = Array.isArray(parsed?.files) ? parsed.files : null;
  if (!files) return { allowed: new Set(), gaps: [`INVALID allowlist shape: ${fileName}`] };
  for (const entry of files) {
    if (typeof entry !== 'string' || entry.trim() === '') {
      gaps.push(`INVALID allowlist entry: ${JSON.stringify(entry)} in ${fileName}`);
    }
  }
  return { allowed: new Set(files.filter((entry) => typeof entry === 'string')), gaps };
}

/** Staged test files (added, copied, modified, renamed), repo-relative POSIX (docs/testing-guide.md §3). */
export function stagedTestFiles(root) {
  const output = execFileSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACMR'], {
    cwd: root,
    encoding: 'utf8',
  });
  return output
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((file) => TEST_FILE.test(file));
}

/**
 * Runs the whole check over a repository root.
 * `files` narrows the check (the pre-commit hook passes the staged files); the allowlist is always
 * verified in full, so it can never grow unnoticed.
 * Returns { gaps, checked, allowlisted }.
 */
export function checkStructure(root, files = null) {
  const all = collectTestFiles(root);
  const tests = files ? files.filter((file) => TEST_FILE.test(file)) : all;
  const { allowed, gaps: allowlistGaps } = readAllowlist(root);
  const gaps = [...allowlistGaps];
  let allowlisted = 0;

  for (const file of tests) {
    const allowlistedByName = allowed.has(file);
    const fileGaps = checkFile(file, readFileSync(join(root, file), 'utf8'));
    for (const gap of fileGaps) {
      const roundNamed = gap.startsWith('ROUND-NAMED file: ');
      if (roundNamed && allowlistedByName) {
        allowlisted += 1;
        continue;
      }
      gaps.push(gap);
    }
  }

  // The allowlist may only shrink: an entry that no longer names a round/fix/task file is a gap.
  const present = new Set(all);
  for (const entry of allowed) {
    if (!present.has(entry)) {
      gaps.push(`STALE allowlist entry (file is gone): ${entry}`);
      continue;
    }
    const fileGaps = checkFile(entry, readFileSync(join(root, entry), 'utf8'));
    if (!fileGaps.some((gap) => gap === `ROUND-NAMED file: ${entry}`)) {
      gaps.push(`STALE allowlist entry (not round-named any more): ${entry}`);
    }
  }

  return { gaps, checked: tests.length, allowlisted };
}

export function main(argv = process.argv.slice(2), root = process.cwd()) {
  const staged = argv.includes('--staged');
  const files = staged ? stagedTestFiles(root) : null;
  if (staged && files.length === 0) {
    console.log('test-structure: ok (nothing staged)');
    return 0;
  }
  const { gaps, checked, allowlisted } = checkStructure(root, files);
  if (gaps.length === 0) {
    const scope = staged
      ? `${checked} staged test file(s)`
      : `${collectTestFiles(root).length} test files checked`;
    console.log(`test-structure: ok (${scope}, ${allowlisted} round-named file(s) allowlisted)`);
    return 0;
  }
  console.log(`test-structure: ${gaps.length} violation(s)`);
  for (const gap of gaps) console.log(`  ${gap}`);
  return 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
