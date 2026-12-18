/* global console */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import {
  checkStage,
  checkUiChecklist,
  checkUiIds,
  collectLayerTests,
  collectStories,
  collectTests,
  collectWebChecklistTests,
  extractChecklistIds,
  extractTestIds,
  findForbiddenLocators,
  hasStandardV1,
  main,
  parseSpec,
  parseStateTables,
  parseStories,
  parseTestIdsModule,
  parseUiChecklist,
  parseUiIdsRegistry,
  readLayerAllowlist,
} from './spec-coverage.mjs';

const SPEC = `# Capability: Demo

### REQ-demo-001: Save a thing

- **v3 sources**: \`[REQ-x]\`

**MUST**

- M1. Saves the thing.
- M2. Returns it.

**MUST NOT**

- N1. Never loses the thing.

#### Scenario REQ-demo-001.S1: Save

- **Proves**: M1, M2
- **Given** nothing
- **When** the owner saves
- **Then** it is saved

#### Scenario REQ-demo-001.S2: Never lost

- **Proves**: N1
- **Given** a thing
- **When** saved twice
- **Then** it is still there
`;

const DESIGN = `# Design

## Definitions

- **Thing**: a thing.

## State × action tables

### Thing

| State | save | delete |
| --- | --- | --- |
| absent | \`active\` REQ-demo-001.S1 | n/a |
| active | \`active\` REQ-demo-001.S2 | n/a (no delete) |

## Concurrency

Owner wins.

## Cross-cutting v3 requirements

- [REQ-no-lost-work]: REQ-demo-001
`;

const TESTS = `
import { it } from 'vitest';
it('[REQ-demo-001.S1] saves', () => {});
it("[REQ-demo-001.S2] never loses", () => {});
`;

const STORIES = `
import preview from '../../../.storybook/preview';
const meta = preview.meta({ title: 'Features/Thing' });

export const Plain = meta.story({});

export const Named = meta.story({
  name: '[REQ-demo-001.S2] a named story with a tag',
  tags: ['no-visual'],
  play: async () => {},
});
`;

const LAYERED_SPEC = `# Capability: Demo

### REQ-demo-001: Save a thing

**MUST**

- M1. Saves the thing.

**MUST NOT**

- N1. Never loses the thing.

#### Scenario REQ-demo-001.S1: Save everywhere

- **Proves**: M1
- **Layers**: ut, api-e2e
- **Given** nothing
- **When** the owner saves
- **Then** it is saved

#### Scenario REQ-demo-001.S2: Never lost

- **Proves**: N1
- **Given** a thing
- **When** saved twice
- **Then** it is still there
`;

let roots = [];

function makeRepo(files) {
  const root = mkdtempSync(join(tmpdir(), 'spec-coverage-'));
  roots.push(root);
  for (const [path, content] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return root;
}

function baseFiles(overrides = {}) {
  return {
    'specs/changes/demo/proposal.md': 'Standard: v1\n\n# Change: Demo\n',
    'specs/changes/demo/design.md': DESIGN,
    'specs/changes/demo/specs/demo/spec.md': SPEC,
    'apps/api/src/demo.test.ts': TESTS,
    ...overrides,
  };
}

afterEach(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  roots = [];
});

describe('hasStandardV1', () => {
  it('accepts a Standard: v1 line at the top and rejects it further down or absent', () => {
    assert.equal(hasStandardV1('Standard: v1\n# x'), true);
    assert.equal(hasStandardV1('# Change\n\n- **Standard**: v1\n'), true);
    assert.equal(hasStandardV1('# Change\n'), false);
    assert.equal(hasStandardV1(`${'line\n'.repeat(20)}Standard: v1\n`), false);
  });
});

describe('parseSpec', () => {
  it('reads REQ ids, M/N items and scenarios with their Proves lists', () => {
    const [req] = parseSpec(SPEC);
    assert.equal(req.id, 'REQ-demo-001');
    assert.deepEqual(req.items, ['M1', 'M2', 'N1']);
    assert.deepEqual(
      req.scenarios.map((s) => [s.id, s.proves]),
      [
        ['REQ-demo-001.S1', ['M1', 'M2']],
        ['REQ-demo-001.S2', ['N1']],
      ],
    );
    assert.equal(req.scenarios[0].hasThen, true);
  });

  it('reads a Layers line, leaves it null when absent, and accepts backticks', () => {
    const [req] = parseSpec(LAYERED_SPEC);
    assert.deepEqual(
      req.scenarios.map((s) => [s.id, s.layers]),
      [
        ['REQ-demo-001.S1', ['ut', 'api-e2e']],
        ['REQ-demo-001.S2', null],
      ],
    );
  });
});

describe('parseStateTables', () => {
  it('parses tables under the state x action heading only', () => {
    const tables = parseStateTables(DESIGN);
    assert.equal(tables.length, 1);
    assert.equal(tables[0].title, 'Thing');
    assert.deepEqual(tables[0].header, ['State', 'save', 'delete']);
    assert.equal(tables[0].rows.length, 2);
  });
});

describe('extractTestIds', () => {
  it('takes every leading bracketed id and ignores skipped or todo tests', () => {
    const ids = extractTestIds(`
      it('[A.S1][A.S2] both', () => {});
      test(\`[B.S1] template\`, () => {});
      it.skip('[C.S1] skipped', () => {});
      it.todo('[D.S1] todo');
      it('no id [E.S1]', () => {});
    `);
    assert.deepEqual([...ids].sort(), ['A.S1', 'A.S2', 'B.S1']);
  });
});

