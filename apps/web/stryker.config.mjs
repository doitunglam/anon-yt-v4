import { fileURLToPath } from 'node:url';

/**
 * StrykerJS mutation testing configuration for `@aio/web` pure logic modules
 * (`specs/changes/channel/test-list.md` TL-014..TL-016).
 *
 * Scopes mutation to the three pure-logic blocks (excluding React JSX and browser-only pointer
 * sensors that are exercised in Playwright web-e2e rather than Vitest/jsdom):
 *   1. `EntityStatusBadge.tsx:17-53` — `ENTITY_STATUS_LABELS`, `ENTITY_STATUS_COLORS`, `deriveChannelStatus`
 *   2. `usePresetFields.ts:43-99` — `presetInput`, `missingPresetFields`, `presetFieldsOf`
 *   3. `useOutputPlanReorder.ts:284-450` — `STEP_ORDER`, `OUTPUT_KIND_STEP`, `isAnyStepKind`,
 *      `groupByStep`, `flatten`, `swap`, `moveInMenu`, `moveInKeyboard`, `moveInDrop`,
 *      `samePlanOrder`, `positionAnnouncement`
 *
 * Threshold breaking is intentionally disabled (`break: null`) until the coordinator sets the
 * baseline minimum score from the first recorded run.
 *
 * @type {import('@stryker-mutator/api/core').PartialStrykerOptions}
 */
export default {
  packageManager: 'pnpm',
  plugins: [fileURLToPath(import.meta.resolve('@stryker-mutator/vitest-runner'))],
  testRunner: 'vitest',
  vitest: {
    configFile: 'vitest.config.ts',
    related: true,
  },
  mutate: [
    'src/shared/ui/status/EntityStatusBadge/EntityStatusBadge.tsx:17-53',
    'src/features/channel-detail/hooks/usePresetFields/usePresetFields.ts:43-99',
    'src/features/channel-detail/hooks/useOutputPlanReorder/useOutputPlanReorder.ts:284-450',
  ],
  ignorePatterns: [
    'e2e/**',
    'visual/**',
    'playwright-report/**',
    'test-results/**',
    'storybook-static/**',
    'reports/**',
  ],
  reporters: ['clear-text', 'progress'],
  coverageAnalysis: 'perTest',
  concurrency: 2,
  cleanTempDir: 'always',
  thresholds: {
    high: 80,
    low: 60,
    break: null,
  },
};
