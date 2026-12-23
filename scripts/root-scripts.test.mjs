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
      'pnpm -w css:colors',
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

  it('runs the structural gates before the build, so a violation fails fast', () => {
    const order = steps('verify');
    for (const gate of ['pnpm -w css:colors', 'pnpm -w test:structure', 'pnpm -w spec:coverage']) {
      assert.ok(order.indexOf(gate) < order.indexOf('pnpm -w build'), `${gate} runs before build`);
    }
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

describe('turbo strict env mode', () => {
  /** Every variable a test layer reads to reach Postgres, Redis or its isolation slot. */
  const TEST_ENV = [
    'DATABASE_URL',
    'REDIS_URL',
    'E2E_DB_PREFIX',
    'TEST_DB_PREFIX',
    'E2E_DATABASE_NAME',
    'E2E_API_PORT',
    'E2E_WEB_PORT',
    'E2E_REDIS_URL',
  ];

  /** Everything the API, worker and web read as runtime configuration. */
  const RUNTIME_ENV = [
    'API_PORT',
    'API_URL',
    'WEB_PORT',
    'VITE_API_URL',
    'OTEL_EXPORTER_OTLP_ENDPOINT',
    'OTEL_SDK_DISABLED',
    'OTEL_SERVICE_NAME',
    'LOG_LEVEL',
    'CI',
    'NODE_ENV',
  ];

  /** The variables a task can see: its own `passThroughEnv` plus the global allowlist. */
  function visibleTo(task) {
    return [...(turbo.globalPassThroughEnv ?? []), ...(turbo.tasks?.[task]?.passThroughEnv ?? [])];
  }

  it('declares a global pass-through allowlist, which is what puts turbo in strict mode', () => {
    assert.ok(
      Array.isArray(turbo.globalPassThroughEnv) && turbo.globalPassThroughEnv.length > 0,
      'globalPassThroughEnv declares the runtime variables every task may read',
    );
    for (const name of [...TEST_ENV, ...RUNTIME_ENV]) {
      assert.ok(
        turbo.globalPassThroughEnv.includes(name),
        `globalPassThroughEnv must list ${name}`,
      );
    }
  });

  it('passes the test database, Redis and slot variables through to every test task', () => {
    for (const task of ['test', 'test:e2e', 'test:storybook', 'visual:test']) {
      for (const name of TEST_ENV) {
        assert.ok(visibleTo(task).includes(name), `${task} must see ${name} in strict env mode`);
      }
    }
  });

  it('keeps runtime configuration out of the cache key, since it varies per machine and slot', () => {
    assert.equal(turbo.globalEnv, undefined, 'no variable is hashed globally');
    for (const [task, config] of Object.entries(turbo.tasks)) {
      assert.equal(config.env, undefined, `${task} hashes no runtime variable`);
    }
  });
});

describe('checked-in test tooling', () => {
  it('points every gate script at a file that exists in the repository', () => {
    for (const script of ['css:colors', 'test:structure', 'tests:lock', 'spec:coverage']) {
      const match = /^node (scripts\/[a-z-]+\.mjs)$/.exec(scripts[script]);
      assert.ok(match, `${script} runs a checked-in node script: ${scripts[script]}`);
      assert.doesNotThrow(() => readFileSync(join(REPO, match[1]), 'utf8'), match[1]);
    }
  });
});

describe('CI workflow', () => {
  const workflow = readFileSync(join(REPO, '.github/workflows/ci.yml'), 'utf8');

  /** Splits the workflow's `jobs:` section into its job blocks, keyed by job id. */
  function jobs() {
    const out = {};
    const section = workflow.slice(workflow.indexOf('\njobs:\n') + '\njobs:\n'.length);
    let current = null;
    for (const line of section.split('\n')) {
      const match = /^ {2}([a-z][a-z0-9_-]*):$/.exec(line);
      if (match) {
        current = match[1];
        out[current] = '';
      } else if (current) {
        out[current] += `${line}\n`;
      }
    }
    return out;
  }

  it('triggers on pull requests and on pushes to develop, release/** and main only', () => {
    assert.match(workflow, /^on:\n {2}pull_request:/m);
    assert.match(workflow, /^ {4}branches:\n {6}- develop\n {6}- release\/\*\*\n {6}- main\n\n/m);
  });

  it('runs all e2e layers and the deploy smoke job in parallel behind the original aggregate check', () => {
    const byId = jobs();
    assert.match(byId.verify, /^ {8}run: pnpm verify$/m);
    assert.match(byId['e2e-api-web'], /^ {8}run: pnpm test:e2e:web /m);
    assert.match(byId['e2e-storybook-visual'], /run: pnpm test:storybook && pnpm test:visual/);
    assert.ok(byId['deploy-smoke'], 'CI includes a deploy-smoke job');
    assert.match(byId['deploy-smoke'], /docker build /);
    assert.match(byId['deploy-smoke'], /docker-compose\.deploy\.yml/);
    for (const probe of ['/health', '/version.json', 'text/html', '/channels', '/ws']) {
      assert.ok(byId['deploy-smoke'].includes(probe), `deploy-smoke checks ${probe}`);
    }
    // The merge rule names this check, so the whole line is pinned.
    assert.match(byId.e2e, /^ {4}name: e2e \(API \+ Playwright \+ Storybook \+ BackstopJS\)$/m);
    assert.match(byId.e2e, /if: always\(\)/);
    assert.match(byId.e2e, /needs: \[e2e-api-web, e2e-storybook-visual, deploy-smoke\]/);
    assert.match(
      byId.e2e,
      /test "\$API_WEB_RESULT" = success && test "\$STORYBOOK_VISUAL_RESULT" = success && test "\$DEPLOY_SMOKE_RESULT" = success/,
    );
  });

  it('scrubs workflow-level env vars from every docker compose call in deploy-smoke including teardown', () => {
    const deployJob = jobs()['deploy-smoke'];
    const composeLines = deployJob
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.includes('docker compose '));
    assert.ok(composeLines.length >= 3, 'deploy-smoke runs compose up, logs, and down');
    for (const line of composeLines) {
      assert.match(
        line,
        /^env -i\b.*\bdocker compose\b/,
        `every compose call must scrub workflow env with env -i: ${line}`,
      );
      assert.match(line, /--env-file "\$SMOKE_DIR\/ci\.env"/, `uses ci.env: ${line}`);
    }
  });

  /** The shard numbers of the Playwright job's matrix. */
  function shards() {
    const match = /^ {6}fail-fast: false\n {6}matrix:\n {8}shard: \[([\d, ]+)\]$/m.exec(
      jobs()['e2e-api-web'],
    );
    assert.ok(match, 'the Playwright job is a shard matrix that lets every shard finish');
    return match[1].split(',').map(Number);
  }

  it('runs every Playwright shard of the matrix once', () => {
    const job = jobs()['e2e-api-web'];
    const total = Number(/^ {6}SHARDS: (\d+)$/m.exec(job)?.[1]);
    assert.ok(total > 1, 'the suite is split');
    assert.deepEqual(
      shards(),
      Array.from({ length: total }, (_, index) => index + 1),
      'the matrix is 1..SHARDS, so no part of the suite is left out',
    );
    assert.match(job, /^ {6}SHARD: \$\{\{ matrix\.shard \}\}$/m);
    assert.match(job, /^ {8}run: pnpm test:e2e:web --shard="\$SHARD\/\$SHARDS"( |$)/m);
  });

  it('gives every shard its own report, all linked in the pull request comment', () => {
    const job = jobs()['e2e-api-web'];
    const gate = jobs().e2e;
    assert.match(job, /prefix="[^"\n]*playwright-\$\{SHARD\}"/, 'each shard has its own R2 path');
    assert.match(job, /echo "url_\$\{SHARD\}=\$url" >> "\$GITHUB_OUTPUT"/);
    assert.match(job, /^ {10}name: playwright-report-shard-\$\{\{ matrix\.shard \}\}$/m);
    for (const shard of shards()) {
      assert.ok(
        job.includes(`report_url_${shard}: \${{ steps.publish.outputs.url_${shard} }}`),
        `shard ${shard} has its own job output`,
      );
      assert.ok(
        gate.includes(
          `PLAYWRIGHT_URL_${shard}: \${{ needs.e2e-api-web.outputs.report_url_${shard} }}`,
        ),
        `the comment step reads the report of shard ${shard}`,
      );
      assert.ok(
        gate.includes(`$(link "$PLAYWRIGHT_URL_${shard}")`),
        `the comment links the report of shard ${shard}`,
      );
    }
  });

  it('runs the API e2e layer in exactly one shard', () => {
    assert.equal(workflow.match(/pnpm test:e2e:api\b/g)?.length, 1, 'it is named once');
    const api = workflowSteps(jobs()['e2e-api-web']).find((step) =>
      /^ {8}run: pnpm test:e2e:api$/m.test(step.body),
    );
    assert.ok(api, 'a step of the shard job runs it');
    const only = /^ {8}if: matrix\.shard == (\d+)$/m.exec(api.body);
    assert.ok(only, 'the step is limited to one shard');
    assert.ok(shards().includes(Number(only[1])), 'and that shard is in the matrix');
  });

  it('starts Postgres and Redis and migrates for each test job', () => {
    for (const id of ['verify', 'e2e-api-web', 'e2e-storybook-visual']) {
      const body = jobs()[id];
      assert.match(body, /image: postgres:17/, `${id} runs Postgres 17`);
      assert.match(body, /image: redis:7/, `${id} runs Redis 7`);
      assert.match(body, /^ {8}run: pnpm db:migrate$/m, `${id} migrates the database`);
    }
  });

  it('installs Node and Chromium for both browser jobs', () => {
    for (const id of ['verify', 'e2e-api-web', 'e2e-storybook-visual']) {
      const body = jobs()[id];
      assert.match(body, /node-version-file: \.nvmrc/, `${id} takes Node from .nvmrc`);
      assert.match(body, /^ {10}cache: pnpm$/m, `${id} caches the pnpm store`);
    }
    for (const id of ['e2e-api-web', 'e2e-storybook-visual']) {
      assert.match(
        jobs()[id],
        /playwright install --with-deps chromium/,
        `${id} installs Chromium`,
      );
    }
  });

  it('cancels a superseded run of the same ref', () => {
    assert.match(
      workflow,
      /^concurrency:\n {2}group: \$\{\{ github\.workflow \}\}-\$\{\{ github\.ref \}\}/m,
    );
    assert.match(workflow, /^ {2}cancel-in-progress: true$/m);
  });

  /** Splits a job block into its steps, keyed by the `- name:` line at six spaces. */
  function workflowSteps(job) {
    return job
      .split(/^ {6}- name: /m)
      .slice(1)
      .map((part) => {
        const [name, ...lines] = part.split('\n');
        return { name: name.trim(), body: lines.join('\n') };
      });
  }

  it('uploads the reports only when a step fails, or a Playwright shard is cancelled', () => {
    const e2eSteps = [
      ...workflowSteps(jobs()['e2e-api-web']),
      ...workflowSteps(jobs()['e2e-storybook-visual']),
    ];
    const uploads = e2eSteps.filter((step) => step.name.startsWith('Upload '));
    assert.equal(uploads.length, 2, 'the e2e job uploads Playwright and BackstopJS reports');
    assert.equal(
      e2eSteps.filter((step) => /actions\/upload-artifact/.test(step.body)).length,
      2,
      'no other e2e step uploads an artifact',
    );
    for (const upload of uploads) {
      assert.match(
        upload.body,
        /actions\/upload-artifact@v7/,
        'reports go through upload-artifact',
      );
    }
    const [playwright, backstop] = uploads;
    assert.match(
      playwright.body,
      /^ {8}if: failure\(\) \|\| cancelled\(\)$/m,
      'a shard that timed out still uploads what it has',
    );
    assert.match(backstop.body, /^ {8}if: failure\(\)$/m, 'uploaded only on failure');
    assert.match(
      playwright.body,
      /^ {10}path: \|\n {12}apps\/web\/playwright-report\/$/m,
      'Playwright uploads its HTML report',
    );
    assert.match(
      backstop.body,
      /^ {10}path: \$\{\{ runner\.temp \}\}\/backstop-report\/$/m,
      'Backstop uploads the collected failure folder',
    );
    assert.doesNotMatch(
      backstop.body,
      /apps\/web\/visual\/backstop_data/,
      'the raw Backstop run directory is not uploaded',
    );
  });

  it('collects the BackstopJS failure images only after a failed step', () => {
    const collect = workflowSteps(jobs()['e2e-storybook-visual']).find((step) =>
      step.name.startsWith('Collect BackstopJS'),
    );
    assert.ok(collect, 'the e2e job collects the Backstop failure images before uploading them');
    assert.match(
      collect.body,
      /^ {8}if: failure\(\)$/m,
      'collection runs only after a failed step',
    );
    assert.match(
      collect.body,
      /^ {10}BACKSTOP_REPORT_DIR: \$\{\{ runner\.temp \}\}\/backstop-report$/m,
      'it collects into the folder the upload ships',
    );
    assert.match(
      collect.body,
      /"apps\/web\/visual\/backstop_data"/,
      'it reads the Backstop run directory',
    );
    for (const folder of ['html_report', 'bitmaps_test', 'bitmaps_reference']) {
      assert.ok(collect.body.includes(`"${folder}"`), `it collects ${folder}`);
    }
    assert.match(
      collect.body,
      /report\.tests\.filter\(\(entry\) => entry\.status === "fail" \|\| Object\.hasOwn\(entry\.pair, "engineErrorMsg"\)\)/,
      'it keeps references for failed comparisons and capture errors',
    );
  });
});

void console;