describe('checkStage', () => {
  it('passes a complete stage and counts its state cells', () => {
    const root = makeRepo(baseFiles());
    const result = checkStage(root, 'demo');
    assert.equal(result.applies, true);
    assert.deepEqual(result.gaps, []);
    assert.equal(result.stats.cells, 4);
    assert.equal(result.stats.scenarios, 2);
    assert.equal(result.stats.layerChecks, 0);
  });

  it('skips stages without the Standard: v1 line', () => {
    const root = makeRepo(baseFiles({ 'specs/changes/demo/proposal.md': '# Old style\n' }));
    assert.equal(checkStage(root, 'demo').applies, false);
  });

  it('reports a scenario without a test', () => {
    const root = makeRepo(
      baseFiles({ 'apps/api/src/demo.test.ts': "it('[REQ-demo-001.S1] only one', () => {});" }),
    );
    assert.deepEqual(checkStage(root, 'demo').gaps, ['MISSING test: REQ-demo-001.S2']);
  });

  it('reports an M/N item no scenario proves, and a REQ without MUST NOT', () => {
    const spec = SPEC.replace('- **Proves**: N1', '- **Proves**: M1').replace(
      '- N1. Never loses the thing.',
      '',
    );
    const root = makeRepo(baseFiles({ 'specs/changes/demo/specs/demo/spec.md': spec }));
    const { gaps } = checkStage(root, 'demo');
    assert.ok(gaps.includes('MISSING MUST NOT items: REQ-demo-001'), gaps.join('\n'));

    const spec2 = SPEC.replace('- **Proves**: N1', '- **Proves**: M1');
    const root2 = makeRepo(baseFiles({ 'specs/changes/demo/specs/demo/spec.md': spec2 }));
    assert.ok(checkStage(root2, 'demo').gaps.includes('UNPROVED item: REQ-demo-001.N1'));
  });

  it('reports empty cells, cells without a scenario and cells naming unknown scenarios', () => {
    const design = DESIGN.replace('| n/a |\n| active', '|  |\n| active')
      .replace('`active` REQ-demo-001.S2', '`active`')
      .replace('n/a (no delete)', 'REQ-demo-001.S9');
    const root = makeRepo(baseFiles({ 'specs/changes/demo/design.md': design }));
    const { gaps } = checkStage(root, 'demo');
    assert.deepEqual(gaps.sort(), [
      'CELL names unknown scenario REQ-demo-001.S9: Thing [active × delete]',
      'CELL without scenario: Thing [active × save]',
      'EMPTY cell: Thing [absent × delete]',
    ]);
  });

  it('reports missing design sections and tests naming unknown scenarios', () => {
    const design = DESIGN.replace('## Concurrency', '## Notes');
    const root = makeRepo(
      baseFiles({
        'specs/changes/demo/design.md': design,
        'apps/web/src/x.test.tsx': "it('[REQ-demo-001.S7] stale', () => {});",
      }),
    );
    const { gaps } = checkStage(root, 'demo');
    assert.ok(gaps.includes('MISSING design concurrency section: demo'), gaps.join('\n'));
    assert.ok(gaps.some((g) => g.startsWith('UNKNOWN scenario in tests: REQ-demo-001.S7')));
  });

  it('reports a scenario that proves an item its REQ does not have', () => {
    const spec = SPEC.replace('- **Proves**: N1', '- **Proves**: N1, N4');
    const root = makeRepo(baseFiles({ 'specs/changes/demo/specs/demo/spec.md': spec }));
    assert.ok(checkStage(root, 'demo').gaps.includes('UNKNOWN item: REQ-demo-001.S2 proves N4'));
  });
});

describe('collectTests and main', () => {
  it('ignores node_modules and returns exit code 1 on any gap, 0 when clean', () => {
    const root = makeRepo(
      baseFiles({
        'apps/node_modules/pkg/x.test.ts': "it('[REQ-demo-001.S9] ignored', () => {});",
      }),
    );
    assert.equal(collectTests(root).has('REQ-demo-001.S9'), false);
    const log = console.log;
    console.log = () => {};
    try {
      assert.equal(main([], root), 0);
      writeFileSync(join(root, 'apps/api/src/demo.test.ts'), '');
      assert.equal(main(['demo'], root), 1);
    } finally {
      console.log = log;
    }
  });

  it('skips stages without Standard: v1 and still reports a stage that applies', () => {
    const root = makeRepo({
      ...baseFiles(),
      'specs/changes/old/proposal.md': '# Old style\n',
    });
    const log = console.log;
    const lines = [];
    console.log = (line) => lines.push(line);
    try {
      assert.equal(main([], root), 0);
      assert.deepEqual(lines.sort(), [
        'spec-coverage: demo: ok (1 REQs, 3 M/N items, 2 scenarios, 4 state cells, 0 layer checks, 0 allowlisted)',
        "spec-coverage: old: skipped (no 'Standard: v1' in proposal.md)",
      ]);
    } finally {
      console.log = log;
    }
  });
});

