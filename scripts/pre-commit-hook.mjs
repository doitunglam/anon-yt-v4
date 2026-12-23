#!/usr/bin/env node
/* global process, console */
// Pre-commit hook (docs/testing-guide.md §2), run by simple-git-hooks from the root `prepare` script.
//
// It runs two checks on the staged changes and refuses the commit on the first violation:
//   - `scripts/test-structure-check.mjs --staged` (file naming, placement, no skipped/stub tests);
//   - `scripts/tests-lock-check.mjs --staged` (a locked red test is never edited by a green phase).
//
// Git runs hooks from the shared `.git` directory, so every worktree of this repository runs this
// file from its own root. A worktree on a branch that predates the checks has neither script nor
// `tests.lock`: the hook then does nothing instead of blocking that branch's commits.
//
// Skip it for one commit with `git commit --no-verify` — never in this repository's workflow
// (AGENTS.md), only to recover a broken local hook.

import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const CHECKS = [
  ['scripts/test-structure-check.mjs', ['--staged']],
  ['scripts/tests-lock-check.mjs', ['--staged']],
];

let failed = false;
let ran = 0;
for (const [script, args] of CHECKS) {
  if (!existsSync(script)) continue;
  ran += 1;
  const result = spawnSync(process.execPath, [script, ...args], { stdio: 'inherit' });
  if (result.status !== 0) failed = true;
}

if (ran === 0) {
  console.log('pre-commit: test tooling not present on this branch, nothing to check');
  process.exit(0);
}

if (failed) {
  console.log('pre-commit: blocked. Fix the violations above, then `git add` and commit again.');
  console.log(
    '  Locked tests (tests.lock) are never edited outside a red phase: report a conflict',
  );
  console.log('  with the spec instead of weakening the test (docs/testing-guide.md §7).');
  process.exit(1);
}
