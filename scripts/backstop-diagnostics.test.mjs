/* global console */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import process from 'node:process';
import { it } from 'node:test';
import { URL } from 'node:url';

const require = createRequire(import.meta.url);
const {
  formatRejection,
  withCaptureContext,
  withDetailedErrors,
} = require('../apps/web/visual/backstop-diagnostics.cjs');

it('reports a named plain-object Backstop rejection with its scenario and stack', () => {
  const output = formatRejection({
    name: 'CaptureError',
    message: 'browser closed',
    stack: 'trace',
    scenario: { label: 'Move preview' },
  });
  for (const detail of [
    'CaptureError',
    'browser closed',
    'trace',
    'Move preview',
    'JSON:',
    'inspect:',
  ]) {
    assert.match(output, new RegExp(detail));
  }
});

it('logs the scenario and preserves a rejected capture', async () => {
  const original = console.error;
  const lines = [];
  console.error = (line) => lines.push(line);
  const error = { name: 'CaptureError', message: 'browser closed', stack: 'trace' };
  try {
    await assert.rejects(
      withCaptureContext(async () => {
        throw error;
      })({
        scenario: { label: 'Move preview' },
        viewport: { label: 'desktop' },
      }),
      (rejection) => rejection === error,
    );
    for (const detail of ['CaptureError', 'browser closed', 'trace', 'Move preview', 'desktop']) {
      assert.match(lines.join(' '), new RegExp(detail));
    }
  } finally {
    console.error = original;
  }
});

it('formats plain-object command failures without treating them as success', () => {
  const lines = [];
  const logger = withDetailedErrors({ error: (message) => lines.push(message) });
  logger.error({
    name: 'CaptureError',
    message: 'closed',
    scenario: 'Move preview',
    stack: 'trace',
  });
  assert.match(lines[0], /CaptureError/);
  assert.match(lines[0], /Move preview/);
  assert.match(lines[0], /trace/);
});

it('uses an init process to reap orphaned Chromium children in the capture container', async () => {
  const { readFile } = await import('node:fs/promises');
  const config = await readFile(
    new URL('../apps/web/visual/backstop.config.cjs', import.meta.url),
    'utf8',
  );
  assert.match(config, /docker run --rm -i --init --network=host/);
});

it('records page frame navigation, detachment, crashes, and browser stderr with capture context', async () => {
  const { EventEmitter } = await import('node:events');
  const { observeBrowser } = require('../apps/web/visual/backstop-diagnostics.cjs');
  const page = new EventEmitter();
  page.url = () => 'http://localhost/story';
  page.goto = async () => {};
  const browser = new EventEmitter();
  const stderr = new EventEmitter();
  browser.process = () => ({ stderr });
  browser.newPage = async () => page;
  const lines = [];
  observeBrowser(browser, { scenario: 'Preview', viewport: 'desktop' }, (event) =>
    lines.push(event),
  );
  await browser.newPage();
  page.emit('framenavigated', { url: () => 'http://localhost/first' });
  page.emit('framedetached', { url: () => 'http://localhost/second' });
  page.emit('error', new Error('renderer crashed'));
  stderr.emit('data', 'chromium crashed');
  browser.emit('disconnected');
  const output = lines.join('\n');
  for (const detail of [
    'Preview',
    'desktop',
    'framenavigated',
    'first',
    'framedetached',
    'second',
    'renderer crashed',
    'chromium crashed',
    'disconnected',
  ])
    assert.match(output, new RegExp(detail));
  assert.match(output, /\d{4}-\d\d-\d\dT/);
});

it('prints a clear failure line naming the scenario and last browser.stderr line on unexpected browser.disconnected', () => {
  const { EventEmitter } = require('node:events');
  const { observeBrowser } = require('../apps/web/visual/backstop-diagnostics.cjs');
  const browser = new EventEmitter();
  const stderr = new EventEmitter();
  browser.process = () => ({ stderr });
  browser.newPage = async () => new EventEmitter();
  const lines = [];
  observeBrowser(browser, { scenario: 'Timeline', viewport: 'phone' }, (event) =>
    lines.push(event),
  );
  stderr.emit('data', 'first line\nDetected GWP-ASan crash\n');
  browser.emit('disconnected');
  const summary = lines.find((line) => !line.startsWith('{'));
  assert.ok(summary, 'expected a non-JSON summary line on unexpected disconnect');
  assert.match(summary, /browser\.disconnected/);
  assert.match(summary, /Timeline/);
  assert.match(summary, /Detected GWP-ASan crash/);
});

it('does not print an unexpected disconnect failure line when browser.close() was called', async () => {
  const { EventEmitter } = require('node:events');
  const { observeBrowser } = require('../apps/web/visual/backstop-diagnostics.cjs');
  const browser = new EventEmitter();
  const stderr = new EventEmitter();
  browser.process = () => ({ stderr });
  browser.newPage = async () => new EventEmitter();
  browser.close = async () => {
    browser.emit('disconnected');
  };
  const lines = [];
  observeBrowser(browser, { scenario: 'Timeline', viewport: 'phone' }, (event) =>
    lines.push(event),
  );
  stderr.emit('data', 'benign stderr\n');
  await browser.close();
  assert.equal(
    lines.some((line) => !line.startsWith('{')),
    false,
  );
});

it('provides a fresh engineOptions.args array with GWP-ASan disabled on every Backstop launch', () => {
  const previousPort = process.env.VISUAL_PORT;
  const previousUrl = process.env.VISUAL_BASE_URL;
  process.env.VISUAL_PORT = '6411';
  process.env.VISUAL_BASE_URL = 'http://127.0.0.1:6411';
  try {
    const config = require('../apps/web/visual/backstop.config.cjs');
    const firstLaunch = Object.assign({}, config.engineOptions);
    assert.ok(firstLaunch.args.includes('--disable-features=GwpAsanMalloc,GwpAsanPartitionAlloc'));
    // Puppeteer's ChromeLauncher.defaultArgs mutates options.args in place by removing --disable-features.
    firstLaunch.args.splice(0, firstLaunch.args.length);
    const secondLaunch = Object.assign({}, config.engineOptions);
    assert.ok(secondLaunch.args.includes('--disable-features=GwpAsanMalloc,GwpAsanPartitionAlloc'));
  } finally {
    if (previousPort === undefined) delete process.env.VISUAL_PORT;
    else process.env.VISUAL_PORT = previousPort;
    if (previousUrl === undefined) delete process.env.VISUAL_BASE_URL;
    else process.env.VISUAL_BASE_URL = previousUrl;
  }
});
