import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';

/**
 * The harness refuses to run without an isolation slot (docs/testing-guide.md §7).
 *
 * These tests drive the real entry points (the web e2e stack resolver and the visual runner) in a
 * child process with the slot variables removed, so what is proved is the behaviour a run actually
 * gets: it exits non-zero, prints the exports to set, and stops before it opens a port. The
 * "clears nothing" half of the queue reset is proved in `queue-reset.test.ts`; here the run must not
 * even reach a listener.
 */
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const WEB_STACK = path.join(REPO, 'apps/web/e2e/support/stack.ts');
const VISUAL_RUNNER = path.join(REPO, 'apps/web/visual/run-backstop.mjs');
const require = createRequire(path.join(REPO, 'package.json'));
const TSX_CLI = require.resolve('tsx/cli');

/**
 * The child process imports the real harness, which imports `@aio/test-support` through its package
 * `exports` (a built `dist`, like every workspace package). A clean checkout has no `dist` yet, and
 * this package's own test task does not build it, so build it once here instead of depending on the
 * order another task happened to run in.
 */
function ensurePackageBuilt(): void {
  if (existsSync(path.join(REPO, 'packages/test-support/dist/index.js'))) {
    return;
  }
  const build = spawnSync(
    process.execPath,
    [
      require.resolve('typescript/bin/tsc'),
      '-p',
      path.join(REPO, 'packages/test-support/tsconfig.build.json'),
    ],
    { cwd: REPO, encoding: 'utf8' },
  );
  if (build.status !== 0) {
    throw new Error(
      `could not build @aio/test-support for this test: ${build.stdout}${build.stderr}`,
    );
  }
}

beforeAll(() => {
  ensurePackageBuilt();
});

/** An environment with every isolation-slot variable removed, so a run cannot inherit mine. */
function withoutSlotEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of Object.keys(env)) {
    if (name.startsWith('E2E_') || name.startsWith('VISUAL_')) {
      delete env[name];
    }
  }
  return { ...env, ...extra };
}

function runNode(args: string[], env: NodeJS.ProcessEnv, cwd = REPO) {
  return spawnSync(process.execPath, args, { cwd, env, encoding: 'utf8', timeout: 60_000 });
}

/** Runs the web e2e stack resolver as its own process, exactly as the Playwright config loads it. */
function runWebStack(env: NodeJS.ProcessEnv) {
  return runNode(
    [
      '--import',
      TSX_CLI,
      '--input-type=module',
      '-e',
      `import(${JSON.stringify(WEB_STACK)}).then((m) => process.stdout.write(JSON.stringify(m.e2eSlot())), () => process.exitCode = 1)`,
    ],
    env,
  );
}

describe('web e2e harness without an isolation slot', () => {
  it('exits non-zero naming every missing variable instead of falling back to a default slot', () => {
    const result = runWebStack(withoutSlotEnv());

    expect(result.status).not.toBe(0);
    const output = `${result.stdout}${result.stderr}`;
    expect(output).toMatch(/E2E_API_PORT, E2E_WEB_PORT, E2E_REDIS_URL, E2E_DB_PREFIX are not set/);
    expect(output).toMatch(/export E2E_API_PORT=/);
    expect(output).toMatch(/export E2E_DB_PREFIX=zz_a_/);
    // The refusal is about the shell: no default slot, and no slot read from the worktree `.env`.
    expect(output).toMatch(/does not read these from \.env or fall back to a default slot/);
  });

  it('names only the variables that are actually missing', () => {
    const result = runWebStack(
      withoutSlotEnv({
        E2E_API_PORT: '4301',
        E2E_WEB_PORT: '4302',
        E2E_REDIS_URL: 'redis://127.0.0.1:16379/9',
      }),
    );

    expect(result.status).not.toBe(0);
    const output = `${result.stdout}${result.stderr}`;
    expect(output).toMatch(/E2E_DB_PREFIX is not set/);
    expect(output).toMatch(/export E2E_DB_PREFIX=zz_a_/);
    expect(output).not.toMatch(/E2E_API_PORT is not set/);
  });

  it('takes the slot the shell exports, so no run quietly lands on another worker slot', () => {
    const result = runWebStack(
      withoutSlotEnv({
        E2E_API_PORT: '4401',
        E2E_WEB_PORT: '4402',
        E2E_REDIS_URL: 'redis://127.0.0.1:16379/7',
        E2E_DB_PREFIX: 'zz_q_',
      }),
    );

    expect(result.status).toBe(0);
    const slot = JSON.parse(result.stdout) as {
      apiUrl: string;
      webUrl: string;
      redisUrl: string;
      databasePrefix: string;
    };
    expect(slot).toMatchObject({
      apiUrl: 'http://127.0.0.1:4401',
      webUrl: 'http://127.0.0.1:4402',
      redisUrl: 'redis://127.0.0.1:16379/7',
      databasePrefix: 'zz_q_',
    });
  });
});

describe('visual harness without an isolation slot', () => {
  const appDir = path.join(REPO, 'apps/web');

  it('exits non-zero naming VISUAL_PORT and VISUAL_BASE_URL before serving a port', () => {
    const result = runNode([VISUAL_RUNNER, 'test'], withoutSlotEnv(), appDir);

    expect(result.status).not.toBe(0);
    const output = `${result.stdout}${result.stderr}`;
    expect(output).toMatch(/VISUAL_PORT, VISUAL_BASE_URL are not set/);
    expect(output).toMatch(/export VISUAL_PORT=/);
    expect(output).toMatch(/export VISUAL_BASE_URL=/);
    expect(output).not.toMatch(/Serving storybook-static/);
  });

  it('refuses a base URL that does not point at the slot port', () => {
    const result = runNode(
      [VISUAL_RUNNER, 'test'],
      withoutSlotEnv({
        VISUAL_PORT: '6311',
        VISUAL_BASE_URL: 'http://127.0.0.1:6999',
      }),
      appDir,
    );

    expect(result.status).not.toBe(0);
    expect(`${result.stdout}${result.stderr}`).toMatch(
      /VISUAL_BASE_URL "http:\/\/127\.0\.0\.1:6999" does not point at VISUAL_PORT 6311/,
    );
  });
});

/**
 * A worktree `.env` may name a slot of its own (the developer's `pnpm dev` stack lives there). The
 * harness reads no slot value from it: with the slot variables gone from the shell, the run refuses
 * even though `.env` still carries values.
 */
describe('the harness never takes a slot from .env', () => {
  it('still refuses, and never echoes a slot value from the worktree .env', () => {
    const result = runWebStack(withoutSlotEnv());

    expect(result.status).not.toBe(0);
    const output = `${result.stdout}${result.stderr}`;
    expect(output).toMatch(/E2E_DB_PREFIX (?:is|are) not set|E2E_DB_PREFIX, /);
    // The refusal offers the generic example slot, never whatever this worktree's `.env` happens to
    // hold (a `.env` written for another layer must not become a run's slot).
    expect(output).not.toMatch(/zz_r6b_/);
  });
});
