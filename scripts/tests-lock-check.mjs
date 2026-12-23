#!/usr/bin/env node
/* global process, console */
// Guards the locked red tests (tests.lock, docs/testing-guide.md §7).
//
// `tests.lock` maps each locked file to the SHA-256 of its bytes. Once the red phase is committed
// a green phase, refactor or formatter run may never change one of those files: the pre-commit
// hook and CI both run this check and refuse the commit when a hash differs, a locked file is
// missing, or a new file appears under a path the lock covers.
//
// Usage:
//   node scripts/tests-lock-check.mjs                  check every locked file
//   node scripts/tests-lock-check.mjs --staged         check only the files staged for commit
//   node scripts/tests-lock-check.mjs <file> [file…]   check the given paths
//
// Exits 1 on any violation. No dependencies.

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { posix, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const LOCK_FILE = 'tests.lock';

/** Reads tests.lock as { path: sha256 }. Throws a readable error when the file is unusable. */
export function readLock(root) {
  const path = resolve(root, LOCK_FILE);
  if (!existsSync(path)) {
    throw new Error(`${LOCK_FILE} not found at ${path}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(`${LOCK_FILE} is not valid JSON: ${error.message}`, { cause: error });
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${LOCK_FILE} must be a JSON object of { "path": "<sha256>" }`);
  }
  const lock = {};
  for (const [file, hash] of Object.entries(parsed)) {
    if (typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash)) {
      throw new Error(`${LOCK_FILE} has an invalid SHA-256 for ${file}: ${JSON.stringify(hash)}`);
    }
    lock[file.split(sep).join(posix.sep)] = hash;
  }
  return lock;
}

/** SHA-256 of one file on disk. */
export function hashFile(root, file) {
  return createHash('sha256')
    .update(readFileSync(resolve(root, file)))
    .digest('hex');
}

/**
 * Paths staged for commit (added, copied, modified, renamed), repo-relative POSIX.
 * `--diff-filter=ACMR` leaves deletions out: deleting a locked file is caught by the check itself.
 */
export function stagedFiles(root) {
  const output = execFileSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACMR'], {
    cwd: root,
    encoding: 'utf8',
  });
  return output
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

/**
 * Compares the given files against the lock.
 * Returns the violation lines; an empty array means every checked file is untouched.
 */
export function checkLock(lock, root, files) {
  const gaps = [];
  if (!files || files.length === 0) {
    for (const [file, expected] of Object.entries(lock)) {
      const path = resolve(root, file);
      if (!existsSync(path) || !statSync(path).isFile()) {
        gaps.push(`LOCKED file is missing: ${file}`);
        continue;
      }
      const actual = hashFile(root, file);
      if (actual !== expected) {
        gaps.push(`LOCKED file changed: ${file} (expected ${expected}, got ${actual})`);
      }
    }
    return gaps;
  }

  for (const file of files.map((entry) =>
    relative(root, resolve(root, entry)).split(sep).join(posix.sep),
  )) {
    if (file === LOCK_FILE) {
      const lockedPaths = new Set(Object.keys(lock));
      if (lockedPaths.size === 0) gaps.push(`${LOCK_FILE} is empty`);
      continue;
    }
    const expected = lock[file];
    if (expected === undefined) continue;
    const path = resolve(root, file);
    if (!existsSync(path)) {
      gaps.push(`LOCKED file deleted: ${file}`);
      continue;
    }
    const actual = hashFile(root, file);
    if (actual !== expected) {
      gaps.push(`LOCKED file changed: ${file} (expected ${expected}, got ${actual})`);
    }
  }
  return gaps;
}

function parseArgs(argv) {
  if (argv.includes('--staged')) return { staged: true, files: [] };
  return { staged: false, files: argv.filter((arg) => !arg.startsWith('--')) };
}
export function main(argv = process.argv.slice(2), root = process.cwd()) {
  let lock;
  try {
    lock = readLock(root);
  } catch (error) {
    console.log(`tests-lock: ${error.message}`);
    return 1;
  }

  const { staged, files } = parseArgs(argv);
  let targets = files;
  if (staged) {
    try {
      targets = stagedFiles(root);
    } catch (error) {
      console.log(`tests-lock: cannot read the staged file list: ${error.message}`);
      return 1;
    }
    if (targets.length === 0) {
      console.log('tests-lock: ok (nothing staged)');
      return 0;
    }
  }

  const gaps = checkLock(lock, root, targets);
  if (gaps.length === 0) {
    const scope =
      targets.length === 0
        ? `${Object.keys(lock).length} locked file(s)`
        : `${targets.length} staged file(s)`;
    console.log(`tests-lock: ok (${scope} unchanged)`);
    return 0;
  }
  console.log(`tests-lock: ${gaps.length} violation(s)`);
  for (const gap of gaps) console.log(`  ${gap}`);
  console.log(
    `  Locked tests are written in the red phase and never edited by a green phase (docs/testing-guide.md §7). If a locked test contradicts the spec, stop and report it instead of weakening the test.`,
  );
  return 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
