/* global process */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, it } from 'node:test';

/**
 * The hook is a git-installed shim, so it is tested the way git runs it: in a throwaway repo with
 * the scripts copied in, staged files, and a real `node scripts/pre-commit-hook.mjs` invocation.
 * The checkers themselves are covered by their own suites; this suite proves the wiring, the
 * combination of both checks, and the "do nothing on a branch that predates the tooling" rule.
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');
const GOOD = 'apps/api/src/channels.service.test.ts';
const BAD = 'apps/api/src/channels.round3.test.ts';
const SOURCE = "it('[REQ-channel-001.S1] trims the name', () => { expect(name).toBe('Anon'); });\n";

/**
 * The command simple-git-hooks writes into the shared `.git/hooks/pre-commit`. Hooks live in the
 * shared `.git`, so every worktree of the repository runs it; a worktree on a branch that predates
 * the checks has no `scripts/pre-commit-hook.mjs` and must skip instead of failing the commit.
 */
const PRE_COMMIT =
  "test ! -f scripts/pre-commit-hook.mjs && echo 'pre-commit: no checks on this branch yet' || node scripts/pre-commit-hook.mjs";

let roots = [];

function git(root, ...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
}

function write(root, path, content) {
  const full = join(root, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
}

function read(relative) {
  return readFileSync(join(REPO, relative), 'utf8');
}

/** A throwaway repo with the hook and both checkers copied from this worktree. */
function makeRepo(files) {
  const root = mkdtempSync(join(tmpdir(), 'pre-commit-'));
  roots.push(root);
  for (const script of ['pre-commit-hook', 'test-structure-check', 'tests-lock-check']) {
    write(root, `scripts/${script}.mjs`, read(`scripts/${script}.mjs`));
  }
  for (const [path, content] of Object.entries(files)) write(root, path, content);
  git(root, 'init', '-q');
  git(root, 'config', 'user.email', 'worker@aio.local');
  git(root, 'config', 'user.name', 'Worker');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'base');
  return root;
}

/** Runs the hook exactly as git would and returns its exit code and output. */
function runHook(root) {
  const result = spawnSync(process.execPath, ['scripts/pre-commit-hook.mjs'], {
    cwd: root,
    encoding: 'utf8',
  });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

/** Runs the shell command git installs as `pre-commit`, exactly as `/bin/sh` would. */
function runPreCommitCommand(root) {
  const result = spawnSync('/bin/sh', ['-c', PRE_COMMIT], { cwd: root, encoding: 'utf8' });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

afterEach(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  roots = [];
});

describe('pre-commit hook', () => {
  it('passes when the staged test files are well named and not locked', () => {
    const root = makeRepo({
      [GOOD]: SOURCE,
      'scripts/test-structure.allow.json': JSON.stringify({ files: [] }),
    });
    write(root, GOOD, `${SOURCE}// touched\n`);
    write(
      root,
      'tests.lock',
      JSON.stringify({
        [GOOD]: createHash('sha256').update(`${SOURCE}// touched\n`).digest('hex'),
      }),
    );
    git(root, 'add', GOOD);
    git(root, 'add', 'tests.lock');
    const { status, output } = runHook(root);
    assert.equal(status, 0, output);
    assert.match(output, /test-structure: ok \(1 staged test file\(s\)/);
    assert.match(output, /tests-lock: ok \(2 staged file\(s\)/);
  });

  it('blocks a commit that stages a round-named test file', () => {
    const root = makeRepo({
      [GOOD]: SOURCE,
      'scripts/test-structure.allow.json': JSON.stringify({ files: [] }),
      'tests.lock': '{}',
    });
    write(root, BAD, SOURCE);
    git(root, 'add', BAD);
    const { status, output } = runHook(root);
    assert.equal(status, 1, output);
    assert.match(output, /ROUND-NAMED file: apps\/api\/src\/channels\.round3\.test\.ts/);
    assert.match(output, /pre-commit: blocked/);
  });

  it('blocks a commit that stages an edited locked test', () => {
    const root = makeRepo({
      [GOOD]: SOURCE,
      'tests.lock': JSON.stringify({ [GOOD]: 'f'.repeat(64) }),
      'scripts/test-structure.allow.json': JSON.stringify({ files: [] }),
    });
    write(root, GOOD, `${SOURCE}// weakened\n`);
    git(root, 'add', GOOD);
    const { status, output } = runHook(root);
    assert.equal(status, 1, output);
    assert.match(output, /LOCKED file changed: apps\/api\/src\/channels\.service\.test\.ts/);
  });

  it('runs both checks and reports every violation, not just the first', () => {
    const root = makeRepo({
      [GOOD]: SOURCE,
      'tests.lock': JSON.stringify({ [GOOD]: 'f'.repeat(64) }),
      'scripts/test-structure.allow.json': JSON.stringify({ files: [] }),
    });
    write(root, BAD, SOURCE);
    git(root, 'add', BAD);
    write(root, GOOD, `${SOURCE}// weakened\n`);
    git(root, 'add', GOOD);
    const { status, output } = runHook(root);
    assert.equal(status, 1, output);
    assert.match(output, /ROUND-NAMED file/);
    assert.match(output, /LOCKED file changed/);
  });

  it('does nothing on a branch that predates the checks', () => {
    const root = mkdtempSync(join(tmpdir(), 'pre-commit-'));
    roots.push(root);
    write(root, 'scripts/pre-commit-hook.mjs', read('scripts/pre-commit-hook.mjs'));
    const { status, output } = runHook(root);
    assert.equal(status, 0, output);
    assert.match(output, /nothing to check/);
  });
});

describe('hook wiring', () => {
  it('declares the pre-commit command in package.json and installs it from `prepare`', () => {
    const pkg = JSON.parse(read('package.json'));
    assert.equal(pkg['simple-git-hooks']['pre-commit'], PRE_COMMIT);
    assert.equal(pkg.scripts.prepare, 'simple-git-hooks');
    assert.ok(pkg.devDependencies['simple-git-hooks'], 'simple-git-hooks is a root devDependency');
  });

  it('skips cleanly on a branch whose worktree has no pre-commit script', () => {
    const root = mkdtempSync(join(tmpdir(), 'pre-commit-'));
    roots.push(root);
    const { status, output } = runPreCommitCommand(root);
    assert.equal(status, 0, output);
    assert.match(output, /pre-commit: no checks on this branch yet/);
  });

  it('runs the pre-commit script when the worktree has it', () => {
    const root = mkdtempSync(join(tmpdir(), 'pre-commit-'));
    roots.push(root);
    const marker = join(root, 'ran.txt');
    write(
      root,
      'scripts/pre-commit-hook.mjs',
      `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(marker)}, 'ran\\n');\n`,
    );
    const { status, output } = runPreCommitCommand(root);
    assert.equal(status, 0, output);
    assert.equal(readFileSync(marker, 'utf8'), 'ran\n');
  });
});