describe('parseStories and collectStories', () => {
  it('reads the component title, each story name and its tags', () => {
    const parsed = parseStories(STORIES);
    assert.equal(parsed.title, 'Features/Thing');
    assert.deepEqual(
      parsed.stories.map((story) => [story.exportName, story.name, story.tags]),
      [
        ['Plain', null, []],
        ['Named', '[REQ-demo-001.S2] a named story with a tag', ['no-visual']],
      ],
    );
  });

  it('treats a scenario id in a story name or the title as UI coverage, and only non-no-visual stories as visual coverage', () => {
    const root = makeRepo({
      'apps/web/src/a.stories.tsx': STORIES,
    });
    const { ui, visual } = collectStories(root);
    assert.deepEqual([...ui.keys()].sort(), ['REQ-demo-001.S2']);
    assert.deepEqual([...visual.keys()], []);
    assert.equal(ui.get('REQ-demo-001.S2').length, 1);
  });

  it('does not let tags from one story leak into the next', () => {
    const root = makeRepo({
      'apps/web/src/a.stories.tsx': `
        const meta = preview.meta({ title: 'Features/Thing' });
        export const First = meta.story({ name: '[REQ-demo-001.S1] first', tags: ['no-visual'] });
        export const Second = meta.story({ name: '[REQ-demo-001.S2] second' });
      `,
    });
    const { visual } = collectStories(root);
    assert.deepEqual([...visual.keys()], ['REQ-demo-001.S2']);
  });

  it('reads a story whose play has quotes or braces inside comments and template literals', () => {
    const parsed = parseStories(`
      const meta = preview.meta({ title: 'Features/Thing' });
      export const Commented = meta.story({
        name: '[REQ-demo-001.S1] commented',
        play: async () => {
          // it's the fallback's metrics that move the opener }
          /* a block comment with an apostrophe: don't, and a brace { */
          const label = \`count: \${{ a: 1 }.a} isn't '}' \`;
          void label;
        },
      });
      export const After = meta.story({ name: '[REQ-demo-001.S2] after', tags: ['no-visual'] });
    `);
    assert.deepEqual(
      parsed.stories.map((story) => [story.exportName, story.name, story.tags]),
      [
        ['Commented', '[REQ-demo-001.S1] commented', []],
        ['After', '[REQ-demo-001.S2] after', ['no-visual']],
      ],
    );
  });
});

describe('collectLayerTests', () => {
  it('maps a scenario-titled test to its layer by suffix and documented location only', () => {
    const root = makeRepo({
      'apps/api/src/demo.test.ts': "it('[REQ-demo-001.S1] ut', () => { expect(1).toBe(1); });",
      'apps/api/src/demo.pg.test.ts': "it('[REQ-demo-001.S1] it', () => { expect(1).toBe(1); });",
      'apps/api/test/demo.e2e-spec.ts':
        "it('[REQ-demo-001.S1] api', () => { expect(1).toBe(1); });",
      'apps/web/e2e/demo.spec.ts': "test('[REQ-demo-001.S1] web', async () => {});",
      'apps/web/src/misplaced.spec.ts': "test('[REQ-demo-001.S1] wrong place', async () => {});",
      'apps/web/src/a.stories.tsx': `
        const meta = preview.meta({ title: 'Features/Thing' });
        export const A = meta.story({ name: '[REQ-demo-001.S1] story' });
      `,
    });
    const byLayer = collectLayerTests(root);
    const expected = {
      ut: 'apps/api/src/demo.test.ts',
      it: 'apps/api/src/demo.pg.test.ts',
      'api-e2e': 'apps/api/test/demo.e2e-spec.ts',
      'web-e2e': 'apps/web/e2e/demo.spec.ts',
      ui: 'apps/web/src/a.stories.tsx',
      visual: 'apps/web/src/a.stories.tsx',
    };
    for (const layer of Object.keys(expected)) {
      assert.deepEqual(byLayer.get(layer).get('REQ-demo-001.S1'), [expected[layer]], layer);
    }
  });
});

