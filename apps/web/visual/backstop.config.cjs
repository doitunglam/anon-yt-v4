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
 * The stories are served by `visual/run-backstop.mjs` from the `storybook-static` build on the
 * isolation slot's `VISUAL_PORT`. The slot comes from the shell and never from a default: a visual
 * run that guessed would serve and capture on another worker's slot (docs/testing-guide.md §7).
 */

const { existsSync, readFileSync } = require('node:fs');
const path = require('node:path');

/**
 * Stories tagged `no-visual` are interaction-only (their visual surface is captured by another
 * state story), so they are left out of the BackstopJS scenario set. scripts/spec-coverage.mjs
 * reads the same tag, so a story that proves the visual layer must be part of this set.
 */
const NO_VISUAL_TAG = 'no-visual';

/**
 * Stories tagged `visual-viewport` end with a fixed layer open (a `Modal`, full-screen on phone, and
 * its overlay). A `document` capture is the full page: it cuts a fixed full-screen modal at the
 * first viewport height (losing its Cancel/Save footer) and stretches a desktop overlay over only
 * the first 900px. These stories capture the `viewport` instead, which is exactly what a person sees
 * with the layer open. Every other story keeps the default `document` capture.
 */
const VIEWPORT_TAG = 'visual-viewport';

const here = __dirname;
const storybookDir = path.resolve(here, '../storybook-static');
const storyIndexFile = path.join(storybookDir, 'index.json');

/** Absolute paths come from BackstopJS; these are relative to the `apps/web` working directory. */
const backstopData = path.join('visual', 'backstop_data');

/**
 * The slot's two values, read from the environment the runner resolved them into. BackstopJS
 * evaluates this config on the host and again **inside its container** (`--docker`), where the
 * workspace symlink to `@aio/test-support` does not exist, so the shared guard cannot run here:
 * `visual/run-backstop.mjs` runs `requireVisualSlot()` on the host, refuses a run without a slot
 * before it serves anything, and forwards `VISUAL_PORT` / `VISUAL_BASE_URL` into the container
 * (`dockerCommandTemplate` below). A missing value here therefore means the config was loaded
 * outside that runner, which is a wiring error rather than a slot problem.
 */
function readSlotFromEnv() {
  const rawPort = process.env.VISUAL_PORT;
  const baseUrl = process.env.VISUAL_BASE_URL;
  if (!rawPort || !baseUrl) {
    throw new Error(
      'BackstopJS must run through `node visual/run-backstop.mjs <reference|test|approve>`, which resolves the isolation slot and forwards VISUAL_PORT and VISUAL_BASE_URL',
    );
  }
  const port = Number.parseInt(rawPort, 10);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`Invalid VISUAL_PORT forwarded to BackstopJS: ${rawPort}`);
  }
  return { port, baseUrl };
}

const { port, baseUrl } = readSlotFromEnv();

/**
 * BackstopJS's default template publishes the run with `-it`, which fails in piped CI output, and
 * joins the default bridge network, where `127.0.0.1` is the container itself. The template below
 * uses an init process to reap Chrome children, shares the host network namespace (Linux and GitHub's Ubuntu runners), and forwards the resolved
 * slot so the container evaluates the same config as the host. Override it with
 * `BACKSTOP_DOCKER_TEMPLATE` on Docker Desktop, which requires host networking to be enabled.
 */
const defaultDockerCommandTemplate =
  'docker run --rm -i --init --network=host -e VISUAL_PORT=' +
  port +
  ' -e VISUAL_BASE_URL=' +
  baseUrl +
  ' -e BACKSTOP_CAPTURE_DIAGNOSTICS=1 -e NODE_OPTIONS=--require=/src/visual/backstop-diagnostics.cjs' +
  ' --mount type=bind,source="{cwd}",target=/src backstopjs/backstopjs:{version} ' +
  '{backstopCommand} {args}';

/** The story-global the preview's `colorScheme` toolbar value is read from (`.storybook/preview.tsx`). */
const DARK_GLOBALS = '&globals=colorScheme:dark';

/** Viewports the light captures cover (docs/ui-guide.md §7). */
const LIGHT_VIEWPORTS = ['phone', 'tablet', 'desktop'];

/** The subset the dark captures repeat: the two widths a scheme regression shows up at. */
const DARK_VIEWPORTS = new Set(['phone', 'desktop']);

// This scenario explicitly requires a 375px viewport (REQ-channel-034.S6), and its play
// asserts that precondition. The other widths belong to responsive stories, not this scenario.
const PHONE_ONLY_STORIES = new Set([
  'features-channeldetail-field-focus--added-field-clears-footer',
]);

