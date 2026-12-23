/* global process */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEPLOY_SCRIPT = join(REPO, 'scripts/deploy/deploy.mjs');

/**
 * Starts a tiny local HTTP server that stands in for the web proxy's `/health` and `/version.json`
 * endpoints during deploy script unit tests.
 */
async function startHealthStub(initialState) {
  const state = { ...initialState };
  const server = createServer((req, res) => {
    if (req.url === '/health') {
      const ok = typeof state.healthy === 'function' ? state.healthy() : state.healthy;
      res.writeHead(ok ? 200 : 503, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ status: ok ? 'ok' : 'down' }));
      return;
    }
    if (req.url === '/version.json') {
      if (state.versionFile && existsSync(state.versionFile)) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(readFileSync(state.versionFile, 'utf8'));
        return;
      }
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;

  return {
    port,
    state,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(resolve);
      }),
  };
}

/**
 * Creates a fake PATH directory with executable `git`, `gh`, and `docker` shims backed by a JSON
 * fixture file so each test can assert exact command calls and side effects without real Docker or
 * GitHub access.
 */
function createFakeEnv(fixture) {
  const root = mkdtempSync(join(tmpdir(), 'aio-deploy-test-'));
  const binDir = join(root, 'bin');
  const stateDir = join(root, 'state');
  const logFile = join(root, 'calls.jsonl');
  const fixtureFile = join(root, 'fixture.json');
  const envFile = join(root, 'deploy.env');

  mkdirSync(binDir, { recursive: true });
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(fixtureFile, JSON.stringify(fixture, null, 2));
  writeFileSync(logFile, '');

  const makeShim = (name, body) => {
    const file = join(binDir, name);
    writeFileSync(file, `#!/usr/bin/env node\n${body}\n`);
    chmodSync(file, 0o755);
  };

  makeShim(
    'git',
    `
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const args = process.argv.slice(2);
const fixture = JSON.parse(readFileSync(${JSON.stringify(fixtureFile)}, 'utf8'));
appendFileSync(${JSON.stringify(logFile)}, JSON.stringify({ cmd: 'git', args }) + '\\n');
if (args[0] === 'clone') {
  const target = args[args.length - 1];
  mkdirSync(join(target, '.git'), { recursive: true });
  writeFileSync(join(target, 'docker-compose.deploy.yml'), 'services: {}\\n');
  process.exit(0);
}
const sub = args[0] === '-C' ? args[2] : args[0];
const rest = args[0] === '-C' ? args.slice(3) : args.slice(1);
if (sub === 'fetch' || sub === 'checkout') {
  process.exit(0);
}
if (sub === 'rev-list') {
  process.stdout.write((fixture.commits ?? []).join('\\n') + '\\n');
  process.exit(0);
}
if (sub === 'rev-parse') {
  const ref = rest[0] ?? '';
  const sha = ref.replace(/\\^\\{tree\\}$/, '');
  const tree = fixture.trees?.[sha];
  if (!tree) {
    process.stderr.write('unknown revision ' + ref + '\\n');
    process.exit(128);
  }
  process.stdout.write(tree + '\\n');
  process.exit(0);
}
process.exit(0);
`,
  );

  makeShim(
    'gh',
    `
import { appendFileSync, readFileSync } from 'node:fs';
const args = process.argv.slice(2);
const fixture = JSON.parse(readFileSync(${JSON.stringify(fixtureFile)}, 'utf8'));
appendFileSync(${JSON.stringify(logFile)}, JSON.stringify({ cmd: 'gh', args, token: process.env.GH_TOKEN ?? '' }) + '\\n');
process.stdout.write(JSON.stringify(fixture.runs ?? []));
`,
  );

  makeShim(
    'docker',
    `
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
const fixturePath = ${JSON.stringify(fixtureFile)};
const fixture = JSON.parse(readFileSync(fixturePath, 'utf8'));
appendFileSync(
  ${JSON.stringify(logFile)},
  JSON.stringify({
    cmd: 'docker',
    args,
    appImage: process.env.APP_IMAGE ?? null,
    versionFile: process.env.VERSION_FILE ?? null,
  }) + '\\n',
);
if (args[0] === 'image' && args[1] === 'inspect') {
  const ref = args[2];
  const exists = (fixture.images ?? []).includes(ref);
  process.exit(exists ? 0 : 1);
}
if (args[0] === 'images') {
  const labelFilterIdx = args.indexOf('--filter');
  if (labelFilterIdx !== -1) {
    const filter = args[labelFilterIdx + 1] ?? '';
    const match = /^label=dev\\.aio\\.tree=(.+)$/.exec(filter);
    const tree = match?.[1];
    const found = (fixture.images ?? []).filter((img) => img.endsWith(':' + tree));
    process.stdout.write(found.join('\\n') + (found.length ? '\\n' : ''));
    process.exit(0);
  }
  const repo = args[args.length - 1];
  const matching = (fixture.images ?? []).filter((img) => img.startsWith(repo + ':'));
  process.stdout.write(matching.join('\\n') + (matching.length ? '\\n' : ''));
  process.exit(0);
}
if (args[0] === 'tag') {
  const target = args[2];
  fixture.images = Array.from(new Set([...(fixture.images ?? []), target]));
  writeFileSync(fixturePath, JSON.stringify(fixture, null, 2));
  process.exit(0);
}
if (args[0] === 'build') {
  const tagIdx = args.indexOf('-t');
  const tag = tagIdx !== -1 ? args[tagIdx + 1] : null;
  if (tag) {
    fixture.images = Array.from(new Set([...(fixture.images ?? []), tag]));
    writeFileSync(fixturePath, JSON.stringify(fixture, null, 2));
  }
  process.exit(0);
}
if (args[0] === 'rmi') {
  const toRemove = new Set(args.slice(1));
  fixture.images = (fixture.images ?? []).filter((img) => !toRemove.has(img));
  writeFileSync(fixturePath, JSON.stringify(fixture, null, 2));
  process.exit(0);
}
if (args[0] === 'compose') {
  if (args.includes('ps')) {
    if (fixture.postgresRunning) process.stdout.write('postgres\\n');
    process.exit(0);
  }
  if (args.includes('pg_dump')) {
    process.stdout.write('-- fake pg_dump output\\n');
    process.exit(0);
  }
  if (args.includes('up')) {
    fixture.activeImage = process.env.APP_IMAGE ?? null;
    writeFileSync(fixturePath, JSON.stringify(fixture, null, 2));
    process.exit(0);
  }
}
process.exit(0);
`,
  );

  return {
    root,
    binDir,
    stateDir,
    logFile,
    fixtureFile,
    envFile,
    readCalls() {
      const raw = readFileSync(logFile, 'utf8').trim();
      return raw ? raw.split('\n').map((line) => JSON.parse(line)) : [];
    },
    readFixture() {
      return JSON.parse(readFileSync(fixtureFile, 'utf8'));
    },
    writeEnv(vars) {
      const lines = Object.entries(vars).map(([k, v]) => `${k}=${v}`);
      writeFileSync(envFile, `${lines.join('\n')}\n`);
    },
    run(envName, extraEnv = {}) {
      return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [DEPLOY_SCRIPT, envName, '--env-file', envFile], {
          env: {
            ...process.env,
            PATH: `${binDir}:${process.env.PATH ?? ''}`,
            DEPLOY_HEALTH_TIMEOUT_MS: '400',
            DEPLOY_HEALTH_INTERVAL_MS: '25',
            ...extraEnv,
          },
        });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (chunk) => {
          stdout += chunk.toString('utf8');
        });
        child.stderr.on('data', (chunk) => {
          stderr += chunk.toString('utf8');
        });
        child.on('error', reject);
        child.on('close', (status) => resolve({ status, stdout, stderr }));
      });
    },
  };
}

