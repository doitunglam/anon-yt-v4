/* global console */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

/**
 * The root gates are behaviour (docs/testing-guide.md §2): a gate that silently stops running a
 * layer, or an e2e layer that runs against a stale `packages` build, would let a broken change
 * through. These tests pin the wiring in the root `package.json` and `turbo.json`.
 */

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'));
const turbo = JSON.parse(readFileSync(join(REPO, 'turbo.json'), 'utf8'));
const scripts = pkg.scripts;

/** Splits a `&&`-chained npm script into its commands, trimmed. */
function steps(name) {
  return scripts[name].split('&&').map((step) => step.trim());
}

describe('pnpm verify', () => {
  it('runs the static checks, the script suites, both structure gates and the spec coverage', () => {
    for (const gate of [
      'pnpm -w typecheck',
      'pnpm -w lint',
      'pnpm -w test:scripts',
      'pnpm -w test:structure',
      'pnpm -w spec:coverage',
      'pnpm -w tests:lock',
      'pnpm -w test',
      'pnpm -w build',
    ]) {
      assert.ok(steps('verify').includes(gate), `verify must run ${gate}: ${scripts.verify}`);
    }
  });

  it('runs the structure check and spec coverage before the build, so a violation fails fast', () => {
    const order = steps('verify');
    assert.ok(order.indexOf('pnpm -w test:structure') < order.indexOf('pnpm -w build'));
    assert.ok(order.indexOf('pnpm -w spec:coverage') < order.indexOf('pnpm -w build'));
  });
});

describe('pnpm verify:e2e', () => {
  it('runs every e2e layer in order, once each', () => {
    assert.deepEqual(steps('verify:e2e'), [
      'pnpm test:e2e:api',
      'pnpm test:e2e:web',
      'pnpm test:storybook',
      'pnpm test:visual',
    ]);
  });

  it('builds the workspace packages in every e2e layer, so no layer reads a stale dist', () => {
    for (const name of ['test:e2e:api', 'test:e2e:web', 'test:storybook', 'test:visual']) {
      assert.equal(steps(name)[0], 'pnpm build:packages', `${name} must build packages first`);
      assert.ok(steps(name).length > 1, `${name} runs a suite after the build`);
    }
    assert.equal(
      scripts['build:packages'],
      "turbo run build --filter='./packages/*'",
      'build:packages builds every package the apps import',
    );
  });

  it('builds Storybook before the visual layer, and only then runs BackstopJS', () => {
    assert.deepEqual(steps('test:visual').slice(1), [
      'pnpm --filter @aio/web build-storybook',
      'pnpm --filter @aio/web visual:test',
    ]);
  });

  it('declares the same build-before-test rule in turbo.json for direct turbo runs', () => {
    for (const task of ['test', 'typecheck', 'test:e2e', 'test:storybook', 'visual:test']) {
      assert.deepEqual(turbo.tasks[task]?.dependsOn, ['^build'], `${task} must depend on ^build`);
    }
  });
});

describe('checked-in test tooling', () => {
  it('points every gate script at a file that exists in the repository', () => {
    for (const script of ['test:structure', 'tests:lock', 'spec:coverage']) {
      const match = /^node (scripts\/[a-z-]+\.mjs)$/.exec(scripts[script]);
      assert.ok(match, `${script} runs a checked-in node script: ${scripts[script]}`);
      assert.doesNotThrow(() => readFileSync(join(REPO, match[1]), 'utf8'), match[1]);
    }
  });
});

void console;
