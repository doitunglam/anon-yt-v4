/* global process */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import {
  checkFiles,
  checkJournal,
  checkMigrations,
  checkUnchanged,
  LOCK_FILE,
  MIGRATIONS_DIR,
  readLock,
  recordNew,
  sha256,
} from './migrations-check.mjs';

const NOW = Date.UTC(2026, 10, 29, 23, 0, 0);
const entry = (idx, when, tag = `000${idx}_m`) => ({
  idx,
  version: '7',
  when,
  tag,
  breakpoints: true,
});

const roots = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function repo(entries, files) {
  const root = mkdtempSync(join(tmpdir(), 'migrations-check-'));
  roots.push(root);
  const dir = join(root, MIGRATIONS_DIR);
  mkdirSync(join(dir, 'meta'), { recursive: true });
  mkdirSync(join(root, 'scripts'), { recursive: true });
  writeFileSync(join(dir, 'meta', '_journal.json'), JSON.stringify({ version: '7', entries }));
  for (const [name, sql] of Object.entries(files)) writeFileSync(join(dir, name), sql);
  return root;
}

describe('migrations-check journal', () => {
  it('passes strictly increasing past when values', () => {
    assert.deepEqual(
      checkJournal({ entries: [entry(0, NOW - 3000), entry(1, NOW - 2000)] }, NOW),
      [],
    );
  });

  it('fails a when in the future (the 0005/0006 bug: later migrations would be skipped)', () => {
    const gaps = checkJournal(
      { entries: [entry(0, NOW - 1000), entry(1, NOW + 86_400_000, '0001_future')] },
      NOW,
    );
    assert.equal(gaps.length, 1);
    assert.match(gaps[0], /0001_future .* is in the future/);
  });

  it('fails equal or decreasing when values', () => {
    const gaps = checkJournal(
      { entries: [entry(0, NOW - 1000), entry(1, NOW - 1000), entry(2, NOW - 5000)] },
      NOW,
    );
    assert.equal(gaps.length, 2);
    assert.match(gaps[0], /0001_m when .* is not greater than 0000_m/);
    assert.match(gaps[1], /0002_m when .* is not greater than 0001_m/);
  });

  it('fails idx out of order', () => {
    const gaps = checkJournal({ entries: [entry(0, NOW - 2000), entry(2, NOW - 1000)] }, NOW);
    assert.match(gaps.join('\n'), /has idx 2, expected 1/);
  });
});

describe('migrations-check files', () => {
  it('fails a journal entry without its SQL file and a SQL file without an entry', () => {
    const gaps = checkFiles({ entries: [entry(0, 1, '0000_a'), entry(1, 2, '0001_b')] }, [
      '0000_a.sql',
      '0002_orphan.sql',
    ]);
    assert.deepEqual(gaps, [
      'journal: 0001_b has no 0001_b.sql file',
      'sql: 0002_orphan.sql has no journal entry',
    ]);
  });
});

describe('migrations-check committed SQL', () => {
  it('passes unchanged SQL', () => {
    const current = { '0000_a.sql': 'CREATE TABLE a();' };
    assert.deepEqual(
      checkUnchanged(current, { '0000_a.sql': sha256('CREATE TABLE a();') }, { ...current }),
      [],
    );
  });

  it('fails SQL that changed after it was recorded, a deleted file and an unrecorded file', () => {
    const gaps = checkUnchanged(
      { '0000_a.sql': 'CREATE TABLE a(x int);', '0002_new.sql': 'SELECT 1;' },
      { '0000_a.sql': sha256('CREATE TABLE a();'), '0001_b.sql': sha256('B') },
      null,
    );
    assert.deepEqual(gaps, [
      `sql: 0000_a.sql changed after it was committed (hash differs from ${LOCK_FILE})`,
      `sql: 0001_b.sql is recorded in ${LOCK_FILE} but was deleted`,
      `sql: 0002_new.sql is not recorded in ${LOCK_FILE} (run with --record)`,
    ]);
  });

  it('fails SQL that differs from the merge-base with origin/develop', () => {
    const gaps = checkUnchanged(
      { '0000_a.sql': 'CREATE TABLE a(x int);' },
      { '0000_a.sql': sha256('CREATE TABLE a(x int);') },
      { '0000_a.sql': 'CREATE TABLE a();' },
    );
    assert.deepEqual(gaps, [
      'sql: 0000_a.sql differs from its committed version at the merge-base with origin/develop',
    ]);
  });

  it('--record adds new migrations and never changes a recorded hash', () => {
    const root = repo([entry(0, NOW - 2000, '0000_a'), entry(1, NOW - 1000, '0001_b')], {
      '0000_a.sql': 'A changed',
      '0001_b.sql': 'B',
    });
    writeFileSync(join(root, LOCK_FILE), JSON.stringify({ '0000_a.sql': sha256('A') }));
    assert.deepEqual(recordNew(root), ['0001_b.sql']);
    assert.deepEqual(readLock(root), { '0000_a.sql': sha256('A'), '0001_b.sql': sha256('B') });
    const { gaps } = checkMigrations(root, { now: NOW, base: null });
    assert.deepEqual(gaps, [
      `sql: 0000_a.sql changed after it was committed (hash differs from ${LOCK_FILE})`,
    ]);
  });
});

describe('migrations-check on this repository', () => {
  it('passes for apps/api/drizzle', () => {
    const { gaps } = checkMigrations(process.cwd());
    assert.deepEqual(gaps, []);
  });
});
