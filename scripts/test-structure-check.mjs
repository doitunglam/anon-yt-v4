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
const SCENARIOS_FILE = /\.scenarios\.test\.(?:[cm]?[jt]sx?)$/;
const INTEGRATION_FILE = /\.(?:pg\.test|concurrency\.pg\.test)\.(?:[cm]?[jt]sx?)$/;
const CONCURRENCY_IT_FILE = /\.concurrency\.pg\.test\.(?:[cm]?[jt]sx?)$/;
const API_E2E_FILE = /\.e2e-spec\.(?:[cm]?[jt]sx?)$/;
const WEB_E2E_FILE = /\.spec\.(?:[cm]?[jt]sx?)$/;
const SOURCE_MODULE = /\.(?:[cm]?[jt]sx?)$/;

const FORBIDDEN_UT_INFRA_PACKAGES = [
  'pg',
  'postgres',
  'ioredis',
  '@langchain/langgraph-checkpoint-postgres',
];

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
    const body = sliceBalanced(masked, source, openIndex);
    if (body === null) continue;
    calls.push({ kind, modifiers, body, index: match.index, openIndex });
  }
  return calls;
}

/**
 * Returns the text between a `(` and its matching `)` in the original source, or null when
 * unbalanced. Brackets are counted on the masked text, so a bracket inside a string, template or
 * comment (an apostrophe in `// the owner's retry`) never opens a phantom body.
 */
function sliceBalanced(masked, source, openIndex) {
  let depth = 0;
  for (let i = openIndex; i < masked.length; i += 1) {
    if (masked[i] === '(') depth += 1;
    if (masked[i] === ')') {
      depth -= 1;
      if (depth === 0) return source.slice(openIndex + 1, i);
    }
  }
  return null;
}