describe('layer coverage', () => {
  it('fails when a declared layer has no scenario-titled test in its location', () => {
    const root = makeRepo(
      baseFiles({
        'specs/changes/demo/specs/demo/spec.md': LAYERED_SPEC,
        'apps/api/src/demo.test.ts':
          "it('[REQ-demo-001.S1] ut', () => { expect(1).toBe(1); });\nit('[REQ-demo-001.S2] two', () => { expect(1).toBe(1); });",
        'apps/api/test/demo.e2e-spec.ts':
          "it('[REQ-demo-001.S2] other', () => { expect(1).toBe(1); });",
      }),
    );
    const { gaps, stats } = checkStage(root, 'demo');
    assert.deepEqual(gaps, ['MISSING api-e2e test: REQ-demo-001.S1']);
    assert.equal(stats.layerChecks, 2);
  });

  it('accepts a scenario whose Layers line is absent (today-s behaviour)', () => {
    const root = makeRepo(
      baseFiles({
        'apps/api/src/demo.test.ts':
          "it('[REQ-demo-001.S1] one', () => { expect(1).toBe(1); });\nit('[REQ-demo-001.S2] two', () => { expect(1).toBe(1); });",
      }),
    );
    const { gaps, stats } = checkStage(root, 'demo');
    assert.deepEqual(gaps, []);
    assert.equal(stats.layerChecks, 0);
  });

  it('reports an unknown layer name and a Layers line with no known layer', () => {
    const spec = LAYERED_SPEC.replace('**Layers**: ut, api-e2e', '**Layers**: ut, e2e');
    const root = makeRepo(
      baseFiles({
        'specs/changes/demo/specs/demo/spec.md': spec,
        'apps/api/src/demo.test.ts':
          "it('[REQ-demo-001.S1] ut', () => { expect(1).toBe(1); });\nit('[REQ-demo-001.S2] two', () => { expect(1).toBe(1); });",
      }),
    );
    assert.deepEqual(checkStage(root, 'demo').gaps, [
      'UNKNOWN layer: REQ-demo-001.S1 declares "e2e"',
    ]);
  });

  it('reports a Layers line with no known layer at all', () => {
    const spec = LAYERED_SPEC.replace('**Layers**: ut, api-e2e', '**Layers**: e2e');
    const root = makeRepo(
      baseFiles({
        'specs/changes/demo/specs/demo/spec.md': spec,
        'apps/api/src/demo.test.ts':
          "it('[REQ-demo-001.S1] ut', () => { expect(1).toBe(1); });\nit('[REQ-demo-001.S2] two', () => { expect(1).toBe(1); });",
      }),
    );
    assert.deepEqual(checkStage(root, 'demo').gaps, [
      'UNKNOWN layer: REQ-demo-001.S1 declares "e2e"',
      'MISSING layers: REQ-demo-001.S1',
    ]);
  });

  it('allows an unproved pair from the allowlist and rejects a stale one', () => {
    const files = {
      'specs/changes/demo/specs/demo/spec.md': LAYERED_SPEC,
      'apps/api/src/demo.test.ts':
        "it('[REQ-demo-001.S1] ut', () => { expect(1).toBe(1); });\nit('[REQ-demo-001.S2] two', () => { expect(1).toBe(1); });",
    };
    const allowed = makeRepo(
      baseFiles({
        ...files,
        'scripts/spec-coverage.allow.json': JSON.stringify({
          pairs: ['REQ-demo-001.S1:api-e2e', 'REQ-demo-001.S2:ut'],
        }),
      }),
    );
    assert.deepEqual(checkStage(allowed, 'demo').gaps, [
      'STALE allowlist entry (layer not declared): REQ-demo-001.S2:ut',
    ]);

    const stale = makeRepo(
      baseFiles({
        ...files,
        'apps/api/test/demo.e2e-spec.ts':
          "it('[REQ-demo-001.S1] api', () => { expect(1).toBe(1); });",
        'scripts/spec-coverage.allow.json': JSON.stringify({ pairs: ['REQ-demo-001.S1:api-e2e'] }),
      }),
    );
    assert.deepEqual(checkStage(stale, 'demo').gaps, [
      'STALE allowlist entry (now proved): REQ-demo-001.S1:api-e2e',
    ]);

    const gone = makeRepo(
      baseFiles({
        ...files,
        'scripts/spec-coverage.allow.json': JSON.stringify({ pairs: ['REQ-demo-001.S9:ut'] }),
      }),
    );
    assert.ok(
      checkStage(gone, 'demo').gaps.includes(
        'STALE allowlist entry (no such scenario): REQ-demo-001.S9:ut',
      ),
    );
  });

  it('rejects a malformed layer allowlist instead of silently allowing pairs', () => {
    const files = {
      'specs/changes/demo/specs/demo/spec.md': LAYERED_SPEC,
      'apps/api/src/demo.test.ts':
        "it('[REQ-demo-001.S1] ut', () => { expect(1).toBe(1); });\nit('[REQ-demo-001.S2] two', () => { expect(1).toBe(1); });",
    };
    const broken = makeRepo(baseFiles({ ...files, 'scripts/spec-coverage.allow.json': '{ nope' }));
    assert.ok(
      checkStage(broken, 'demo').gaps.includes(
        'INVALID allowlist JSON: scripts/spec-coverage.allow.json',
      ),
    );

    const shape = makeRepo(baseFiles({ ...files, 'scripts/spec-coverage.allow.json': '{}' }));
    assert.ok(
      checkStage(shape, 'demo').gaps.includes(
        'INVALID allowlist shape: scripts/spec-coverage.allow.json',
      ),
    );

    const entry = makeRepo(
      baseFiles({
        ...files,
        'scripts/spec-coverage.allow.json': JSON.stringify({ pairs: ['REQ-demo-001.S1:nt'] }),
      }),
    );
    assert.ok(
      checkStage(entry, 'demo').gaps.includes(
        'INVALID allowlist entry: "REQ-demo-001.S1:nt" in scripts/spec-coverage.allow.json',
      ),
    );
  });

  it('reads an absent allowlist as empty and a valid one as a pair set', () => {
    const root = makeRepo({ 'a.txt': 'x' });
    assert.deepEqual(readLayerAllowlist(root), { pairs: new Set(), gaps: [] });

    const allowed = makeRepo({
      'scripts/spec-coverage.allow.json': JSON.stringify({ pairs: ['REQ-demo-001.S1:web-e2e'] }),
    });
    assert.deepEqual(readLayerAllowlist(allowed), {
      pairs: new Set(['REQ-demo-001.S1:web-e2e']),
      gaps: [],
    });
  });

  it('accepts allowlist entries of every stage instead of calling the other stages stale', () => {
    const spec = (req, wording) => `# Capability: Demo

### ${req}: ${wording}

**MUST**

- M1. Works.

**MUST NOT**

- N1. Never breaks.

#### Scenario ${req}.S1: Works

- **Proves**: M1
- **Layers**: api-e2e
- **Given** nothing
- **When** the owner saves
- **Then** it is saved

#### Scenario ${req}.S2: Never breaks

- **Proves**: N1
- **Given** a thing
- **When** saved twice
- **Then** it is still there
`;
    const design = (req) => `# Design

## Definitions

- **Thing**: a thing.

## State × action tables

### Thing

| State | save |
| --- | --- |
| absent | \`active\` ${req}.S1 |
| active | \`active\` ${req}.S2 |

## Concurrency

Owner wins.

## Cross-cutting v3 requirements
`;
    const tests = (req) => `it('[${req}.S1] works', () => { expect(1).toBe(1); });
it('[${req}.S2] never breaks', () => { expect(1).toBe(1); });`;
    const root = makeRepo({
      'specs/changes/demo/proposal.md': 'Standard: v1\n\n# Change: Demo\n',
      'specs/changes/demo/design.md': design('REQ-demo-001'),
      'specs/changes/demo/specs/demo/spec.md': spec('REQ-demo-001', 'Save a thing'),
      'specs/changes/series/proposal.md': 'Standard: v1\n\n# Change: Series\n',
      'specs/changes/series/design.md': design('REQ-demo-002'),
      'specs/changes/series/specs/series/spec.md': spec('REQ-demo-002', 'Group things'),
      'apps/api/src/demo.test.ts': `${tests('REQ-demo-001')}\n${tests('REQ-demo-002')}`,
      'scripts/spec-coverage.allow.json': JSON.stringify({
        pairs: ['REQ-demo-001.S1:api-e2e', 'REQ-demo-002.S1:api-e2e'],
      }),
    });
    assert.deepEqual(checkStage(root, 'demo').gaps, []);
    assert.deepEqual(checkStage(root, 'series').gaps, []);

    const log = console.log;
    const lines = [];
    console.log = (line) => lines.push(line);
    try {
      assert.equal(main([], root), 0);
      assert.deepEqual(lines.sort(), [
        'spec-coverage: demo: ok (1 REQs, 2 M/N items, 2 scenarios, 2 state cells, 1 layer checks, 2 allowlisted)',
        'spec-coverage: series: ok (1 REQs, 2 M/N items, 2 scenarios, 2 state cells, 1 layer checks, 2 allowlisted)',
      ]);
    } finally {
      console.log = log;
    }
  });

  it('still reports an allowlist entry no stage knows and one a stage now proves', () => {
    const allowed = makeRepo(
      baseFiles({
        'specs/changes/series/proposal.md': '# Old style\n',
        'scripts/spec-coverage.allow.json': JSON.stringify({ pairs: ['REQ-demo-002.S1:api-e2e'] }),
      }),
    );
    assert.deepEqual(checkStage(allowed, 'demo').gaps, [
      'STALE allowlist entry (no such scenario): REQ-demo-002.S1:api-e2e',
    ]);

    const proved = makeRepo(
      baseFiles({
        'specs/changes/demo/specs/demo/spec.md': LAYERED_SPEC,
        'apps/api/src/demo.test.ts':
          "it('[REQ-demo-001.S1] ut', () => { expect(1).toBe(1); });\nit('[REQ-demo-001.S2] two', () => { expect(1).toBe(1); });",
        'apps/api/test/demo.e2e-spec.ts':
          "it('[REQ-demo-001.S1] api', () => { expect(1).toBe(1); });",
        'scripts/spec-coverage.allow.json': JSON.stringify({
          pairs: ['REQ-demo-001.S1:api-e2e'],
        }),
      }),
    );
    assert.deepEqual(checkStage(proved, 'demo').gaps, [
      'STALE allowlist entry (now proved): REQ-demo-001.S1:api-e2e',
    ]);
  });

  it('treats a story tagged no-visual as UI-only coverage', () => {
    const root = makeRepo(
      baseFiles({
        'specs/changes/demo/specs/demo/spec.md': LAYERED_SPEC.replace(
          '**Layers**: ut, api-e2e',
          '**Layers**: ui, visual',
        ),
        'apps/api/src/demo.test.ts':
          "it('[REQ-demo-001.S1] ut', () => { expect(1).toBe(1); });\nit('[REQ-demo-001.S2] two', () => { expect(1).toBe(1); });",
        'apps/web/src/a.stories.tsx': `
          const meta = preview.meta({ title: 'Features/Thing' });
          export const A = meta.story({ name: '[REQ-demo-001.S1] interaction only', tags: ['no-visual'] });
        `,
        'scripts/spec-coverage.allow.json': JSON.stringify({ pairs: ['REQ-demo-001.S1:visual'] }),
      }),
    );
    assert.deepEqual(checkStage(root, 'demo').gaps, []);
  });
});