const cleanups = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    await fn();
  }
});

describe('scripts/deploy/deploy.mjs', () => {
  it('picks the newest commit on the branch with a passing push CI run and ignores PRs or failed runs', async () => {
    const env = createFakeEnv({
      commits: ['commit_newest_no_ci', 'commit_failed', 'commit_pr_only', 'commit_good', 'commit_old'],
      trees: {
        commit_good: 'tree_good_111',
        commit_old: 'tree_old_000',
      },
      runs: [
        { headSha: 'commit_failed', conclusion: 'failure', event: 'push', databaseId: 4 },
        { headSha: 'commit_pr_only', conclusion: 'success', event: 'pull_request', databaseId: 3 },
        { headSha: 'commit_not_on_branch', conclusion: 'success', event: 'push', databaseId: 5 },
        { headSha: 'commit_good', conclusion: 'success', event: 'push', databaseId: 2 },
        { headSha: 'commit_old', conclusion: 'success', event: 'push', databaseId: 1 },
      ],
      images: [],
      postgresRunning: false,
    });
    cleanups.push(() => rmSync(env.root, { recursive: true, force: true }));

    const server = await startHealthStub({
      healthy: true,
      versionFile: join(env.stateDir, 'version.json'),
    });
    cleanups.push(() => server.close());

    env.writeEnv({
      DEPLOY_ENV: 'dev',
      COMPOSE_PROJECT_NAME: 'aio-dev',
      DEPLOY_BRANCH: 'develop',
      DEPLOY_REPO_URL: 'https://example.invalid/repo.git',
      DEPLOY_GITHUB_REPO: 'doitunglam/anon-yt-v4',
      DEPLOY_STATE_DIR: env.stateDir,
      WEB_PUBLISH_PORT: String(server.port),
      WEB_ORIGIN: 'https://d-yts.pinekin.dev',
      POSTGRES_USER: 'aio_dev',
      POSTGRES_PASSWORD: 'secret',
      POSTGRES_DB: 'aio_dev',
      DATABASE_URL: 'postgresql://aio_dev:secret@postgres:5432/aio_dev',
      GH_TOKEN: 'test-token',
    });

    const res = await env.run('dev');
    assert.equal(res.status, 0, `expected exit 0, stderr: ${res.stderr}`);

    const version = JSON.parse(readFileSync(join(env.stateDir, 'version.json'), 'utf8'));
    assert.equal(version.env, 'dev');
    assert.equal(version.branch, 'develop');
    assert.equal(version.commit, 'commit_good');
    assert.equal(version.tree, 'tree_good_111');
    assert.match(version.deployedAt, /^\d{4}-\d{2}-\d{2}T/);

    const calls = env.readCalls();
    const ghCall = calls.find((c) => c.cmd === 'gh');
    assert.equal(ghCall?.token, 'test-token');
    assert.ok(ghCall?.args.includes('push'), 'queries only push runs, never pull requests');

    const upCall = calls.find((c) => c.cmd === 'docker' && c.args[0] === 'compose' && c.args.includes('up'));
    assert.equal(upCall?.appImage, 'aio-dev:tree_good_111');
  });

  it('skips quietly without building or restarting when the target tree is already live', async () => {
    const env = createFakeEnv({
      commits: ['commit_same'],
      trees: { commit_same: 'tree_live_222' },
      runs: [{ headSha: 'commit_same', conclusion: 'success', event: 'push', databaseId: 10 }],
      images: ['aio-dev:tree_live_222'],
      postgresRunning: true,
    });
    cleanups.push(() => rmSync(env.root, { recursive: true, force: true }));

    writeFileSync(
      join(env.stateDir, 'version.json'),
      JSON.stringify({
        env: 'dev',
        branch: 'develop',
        commit: 'commit_prev_same_tree',
        tree: 'tree_live_222',
        deployedAt: '2026-12-23T00:00:00.000Z',
      }),
    );

    env.writeEnv({
      DEPLOY_ENV: 'dev',
      COMPOSE_PROJECT_NAME: 'aio-dev',
      DEPLOY_BRANCH: 'develop',
      DEPLOY_REPO_URL: 'https://example.invalid/repo.git',
      DEPLOY_GITHUB_REPO: 'doitunglam/anon-yt-v4',
      DEPLOY_STATE_DIR: env.stateDir,
      WEB_PUBLISH_PORT: '4702',
      WEB_ORIGIN: 'https://d-yts.pinekin.dev',
      POSTGRES_USER: 'aio_dev',
      POSTGRES_PASSWORD: 'secret',
      POSTGRES_DB: 'aio_dev',
      DATABASE_URL: 'postgresql://aio_dev:secret@postgres:5432/aio_dev',
      GH_TOKEN: 'test-token',
    });

    const res = await env.run('dev');
    assert.equal(res.status, 0, `expected exit 0, stderr: ${res.stderr}`);
    assert.equal(res.stdout.trim(), '', 'quiet when nothing changed');
    assert.equal(res.stderr.trim(), '', 'no stderr when nothing changed');

    const dockerCalls = env.readCalls().filter((c) => c.cmd === 'docker');
    assert.equal(dockerCalls.length, 0, 'no docker commands run when tree is already live');
  });

  it('rolls back to the previous image and logs that the schema is not rolled back when health fails', async () => {
    const env = createFakeEnv({
      commits: ['commit_bad'],
      trees: { commit_bad: 'tree_bad_999' },
      runs: [{ headSha: 'commit_bad', conclusion: 'success', event: 'push', databaseId: 20 }],
      images: ['aio-dev:tree_prev_111'],
      postgresRunning: true,
    });
    cleanups.push(() => rmSync(env.root, { recursive: true, force: true }));

    const prevVersion = {
      env: 'dev',
      branch: 'develop',
      commit: 'commit_prev',
      tree: 'tree_prev_111',
      deployedAt: '2026-12-23T00:00:00.000Z',
    };
    writeFileSync(join(env.stateDir, 'version.json'), JSON.stringify(prevVersion));

    const server = await startHealthStub({
      healthy: () => env.readFixture().activeImage === 'aio-dev:tree_prev_111',
      versionFile: join(env.stateDir, 'version.json'),
    });
    cleanups.push(() => server.close());

    env.writeEnv({
      DEPLOY_ENV: 'dev',
      COMPOSE_PROJECT_NAME: 'aio-dev',
      DEPLOY_BRANCH: 'develop',
      DEPLOY_REPO_URL: 'https://example.invalid/repo.git',
      DEPLOY_GITHUB_REPO: 'doitunglam/anon-yt-v4',
      DEPLOY_STATE_DIR: env.stateDir,
      WEB_PUBLISH_PORT: String(server.port),
      WEB_ORIGIN: 'https://d-yts.pinekin.dev',
      POSTGRES_USER: 'aio_dev',
      POSTGRES_PASSWORD: 'secret',
      POSTGRES_DB: 'aio_dev',
      DATABASE_URL: 'postgresql://aio_dev:secret@postgres:5432/aio_dev',
      GH_TOKEN: 'test-token',
    });

    const res = await env.run('dev');
    assert.notEqual(res.status, 0, 'failed health check must exit non-zero after rollback');
    assert.match(
      `${res.stdout}\n${res.stderr}`,
      /schema.*not rolled back/i,
      'rollback log must state that the database schema was not rolled back',
    );

    const restoredVersion = JSON.parse(readFileSync(join(env.stateDir, 'version.json'), 'utf8'));
    assert.deepEqual(restoredVersion, prevVersion, 'version.json is restored to previous deploy');

    const upCalls = env
      .readCalls()
      .filter((c) => c.cmd === 'docker' && c.args[0] === 'compose' && c.args.includes('up'));
    assert.deepEqual(
      upCalls.map((c) => c.appImage),
      ['aio-dev:tree_bad_999', 'aio-dev:tree_prev_111'],
      'deploys candidate then rolls back to previous image',
    );

    const dumps = readdirSync(join(env.stateDir, 'dumps'));
    assert.equal(dumps.length, 1, 'took a Postgres dump before migrating');
  });

  it('retains only the last 5 images and 5 dumps of its own environment without touching other environments', async () => {
    const env = createFakeEnv({
      commits: ['commit_7'],
      trees: { commit_7: 'tree_7' },
      runs: [{ headSha: 'commit_7', conclusion: 'success', event: 'push', databaseId: 7 }],
      images: [
        'aio-dev:tree_1',
        'aio-dev:tree_2',
        'aio-dev:tree_3',
        'aio-dev:tree_4',
        'aio-dev:tree_5',
        'aio-dev:tree_6',
        'aio-stg:tree_1',
        'aio-local:keep',
      ],
      postgresRunning: true,
    });
    cleanups.push(() => rmSync(env.root, { recursive: true, force: true }));

    writeFileSync(
      join(env.stateDir, 'version.json'),
      JSON.stringify({
        env: 'dev',
        branch: 'develop',
        commit: 'commit_6',
        tree: 'tree_6',
        deployedAt: '2026-12-23T06:00:00.000Z',
      }),
    );
    writeFileSync(
      join(env.stateDir, 'history.json'),
      JSON.stringify(['tree_6', 'tree_5', 'tree_4', 'tree_3', 'tree_2', 'tree_1']),
    );

    const dumpsDir = join(env.stateDir, 'dumps');
    mkdirSync(dumpsDir, { recursive: true });
    for (let i = 1; i <= 6; i += 1) {
      writeFileSync(join(dumpsDir, `dev-20261223T0${i}0000Z-tree_${i}.sql`), `-- dump ${i}\n`);
    }
    writeFileSync(join(dumpsDir, 'stg-20261223T000000Z-tree_1.sql'), '-- other env dump\n');

    const server = await startHealthStub({
      healthy: true,
      versionFile: join(env.stateDir, 'version.json'),
    });
    cleanups.push(() => server.close());

    env.writeEnv({
      DEPLOY_ENV: 'dev',
      COMPOSE_PROJECT_NAME: 'aio-dev',
      DEPLOY_BRANCH: 'develop',
      DEPLOY_REPO_URL: 'https://example.invalid/repo.git',
      DEPLOY_GITHUB_REPO: 'doitunglam/anon-yt-v4',
      DEPLOY_STATE_DIR: env.stateDir,
      WEB_PUBLISH_PORT: String(server.port),
      WEB_ORIGIN: 'https://d-yts.pinekin.dev',
      POSTGRES_USER: 'aio_dev',
      POSTGRES_PASSWORD: 'secret',
      POSTGRES_DB: 'aio_dev',
      DATABASE_URL: 'postgresql://aio_dev:secret@postgres:5432/aio_dev',
      GH_TOKEN: 'test-token',
    });

    const res = await env.run('dev');
    assert.equal(res.status, 0, `expected exit 0, stderr: ${res.stderr}`);

    const remainingImages = env.readFixture().images;
    assert.deepEqual(
      remainingImages.filter((i) => i.startsWith('aio-dev:')).sort(),
      ['aio-dev:tree_3', 'aio-dev:tree_4', 'aio-dev:tree_5', 'aio-dev:tree_6', 'aio-dev:tree_7'],
      'keeps last 5 images for dev',
    );
    assert.ok(remainingImages.includes('aio-stg:tree_1'), 'never deletes staging images');
    assert.ok(remainingImages.includes('aio-local:keep'), 'never deletes unrelated images');

    const remainingDumps = readdirSync(dumpsDir);
    const devDumps = remainingDumps.filter((f) => f.startsWith('dev-'));
    assert.equal(devDumps.length, 5, 'keeps last 5 dumps for dev');
    assert.ok(
      remainingDumps.includes('stg-20261223T000000Z-tree_1.sql'),
      'never deletes dumps that do not belong to dev',
    );
  });

  it('skips when another deploy run already holds an active lock', async () => {
    const env = createFakeEnv({
      commits: ['commit_1'],
      trees: { commit_1: 'tree_1' },
      runs: [{ headSha: 'commit_1', conclusion: 'success', event: 'push', databaseId: 1 }],
      images: [],
      postgresRunning: false,
    });
    cleanups.push(() => rmSync(env.root, { recursive: true, force: true }));

    // Current test process PID is alive, so deploy.mjs must treat the lock as active.
    writeFileSync(join(env.stateDir, 'deploy.lock'), String(process.pid));

    env.writeEnv({
      DEPLOY_ENV: 'dev',
      COMPOSE_PROJECT_NAME: 'aio-dev',
      DEPLOY_BRANCH: 'develop',
      DEPLOY_REPO_URL: 'https://example.invalid/repo.git',
      DEPLOY_GITHUB_REPO: 'doitunglam/anon-yt-v4',
      DEPLOY_STATE_DIR: env.stateDir,
      WEB_PUBLISH_PORT: '4702',
      WEB_ORIGIN: 'https://d-yts.pinekin.dev',
      POSTGRES_USER: 'aio_dev',
      POSTGRES_PASSWORD: 'secret',
      POSTGRES_DB: 'aio_dev',
      DATABASE_URL: 'postgresql://aio_dev:secret@postgres:5432/aio_dev',
      GH_TOKEN: 'test-token',
    });

    const res = await env.run('dev');
    assert.equal(res.status, 0, 'active lock exits cleanly without failing the timer');
    assert.equal(env.readCalls().length, 0, 'does not run git, gh, or docker while locked');
  });
});
