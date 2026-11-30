#!/usr/bin/env node
/* global process, console */
// Checks docs/spec-standard.md §5 for the Drizzle migrations in apps/api/drizzle:
//   - journal entries have idx 0, 1, 2, … in order and strictly increasing `when` values;
//   - no `when` is in the future (the migrator skips any later migration with a smaller `when`);
//   - every journal entry has its `<tag>.sql` file and every `.sql` file has a journal entry;
//   - the SQL of an already-committed migration never changes: each file must match the hash
//     recorded in scripts/migrations.lock.json and, when present, its content at the merge-base
//     with origin/develop.
// `--record` adds hashes for new migrations to the lock; it never changes a recorded hash.
// Prints every gap and exits 1 when there is any. No dependencies.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MIGRATIONS_DIR = 'apps/api/drizzle';
export const LOCK_FILE = 'scripts/migrations.lock.json';
export const BASE_REF = 'origin/develop';

export function sha256(content) {
  return createHash('sha256').update(content).digest('hex');
}

/** Gaps in the journal itself: order, strictly increasing `when`, nothing in the future. */
export function checkJournal(journal, now = Date.now()) {
  const gaps = [];
  const entries = Array.isArray(journal?.entries) ? journal.entries : null;
  if (!entries) return ['journal: no entries array'];
  entries.forEach((entry, index) => {
    if (entry.idx !== index) {
      gaps.push(`journal: entry ${index} (${entry.tag}) has idx ${entry.idx}, expected ${index}`);
    }
    if (!Number.isInteger(entry.when)) {
      gaps.push(`journal: ${entry.tag} has no integer when`);
      return;
    }
    if (entry.when > now) {
      gaps.push(
        `journal: ${entry.tag} when ${entry.when} (${new Date(entry.when).toISOString()}) is in the future`,
      );
    }
    const previous = entries[index - 1];
    if (previous && Number.isInteger(previous.when) && entry.when <= previous.when) {
      gaps.push(
        `journal: ${entry.tag} when ${entry.when} is not greater than ${previous.tag} when ${previous.when}`,
      );
    }
  });
  return gaps;
}

/** Gaps between the journal and the `.sql` files on disk. */
export function checkFiles(journal, sqlFiles) {
  const gaps = [];
  const tags = new Set((journal?.entries ?? []).map((e) => e.tag));
  const files = new Set(sqlFiles);
  for (const tag of tags) {
    if (!files.has(`${tag}.sql`)) gaps.push(`journal: ${tag} has no ${tag}.sql file`);
  }
  for (const file of files) {
    if (!tags.has(file.replace(/\.sql$/, ''))) gaps.push(`sql: ${file} has no journal entry`);
  }
  return gaps;
}

/**
 * Gaps where committed SQL changed. `current` maps file -> content on disk, `locked` maps
 * file -> recorded sha256, `base` maps file -> content at the base ref (or null when unknown).
 */
export function checkUnchanged(current, locked, base) {
  const gaps = [];
  for (const [file, hash] of Object.entries(locked)) {
    if (!(file in current)) {
      gaps.push(`sql: ${file} is recorded in ${LOCK_FILE} but was deleted`);
    } else if (sha256(current[file]) !== hash) {
      gaps.push(`sql: ${file} changed after it was committed (hash differs from ${LOCK_FILE})`);
    }
  }
  for (const file of Object.keys(current)) {
    if (!(file in locked)) {
      gaps.push(`sql: ${file} is not recorded in ${LOCK_FILE} (run with --record)`);
    }
  }
  if (base) {
    for (const [file, content] of Object.entries(base)) {
      if (!(file in current)) gaps.push(`sql: ${file} exists at ${BASE_REF} but was deleted`);
      else if (current[file] !== content) {
        gaps.push(
          `sql: ${file} differs from its committed version at the merge-base with ${BASE_REF}`,
        );
      }
    }
  }
  return gaps;
}

function git(root, args) {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
}

/** SQL files at the merge-base with origin/develop, or null with a note when it is unknown. */
export function readBaseSql(root, dir = MIGRATIONS_DIR) {
  let base;
  try {
    base = git(root, ['merge-base', 'HEAD', BASE_REF]).trim();
  } catch {
    return { base: null, note: `${BASE_REF} not found; compared against ${LOCK_FILE} only` };
  }
  const files = {};
  let listing;
  try {
    listing = git(root, ['ls-tree', '--name-only', `${base}:${dir}`]);
  } catch {
    return { base: files, note: null };
  }
  for (const name of listing.split('\n').filter((n) => n.endsWith('.sql'))) {
    files[name] = git(root, ['show', `${base}:${dir}/${name}`]);
  }
  return { base: files, note: null };
}

export function readMigrations(root, dir = MIGRATIONS_DIR) {
  const full = join(root, dir);
  const journal = JSON.parse(readFileSync(join(full, 'meta', '_journal.json'), 'utf8'));
  const sqlFiles = readdirSync(full).filter((f) => f.endsWith('.sql'));
  const current = Object.fromEntries(sqlFiles.map((f) => [f, readFileSync(join(full, f), 'utf8')]));
  return { journal, sqlFiles, current };
}

export function readLock(root) {
  const path = join(root, LOCK_FILE);
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
}

/** Runs every check. Returns { gaps, notes }. */
export function checkMigrations(root, { now = Date.now(), base } = {}) {
  const { journal, sqlFiles, current } = readMigrations(root);
  const baseResult = base === undefined ? readBaseSql(root) : { base, note: null };
  const gaps = [
    ...checkJournal(journal, now),
    ...checkFiles(journal, sqlFiles),
    ...checkUnchanged(current, readLock(root), baseResult.base),
  ];
  return { gaps, notes: baseResult.note ? [baseResult.note] : [] };
}

/** Adds hashes for SQL files not yet in the lock. Never changes a recorded hash. */
export function recordNew(root) {
  const { current } = readMigrations(root);
  const lock = readLock(root);
  const added = [];
  for (const file of Object.keys(current).sort()) {
    if (!(file in lock)) {
      lock[file] = sha256(current[file]);
      added.push(file);
    }
  }
  const sorted = Object.fromEntries(
    Object.keys(lock)
      .sort()
      .map((k) => [k, lock[k]]),
  );
  writeFileSync(join(root, LOCK_FILE), `${JSON.stringify(sorted, null, 2)}\n`);
  return added;
}

export function main(argv = process.argv.slice(2), root = process.cwd()) {
  if (argv.includes('--record')) {
    const added = recordNew(root);
    console.log(`migrations-check: recorded ${added.length} new migration(s)`);
  }
  const { gaps, notes } = checkMigrations(root);
  for (const note of notes) console.log(`migrations-check: note: ${note}`);
  const where = relative(root, resolve(root, MIGRATIONS_DIR));
  if (gaps.length === 0) {
    console.log(`migrations-check: ${where}: ok`);
    return 0;
  }
  console.log(`migrations-check: ${where}: ${gaps.length} gap(s)`);
  for (const gap of gaps) console.log(`  ${gap}`);
  return 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
