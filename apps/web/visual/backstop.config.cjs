/* global process, module, require, __dirname */
/* eslint-disable @typescript-eslint/no-require-imports -- BackstopJS loads this config with require() */
/**
 * Visual layer (docs/testing-guide.md §6): BackstopJS scenarios generated from the built
 * Storybook story index, rendered through the BackstopJS Docker image so pixels are identical on
 * every machine and in CI.
 *
 * BackstopJS loads this file with `require` (docs: "JS based config file"), so it stays CommonJS.
 * It is generated rather than hand-written: every `type: 'story'` entry in
 * `storybook-static/index.json` becomes exactly one scenario pointing at that story's iframe
 * (`iframe.html?id=<story-id>&viewMode=story`), which keeps component states and visual scenarios
 * from drifting apart.
 *
 * The stories are served by `visual/storybook-server.mjs` from the `storybook-static` build on the
 * isolation slot's `WEB_PORT + 50` (4152 on the default ports, 4352 in slot B).
 */

const { existsSync, readFileSync } = require('node:fs');
const path = require('node:path');

/**
 * Stories tagged `no-visual` are interaction-only (their visual surface is captured by another
 * state story), so they are left out of the BackstopJS scenario set. scripts/spec-coverage.mjs
 * reads the same tag, so a story that proves the visual layer must be part of this set.
 */
const NO_VISUAL_TAG = 'no-visual';

const here = __dirname;
const storybookDir = path.resolve(here, '../storybook-static');
const storyIndexFile = path.join(storybookDir, 'index.json');

/** Absolute paths come from BackstopJS; these are relative to the `apps/web` working directory. */
const backstopData = path.join('visual', 'backstop_data');

function readPort(value) {
  if (value === undefined || value.trim() === '') {
    return undefined;
  }
  const port = Number.parseInt(value, 10);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`Invalid visual-layer port: ${value}`);
  }
  return port;
}

/** The static server port: the isolation slot's `WEB_PORT` + 50 (slot B: 4302 → 4352). */
const port = readPort(process.env.VISUAL_PORT) ?? (readPort(process.env.WEB_PORT) ?? 4102) + 50;

/** Where the container reaches the story server; `host.docker.internal` needs a template override. */
const baseUrl = process.env.VISUAL_BASE_URL ?? `http://127.0.0.1:${port}`;

/**
 * BackstopJS's default template publishes the run with `-it`, which fails in piped CI output, and
 * joins the default bridge network, where `127.0.0.1` is the container itself. The template below
 * shares the host network namespace (Linux and GitHub's Ubuntu runners) and forwards the resolved
 * port so the container evaluates the same config as the host. Override it with
 * `BACKSTOP_DOCKER_TEMPLATE` on Docker Desktop, which requires host networking to be enabled.
 */
const defaultDockerCommandTemplate =
  'docker run --rm -i --network=host -e VISUAL_PORT=' +
  port +
  ' --mount type=bind,source="{cwd}",target=/src backstopjs/backstopjs:{version} ' +
  '{backstopCommand} {args}';

/** One scenario per story, in the order Storybook lists them. */
function readScenarios() {
  if (!existsSync(storyIndexFile)) {
    throw new Error(
      `Storybook index not found at ${storyIndexFile}. Run \`pnpm build-storybook\` before the visual layer.`,
    );
  }

  const index = JSON.parse(readFileSync(storyIndexFile, 'utf8'));
  const stories = Object.values(index.entries ?? {}).filter(
    (entry) => entry.type === 'story' && !(entry.tags ?? []).includes(NO_VISUAL_TAG),
  );

  return stories.map((entry) => ({
    label: `${entry.title} - ${entry.name}`,
    url: `${baseUrl}/iframe.html?id=${encodeURIComponent(entry.id)}&viewMode=story`,
  }));
}

module.exports = {
  id: 'aio_web',
  viewports: [
    // docs/ui-guide.md §7: the responsive set the visual layer captures every story across.
    { label: 'phone', width: 375, height: 667 },
    { label: 'tablet', width: 768, height: 1024 },
    { label: 'desktop', width: 1440, height: 900 },
  ],
  // The page shell and story are mounted into `#storybook-root`; waiting for its first child means
  // the story has rendered instead of screenshotting an empty iframe.
  scenarioDefaults: {
    readySelector: '#storybook-root > *',
    delay: 300,
    misMatchThreshold: 0.01,
    requireSameDimensions: true,
  },
  scenarios: readScenarios(),
  paths: {
    bitmaps_reference: path.join(backstopData, 'bitmaps_reference'),
    bitmaps_test: path.join(backstopData, 'bitmaps_test'),
    html_report: path.join(backstopData, 'html_report'),
    json_report: path.join(backstopData, 'json_report'),
    ci_report: path.join(backstopData, 'ci_report'),
    engine_scripts: path.join(backstopData, 'engine_scripts'),
  },
  // The browser report is always written to `html_report`; `CI` adds the JUnit report and
  // `openReport: false` keeps a test run from launching a browser.
  report: ['CI'],
  ci: { format: 'junit', testReportFileName: 'xunit', testSuiteName: 'BackstopJS' },
  openReport: false,
  // Puppeteer is BackstopJS's default engine and the BackstopJS Docker image ships the matching
  // Chrome (docs: "Both Puppeteer and Playwright are installed by default, though the default
  // configuration is set to Puppeteer"); Playwright is only needed for Firefox and WebKit.
  engine: 'puppeteer',
  engineOptions: {
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
    gotoParameters: { waitUntil: 'networkidle0' },
  },
  dockerCommandTemplate: process.env.BACKSTOP_DOCKER_TEMPLATE || defaultDockerCommandTemplate,
  asyncCaptureLimit: 2,
  asyncCompareLimit: 50,
  debug: false,
  debugWindow: false,
};
