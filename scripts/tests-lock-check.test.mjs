/* global console */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { checkLock, hashFile, main, readLock, stagedFiles } from './tests-lock-check.mjs';

const LOCKED = 'apps/api/src/application/channels.service.test.ts';
const OTHER = 'apps/web/src/features/channels-list/ChannelsListPage.test.tsx';
const SOURCE = "it('[REQ-channel-001.S1] trims the name', () => { expect(1).toBe(1); });\n";

let roots = [];

function sha(text) {
  return createHash('sha256').update(text).digest('hex');
}

/** A repo with one or more locked files and a matching tests.lock. */
function makeRepo(files = { [LOCKED]: SOURCE }) {
  const root = mkdtempSync(join(tmpdir(), 'tests-lock-'));
  roots.push(root);
  const lock = {};
  for (const [path, content] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
    lock[path] = sha(content);
  }
  writeFileSync(join(root, 'tests.lock'), `${JSON.stringify(lock, null, 2)}\n`);
  return root;
}

function git(root, ...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
}

afterEach(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  roots = [];
});

describe('readLock', () => {
  it('reads the lock as path -> sha256 and normalises separators', () => {
    const root = makeRepo();
    assert.deepEqual(readLock(root), { [LOCKED]: sha(SOURCE) });
  });

  it('rejects a missing, unparsable, non-object or ill-hashed lock', () => {
    const missing = mkdtempSync(join(tmpdir(), 'tests-lock-'));
    roots.push(missing);
    assert.throws(() => readLock(missing), /tests\.lock not found/);

    const broken = makeRepo();
    writeFileSync(join(broken, 'tests.lock'), '{ nope');
    assert.throws(() => readLock(broken), /not valid JSON/);

    const array = makeRepo();
    writeFileSync(join(array, 'tests.lock'), '[]');
    assert.throws(() => readLock(array), /must be a JSON object/);

    const badHash = makeRepo();
    writeFileSync(join(badHash, 'tests.lock'), JSON.stringify({ [LOCKED]: 'abc' }));
    assert.throws(() => readLock(badHash), /invalid SHA-256/);
  });
});

describe('checkLock', () => {
  it('accepts every locked file when nothing changed', () => {
    const root = makeRepo();
    const lock = readLock(root);
    assert.deepEqual(checkLock(lock, root, []), []);
    assert.deepEqual(checkLock(lock, root, [LOCKED]), []);
  });

  it('reports a changed locked file with both hashes', () => {
    const root = makeRepo();
    const lock = readLock(root);
    writeFileSync(join(root, LOCKED), `${SOURCE}// weakened\n`);
    assert.deepEqual(checkLock(lock, root, []), [
      `LOCKED file changed: ${LOCKED} (expected ${sha(SOURCE)}, got ${sha(`${SOURCE}// weakened\n`)})`,
    ]);
    assert.deepEqual(checkLock(lock, root, [LOCKED]), [
      `LOCKED file changed: ${LOCKED} (expected ${sha(SOURCE)}, got ${sha(`${SOURCE}// weakened\n`)})`,
    ]);
  });

  it('reports a deleted locked file in both the full and the path-scoped mode', () => {
    const root = makeRepo();
    const lock = readLock(root);
    rmSync(join(root, LOCKED));
    assert.deepEqual(checkLock(lock, root, []), [`LOCKED file is missing: ${LOCKED}`]);
    assert.deepEqual(checkLock(lock, root, [LOCKED]), [`LOCKED file deleted: ${LOCKED}`]);
  });

  it('only checks the files it is given, and ignores files outside the lock', () => {
    const root = makeRepo({ [LOCKED]: SOURCE, [OTHER]: SOURCE });
    const lock = readLock(root);
    writeFileSync(join(root, OTHER), 'changed');
    writeFileSync(join(root, 'apps/api/src/application/channels.service.ts'), 'changed');
    assert.deepEqual(checkLock(lock, root, [LOCKED]), []);
    assert.deepEqual(checkLock(lock, root, ['apps/api/src/application/channels.service.ts']), []);
    assert.equal(checkLock(lock, root, [OTHER]).length, 1);
  });

  it('accepts absolute paths for the same file', () => {
    const root = makeRepo();
    const lock = readLock(root);
    assert.deepEqual(checkLock(lock, root, [join(root, LOCKED)]), []);
  });
});

