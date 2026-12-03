/* global console */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import {
  checkFile,
  checkStructure,
  collectTestFiles,
  layerOf,
  main,
  parseTests,
  readAllowlist,
} from './test-structure-check.mjs';

const UT = `import { describe, expect, it } from 'vitest';
describe('ChannelsService', () => {
  it('[REQ-channel-001.S1] trims the name', async () => {
    const channel = await create({ name: '  Anon  ' });
    expect(channel.name).toBe('Anon');
  });
});
`;

let roots = [];

function makeRepo(files) {
  const root = mkdtempSync(join(tmpdir(), 'test-structure-'));
  roots.push(root);
  for (const [path, content] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return root;
}

function allowlisted(files) {
  return { 'scripts/test-structure.allow.json': JSON.stringify({ files }) };
}

function git(root, ...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
}

afterEach(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  roots = [];
});

describe('layerOf', () => {
  it('maps every allowed suffix to its documented location', () => {
    assert.equal(layerOf('apps/api/src/application/channels.service.test.ts'), 'ut');
    assert.equal(layerOf('apps/api/src/application/channels.scenarios.test.ts'), 'ut');
    assert.equal(layerOf('apps/web/src/features/channels-list/ChannelsListPage.test.tsx'), 'ut');
    assert.equal(layerOf('apps/api/src/infrastructure/db/channels.pg.test.ts'), 'it');
    assert.equal(layerOf('apps/api/src/infrastructure/db/channels.concurrency.pg.test.ts'), 'it');
    assert.equal(layerOf('apps/api/test/channels.e2e-spec.ts'), 'api-e2e');
    assert.equal(layerOf('apps/web/e2e/channels.spec.ts'), 'web-e2e');
    assert.equal(layerOf('apps/web/src/shared/ui/StatusBadge.stories.tsx'), 'ui');
    assert.equal(layerOf('scripts/spec-coverage.test.mjs'), 'scripts');
  });

  it('rejects a suffix in the wrong place and a suffix that is not allowed', () => {
    assert.equal(layerOf('apps/web/src/features/channels-list/channels.spec.ts'), null);
    assert.equal(layerOf('apps/api/src/application/channels.e2e-spec.ts'), null);
    assert.equal(layerOf('apps/api/src/test/pg-test-db.ts'), null);
    assert.equal(layerOf('apps/api/src/application/channels.new.test.ts'), 'ut');
  });
});

describe('web layout', () => {
  it('rejects non-index files at feature roots', () => {
    const root = makeRepo({
      'apps/web/src/features/example/Example.tsx': 'export {};',
      'apps/web/src/features/example/index.ts': 'export {};',
    });
    assert.ok(
      checkStructure(root).gaps.some(
        (gap) => gap.includes('FEATURE ROOT') && gap.includes('Example.tsx'),
      ),
    );
  });

  it('rejects a stylesheet left loose at group level, and accepts one inside its unit', () => {
    const root = makeRepo({
      'apps/web/src/features/example/components/example.module.css': '.a {}',
      'apps/web/src/features/example/modals/editorDraft.module.css': '.b {}',
      'apps/web/src/features/example/components/Widget/Widget.module.css': '.c {}',
      'apps/web/src/features/example/modals/EditorModal/EditorModal.module.css': '.d {}',
      'apps/web/src/features/example/model/channel.ts': 'export {};',
    });
    const gaps = checkStructure(root).gaps.filter((gap) => gap.includes('LOOSE stylesheet'));
    assert.deepEqual(gaps, [
      'LOOSE stylesheet at group level (move it into the unit that owns it): apps/web/src/features/example/components/example.module.css',
      'LOOSE stylesheet at group level (move it into the unit that owns it): apps/web/src/features/example/modals/editorDraft.module.css',
    ]);
  });

  it('rejects web tests and component stories without a same-folder target', () => {
    const root = makeRepo({
      'apps/web/src/features/example/components/Widget/Widget.tsx': 'export {};',
      'apps/web/src/features/example/components/Widget.test.tsx': UT,
      'apps/web/src/features/example/components/Widget.stories.tsx': UT,
    });
    const gaps = checkStructure(root).gaps;
    assert.ok(gaps.some((gap) => gap.includes('ORPHAN') && gap.includes('Widget.test.tsx')));
    assert.ok(gaps.some((gap) => gap.includes('ORPHAN') && gap.includes('Widget.stories.tsx')));
  });
});

