/* global process, console, URL */
/**
 * Visual layer runner (docs/testing-guide.md §6).
 *
 * Serves the built Storybook (`apps/web/storybook-static`) on the isolation slot's `VISUAL_PORT`
 * and runs BackstopJS against it in the BackstopJS Docker image, so scenarios and pixels are the
 * same locally and in CI. BackstopJS itself is only told which command to run (`reference`, `test`
 * or `approve`) and reads its scenarios from `visual/backstop.config.cjs`, which is generated from
 * the built `index.json`.
 *
 * The slot comes from the shell (`VISUAL_PORT`, `VISUAL_BASE_URL`) and never from a default or the
 * worktree `.env`: a run without one would serve and capture on another worker's slot, so it stops
 * before it opens a port (docs/testing-guide.md §7).
 *
 * Usage (from `apps/web`): `node visual/run-backstop.mjs test`
 */

import { spawn } from 'node:child_process';
import { createReadStream, existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { requireVisualSlot } from '@aio/test-support/isolation-env';
import { checkReferenceOrphans, evaluateTestRun, validateApproveRun } from './backstop-report.mjs';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, '..');
const storybookDir = path.join(appDir, 'storybook-static');
const testRunsDir = path.join(appDir, 'visual/backstop_data/bitmaps_test');
const referenceDir = path.join(appDir, 'visual/backstop_data/bitmaps_reference');

function testRuns() {
  return existsSync(testRunsDir) ? new Set(readdirSync(testRunsDir)) : new Set();
}

function loadBackstopConfig() {
  const configPath = path.join(here, 'backstop.config.cjs');
  delete require.cache[configPath];
  return require(configPath);
}

/** Commands that capture bitmaps and therefore need the story server. */
const SERVER_COMMANDS = new Set(['reference', 'test']);

const CONTENT_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

/** Static file handler for one request; keeps every path inside `storybook-static`. */
function handleRequest(root, request, response) {
  const url = new URL(request.url ?? '/', 'http://localhost');
  const pathname = decodeURIComponent(url.pathname);
  if (process.env.BACKSTOP_SERVER_DIAGNOSTICS === '1' && pathname === '/iframe.html') {
    console.log(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        event: 'static-server.request',
        url: request.url,
      }),
    );
  }
  let filePath = path.join(root, pathname);

  if (!filePath.startsWith(root + path.sep) && filePath !== root) {
    response.writeHead(403).end('Forbidden');
    return;
  }
  if (existsSync(filePath) && statSync(filePath).isDirectory()) {
    filePath = path.join(filePath, 'index.html');
  }
  if (!existsSync(filePath) || !statSync(filePath).isFile()) {
    response.writeHead(404).end('Not found');
    return;
  }

  response.writeHead(200, {
    'content-type': CONTENT_TYPES[path.extname(filePath)] ?? 'application/octet-stream',
    'cache-control': 'no-store',
  });
  createReadStream(filePath).pipe(response);
}

function startStorybookServer(port) {
  if (!existsSync(path.join(storybookDir, 'index.json'))) {
    throw new Error(
      `Storybook is not built at ${storybookDir}. Run \`pnpm build-storybook\` before the visual layer.`,
    );
  }

  const server = createServer((request, response) =>
    handleRequest(storybookDir, request, response),
  );

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

function stopServer(server) {
  return new Promise((resolve) => {
    server.closeAllConnections?.();
    server.close(() => resolve());
  });
}

/**
 * Runs `backstop <command>` from `apps/web` and resolves with its exit code. The resolved slot is
 * passed in, so the config reads the same two values on the host and writes them into the container
 * command.
 */
function runBackstop(command, slotEnv) {
  if (command === 'approve') {
    const { runId, errors } = validateApproveRun(testRunsDir);
    if (errors.length > 0) {
      console.error(
        `Refusing visual:approve for run ${runId}: ${errors.length} capture(s) hit story play or capture errors:\n${errors.join('\n')}`,
      );
      return Promise.resolve(1);
    }
  }

  const args = ['--config=visual/backstop.config.cjs', command];
  // `approve` only promotes the previous run's captures, so it never needs the container.
  if (command !== 'approve') {
    args.push('--docker');
  }

  const previousRuns = command === 'test' ? testRuns() : null;
  const child = spawn('node_modules/.bin/backstop', args, {
    cwd: appDir,
    // The config reads the two slot values on the host as well (and writes them into the container
    // command), so the resolved slot reaches BackstopJS's own process, not only the container.
    env: { ...process.env, ...slotEnv },
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });

  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code, signal) => {
      if (signal) {
        reject(new Error(`backstop ${command} was stopped by ${signal}`));
        return;
      }
      if (command === 'approve') {
        if (code !== 0) {
          resolve(code ?? 1);
          return;
        }
        try {
          const orphans = checkReferenceOrphans(loadBackstopConfig(), referenceDir);
          if (orphans.length > 0) {
            console.error(
              `Backstop orphaned reference files (${orphans.length}):\n${orphans.join('\n')}`,
            );
            resolve(1);
            return;
          }
          resolve(0);
        } catch (error) {
          reject(error);
        }
        return;
      }
      if (!previousRuns) {
        resolve(code ?? 1);
        return;
      }
      try {
        const newRuns = [...testRuns()].filter((run) => !previousRuns.has(run));
        if (newRuns.length !== 1) {
          if (code !== 0) {
            resolve(code ?? 1);
            return;
          }
          throw new Error(`Expected one new Backstop test run, found ${newRuns.length}`);
        }
        const reportPath = path.join(testRunsDir, newRuns[0], 'report.json');
        if (!existsSync(reportPath)) {
          if (code !== 0) {
            resolve(code ?? 1);
            return;
          }
          throw new Error(`Backstop report not found at ${reportPath}`);
        }
        const report = JSON.parse(readFileSync(reportPath, 'utf8'));
        const { errors, diffs, orphans } = evaluateTestRun(
          report,
          loadBackstopConfig(),
          referenceDir,
        );
        if (errors.length > 0) {
          console.error(`Backstop play / capture errors (${errors.length}):\n${errors.join('\n')}`);
        }
        if (diffs.length > 0) {
          console.error(`Backstop pixel diffs (${diffs.length}):\n${diffs.join('\n')}`);
        }
        if (orphans.length > 0) {
          console.error(
            `Backstop orphaned reference files (${orphans.length}):\n${orphans.join('\n')}`,
          );
        }
        resolve(code !== 0 || errors.length > 0 || diffs.length > 0 || orphans.length > 0 ? 1 : 0);
      } catch (error) {
        reject(error);
      }
    });
  });
}

async function main() {
  const command = process.argv[2];
  if (command !== 'reference' && command !== 'test' && command !== 'approve') {
    throw new Error('Usage: node visual/run-backstop.mjs <reference|test|approve>');
  }

  // A run without a slot stops here, before it opens a port: one refusal for both VISUAL_* values.
  const slot = requireVisualSlot();
  const { port } = slot;
  const slotEnv = { VISUAL_PORT: String(port), VISUAL_BASE_URL: slot.baseUrl };
  const server = SERVER_COMMANDS.has(command) ? await startStorybookServer(port) : null;
  if (server) {
    console.log(`Serving storybook-static on http://127.0.0.1:${port}`);
  }

  try {
    const code = await runBackstop(command, slotEnv);
    process.exitCode = code;
  } finally {
    if (server) {
      await stopServer(server);
    }
  }
}

await main();
