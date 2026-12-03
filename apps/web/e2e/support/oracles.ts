import type { Page } from '@playwright/test';
import type { ContextSpec } from './contexts.js';
import { formatContext } from './contexts.js';
import { expectAxeClean } from './oracles/a11y.js';
import { expectAnchorsResolve, expectLayersInViewport } from './oracles/layers.js';
import {
  expectCardsFitViewport,
  expectNoClippedText,
  expectReflow,
  expectTouchTargets44,
} from './oracles/layout.js';
import { expectToastsClearOfDialog } from './oracles/toasts.js';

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
 *   - `expectHeaderAligned`
 *   - `expectSentenceCase`
 *   - `expectCardsFitViewport`
 *   - `expectAxeClean`
 *   - `expectAlignment`            (Round 3 `[UIC-H2]`, `REQ-channel-036.S2`)
 *   - `expectTokenForms`           (Round 3 `[UIC-H3]`, `REQ-channel-036.S1`)
 *   - `expectExplainTooltips`      (Round 3 `[UIC-H4]`, `REQ-channel-035.S1`)
 *   - `expectEntityProfileHeader`  (Round 3 `[UIC-H5]`, `REQ-channel-033.S1..S3`)
 *   - `expectMinFontSize`          (Round 3 review, `REQ-channel-036.S4`, ui-guide §12.1 type floor)
 *   - `expectProfileIdentityFits`  (Round 3 review, `REQ-channel-033.S4`)
 *   - `expectStepFoldAboveGateBand` (Round 3 review, `REQ-channel-030.S7`)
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
  await expectReflow(page, label);
  await expectNoClippedText(page, label);
  await expectTouchTargets44(page, label);
  await expectLayersInViewport(page, label);
  await expectAnchorsResolve(page, label);
  await expectToastsClearOfDialog(page, label);
  if (options.checkCards !== false) {
    await expectCardsFitViewport(page, label);
  }
  if (options.axe === true) {
    await expectAxeClean(page, label);
  }
}