/**
 * Stories whose play ends with a control focused: an input tested for focus or typing, a button it
 * clicked, or an `(i)` explanation, `Show less` or `Retry` that returns focus. The play proves the
 * interaction; the picture is the page at rest, so `onReady` blurs the focused element first and its
 * caret, focus ring and hit circle never become part of the baseline (P4 coordinator review).
 */
const BLUR_FOCUS_STORIES = new Set([
  'features-episodeplayer--default-multi-cut-episode',
  'features-episodedetailpage--held-for-review-scoped-outputs',
  'features-episodedetailpage--refresh-failed-after-action-toast',
  'features-episodedetailpage--stress-detail',
  'features-productionsettingspage--default-loaded',
  'features-productionsettingspage--update-cap-visual',
]);

/**
 * One scenario per story, in the order Storybook lists them: the story in light across the full
 * responsive set, plus the same story forced dark at `375` and `1440` (docs/ui-guide.md §7). A dark
 * capture is its own scenario with `viewports`, so the light labels and their baselines keep their
 * pixels instead of silently changing scheme.
 */
function readScenarios(viewports) {
  if (!existsSync(storyIndexFile)) {
    throw new Error(
      `Storybook index not found at ${storyIndexFile}. Run \`pnpm build-storybook\` before the visual layer.`,
    );
  }

  const index = JSON.parse(readFileSync(storyIndexFile, 'utf8'));
  const stories = Object.values(index.entries ?? {}).filter(
    (entry) => entry.type === 'story' && !(entry.tags ?? []).includes(NO_VISUAL_TAG),
  );
  const byLabel = new Map(viewports.map((viewport) => [viewport.label, viewport]));

  return stories.flatMap((entry) => {
    const url = `${baseUrl}/iframe.html?id=${encodeURIComponent(entry.id)}&viewMode=story`;
    const label = `${entry.title} - ${entry.name}`;
    const phoneOnly = PHONE_ONLY_STORIES.has(entry.id);
    const light = (phoneOnly ? ['phone'] : LIGHT_VIEWPORTS)
      .map((name) => byLabel.get(name))
      .filter(Boolean);
    const dark = (phoneOnly ? ['phone'] : [...DARK_VIEWPORTS])
      .map((name) => byLabel.get(name))
      .filter(Boolean);
    const capture = {
      ...((entry.tags ?? []).includes(VIEWPORT_TAG) ? { selectors: ['viewport'] } : {}),
      ...(BLUR_FOCUS_STORIES.has(entry.id) ? { blurFocus: true } : {}),
    };

    return [
      { label, url, viewports: light, ...capture },
      { label: `${label} - dark`, url: `${url}${DARK_GLOBALS}`, viewports: dark, ...capture },
    ];
  });
}

/** The responsive set the visual layer captures every story across (docs/ui-guide.md §7). */
const viewports = [
  { label: 'phone', width: 375, height: 667 },
  { label: 'tablet', width: 768, height: 1024 },
  { label: 'desktop', width: 1440, height: 900 },
];

module.exports = {
  id: 'aio_web',
  viewports,
  // The preview records Storybook's finished result on the root; onReady rejects failed plays.
  // The selector accepts both outcomes so a failed play fails promptly rather than timing out.
  scenarioDefaults: {
    onBeforeScript: 'onBefore.cjs',
    readySelector: '#storybook-root[data-story-ready] > *',
    delay: 300,
    misMatchThreshold: 0.01,
    requireSameDimensions: true,
    // Freeze CSS animations at their first frame before the capture (visual/engine_scripts/
    // onReady.cjs): a pending `Loader` spins, so its rotation phase would otherwise differ from the
    // baseline on every run.
    onReadyScript: 'onReady.cjs',
  },
  scenarios: readScenarios(viewports),
  paths: {
    bitmaps_reference: path.join(backstopData, 'bitmaps_reference'),
    bitmaps_test: path.join(backstopData, 'bitmaps_test'),
    html_report: path.join(backstopData, 'html_report'),
    json_report: path.join(backstopData, 'json_report'),
    ci_report: path.join(backstopData, 'ci_report'),
    // The engine scripts the visual layer ships: a committed `onReady` hook that freezes CSS
    // animations so a spinning `Loader` does not make every capture differ from its own baseline.
    // Not `backstop_data/engine_scripts`, which is generated output and gitignored.
    engine_scripts: path.join(here, 'engine_scripts'),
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
