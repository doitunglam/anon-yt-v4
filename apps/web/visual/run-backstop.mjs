/* global process, console, URL */
/**
 * Visual layer runner (docs/testing-guide.md §6).
 *
 * Serves the built Storybook (`apps/web/storybook-static`) on the isolation slot's
 * `WEB_PORT + 50` and runs BackstopJS against it in the BackstopJS Docker image, so scenarios and
 * pixels are the same locally and in CI. BackstopJS itself is only told which command to run
 * (`reference`, `test` or `approve`) and reads its scenarios from `visual/backstop.config.cjs`,
 * which is generated from the built `index.json`.
 *
 * Usage (from `apps/web`): `node visual/run-backstop.mjs test`
 */

import { spawn } from 'node:child_process';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, '..');
const storybookDir = path.join(appDir, 'storybook-static');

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

function readPort() {
  const parse = (value, name) => {
    const port = Number.parseInt(value, 10);
    if (!Number.isInteger(port) || port <= 0 || port > 65535) {
      throw new Error(`Invalid ${name}: ${value}`);
    }
    return port;
  };

  // `VISUAL_PORT` wins; otherwise follow the isolation slot's `WEB_PORT` (4152 / 4352 by default).
  if (process.env.VISUAL_PORT) {
    return parse(process.env.VISUAL_PORT, 'VISUAL_PORT');
  }
  return (process.env.WEB_PORT ? parse(process.env.WEB_PORT, 'WEB_PORT') : 4102) + 50;
}

/** Static file handler for one request; keeps every path inside `storybook-static`. */
function handleRequest(root, request, response) {
  const url = new URL(request.url ?? '/', 'http://localhost');
  const pathname = decodeURIComponent(url.pathname);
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

/** Runs `backstop <command>` from `apps/web` and resolves with its exit code. */
function runBackstop(command) {
  const args = ['--config=visual/backstop.config.cjs', command];
  // `approve` only promotes the previous run's captures, so it never needs the container.
  if (command !== 'approve') {
    args.push('--docker');
  }

  const child = spawn('node_modules/.bin/backstop', args, {
    cwd: appDir,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });

  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (signal) {
        reject(new Error(`backstop ${command} was stopped by ${signal}`));
        return;
      }
      resolve(code ?? 1);
    });
  });
}

async function main() {
  const command = process.argv[2];
  if (command !== 'reference' && command !== 'test' && command !== 'approve') {
    throw new Error('Usage: node visual/run-backstop.mjs <reference|test|approve>');
  }

  const port = readPort();
  const server = SERVER_COMMANDS.has(command) ? await startStorybookServer(port) : null;
  if (server) {
    console.log(`Serving storybook-static on http://127.0.0.1:${port}`);
  }

  try {
    const code = await runBackstop(command);
    process.exitCode = code;
  } finally {
    if (server) {
      await stopServer(server);
    }
  }
}

await main();