/** Index of the bracket closing the one at `openIndex` on the masked text, or -1. */
function matchClose(masked, openIndex, open, close) {
  let depth = 0;
  for (let i = openIndex; i < masked.length; i += 1) {
    if (masked[i] === open) depth += 1;
    else if (masked[i] === close) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * The body of a definition, scanned from just after its parameter list on the masked text: a
 * `{...}` block, or the expression of a concise arrow function.
 */
function bodyAfter(masked, fromIndex) {
  let i = fromIndex;
  for (; i < masked.length; i += 1) {
    if (masked[i] === '=' && masked[i + 1] === '>') {
      i += 2;
      break;
    }
    if (masked[i] === '{') break;
    if (masked[i] === ';') return null;
  }
  while (i < masked.length && /\s/.test(masked[i])) i += 1;
  if (masked[i] === '{') {
    const end = matchClose(masked, i, '{', '}');
    return end === -1 ? null : masked.slice(i + 1, end);
  }
  let end = i;
  let depth = 0;
  for (; end < masked.length; end += 1) {
    const ch = masked[end];
    if (ch === '(' || ch === '[' || ch === '{') depth += 1;
    else if (ch === ')' || ch === ']' || ch === '}') {
      if (depth === 0) break;
      depth -= 1;
    } else if ((ch === ';' || ch === '\n') && depth === 0) break;
  }
  return masked.slice(i, end).trim();
}

const FUNCTION_DECLARATION = /\bfunction\s+([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*\(/g;
const FUNCTION_BINDING =
  /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;]+)?=\s*(?:async\s+)?/g;

/**
 * Bodies of the functions defined in one file (masked), by name, so a test that delegates to them
 * can be checked through its call tree instead of being reported as having no assertion. Only real
 * function definitions and arrow functions are collected: `const root = makeRepo({…})` is a call,
 * not a helper.
 */
export function definedFunctions(masked) {
  const functions = new Map();
  for (const match of masked.matchAll(FUNCTION_DECLARATION)) {
    const paramsOpen = match.index + match[0].length - 1;
    const paramsClose = matchClose(masked, paramsOpen, '(', ')');
    if (paramsClose === -1) continue;
    const body = bodyAfter(masked, paramsClose + 1);
    if (body !== null) functions.set(match[1], body);
  }
  for (const match of masked.matchAll(FUNCTION_BINDING)) {
    let i = match.index + match[0].length;
    while (i < masked.length && /\s/.test(masked[i])) i += 1;
    const rest = masked.slice(i);
    if (/^function\b/.test(rest)) {
      const paramsOpen = i + masked.slice(i).indexOf('(');
      if (paramsOpen === -1) continue;
      const paramsClose = matchClose(masked, paramsOpen, '(', ')');
      if (paramsClose === -1) continue;
      const body = bodyAfter(masked, paramsClose + 1);
      if (body !== null) functions.set(match[1], body);
      continue;
    }
    // An arrow function: `(a, b) =>`, `async (a) =>`, `a =>`, or `async a =>`.
    let cursor = i;
    if (/^async\b/.test(rest)) cursor += 5;
    while (cursor < masked.length && /\s/.test(masked[cursor])) cursor += 1;
    let paramsClose;
    if (masked[cursor] === '(') {
      paramsClose = matchClose(masked, cursor, '(', ')');
      if (paramsClose === -1) continue;
    } else {
      const identifier = /^[A-Za-z_$][\w$]*/.exec(masked.slice(cursor));
      if (!identifier) continue;
      paramsClose = cursor + identifier[0].length - 1;
    }
    const after = masked.slice(paramsClose + 1).match(/^\s*(?::[^=]*)?=>/);
    if (!after) continue;
    const body = bodyAfter(masked, paramsClose + 1);
    if (body !== null) functions.set(match[1], body);
  }
  return functions;
}

/** The callback text plus the bodies of every same-file helper it calls, transitively. */
function callTree(callback, functions, seen = new Set()) {
  let text = callback;
  for (const match of callback.matchAll(/\b([A-Za-z_$][\w$]*)\s*\(/g)) {
    const name = match[1];
    if (seen.has(name)) continue;
    const body = functions.get(name);
    if (body === undefined) continue;
    seen.add(name);
    text += `\n${callTree(body, functions, seen)}`;
  }
  return text;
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

/** Strips line and block comments while preserving string/template literals. */
function stripComments(source) {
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
      }
      i += 1;
      continue;
    }
    if (mode === 'line') {
      if (ch === '\n') mode = 'code';
      else out[i] = ' ';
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
      if (ch !== '\n') out[i] = ' ';
      i += 1;
      continue;
    }
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === quote) mode = 'code';
    i += 1;
  }
  return out.join('');
}

function forbiddenInfraImports(source) {
  const code = stripComments(source);
  const specifiers = new Set();
  for (const match of code.matchAll(
    /(?:^|[;\n])\s*import\s+(?:[^'"\n]*?\s+from\s+)?(['"])([^'"]+)\1/g,
  )) {
    specifiers.add(match[2]);
  }
  for (const match of code.matchAll(/\b(?:import|require)\s*\(\s*(['"])([^'"]+)\1\s*\)/g)) {
    specifiers.add(match[2]);
  }
  const found = [];
  for (const spec of specifiers) {
    for (const pkg of FORBIDDEN_UT_INFRA_PACKAGES) {
      if (spec === pkg || spec.startsWith(`${pkg}/`)) {
        found.push(pkg);
      }
    }
  }
  return [...new Set(found)];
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
    if (/(?:^|\/)src\/(?:test|testing|support)\//.test(file)) {
      gaps.push(`DISALLOWED location: ${file} (test support modules are not test files)`);
    }
  }

  if (layer === 'ut') {
    for (const pkg of forbiddenInfraImports(source)) {
      gaps.push(
        `FORBIDDEN infra import in UT file: ${file} imports '${pkg}' (move to *.pg.test.ts)`,
      );
    }
  }

  const masked = maskNonCode(source);
  const calls = parseTests(source);
  const functions = definedFunctions(masked);
  for (const call of calls) {
    const title = titleOf(source, call);
    const where = `${file}: ${call.kind}${call.modifiers}('${title}')`;
    if (layer === 'ut' && /\.skipIf\b/.test(call.modifiers)) {
      gaps.push(`FORBIDDEN skipIf in UT file: ${where}`);
    }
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
    // A test that delegates to a same-file helper is checked through that helper's assertions.
    const tree = callTree(callback, functions);
    if (!ASSERTION.test(tree)) {
      gaps.push(`NO assertion: ${where}`);
      continue;
    }
    const assertions = assertionsOf(tree);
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

function dirOf(file) {
  const slash = file.lastIndexOf('/');
  return slash === -1 ? '.' : file.slice(0, slash);
}

function targetOf(file) {
  const bare = file.slice(file.lastIndexOf('/') + 1);
  return bare.split('.')[0];
}

function stemOf(file) {
  const bare = file.slice(file.lastIndexOf('/') + 1);
  return bare.replace(
    /\.(?:scenarios\.test|concurrency\.pg\.test|pg\.test|test|stories)\.(?:[cm]?[jt]sx?)$/,
    '',
  );
}

function nonTestModuleStems(root, relDir) {
  const full = join(root, relDir);
  if (!existsSync(full)) return [];
  const stems = [];
  for (const entry of readdirSync(full)) {
    const entryFull = join(full, entry);
    if (!statSync(entryFull).isFile()) continue;
    if (entry.endsWith('.d.ts') || TEST_FILE.test(entry) || !SOURCE_MODULE.test(entry)) continue;
    stems.push(entry.replace(SOURCE_MODULE, ''));
  }
  return stems;
}

function supportDirsFor(file) {
  const idx = file.indexOf('/src/');
  return idx === -1 ? [] : ['test', 'testing'].map((dir) => `${file.slice(0, idx)}/src/${dir}`);
}

function isFeatureFolder(dir) {
  return /(?:^|\/)src\/(?:features\/[^/]+|application)$/.test(dir);
}

/**
 * Group-level stylesheets in `apps/web`: a `*.module.css` that sits directly in one of a feature's
 * groups (`components/`, `modals/`, `hooks/`, `model/`, `page/`, `stories/`) and is owned by no unit.
 *
 * A stylesheet belongs to exactly one unit: it lives in that unit's folder beside the component or
 * module that imports it (`AGENTS.md` "Source layout": a module with companion files has a unit
 * folder with an `index.ts`), or — when several units genuinely share it — in a small folder with an
 * `index.ts` that the units import. A file at group level cannot say which unit it belongs to, so it
 * drifts: classes accumulate for whoever needs one next, and a rule changed for one unit silently
 * changes another (`RULE-align`).
 *
 * Returns one gap per loose stylesheet.
 */
export function findLooseStylesheets(root) {
  const featuresDir = join(root, 'apps/web/src/features');
  const groups = new Set(['components', 'modals', 'hooks', 'model', 'page', 'stories']);
  const gaps = [];
  if (!existsSync(featuresDir)) return gaps;
  const stylesheet = /\.module\.css$/;
  for (const feature of readdirSync(featuresDir)) {
    const featureDir = join(featuresDir, feature);
    if (!statSync(featureDir).isDirectory()) continue;
    for (const group of readdirSync(featureDir)) {
      if (!groups.has(group)) continue;
      const groupDir = join(featureDir, group);
      if (!statSync(groupDir).isDirectory()) continue;
      for (const entry of readdirSync(groupDir)) {
        if (!stylesheet.test(entry)) continue;
        const full = join(groupDir, entry);
        if (!statSync(full).isFile()) continue;
        gaps.push(
          `LOOSE stylesheet at group level (move it into the unit that owns it): ${relative(
            root,
            full,
          )
            .split(sep)
            .join(posix.sep)}`,
        );
      }
    }
  }
  return gaps;
}

/**
 * Checks per-directory target budgets (UT: 1 .test + 1 .scenarios.test; IT: 1 .pg.test +
 * 1 .concurrency.pg.test; UI: 1 .stories) and sibling-module pairing for UT/IT files.
 * Returns { violations: Map<string, string[]> } keyed by file path.
 */
function checkDirectoryBudgets(root, allFiles, dirsToCheck) {
  const byFile = new Map();
  const addViolation = (file, msg) => {
    const list = byFile.get(file) ?? [];
    list.push(msg);
    byFile.set(file, list);
  };

  const groups = new Map();
  for (const file of allFiles) {
    const layer = layerOf(file);
    if (layer !== 'ut' && layer !== 'it' && layer !== 'ui') continue;
    const dir = dirOf(file);
    if (dirsToCheck && !dirsToCheck.has(dir)) continue;

    if (layer === 'ut' || layer === 'it') {
      const bare = file.slice(file.lastIndexOf('/') + 1);
      const stem = stemOf(file);
      const target = targetOf(file);
      const siblingStems = nonTestModuleStems(root, dir);
      const supportStems = supportDirsFor(file).flatMap((d) => nonTestModuleStems(root, d));
      if (!FORBIDDEN_NAME.test(bare) && siblingStems.length + supportStems.length > 0) {
        const hasExactSibling = siblingStems.includes(stem) || supportStems.includes(stem);

        let validSibling = hasExactSibling;
        if (!validSibling && layer === 'ut' && SCENARIOS_FILE.test(file)) {
          const siblingTargets = siblingStems.map((s) => s.split('.')[0]);
          validSibling = siblingTargets.includes(target) || isFeatureFolder(dir);
        }
        if (!validSibling) {
          addViolation(file, `ORPHAN test file (no sibling module for '${stem}'): ${file}`);
        }
      }
    }

    const key = `${dir}\0${targetOf(file)}`;
    const bucket = groups.get(key) ?? {
      dir,
      target: targetOf(file),
      utRegular: [],
      utScenarios: [],
      itRegular: [],
      itConcurrency: [],
      uiStories: [],
    };
    if (layer === 'ut') {
      if (SCENARIOS_FILE.test(file)) bucket.utScenarios.push(file);
      else bucket.utRegular.push(file);
    } else if (layer === 'it') {
      if (CONCURRENCY_IT_FILE.test(file)) bucket.itConcurrency.push(file);
      else bucket.itRegular.push(file);
    } else if (layer === 'ui') {
      bucket.uiStories.push(file);
    }
    groups.set(key, bucket);
  }

  for (const bucket of groups.values()) {
    if (bucket.utRegular.length > 1) {
      for (const file of bucket.utRegular) {
        addViolation(
          file,
          `OVER-BUDGET UT target: ${bucket.dir}/${bucket.target} (.test) has ${bucket.utRegular.length} files (max 1): ${bucket.utRegular.join(', ')}`,
        );
      }
    }
    if (bucket.utScenarios.length > 1) {
      for (const file of bucket.utScenarios) {
        addViolation(
          file,
          `OVER-BUDGET UT target: ${bucket.dir}/${bucket.target} (.scenarios.test) has ${bucket.utScenarios.length} files (max 1): ${bucket.utScenarios.join(', ')}`,
        );
      }
    }
    if (bucket.itRegular.length > 1) {
      for (const file of bucket.itRegular) {
        addViolation(
          file,
          `OVER-BUDGET IT target: ${bucket.dir}/${bucket.target} (.pg.test) has ${bucket.itRegular.length} files (max 1): ${bucket.itRegular.join(', ')}`,
        );
      }
    }
    if (bucket.itConcurrency.length > 1) {
      for (const file of bucket.itConcurrency) {
        addViolation(
          file,
          `OVER-BUDGET IT target: ${bucket.dir}/${bucket.target} (.concurrency.pg.test) has ${bucket.itConcurrency.length} files (max 1): ${bucket.itConcurrency.join(', ')}`,
        );
      }
    }
    if (bucket.uiStories.length > 1) {
      for (const file of bucket.uiStories) {
        addViolation(
          file,
          `OVER-BUDGET UI target: ${bucket.dir}/${bucket.target} (.stories) has ${bucket.uiStories.length} files (max 1): ${bucket.uiStories.join(', ')}`,
        );
      }
    }
  }

  return byFile;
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
  const featuresDir = join(root, 'apps/web/src/features');
  if (existsSync(featuresDir)) {
    for (const feature of readdirSync(featuresDir)) {
      const dir = join(featuresDir, feature);
      if (!statSync(dir).isDirectory()) continue;
      for (const entry of readdirSync(dir)) {
        if (statSync(join(dir, entry)).isFile() && entry !== 'index.ts') {
          gaps.push(
            `FEATURE ROOT must contain only index.ts: apps/web/src/features/${feature}/${entry}`,
          );
        }
      }
    }
  }
  gaps.push(...findLooseStylesheets(root));
  let allowlisted = 0;

  const dirsToCheck = files ? new Set(tests.map((file) => dirOf(file))) : null;
  const budgetViolations = checkDirectoryBudgets(root, all, dirsToCheck);

  for (const file of tests) {
    const allowlistedByName = allowed.has(file);
    const fileGaps = checkFile(file, readFileSync(join(root, file), 'utf8'));
    const dirGaps = budgetViolations.get(file) ?? [];
    // Page-level visual stories and the self-contained toast demonstration are intentionally
    // grouped separately; component stories and web unit tests require their own target sibling.
    const pageStory = /\/features\/[^/]+\/stories\/[^/]+\.stories\.tsx$/.test(file);
    const toastDemo = file === 'apps/web/src/shared/ui/feedback/ToastStatus.stories.tsx';
    if (file.startsWith('apps/web/src/') && !pageStory && !toastDemo) {
      const stems = nonTestModuleStems(root, dirOf(file));
      if (!stems.includes(stemOf(file))) {
        dirGaps.push(`ORPHAN web test or story (no same-folder target): ${file}`);
      }
    }
    let usedAllowlist = false;
    for (const gap of [...fileGaps, ...dirGaps]) {
      const allowlistable =
        gap.startsWith('ROUND-NAMED file: ') ||
        gap.startsWith('OVER-BUDGET ') ||
        gap.startsWith('ORPHAN test file ') ||
        gap.startsWith('ORPHAN web test or story ');
      if (allowlistable && allowlistedByName) {
        usedAllowlist = true;
        continue;
      }
      gaps.push(gap);
    }
    if (usedAllowlist) allowlisted += 1;
  }

  // The allowlist may only shrink: an entry that no longer names a round/fix/task/over-budget/orphan file is a gap.
  const present = new Set(all);
  const fullBudgetViolations = files ? checkDirectoryBudgets(root, all, null) : budgetViolations;
  for (const entry of allowed) {
    if (!present.has(entry)) {
      gaps.push(`STALE allowlist entry (file is gone): ${entry}`);
      continue;
    }
    const fileGaps = checkFile(entry, readFileSync(join(root, entry), 'utf8'));
    const dirGaps = fullBudgetViolations.get(entry) ?? [];
    const hasAllowlistable = [...fileGaps, ...dirGaps].some(
      (gap) =>
        gap.startsWith('ROUND-NAMED file: ') ||
        gap.startsWith('OVER-BUDGET ') ||
        gap.startsWith('ORPHAN test file '),
    );
    if (!hasAllowlistable) {
      gaps.push(`STALE allowlist entry (not round-named or over-budget any more): ${entry}`);
    }
  }

  return { gaps, checked: tests.length, allowlisted };
}

export function main(argv = process.argv.slice(2), root = process.cwd()) {
  const staged = argv.includes('--staged');
  const files = staged ? stagedTestFiles(root) : null;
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