describe('ui-ids and class-locator checks', () => {
  const REGISTRY = `# Channel UI Element Identity Registry

| Key | Form | Value | Element & Route | Scenarios |
| --- | --- | --- | --- | --- |
| \`channelCard\` | \`testid\` | \`channel-card\` | Card | REQ-1 |
| \`createButton\` | \`role+name\` | \`button\` / \`"Create"\` | Button | REQ-1 |
`;

  const TEST_IDS = `
export const TID = {
  channelCard: 'channel-card',
} as const;

export const UI = {
  createButton: { role: 'button', name: 'Create' },
} as const;
`;

  it('parses ui-ids.md keys and test-ids.ts keys', () => {
    assert.deepEqual([...parseUiIdsRegistry(REGISTRY)], ['channelCard', 'createButton']);
    assert.deepEqual([...parseTestIdsModule(TEST_IDS)], ['channelCard', 'createButton']);
  });

  it('detects forbidden CSS class, #id, nth-child, and tag-structure locators', () => {
    assert.deepEqual(
      findForbiddenLocators(`
        page.locator('.card');
        el.querySelector('.toast--error');
        expect(badge).toHaveClass('status-badge--failed');
        page.locator('#main');
        page.locator('div:nth-child(2)');
        page.locator('h2');
      `),
      [
        ".locator('.card'",
        ".querySelector('.toast--error'",
        '.toHaveClass(',
        ".locator('#main'",
        'nth-child',
        ".locator('h2')",
      ],
    );
  });

  it('passes when ui-ids.md and test-ids.ts match and all keys are used without class locators', () => {
    const root = makeRepo({
      'specs/changes/channel/ui-ids.md': REGISTRY,
      'apps/web/src/shared/ui/lib/test-ids.ts': TEST_IDS,
      'apps/web/e2e/channels.spec.ts': `
        import { TID, UI } from '../src/shared/ui/test-ids';
        page.getByTestId(TID.channelCard);
        page.getByRole(UI.createButton.role, { name: UI.createButton.name });
      `,
    });
    assert.deepEqual(checkUiIds(root, { allowlist: [] }), { applies: true, gaps: [] });
  });

  it('reports missing, extra, and unused keys plus unallowlisted class locators and stale allowlist entries', () => {
    const root = makeRepo({
      'specs/changes/channel/ui-ids.md': REGISTRY,
      'apps/web/src/shared/ui/lib/test-ids.ts': `
        export const TID = {
          extraKey: 'extra-key',
        } as const;
        export const UI = {
          createButton: { role: 'button', name: 'Create' },
        } as const;
      `,
      'apps/web/e2e/offender.spec.ts': `page.locator('.card');`,
      'apps/web/e2e/clean.spec.ts': `
        import { UI } from '../src/shared/ui/test-ids';
        page.getByRole(UI.createButton.role, { name: UI.createButton.name });
      `,
    });
    const result = checkUiIds(root, { allowlist: ['apps/web/e2e/clean.spec.ts'] });
    assert.equal(result.applies, true);
    assert.deepEqual(result.gaps, [
      'MISSING test-ids.ts key for ui-ids.md: channelCard',
      'EXTRA test-ids.ts key not in ui-ids.md: extraKey',
      'STALE class-locator allowlist entry (now clean): apps/web/e2e/clean.spec.ts',
      "FORBIDDEN CSS/structure locator in apps/web/e2e/offender.spec.ts: .locator('.card'",
      'UNUSED test-ids.ts key: extraKey',
    ]);
  });

  const SERIES_REGISTRY = `# Series UI identity registry

| Key | Form | Value / scope | Scenario |
| --- | --- | --- | --- |
| \`seriesNav\` | \`role+name\` | link \`Series\` | REQ-2 |
| \`seriesRow\` | \`testid\` | \`series-row\` | REQ-2 |
`;

  it('reads the Series registry the same way and checks the union of every registry', () => {
    const root = makeRepo({
      'specs/changes/channel/ui-ids.md': REGISTRY,
      'specs/changes/series/ui-ids.md': SERIES_REGISTRY,
      'apps/web/src/shared/ui/lib/test-ids.ts': `
        export const TID = {
          channelCard: 'channel-card',
          seriesRow: 'series-row',
        } as const;
        export const UI = {
          createButton: { role: 'button', name: 'Create' },
          seriesNav: { role: 'link', name: 'Series' },
        } as const;
      `,
      'apps/web/e2e/identities.spec.ts': `
        import { TID, UI } from '../src/shared/ui/test-ids';
        page.getByTestId(TID.channelCard);
        page.getByTestId(TID.seriesRow);
        page.getByRole(UI.createButton.role, { name: UI.createButton.name });
        page.getByRole(UI.seriesNav.role, { name: UI.seriesNav.name });
      `,
    });
    assert.deepEqual(checkUiIds(root, { allowlist: [] }), { applies: true, gaps: [] });
  });

  it('reports a Series key with no test-ids.ts entry and a Series registry key as unused when nothing reads it', () => {
    const root = makeRepo({
      'specs/changes/channel/ui-ids.md': REGISTRY,
      'specs/changes/series/ui-ids.md': SERIES_REGISTRY,
      'apps/web/src/shared/ui/lib/test-ids.ts': `
        export const TID = {
          channelCard: 'channel-card',
        } as const;
        export const UI = {
          createButton: { role: 'button', name: 'Create' },
          seriesNav: { role: 'link', name: 'Series' },
        } as const;
      `,
      'apps/web/e2e/identities.spec.ts': `
        import { TID, UI } from '../src/shared/ui/test-ids';
        page.getByTestId(TID.channelCard);
        page.getByRole(UI.createButton.role, { name: UI.createButton.name });
      `,
    });
    const result = checkUiIds(root, { allowlist: [] });
    assert.equal(result.applies, true);
    assert.deepEqual(result.gaps, [
      'MISSING test-ids.ts key for ui-ids.md: seriesRow',
      'UNUSED test-ids.ts key: seriesNav',
    ]);
  });

  const PLAYBOOK_REGISTRY = `# Playbook UI identity registry

| Key | Form | Value / scope | Scenario |
| --- | --- | --- | --- |
| \`playbookNav\` | \`role+name\` | link \`Playbook\` | REQ-3 |
| \`playbookMoveCard\` | \`testid\` | \`playbook-move-card\` | REQ-3 |
| \`movePreviewBeat\` | \`attr\` | \`[data-beat="{beatName}"]\` | REQ-3 |
`;

  it('reads the Playbook registry the same way and checks the union of Channel, Series and Playbook', () => {
    const root = makeRepo({
      'specs/changes/channel/ui-ids.md': REGISTRY,
      'specs/changes/series/ui-ids.md': SERIES_REGISTRY,
      'specs/changes/playbook/ui-ids.md': PLAYBOOK_REGISTRY,
      'apps/web/src/shared/ui/lib/test-ids.ts': `
        export const TID = {
          channelCard: 'channel-card',
          seriesRow: 'series-row',
          playbookMoveCard: 'playbook-move-card',
        } as const;
        export const UI = {
          createButton: { role: 'button', name: 'Create' },
          seriesNav: { role: 'link', name: 'Series' },
          playbookNav: { role: 'link', name: 'Playbook' },
        } as const;
      `,
      'apps/web/e2e/identities.spec.ts': `
        import { TID, UI } from '../src/shared/ui/test-ids';
        page.getByTestId(TID.channelCard);
        page.getByTestId(TID.seriesRow);
        page.getByTestId(TID.playbookMoveCard);
        page.getByRole(UI.createButton.role, { name: UI.createButton.name });
        page.getByRole(UI.seriesNav.role, { name: UI.seriesNav.name });
        page.getByRole(UI.playbookNav.role, { name: UI.playbookNav.name });
      `,
    });
    assert.deepEqual(checkUiIds(root, { allowlist: [] }), { applies: true, gaps: [] });
  });

  it('reports a Playbook registry key missing from test-ids.ts and a Playbook key nothing reads', () => {
    const root = makeRepo({
      'specs/changes/channel/ui-ids.md': REGISTRY,
      'specs/changes/playbook/ui-ids.md': PLAYBOOK_REGISTRY,
      'apps/web/src/shared/ui/lib/test-ids.ts': `
        export const TID = {
          channelCard: 'channel-card',
        } as const;
        export const UI = {
          createButton: { role: 'button', name: 'Create' },
          playbookNav: { role: 'link', name: 'Playbook' },
        } as const;
      `,
      'apps/web/e2e/identities.spec.ts': `
        import { TID, UI } from '../src/shared/ui/test-ids';
        page.getByTestId(TID.channelCard);
        page.getByRole(UI.createButton.role, { name: UI.createButton.name });
      `,
    });
    const result = checkUiIds(root, { allowlist: [] });
    assert.equal(result.applies, true);
    assert.deepEqual(result.gaps, [
      'MISSING test-ids.ts key for ui-ids.md: playbookMoveCard',
      'UNUSED test-ids.ts key: playbookNav',
    ]);
  });

  const VIDEO_REGISTRY = `# Video UI identity registry

| Key | Form | Value / scope | Scenario |
| --- | --- | --- | --- |
| \`settingsNav\` | \`role+name\` | link \`Settings\` | REQ-video-ui-001.S1 |
| \`episodeActivity\` | \`testid\` | \`episode-activity\` | REQ-video-ui-004.S1 |
`;

  it('reads the Video registry the same way and checks the union including Video', () => {
    const root = makeRepo({
      'specs/changes/channel/ui-ids.md': REGISTRY,
      'specs/changes/series/ui-ids.md': SERIES_REGISTRY,
      'specs/changes/playbook/ui-ids.md': PLAYBOOK_REGISTRY,
      'specs/changes/video/ui-ids.md': VIDEO_REGISTRY,
      'apps/web/src/shared/ui/lib/test-ids.ts': `
        export const TID = {
          channelCard: 'channel-card',
          seriesRow: 'series-row',
          playbookMoveCard: 'playbook-move-card',
          episodeActivity: 'episode-activity',
        } as const;
        export const UI = {
          createButton: { role: 'button', name: 'Create' },
          seriesNav: { role: 'link', name: 'Series' },
          playbookNav: { role: 'link', name: 'Playbook' },
          settingsNav: { role: 'link', name: 'Settings' },
        } as const;
      `,
      'apps/web/e2e/identities.spec.ts': `
        import { TID, UI } from '../src/shared/ui/test-ids';
        page.getByTestId(TID.channelCard);
        page.getByTestId(TID.seriesRow);
        page.getByTestId(TID.playbookMoveCard);
        page.getByTestId(TID.episodeActivity);
        page.getByRole(UI.createButton.role, { name: UI.createButton.name });
        page.getByRole(UI.seriesNav.role, { name: UI.seriesNav.name });
        page.getByRole(UI.playbookNav.role, { name: UI.playbookNav.name });
        page.getByRole(UI.settingsNav.role, { name: UI.settingsNav.name });
      `,
    });
    assert.deepEqual(checkUiIds(root, { allowlist: [] }), { applies: true, gaps: [] });
  });

  it('keeps working with only the Channel registry, as before the Series registry existed', () => {
    const root = makeRepo({
      'specs/changes/channel/ui-ids.md': REGISTRY,
      'apps/web/src/shared/ui/lib/test-ids.ts': TEST_IDS,
      'apps/web/e2e/channels.spec.ts': `
        import { TID, UI } from '../src/shared/ui/test-ids';
        page.getByTestId(TID.channelCard);
        page.getByRole(UI.createButton.role, { name: UI.createButton.name });
      `,
    });
    assert.deepEqual(checkUiIds(root, { allowlist: [] }), { applies: true, gaps: [] });
  });
});

