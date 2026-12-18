import type { Page } from '@playwright/test';
import type { ContextSpec } from './contexts.js';
import { formatContext } from './contexts.js';
import { expectAxeClean, expectUniqueInteractiveNames } from './oracles/a11y.js';
import {
  expectAnchorsResolve,
  expectLayersInViewport,
  expectModalFooterVisible,
} from './oracles/layers.js';
import {
  expectAttributeLabelsReadable,
  expectCardsFitViewport,
  expectNoClippedText,
  expectReflow,
  expectTouchTargets44,
} from './oracles/layout.js';
import { expectToastsClearOfDialog } from './oracles/toasts.js';
import { expectNoInnerScrollbars } from './oracles/owner-review.js';

/**
 * Reusable UI quality oracles (`specs/changes/channel/test-list.md`, `docs/testing-guide.md` §11).
 *
 * The oracles are split into domain modules under `./oracles/` — `layout`, `layers`, `toasts`,
 * `focus`, `a11y`, `alignment`, `tokens`, `explain`, `entity` — so no support module grows past a
 * few hundred lines; this file is the barrel every spec imports from, plus the aggregate runner.
 *
 * Fixed oracle exports (shared with `docs/ui-checklist.md` `auto:` tags and `spec-coverage`):
 *   - `expectReflow`
 *   - `expectNoClippedText`
 *   - `expectTouchTargets44`
 *   - `expectLayersInViewport`
 *   - `expectHoverLayerPersists`
 *   - `expectAnchorsResolve`
 *   - `expectFocusNotObscured`
 *   - `expectToastsClearOfDialog`
 *   - `expectPageToastsBottomRight`   (D16, `[UIC-C4]`, page toast placement)
 *   - `expectHeaderAligned`
 *   - `expectSentenceCase`
 *   - `expectCardsFitViewport`
 *   - `expectAxeClean`
 *   - `expectAlignment`              (Round 3 `[UIC-H2]`, `REQ-channel-036.S2`)
 *   - `expectTokenForms`             (Round 3 `[UIC-H3]`, `REQ-channel-036.S1`)
 *   - `expectExplainTooltips`        (Round 3 `[UIC-H4]`, `REQ-channel-035.S1`)
 *   - `expectEntityProfileHeader`    (Round 3 `[UIC-H5]`, `REQ-channel-033.S1..S3`)
 *   - `expectMinFontSize`            (Round 3 review, `REQ-channel-036.S4`, ui-guide §12.1 type floor)
 *   - `expectProfileIdentityFits`    (Round 3 review, `REQ-channel-033.S4`)
 *   - `expectStepFoldBelowRows`      (Round 8 `D13`, `REQ-channel-030.S6`)
 *   - `expectRowRhythm`               (D14 `[UIC-H7]`, `RULE-row-rhythm`)
 *   - `expectModalFooterVisible`     (Round 6 escape #3, `[UIC-A6]`)
 *   - `expectAttributeLabelsReadable` (Round 6 escape #4, `[UIC-B2]`/`[UIC-B3]`)
 *   - `expectDocumentTitleAndNo404s` (Round 6 escape #6, `[UIC-F4]`/`[UIC-D5]`)
 *
 * Every oracle locates elements strictly through ARIA roles, registered `TID.*` / `UI.*` values,
 * or DOM TreeWalker / attribute inspection — never CSS classes, id selectors, positional
 * pseudo-classes, or bare tag selectors (`scripts/spec-coverage.mjs`).
 */

export * from './oracles/a11y.js';
export * from './oracles/alignment.js';
export * from './oracles/entity.js';
export * from './oracles/explain.js';
export * from './oracles/focus.js';
export * from './oracles/layers.js';
export * from './oracles/layout.js';
export * from './oracles/owner-review.js';
export * from './oracles/rhythm.js';
export * from './oracles/toasts.js';
export * from './oracles/tokens.js';

/**
 * Runs every structural/layout quality oracle applicable to the current context & state.
 * Set `axe: true` to include `expectAxeClean` in the same call.
 */
export async function expectAllStateOracles(
  page: Page,
  spec: ContextSpec,
  stateName: string,
  options: { axe?: boolean; checkCards?: boolean } = {},
): Promise<void> {
  const label = `${formatContext(spec)} :: ${stateName}`;
  const checks: Array<() => Promise<void>> = [
    () => expectReflow(page, label),
    () => expectNoClippedText(page, label),
    () => expectNoInnerScrollbars(page, label),
    () => expectAttributeLabelsReadable(page, label),
    () => expectTouchTargets44(page, label),
    () => expectLayersInViewport(page, label),
    () => expectModalFooterVisible(page, label),
    () => expectAnchorsResolve(page, label),
    () => expectToastsClearOfDialog(page, label),
    () => expectUniqueInteractiveNames(page, label),
  ];
  if (options.checkCards !== false) {
    checks.push(() => expectCardsFitViewport(page, label));
  }
  if (options.axe === true) {
    checks.push(() => expectAxeClean(page, label));
  }

  const failures: string[] = [];
  for (const run of checks) {
    try {
      await run();
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error));
    }
  }
  if (failures.length > 0) {
    throw new Error(failures.join('\n\n'));
  }
}