describe('stagedFiles', () => {
  it('lists added, copied, modified and renamed paths and leaves deletions to the lock check', () => {
    const root = makeRepo({ [LOCKED]: SOURCE, [OTHER]: SOURCE });
    git(root, 'init', '-q');
    git(root, 'config', 'user.email', 'worker@aio.local');
    git(root, 'config', 'user.name', 'Worker');
    git(root, 'add', '-A');
    git(root, 'commit', '-q', '-m', 'base');

    writeFileSync(join(root, 'apps/api/src/application/new.test.ts'), 'added');
    writeFileSync(join(root, OTHER), 'modified');
    git(root, 'add', '-A');
    rmSync(join(root, LOCKED));
    git(root, 'add', '-A');

    const staged = stagedFiles(root);
    assert.ok(staged.includes('apps/api/src/application/new.test.ts'), staged.join('\n'));
    assert.ok(staged.includes(OTHER), staged.join('\n'));
    assert.equal(staged.includes(LOCKED), false, 'a deletion is not an add/copy/modify/rename');
  });
});

describe('main', () => {
  it('returns 0 when the lock holds and 1 with a violation list when it does not', () => {
    const root = makeRepo();
    const logged = [];
    const log = console.log;
    console.log = (line) => logged.push(line);
    try {
      assert.equal(main([], root), 0);
      assert.deepEqual(logged, ['tests-lock: ok (1 locked file(s) unchanged)']);

      logged.length = 0;
      writeFileSync(join(root, LOCKED), 'weakened');
      assert.equal(main([], root), 1);
      assert.equal(logged[0], 'tests-lock: 1 violation(s)');
      assert.ok(logged[1].startsWith(`  LOCKED file changed: ${LOCKED}`), logged[1]);
      assert.ok(logged[2].includes('red phase'), logged[2]);
    } finally {
      console.log = log;
    }
  });

  it('checks --staged paths, exempting an unstaged locked edit as git itself would', () => {
    const root = makeRepo({ [LOCKED]: SOURCE, [OTHER]: SOURCE });
    git(root, 'init', '-q');
    git(root, 'config', 'user.email', 'worker@aio.local');
    git(root, 'config', 'user.name', 'Worker');
    git(root, 'add', '-A');
    git(root, 'commit', '-q', '-m', 'base');

    const log = console.log;
    console.log = () => {};
    try {
      // An unstaged edit is not part of the commit.
      writeFileSync(join(root, LOCKED), 'unstaged edit');
      assert.equal(main(['--staged'], root), 0);

      // A staged edit is.
      git(root, 'add', LOCKED);
      assert.equal(main(['--staged'], root), 1);

      // Nothing staged at all.
      git(root, 'reset', '-q', '--hard', 'HEAD');
      assert.equal(main(['--staged'], root), 0);
    } finally {
      console.log = log;
    }
  });

  it('reports an unreadable lock instead of passing', () => {
    const root = makeRepo();
    rmSync(join(root, 'tests.lock'));
    const log = console.log;
    const logged = [];
    console.log = (line) => logged.push(line);
    try {
      assert.equal(main([], root), 1);
      assert.ok(logged[0].startsWith('tests-lock: tests.lock not found'), logged[0]);
    } finally {
      console.log = log;
    }
  });
});

describe('hashFile', () => {
  it('hashes the bytes on disk, not the normalised text', () => {
    const root = makeRepo({ 'a.txt': 'x\r\n' });
    assert.notEqual(hashFile(root, 'a.txt'), hashFile(root, 'tests.lock'));
    assert.equal(hashFile(root, 'a.txt'), sha('x\r\n'));
  });
});
