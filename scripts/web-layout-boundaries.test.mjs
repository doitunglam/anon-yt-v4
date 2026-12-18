import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';

const config = resolve('.dependency-cruiser.cjs');
const executable = resolve('node_modules/.bin/depcruise');

function violations(source) {
  const root = mkdtempSync(join(tmpdir(), 'web-boundaries-'));
  try {
    const files = {
      'tsconfig.base.json': '{"compilerOptions":{"module":"esnext","moduleResolution":"bundler"}}',
      'apps/web/src/features/demo/components/Source/Source.ts': source,
      'apps/web/src/features/demo/components/Target/index.ts': "export * from './Target';",
      'apps/web/src/features/demo/components/Target/Target.ts': 'export const target = 1;',
      'apps/web/src/shared/ui/index.ts': "export * from './lib/value';",
      'apps/web/src/shared/ui/lib/value.ts': 'export const value = 1;',
    };
    for (const [path, text] of Object.entries(files)) {
      const full = join(root, path);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, text);
    }
    const output = execFileSync(executable, ['apps', '--config', config, '--output-type', 'json'], {
      cwd: root,
      encoding: 'utf8',
      stdio: 'pipe',
    });
    return JSON.parse(output).summary.violations.map((item) => item.rule.name);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('rejects direct imports into another unit while allowing its index', () => {
  assert.ok(
    violations("import { target } from '../Target/Target'; console.log(target);").includes(
      'web-unit-entrypoint',
    ),
  );
  assert.ok(
    !violations("import { target } from '../Target'; console.log(target);").includes(
      'web-unit-entrypoint',
    ),
  );
});

test('rejects feature imports of shared UI subpaths while allowing the barrel', () => {
  assert.ok(
    violations(
      "import { value } from '../../../../shared/ui/lib/value'; console.log(value);",
    ).includes('web-shared-ui-barrel'),
  );
  assert.ok(
    !violations("import { value } from '../../../../shared/ui'; console.log(value);").includes(
      'web-shared-ui-barrel',
    ),
  );
});
