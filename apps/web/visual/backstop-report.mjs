import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

function assertReportTests(report) {
  if (!Array.isArray(report?.tests)) throw new Error('Invalid Backstop report: missing tests');
  for (const entry of report.tests) {
    if (!entry?.pair || typeof entry.pair !== 'object') {
      throw new Error('Invalid Backstop report: missing pair');
    }
  }
}

/** Extract capture/play errors even when Backstop marks the image comparison as passing. */
export function scenarioErrors(report) {
  assertReportTests(report);
  return report.tests.flatMap(({ pair }) => {
    if (!Object.hasOwn(pair, 'engineErrorMsg')) return [];
    return [
      `${pair.label} (${pair.viewportLabel}): ${pair.engineErrorMsg || 'Unknown capture error'}`,
    ];
  });
}

/** Extract visual pixel diffs and missing-reference failures separately from capture/play errors. */
export function scenarioDiffs(report) {
  assertReportTests(report);
  return report.tests.flatMap(({ pair, status }) => {
    if (Object.hasOwn(pair, 'engineErrorMsg') || status === 'pass') return [];
    const reason =
      pair.diff?.misMatchPercentage !== undefined
        ? `${pair.diff.misMatchPercentage}% mismatch`
        : pair.error || 'Visual diff';
    return [`${pair.label} (${pair.viewportLabel}): ${reason}`];
  });
}

/** Return the newest test run directory name inside `bitmaps_test`. */
export function latestTestRunId(runsDir) {
  if (!existsSync(runsDir)) {
    throw new Error(`Backstop test runs directory not found: ${runsDir}`);
  }
  const runs = readdirSync(runsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  if (runs.length === 0) {
    throw new Error(`No Backstop test runs found in ${runsDir}`);
  }
  return runs[runs.length - 1];
}

/** Validate that the latest test run has no play/onReady/capture errors before approving. */
export function validateApproveRun(runsDir) {
  const runId = latestTestRunId(runsDir);
  const reportPath = path.join(runsDir, runId, 'report.json');
  if (!existsSync(reportPath)) {
    throw new Error(`Backstop report not found for latest run ${runId}: ${reportPath}`);
  }
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  return { runId, errors: scenarioErrors(report) };
}

function makeSafe(value) {
  return String(value).replace(/[ /]/g, '_');
}

function cleanSelector(selector) {
  return String(selector).replace(/[^a-z0-9_-]/gi, '');
}

/** Compute the exact reference filenames BackstopJS expects from the configured scenarios and viewports. */
export function expectedReferenceFiles(config) {
  if (!config || typeof config !== 'object' || !Array.isArray(config.scenarios)) {
    throw new Error('Invalid Backstop config: missing scenarios');
  }
  const configId = config.id;
  if (!configId) throw new Error('Invalid Backstop config: missing id');
  const defaultViewports = Array.isArray(config.viewports) ? config.viewports : [];
  const expected = new Set();

  for (const scenario of config.scenarios) {
    const selectors =
      Array.isArray(scenario.selectors) && scenario.selectors.length > 0
        ? scenario.selectors
        : ['document'];
    const viewports =
      Array.isArray(scenario.viewports) && scenario.viewports.length > 0
        ? scenario.viewports
        : defaultViewports;
    selectors.forEach((selector, selectorIndex) => {
      const selectorLabel = cleanSelector(selector);
      viewports.forEach((viewport, viewportIndex) => {
        const raw = `${configId}_${makeSafe(scenario.label)}_${selectorIndex}_${selectorLabel}_${viewportIndex}_${makeSafe(viewport.label)}`;
        expected.add(`${raw.replace(/[^a-z0-9_-]/gi, '')}.png`);
      });
    });
  }
  return expected;
}

/** Find reference files that do not match any configured scenario/viewport capture. */
export function findOrphanedReferences(expectedFiles, actualFiles) {
  const expected = expectedFiles instanceof Set ? expectedFiles : new Set(expectedFiles);
  return [...actualFiles].filter((file) => !expected.has(file)).sort();
}

/** List orphaned files currently stored in `bitmaps_reference` against `config`. */
export function checkReferenceOrphans(config, referenceDir) {
  const actualFiles = existsSync(referenceDir)
    ? readdirSync(referenceDir, { withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => entry.name)
    : [];
  return findOrphanedReferences(expectedReferenceFiles(config), actualFiles);
}

/** Summarize play errors, pixel diffs, and orphaned references for one visual test run. */
export function evaluateTestRun(report, config, referenceDir) {
  return {
    errors: scenarioErrors(report),
    diffs: scenarioDiffs(report),
    orphans: checkReferenceOrphans(config, referenceDir),
  };
}