describe('parseTests', () => {
  it('finds real test calls with their modifiers and never a RegExp test()', () => {
    const calls = parseTests(`
      describe('outer', () => {
        it('plain', () => { expect(1).toBe(1); });
        it.skip('skipped', () => {});
        test.todo('later');
        it.concurrent('[A.S1] concurrent', () => {});
        expect(tooMany.problems.some((p) => /at most 2/i.test(p.message))).toBe(true);
      });
    `);
    assert.deepEqual(
      calls.map((call) => [call.kind, call.modifiers]),
      [
        ['describe', ''],
        ['it', ''],
        ['it', '.skip'],
        ['test', '.todo'],
        ['it', '.concurrent'],
      ],
    );
  });

  it('ignores test-shaped text inside strings, templates and comments', () => {
    const calls = parseTests(`
      // it.skip('[A.S1] in a comment', () => {});
      const fixture = "it.only('[B.S1] in a string', () => {})";
      /* test.todo('[C.S1] in a block comment') */
      it('[D.S1] real', () => { expect('x').toBe('x'); });
    `);
    assert.deepEqual(
      calls.map((call) => call.modifiers),
      [''],
    );
  });
});

describe('checkFile', () => {
  it('accepts a target-named test with a value assertion', () => {
    assert.deepEqual(checkFile('apps/api/src/application/channels.service.test.ts', UT), []);
  });

  it('reports a round, fix or task named file', () => {
    const cases = [
      ['apps/api/src/application/channels.round3.scenarios.test.ts'],
      ['apps/api/src/infrastructure/db/channels.fix2.pg.test.ts'],
      ['apps/api/test/channels.r4.e2e-spec.ts'],
      ['apps/web/e2e/channels.task7.spec.ts'],
      ['apps/web/src/features/channels-list/ChannelsListPage.new.test.tsx'],
    ];
    for (const [file] of cases) {
      assert.deepEqual(checkFile(file, UT), [`ROUND-NAMED file: ${file}`], file);
    }
  });

  it('reports a disallowed suffix or location', () => {
    assert.deepEqual(checkFile('apps/web/src/x.spec.ts', UT), [
      'DISALLOWED location or suffix: apps/web/src/x.spec.ts',
    ]);
    assert.deepEqual(checkFile('apps/api/test/channels.test.ts', UT), [
      'DISALLOWED location or suffix: apps/api/test/channels.test.ts',
    ]);
    assert.deepEqual(checkFile('apps/api/src/test/in-memory-channels.test.ts', UT), [
      'DISALLOWED location: apps/api/src/test/in-memory-channels.test.ts (test support modules are not test files)',
    ]);
  });

  it('reports skipped, todo, focused and empty tests', () => {
    const source = `
      it.skip('[A.S1] skipped', () => { expect(1).toBe(2); });
      it.todo('[A.S2] todo');
      it.only('[A.S3] focused', () => { expect(1).toBe(1); });
      test('[A.S4] empty', () => {});
      it('[A.S5] empty async', async () => {});
    `;
    assert.deepEqual(checkFile('apps/api/src/a.test.ts', source), [
      "SKIPPED or focused test: apps/api/src/a.test.ts: it.skip('[A.S1] skipped')",
      "SKIPPED or focused test: apps/api/src/a.test.ts: it.todo('[A.S2] todo')",
      "SKIPPED or focused test: apps/api/src/a.test.ts: it.only('[A.S3] focused')",
      "EMPTY test body: apps/api/src/a.test.ts: test('[A.S4] empty')",
      "EMPTY test body: apps/api/src/a.test.ts: it('[A.S5] empty async')",
    ]);
  });

  it('reports a stub-only test but accepts a stub next to a value assertion', () => {
    const stubOnly = `
      it('[B.S1] type only', () => {
        expect(channel).toBeDefined();
      });
      it('[B.S2] true only', () => {
        expect(true).toBe(true);
      });
      it('[B.S3] mixed', () => {
        expect(channel).toBeDefined();
        expect(channel.name).toBe('Anon');
      });
    `;
    assert.deepEqual(checkFile('apps/api/src/b.test.ts', stubOnly), [
      "STUB-ONLY assertion: apps/api/src/b.test.ts: it('[B.S1] type only')",
      "STUB-ONLY assertion: apps/api/src/b.test.ts: it('[B.S2] true only')",
    ]);
  });

  it('accepts node:test assertions and rejects a test with none', () => {
    const source = `
      it('asserts with node:test', () => { assert.equal(1, 1); });
      it('asserts with assert(', () => { assert(1); });
      it('no assertion at all', () => { doSomething(); });
    `;
    assert.deepEqual(checkFile('scripts/checker.test.mjs', source), [
      "NO assertion: scripts/checker.test.mjs: it('no assertion at all')",
    ]);
  });

  it('checks every test after a body comment holding an apostrophe', () => {
    // Built from a string so this file's own source has no stray apostrophe in a comment, which is
    // exactly the defect under test.
    const APOSTROPHE = String.fromCharCode(39);
    const line = `
      it('[D.S1] stale stub', () => {
        // the owner${APOSTROPHE}s retry keeps the row pending
        expect(row).toBeDefined();
      });
      it('[D.S2] real value', () => {
        expect(row.status).toBe('pending');
      });
    `;
    assert.deepEqual(checkFile('apps/api/src/d.test.ts', line), [
      "STUB-ONLY assertion: apps/api/src/d.test.ts: it('[D.S1] stale stub')",
    ]);

    const block = `
      it('[D.S3] empty after a comment', () => {
        /* the owner${APOSTROPHE}s retry keeps the row pending */
      });
      it('[D.S4] real value', () => {
        expect(row.status).toBe('pending');
      });
    `;
    assert.deepEqual(checkFile('apps/api/src/d.test.ts', block), [
      "EMPTY test body: apps/api/src/d.test.ts: it('[D.S3] empty after a comment')",
    ]);
  });

  it('counts the assertions of a helper defined in the same file', () => {
    const source = `
      async function checkPending(id) {
        const row = await load(id);
        expect(row.status).toBe('pending');
      }
      async function outer(id) {
        await checkPending(id);
      }
      const assertName = (name) => { assert.equal(name, 'Anon'); };
      const stubOnly = (value) => { expect(value).toBeDefined(); };

      it('[E.S1] delegates to a value-checking helper', async () => {
        await checkPending('x');
      });
      it('[E.S2] delegates through a chain of helpers', async () => {
        await outer('x');
      });
      it('[E.S3] delegates to a stub-only helper', async () => {
        stubOnly(name);
      });
      it('[E.S4] delegates to a node:test helper', async () => {
        assertName(name);
      });
      it('[E.S5] calls only an unknown helper', async () => {
        await mystery('x');
      });
    `;
    assert.deepEqual(checkFile('apps/api/src/e.test.ts', source), [
      "STUB-ONLY assertion: apps/api/src/e.test.ts: it('[E.S3] delegates to a stub-only helper')",
      "NO assertion: apps/api/src/e.test.ts: it('[E.S5] calls only an unknown helper')",
    ]);
  });

  it('follows a pair of helpers that call each other without looping', () => {
    const source = `
      function first(id) { second(id); expect(id).toBe('x'); }
      function second(id) { first(id); }
      it('[F.S1] calls a recursive pair', async () => { first('x'); });
    `;
    assert.deepEqual(checkFile('apps/api/src/f.test.ts', source), []);
  });
});