describe('ui-checklist blocker coverage', () => {
  const CHECKLIST = `# UI & UX Checklist

- [ ] **A1** ⛔ Owner job fits one sentence. (\`manual: CH-A1\`)
- [ ] **A2** One h1 per page.
- [ ] **B4** ⛔ Zero horizontal scroll. (\`auto: expectReflow, expectNoClippedText\`)
- [ ] **B7** ⛔ Touch targets >= 44px. (\`auto: expectTouchTargets44\`)
- [ ] **E6** ⛔ Hover layer parity. (\`auto: expectHoverLayerPersists\`)

## Manual Charters

### \`CH-A1\` — 5-second scan
`;

  it('parses blocker items with auto/manual tags and manual charter headings', () => {
    const parsed = parseUiChecklist(CHECKLIST);
    assert.deepEqual(parsed.items, [
      { id: 'A1', mode: 'manual', target: 'CH-A1' },
      { id: 'B4', mode: 'auto', target: 'expectReflow, expectNoClippedText' },
      { id: 'B7', mode: 'auto', target: 'expectTouchTargets44' },
      { id: 'E6', mode: 'auto', target: 'expectHoverLayerPersists' },
    ]);
    assert.deepEqual([...parsed.charters], ['CH-A1']);
  });

  it('extracts [UIC-<id>] tags from active tests and ignores skipped/todo tests', () => {
    const ids = extractChecklistIds(`
      test('[REQ-demo-001.S1][UIC-B4][UIC-B7] reflow and targets', async () => {});
      it('[UIC-E6] hover persists', () => {});
      test.skip('[UIC-A6] skipped', async () => {});
      it.todo('[UIC-C4] todo');
    `);
    assert.deepEqual([...ids].sort(), ['UIC-B4', 'UIC-B7', 'UIC-E6']);
  });

  it('passes when every auto blocker has a tagged web e2e, unit, or story test and manual charters exist', () => {
    const root = makeRepo({
      'docs/ui-checklist.md': CHECKLIST,
      'apps/web/e2e/oracles.spec.ts':
        "test('[REQ-demo-001.S1][UIC-B4][UIC-B7] reflow and targets', async () => {});",
      'apps/web/src/features/demo/Demo.stories.tsx': `
        const meta = preview.meta({ title: 'Features/Demo' });
        export const Hover = meta.story({ name: '[UIC-E6] hover parity' });
      `,
    });
    const byId = collectWebChecklistTests(root);
    assert.deepEqual(byId.get('UIC-B4'), ['apps/web/e2e/oracles.spec.ts']);
    assert.deepEqual(byId.get('UIC-E6'), ['apps/web/src/features/demo/Demo.stories.tsx']);
    assert.deepEqual(checkUiChecklist(root), {
      applies: true,
      gaps: [],
      stats: { blockers: 4, auto: 3, manual: 1, covered: 3 },
    });
  });

  it('fails when an auto blocker lacks a web test, a blocker is untagged, or a manual charter is missing', () => {
    const broken = `# UI & UX Checklist

- [ ] **A1** ⛔ Owner job fits one sentence. (\`manual: CH-A1\`)
- [ ] **B4** ⛔ Zero horizontal scroll. (\`auto: expectReflow\`)
- [ ] **B7** ⛔ Touch targets >= 44px.
`;
    const root = makeRepo({
      ...baseFiles(),
      'docs/ui-checklist.md': broken,
    });
    const result = checkUiChecklist(root);
    assert.equal(result.applies, true);
    assert.deepEqual(result.gaps, [
      'MISSING manual charter CH-A1 in docs/ui-checklist.md: UIC-A1',
      'MISSING web test for auto checklist item: UIC-B4 (expectReflow)',
      'UNTAGGED checklist blocker: UIC-B7 (tag auto: <oracle> or manual: <charter>)',
    ]);

    const log = console.log;
    const lines = [];
    console.log = (line) => lines.push(line);
    try {
      assert.equal(main([], root), 1);
      assert.ok(lines.some((line) => line.includes('spec-coverage: ui-checklist: 3 gap(s)')));
    } finally {
      console.log = log;
    }
  });

  it('skips cleanly when docs/ui-checklist.md is absent', () => {
    const root = makeRepo(baseFiles());
    assert.deepEqual(checkUiChecklist(root), { applies: false, gaps: [], stats: null });
  });
});