describe('collectTestFiles', () => {
  it('finds every layer and skips build and report output', () => {
    const root = makeRepo({
      'apps/api/src/a.test.ts': UT,
      'apps/api/src/a.pg.test.ts': UT,
      'apps/api/test/a.e2e-spec.ts': UT,
      'apps/web/e2e/a.spec.ts': UT,
      'apps/web/src/a.stories.tsx': UT,
      'scripts/a.test.mjs': UT,
      'apps/api/dist/a.test.js': UT,
      'apps/web/storybook-static/a.test.ts': UT,
      'apps/web/test-results/a.spec.ts': UT,
      'apps/web/visual/backstop_data/engine_scripts/a.test.ts': UT,
      'apps/api/src/a.ts': UT,
    });
    assert.deepEqual(collectTestFiles(root), [
      'apps/api/src/a.pg.test.ts',
      'apps/api/src/a.test.ts',
      'apps/api/test/a.e2e-spec.ts',
      'apps/web/e2e/a.spec.ts',
      'apps/web/src/a.stories.tsx',
      'scripts/a.test.mjs',
    ]);
  });
});

describe('checkStructure and main', () => {
  it('passes a clean repository and counts the allowlisted files', () => {
    const root = makeRepo({
      'apps/api/src/channels.service.test.ts': UT,
      'apps/api/src/channels.round3.scenarios.test.ts': UT,
      ...allowlisted(['apps/api/src/channels.round3.scenarios.test.ts']),
    });
    const { gaps, checked, allowlisted: count } = checkStructure(root);
    assert.deepEqual(gaps, []);
    assert.equal(checked, 2);
    assert.equal(count, 1);
  });

  it('fails when a round-named file is not allowlisted, and when the allowlist is stale', () => {
    const root = makeRepo({ 'apps/api/src/channels.round3.test.ts': UT });
    assert.deepEqual(checkStructure(root).gaps, [
      'ROUND-NAMED file: apps/api/src/channels.round3.test.ts',
    ]);

    const stale = makeRepo({
      'apps/api/src/channels.service.test.ts': UT,
      ...allowlisted(['apps/api/src/channels.round9.test.ts']),
    });
    assert.deepEqual(checkStructure(stale).gaps, [
      'STALE allowlist entry (file is gone): apps/api/src/channels.round9.test.ts',
    ]);

    const renamed = makeRepo({
      'apps/api/src/channels.service.test.ts': UT,
      ...allowlisted(['apps/api/src/channels.service.test.ts']),
    });
    assert.deepEqual(checkStructure(renamed).gaps, [
      'STALE allowlist entry (not round-named or over-budget any more): apps/api/src/channels.service.test.ts',
    ]);
  });

  it('rejects a malformed allowlist instead of silently allowing files', () => {
    const root = makeRepo({
      'apps/api/src/channels.round3.test.ts': UT,
      'scripts/test-structure.allow.json': '{ not json',
    });
    assert.ok(
      checkStructure(root).gaps.includes(
        'INVALID allowlist JSON: scripts/test-structure.allow.json',
      ),
    );

    const shape = makeRepo({
      'apps/api/src/channels.service.test.ts': UT,
      'scripts/test-structure.allow.json': JSON.stringify({ allow: [] }),
    });
    assert.ok(
      checkStructure(shape).gaps.includes(
        'INVALID allowlist shape: scripts/test-structure.allow.json',
      ),
    );

    const badEntry = makeRepo({
      'apps/api/src/channels.service.test.ts': UT,
      'scripts/test-structure.allow.json': JSON.stringify({ files: [7] }),
    });
    assert.ok(
      checkStructure(badEntry).gaps.includes(
        'INVALID allowlist entry: 7 in scripts/test-structure.allow.json',
      ),
    );
  });

  it('returns a missing allowlist as no allowlist, so round-named files still fail', () => {
    const root = makeRepo({ 'apps/api/src/channels.round3.test.ts': UT });
    assert.deepEqual(readAllowlist(root), { allowed: new Set(), gaps: [] });
  });

  it('exits 1 with every violation printed and 0 when clean', () => {
    const root = makeRepo({ 'apps/api/src/channels.test.ts': 'it.skip("x", () => {});' });
    const log = console.log;
    const lines = [];
    console.log = (line) => lines.push(line);
    try {
      assert.equal(main([], root), 1);
      assert.ok(lines[0].startsWith('test-structure: '), lines.join('\n'));
      writeFileSync(join(root, 'apps/api/src/channels.test.ts'), UT);
      assert.equal(main([], root), 0);
    } finally {
      console.log = log;
    }
  });

  it('checks staged files only in --staged mode, and still checks the allowlist', () => {
    const root = makeRepo({
      'apps/api/src/good.test.ts': UT,
      'apps/api/src/bad.round2.test.ts': UT,
      ...allowlisted([]),
    });
    git(root, 'init', '-q');
    git(root, 'config', 'user.email', 'worker@aio.local');
    git(root, 'config', 'user.name', 'Worker');
    git(root, 'add', '-A');
    git(root, 'commit', '-q', '-m', 'base');

    const log = console.log;
    const lines = [];
    console.log = (line) => lines.push(line);
    try {
      assert.equal(main([], root), 1, 'the full check sees the round-named file');

      assert.equal(main(['--staged'], root), 0, 'nothing staged is nothing to check');

      writeFileSync(join(root, 'apps/api/src/good.test.ts'), `${UT}// touched\n`);
      git(root, 'add', 'apps/api/src/good.test.ts');
      assert.equal(main(['--staged'], root), 0);

      writeFileSync(join(root, 'apps/api/src/bad.round2.test.ts'), `${UT}// touched\n`);
      git(root, 'add', 'apps/api/src/bad.round2.test.ts');
      assert.equal(main(['--staged'], root), 1);
      assert.ok(
        lines.some((line) => line.includes('ROUND-NAMED file: apps/api/src/bad.round2.test.ts')),
        lines.join('\n'),
      );
    } finally {
      console.log = log;
    }
  });

  it('rejects forbidden infra imports and skipIf in UT files, while allowing pg in IT files', () => {
    const utPg = `import pg from 'pg';\n${UT}`;
    assert.deepEqual(checkFile('apps/api/src/a.test.ts', utPg), [
      "FORBIDDEN infra import in UT file: apps/api/src/a.test.ts imports 'pg' (move to *.pg.test.ts)",
    ]);
    assert.deepEqual(checkFile('apps/api/src/a.pg.test.ts', utPg), []);

    const utOthers = `
      import postgres from 'postgres';
      import Redis from 'ioredis';
      import { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres';
      ${UT}
    `;
    assert.deepEqual(checkFile('packages/domain-agent/src/graph.test.ts', utOthers), [
      "FORBIDDEN infra import in UT file: packages/domain-agent/src/graph.test.ts imports 'postgres' (move to *.pg.test.ts)",
      "FORBIDDEN infra import in UT file: packages/domain-agent/src/graph.test.ts imports 'ioredis' (move to *.pg.test.ts)",
      "FORBIDDEN infra import in UT file: packages/domain-agent/src/graph.test.ts imports '@langchain/langgraph-checkpoint-postgres' (move to *.pg.test.ts)",
    ]);

    const utSkipIf = `import { describe, expect, it } from 'vitest';
      describe.skipIf(!pgReachable)('suite', () => {
        it('[A.S1] ok', () => { expect(1).toBe(1); });
      });
    `;
    assert.deepEqual(checkFile('packages/domain-agent/src/graph.test.ts', utSkipIf), [
      "FORBIDDEN skipIf in UT file: packages/domain-agent/src/graph.test.ts: describe.skipIf('')",
    ]);
  });

  it('enforces per-target budgets for UT, IT, and UI and rejects orphan <topic>-<target> / <target>.<topic> files', () => {
    const overBudget = makeRepo({
      'apps/web/src/features/channel-detail/ChannelDetailPage.tsx': 'export {};',
      'apps/web/src/features/channel-detail/ChannelDetailPage.test.tsx': UT,
      'apps/web/src/features/channel-detail/ChannelDetailPage.load-states.test.tsx': UT,
      'apps/web/src/features/channel-detail/ChannelDetailPage.scenarios.test.tsx': UT,
      'apps/web/src/features/channel-detail/ChannelDetailPage.extra.scenarios.test.tsx': UT,
      'apps/web/src/features/channel-detail/ChannelDetailPage.stories.tsx': UT,
      'apps/web/src/features/channel-detail/ChannelDetailPage.extra.stories.tsx': UT,
      'apps/web/src/features/channel-detail/channels-navigation.test.tsx': UT,
      'apps/api/src/infrastructure/db/drizzle-channel.repository.ts': 'export {};',
      'apps/api/src/infrastructure/db/drizzle-channel.repository.pg.test.ts': UT,
      'apps/api/src/infrastructure/db/drizzle-channel.repository.extra.pg.test.ts': UT,
      'apps/api/src/infrastructure/db/drizzle-channel.repository.concurrency.pg.test.ts': UT,
      'apps/api/src/infrastructure/db/drizzle-channel.repository.more.concurrency.pg.test.ts': UT,
    });

    const { gaps } = checkStructure(overBudget);
    assert.ok(
      gaps.some(
        (g) =>
          g.includes('ORPHAN test file') && g.includes('ChannelDetailPage.load-states.test.tsx'),
      ),
      gaps.join('\n'),
    );
    assert.ok(
      gaps.some(
        (g) => g.includes('ORPHAN test file') && g.includes('channels-navigation.test.tsx'),
      ),
      gaps.join('\n'),
    );
    assert.ok(
      gaps.some(
        (g) => g.includes('OVER-BUDGET UT target') && g.includes('ChannelDetailPage (.test)'),
      ),
      gaps.join('\n'),
    );
    assert.ok(
      gaps.some(
        (g) =>
          g.includes('OVER-BUDGET UT target') && g.includes('ChannelDetailPage (.scenarios.test)'),
      ),
      gaps.join('\n'),
    );
    assert.ok(
      gaps.some(
        (g) => g.includes('OVER-BUDGET UI target') && g.includes('ChannelDetailPage (.stories)'),
      ),
      gaps.join('\n'),
    );
    assert.ok(
      gaps.some(
        (g) => g.includes('OVER-BUDGET IT target') && g.includes('drizzle-channel (.pg.test)'),
      ),
      gaps.join('\n'),
    );
    assert.ok(
      gaps.some(
        (g) =>
          g.includes('OVER-BUDGET IT target') &&
          g.includes('drizzle-channel (.concurrency.pg.test)'),
      ),
      gaps.join('\n'),
    );
  });

  it('allows feature-folder .scenarios.test and src/test/ support module ITs within budget', () => {
    const clean = makeRepo({
      'apps/api/src/application/channels.service.ts': 'export {};',
      'apps/api/src/application/channels.service.test.ts': UT,
      'apps/api/src/application/channels.scenarios.test.ts': UT,
      'apps/api/src/test/pg-test-db.ts': 'export {};',
      'apps/api/src/infrastructure/db/drizzle-channel.repository.ts': 'export {};',
      'apps/api/src/infrastructure/db/drizzle-channel.repository.pg.test.ts': UT,
      'apps/api/src/infrastructure/db/drizzle-channel.repository.concurrency.pg.test.ts': UT,
      'apps/api/src/infrastructure/db/pg-test-db.pg.test.ts': UT,
    });
    assert.deepEqual(checkStructure(clean).gaps, []);
  });
});
