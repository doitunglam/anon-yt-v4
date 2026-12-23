#!/usr/bin/env node
/* global process, console */
/**
 * Seeded-fault test-strength harness (`docs/testing-guide.md` §14, `specs/changes/channel/test-list.md`).
 *
 * Re-introduces each of the 12 known entity-UI escapes one at a time, runs the targeted regression
 * guard(s) for that fault (Playwright web-e2e, Vitest UT, and/or Storybook UI), and asserts that
 * every declared guard FAILS with its expected oracle/assertion marker (caught = pass; survived or
 * wrong failure such as a crash/ReferenceError = fail).
 *
 * Isolation & git hygiene (no `git worktree`, no `git stash`):
 *   - Copies every file touched by the patch into a temporary backup directory under `os.tmpdir()`.
 *   - Applies the patch in place with `git apply`.
 *   - Runs each targeted guard against the active isolation slot (`E2E_*` env vars for Playwright).
 *   - Restores every touched file byte-for-byte from the `$TMPDIR` backup in `finally` (and on
 *     `SIGINT`/`SIGTERM`), deletes the backup directory, and verifies `git status --short` is
 *     unchanged.
 *
 * Usage:
 *   pnpm test:seeded-faults
 *   node scripts/seeded-faults/run.mjs [--only <fault-id>]
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '../..');

const QUALITY_SPEC = 'e2e/ui-quality.spec.ts';
const PLAYBOOK_ORACLES_SPEC = 'e2e/playbook-oracles.spec.ts';
const VIDEO_ORACLES_SPEC = 'e2e/video-oracles.spec.ts';
const ANSI_ESCAPE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');

const FAULTS = [
  {
    id: '64-playbook-page-toast-top-right',
    patch: '64-playbook-page-toast-top-right.patch',
    description:
      'Playbook page toasts sit top-right on desktop (1440px) instead of top-left (SF-P13, REQ-playbook-ui-007.S5)',
    guards: [
      {
        kind: 'playwright',
        spec: PLAYBOOK_ORACLES_SPEC,
        grep: 'REQ-playbook-ui-007.S5',
        expectMatches: ['[oracle:expectToastsTopLeft]'],
      },
    ],
  },
  {
    id: '65-playbook-checklist-anchor',
    patch: '65-playbook-checklist-anchor.patch',
    description:
      'Break #move-checklist anchor scroll clearance under sticky header on Playbook detail (SF-P14, REQ-playbook-ui-004.S2)',
    guards: [
      {
        kind: 'playwright',
        spec: PLAYBOOK_ORACLES_SPEC,
        grep: 'REQ-playbook-ui-004.S2',
        expectMatches: ['[oracle:expectAnchorsResolve]'],
      },
    ],
  },
  {
    id: '66-jobs-approve-playbook-move',
    patch: '66-jobs-approve-playbook-move.patch',
    description:
      'SF-P17: Jobs approve/cancel accept Playbook move runs instead of refusing them (P3-R6, REQ-playbook-018.S3)',
    guards: [
      {
        kind: 'vitest',
        package: '@aio/api',
        config: 'vitest.e2e.config.ts',
        testFile: 'test/e2e/playbook-jobs-guard.e2e-spec.ts',
        expectMatches: ['expected 409 "Conflict", got 200 "OK"'],
      },
    ],
  },
  {
    id: '50-wrong-channel-cache',
    patch: '50-wrong-channel-cache.patch',
    description: 'An outgoing batch writes into the newly selected channel cache',
    guards: [
      {
        kind: 'vitest',
        testFile: 'src/features/channel-detail/hooks/usePassivePlanCommit.test.tsx',
        expectMatches: ['settles an outgoing batch in its own channel cache'],
      },
    ],
  },
  {
    id: '51-ignore-failed-flush',
    patch: '51-ignore-failed-flush.patch',
    description: 'An explicit plan write proceeds after a failed passive flush',
    guards: [
      {
        kind: 'vitest',
        testFile: 'src/features/channel-detail/hooks/usePassivePlanCommit.test.tsx',
        expectMatches: ['aborts an explicit write when its pending batch conflicts'],
      },
    ],
  },
  {
    id: '67-profile-value-unbounded',
    patch: '67-profile-value-unbounded.patch',
    description: 'Long profile value loses its fade clamp',
    guards: [
      {
        kind: 'storybook',
        storyFile: 'src/features/series-detail/stories/ProfileBounds.stories.tsx',
        expectMatches: ['/Show all Target audience/i'],
      },
    ],
  },
  {
    id: '68-profile-title-url-unbounded',
    patch: '68-profile-title-url-unbounded.patch',
    description: 'Profile title and URL lose their bounds',
    guards: [
      {
        kind: 'storybook',
        storyFile: 'src/features/series-detail/stories/ProfileBounds.stories.tsx',
        expectMatches: ['P2-R10 title lines'],
      },
    ],
  },
  {
    id: '69-navigation-tooltip-outside',
    patch: '69-navigation-tooltip-outside.patch',
    description: 'Disabled navigation tooltip overflows the viewport',
    guards: [
      {
        kind: 'storybook',
        storyFile: 'src/features/shell/stories/NavigationTooltip.stories.tsx',
        expectMatches: ['disabled navigation tooltip viewport'],
      },
    ],
  },
  {
    id: '70-editor-focus-lost',
    patch: '70-editor-focus-lost.patch',
    description: 'Editor save loses focus during pending and conflict',
    guards: [
      {
        kind: 'playwright',
        spec: 'e2e/editor-focus.spec.ts',
        grep: 'REQ-channel-023.S8',
        expectMatches: ['[oracle:expectFocusNotLost]'],
      },
    ],
  },
  {
    id: '71-field-under-footer',
    patch: '71-field-under-footer.patch',
    description: 'New field is obscured by the sticky footer',
    guards: [
      {
        kind: 'storybook',
        storyFile: 'src/features/channel-detail/stories/FieldFocus.stories.tsx',
        expectMatches: ['footer clearance'],
      },
    ],
  },
  {
    id: '72-channel-switcher-deferred-index',
    patch: '72-channel-switcher-deferred-index.patch',
    description: 'The ChannelSwitcher highlight index changes in zero-delay tasks again',
    guards: [
      {
        kind: 'vitest',
        testFile: 'src/features/shell/components/ChannelSwitcher/ChannelSwitcher.test.tsx',
        expectMatches: [
          'Enter after only the first task',
          'ArrowDown before the tasks Escape queued',
        ],
      },
    ],
  },
  {
    id: '73-channel-switcher-kept-mounted',
    patch: '73-channel-switcher-kept-mounted.patch',
    description: 'The closed channel switcher keeps its options mounted',
    guards: [
      {
        kind: 'vitest',
        testFile:
          'src/features/shell/components/ChannelSwitcher/ChannelSwitcher.scenarios.test.tsx',
        expectMatches: ['unmounts channel options while the switcher is closed'],
      },
    ],
  },
  {
    id: '74-playbook-coverage-guards',
    patch: '74-playbook-coverage-guards.patch',
    description:
      'Drop slot code truncation and disable EditorModal mobile bottom sheet (REQ-playbook-ui-008.S2, REQ-playbook-ui-007.S4)',
    guards: [
      {
        kind: 'vitest',
        testFile:
          'src/features/playbook-detail/page/PlaybookDetailPage/PlaybookDetailPage.test.tsx',
        expectMatches: ['REQ-playbook-ui-008.S2', 'REQ-playbook-ui-007.S4'],
      },
      {
        kind: 'vitest',
        testFile: 'src/features/playbook-list/page/PlaybookListPage/PlaybookListPage.test.tsx',
        expectMatches: ['REQ-playbook-ui-007.S4'],
      },
    ],
  },
  {
    id: '75-playbook-detail-story-guards',
    patch: '75-playbook-detail-story-guards.patch',
    description:
      'Break #move-checklist anchor, shorten Move use created toast, and discard dirty Revise move draft on Escape (REQ-playbook-ui-004.S2, 007.S3, 007.S5)',
    guards: [
      {
        kind: 'storybook',
        storyFile:
          'src/features/playbook-detail/page/PlaybookDetailPage/PlaybookDetailPage.stories.tsx',
        expectMatches: [
          'REQ-playbook-ui-004.S2',
          'REQ-playbook-ui-007.S3',
          'REQ-playbook-ui-007.S5',
        ],
      },
    ],
  },
  {
    id: '76-playbook-shell-preview-guards',
    patch: '76-playbook-shell-preview-guards.patch',
    description:
      'Disable Playbook sidebar link and drop data-beat markers on MovePreviewComposition (REQ-playbook-ui-001.S1, 005.S1)',
    guards: [
      {
        kind: 'storybook',
        storyFile: 'src/features/shell/stories/ShellNavigation.stories.tsx',
        expectMatches: ['REQ-playbook-ui-001.S1'],
      },
      {
        kind: 'storybook',
        storyFile:
          'src/features/playbook-detail/components/MovePreviewPlayer/MovePreviewPlayer.stories.tsx',
        expectMatches: ['REQ-playbook-ui-005.S1'],
      },
    ],
  },
  {
    id: '77-settings-disabled-without-channel',
    patch: '77-settings-disabled-without-channel.patch',
    description:
      'Disable sidebar Settings when no channel is selected (SF-V01, REQ-video-ui-001.S1)',
    guards: [
      {
        kind: 'vitest',
        testFile: 'src/routes/__root.test.tsx',
        expectMatches: ['REQ-video-ui-001.S1'],
      },
    ],
  },
  {
    id: '78-planned-episodes-produce-on-waiting',
    patch: '78-planned-episodes-produce-on-waiting.patch',
    description:
      'Show Produce on waiting or producing rows in PlannedEpisodesCard (SF-V02, REQ-video-ui-002.S1)',
    guards: [
      {
        kind: 'vitest',
        testFile:
          'src/features/series-detail/components/PlannedEpisodesCard/PlannedEpisodesCard.test.tsx',
        expectMatches: ['REQ-video-ui-002.S1'],
      },
    ],
  },
  {
    id: '79-planned-episodes-nested-interactive',
    patch: '79-planned-episodes-nested-interactive.patch',
    description:
      'Nest Link or Produce button inside an outer UnstyledButton in PlannedEpisodesCard (SF-V03, REQ-video-ui-002.S1)',
    guards: [
      {
        kind: 'vitest',
        testFile:
          'src/features/series-detail/components/PlannedEpisodesCard/PlannedEpisodesCard.test.tsx',
        expectMatches: ['REQ-video-ui-002.S1'],
      },
    ],
  },
  {
    id: '80-settings-overwrite-dirty-input',
    patch: '80-settings-overwrite-dirty-input.patch',
    description:
      'Overwrite edited episodesInProduction input on background production.getSettings refresh (SF-V14, REQ-video-ui-009.S3)',
    guards: [
      {
        kind: 'vitest',
        testFile:
          'src/features/production-settings/page/ProductionSettingsPage/ProductionSettingsPage.test.tsx',
        expectMatches: ['REQ-video-ui-009.S3'],
      },
    ],
  },
  {
    id: '91-jobs-approve-episode',
    patch: '91-jobs-approve-episode.patch',
    description: 'SF-V17: Jobs approve/cancel accept episode runs instead of refusing them (P4-R7)',
    guards: [
      {
        kind: 'vitest',
        package: '@aio/api',
        config: 'vitest.e2e.config.ts',
        testFile: 'test/e2e/video-jobs-guard.e2e-spec.ts',
        expectMatches: ['expected 409 "Conflict", got 200 "OK"'],
      },
    ],
  },
  {
    id: '49-no-passive-debounce',
    patch: '49-no-passive-debounce.patch',
    description: 'Passive changes save without a quiet window',
    guards: [
      {
        kind: 'vitest',
        testFile: 'src/features/channel-detail/hooks/usePassivePlanCommit.test.tsx',
        expectMatches: ['batches edits after the quiet window'],
      },
    ],
  },
  {
    id: '47-page-toast-top-right',
    patch: '47-page-toast-top-right.patch',
    description:
      'Toasts in the viewport top-right corner instead of the one top-left corner (RULE-toast-place), covering the profile header actions',
    guards: [
      {
        kind: 'playwright',
        spec: QUALITY_SPEC,
        grep: 'page toasts dock top-left on desktop',
        expectMatches: ['[oracle:expectToastsTopLeft]', 'top-left corner'],
      },
    ],
  },
  {
    id: '48-step-gate-in-header',
    patch: '48-step-gate-in-header.patch',
    description:
      'Step review switch sits back in the step header and off gate rule is solid instead of dashed (D17)',
    guards: [
      {
        kind: 'vitest',
        testFile: 'src/features/channel-detail/components/OutputPlanCard/OutputPlanCard.test.tsx',
        testName: 'renders each step review switch in a bottom gate row',
        expectMatches: ['expected document not to contain element', 'Pause after Topic for review'],
      },
    ],
  },
  {
    id: '43-jobs-approve-series-run',
    patch: '43-jobs-approve-series-run.patch',
    description:
      'Jobs approve/cancel and generic worker execute Series plan runs instead of refusing',
    guards: [
      {
        kind: 'vitest',
        package: '@aio/api',
        config: 'vitest.e2e.config.ts',
        testFile: 'test/e2e/series-jobs-guard.e2e-spec.ts',
        expectMatches: ['expected 409 "Conflict", got 200 "OK"'],
      },
      {
        kind: 'vitest',
        package: '@aio/worker',
        testFile: 'src/run/run-job.pg.test.ts',
        expectMatches: ['RunSupersededError'],
      },
    ],
  },
  {
    id: '44-series-field-save-after-delete',
    patch: '44-series-field-save-after-delete.patch',
    description:
      'Series field save skips the locked existence/channel check and writes after delete',
    guards: [
      {
        kind: 'vitest',
        package: '@aio/api',
        testFile: 'src/infrastructure/db/drizzle-series.repository.pg.test.ts',
        expectMatches: ['expected true to be false'],
      },
    ],
  },
  {
    id: '45-out-of-order-stream',
    patch: '45-out-of-order-stream.patch',
    description: 'A live stream skips an earlier committed event',
    guards: [
      {
        kind: 'vitest',
        package: '@aio/api',
        testFile: 'src/infrastructure/db/drizzle-run.repository.pg.test.ts',
        expectMatches: ['expected 3 to be 2'],
      },
    ],
  },
  {
    id: '46-rework-cancellation-lost',
    patch: '46-rework-cancellation-lost.patch',
    description: 'A failed rework enqueue suppresses the previous run cancellation',
    guards: [
      {
        kind: 'vitest',
        package: '@aio/api',
        testFile: 'src/infrastructure/db/drizzle-series.repository.pg.test.ts',
        expectMatches: ['to include', 'cancelled:'],
      },
    ],
  },
  {
    id: '42-refused-materialization-writes',
    patch: '42-refused-materialization-writes.patch',
    description: 'A refused completion still replaces planned episodes',
    guards: [
      {
        kind: 'vitest',
        package: '@aio/worker',
        testFile: 'src/series-plan/series-plan-store.pg.test.ts',
        expectMatches: ['expected ['],
      },
    ],
  },
  {
    id: '39-planned-episodes-show-proposed-slate',
    patch: '39-planned-episodes-show-proposed-slate.patch',
    description:
      'Planned episodes shows the proposed slate before approval (REQ-series-014 N2, REQ-series-ui-006 N1)',
    // The patch makes the empty Planned episodes card render the plan's proposed slate as planned
    // rows, so [REQ-series-014.S1] finds three rows where it expects none and no `No planned
    // episodes yet` copy.
    guards: [
      {
        kind: 'vitest',
        testFile: 'src/features/series-detail/page/SeriesDetailPage/SeriesDetailPage.test.tsx',
        expectMatches: ['Unable to find an element with the text: No planned episodes yet'],
      },
    ],
  },
  {
    id: '40-approve-with-unpassed-checklist',
    patch: '40-approve-with-unpassed-checklist.patch',
    description:
      'Approve plan is offered while the latest checklist has not passed (REQ-series-014 M2/N1)',
    // The patch offers `Approve plan` on a proposed plan whose latest checklist failed, so
    // [REQ-series-014.S2] finds the button where it asserts none exists.
    guards: [
      {
        kind: 'vitest',
        testFile: 'src/features/series-detail/page/SeriesDetailPage/SeriesDetailPage.test.tsx',
        expectMatches: ['expected document not to contain element, found <button'],
      },
    ],
  },
  {
    id: '38-series-enabled-without-channel',
    patch: '38-series-enabled-without-channel.patch',
    description: 'Series navigation is enabled without a selected channel',
    guards: [
      {
        kind: 'vitest',
        testFile: 'src/routes/__root.test.tsx',
        // The shell now has its `Series` link, so the fault fails on its own consequence: the link
        // is enabled (`aria-disabled` cleared) with no channel selected.
        expectMatches: ['toHaveAttribute("aria-disabled", "true")'],
      },
    ],
  },
  {
    id: '37-agent-owner-field-write',
    patch: '37-agent-owner-field-write.patch',
    description: 'An agent can write an owner-filled field',
    guards: [
      {
        kind: 'vitest',
        package: '@aio/api',
        testFile: 'src/domain/custom-fields.scenarios.test.ts',
        expectMatches: ["expected function to throw an error, but it didn't"],
      },
    ],
  },
  {
    id: '36-header-static-channel-name',
    patch: '36-header-static-channel-name.patch',
    description: 'The shell header shows a static channel name instead of the switcher',
    guards: [
      {
        kind: 'vitest',
        testFile: 'src/routes/__root.test.tsx',
        expectMatches: ['Unable to find role="combobox" and name "Channel"'],
      },
    ],
  },
  {
    id: '21-table-cell-fade',
    patch: '21-table-cell-fade.patch',
    description: 'Attribute cells show a fade even when their content fits',
    guards: [
      {
        kind: 'playwright',
        spec: QUALITY_SPEC,
        grep: 'attribute row content is centred at rest',
        expectMatches: ['[attribute:no-fade]'],
      },
    ],
  },
  {
    id: '22-edit-cell-centre',
    patch: '22-edit-cell-centre.patch',
    description: 'Editing attribute cells are vertically centred',
    guards: [
      {
        kind: 'playwright',
        spec: QUALITY_SPEC,
        grep: 'attribute row content is centred at rest',
        expectMatches: ['[attribute:edit-top]'],
      },
    ],
  },
  {
    id: '23-row-menu',
    patch: '23-row-menu.patch',
    description: 'An attribute row hides its two actions in a menu',
    guards: [
      {
        kind: 'vitest',
        testFile: 'src/features/channel-detail/components/AttributeTable/AttributeTable.test.tsx',
        expectMatches: ['1-row inline actions'],
      },
    ],
  },
  {
    id: '24-move-control',
    patch: '24-move-control.patch',
    description: 'An attribute row exposes a Move down action',
    guards: [
      {
        kind: 'vitest',
        testFile: 'src/features/channel-detail/components/AttributeTable/AttributeTable.test.tsx',
        expectMatches: ['1-row inline actions'],
      },
    ],
  },
  {
    id: '16-hover-only-layer',
    patch: '16-hover-only-layer.patch',
    description: 'A tooltip appears on mouse hover without deliberate activation',
    guards: [
      {
        kind: 'playwright',
        spec: QUALITY_SPEC,
        grep: 'hovering detail controls never opens a layer',
        expectMatches: ['[oracle:expectNoHoverOnlyLayers]'],
      },
    ],
  },
  {
    id: '17-hover-motion',
    patch: '17-hover-motion.patch',
    description: 'A channel card gains hover shadow and motion',
    guards: [
      {
        kind: 'playwright',
        spec: QUALITY_SPEC,
        grep: 'hover feedback changes only colour',
        expectMatches: ['[oracle:expectHoverColourOnly]'],
      },
    ],
  },
  {
    id: '18-inner-scrollbar',
    patch: '18-inner-scrollbar.patch',
    description: 'A nested element scrolls vertically',
    guards: [
      {
        kind: 'playwright',
        spec: QUALITY_SPEC,
        grep: 'expanded modal content has no inner scrollbars',
        expectMatches: ['[oracle:expectNoInnerScrollbars]'],
      },
    ],
  },
  {
    id: '19-row-cell-alignment',
    patch: '19-row-cell-alignment.patch',
    description: 'Attribute row cells shift off their shared centre line',
    guards: [
      {
        kind: 'playwright',
        spec: QUALITY_SPEC,
        grep: 'attribute row content is centred at rest',
        expectMatches: ['[oracle:expectRowCellsCentred]'],
      },
    ],
  },
  {
    id: '20-unrequested-counts',
    patch: '20-unrequested-counts.patch',
    description: 'An unrequested review count appears on the page',
    guards: [
      {
        kind: 'playwright',
        spec: QUALITY_SPEC,
        grep: 'channel detail omits unrequested counts',
        expectMatches: ['[oracle:expectNoCounts]'],
      },
    ],
  },
  {
    id: '29-check-row-reorder-noop',
    patch: '29-check-row-reorder-noop.patch',
    description: 'Reordering a check row does nothing, by drag or by the grip arrow keys',
    guards: [
      {
        kind: 'vitest',
        testFile: 'src/features/channel-detail/components/OutputPlanCard/OutputPlanCard.test.tsx',
        expectMatches: ['ArrowDown and ArrowUp on a check row grip reorder the rows'],
      },
      {
        kind: 'playwright',
        spec: 'e2e/channels-output-plan.spec.ts',
        grep: 'keyboard and mouse reorder of check rows reorders the saved checklist',
        expectMatches: ['keyboard reorder of check rows'],
      },
    ],
  },
  {
    id: '30-cell-fade-description-value',
    patch: '30-cell-fade-description-value.patch',
    description: 'Description and Value cells fade at rest while the Name cell is untouched',
    guards: [
      {
        kind: 'playwright',
        spec: QUALITY_SPEC,
        grep: 'every resting attribute cell',
        expectMatches: ['[oracle:expectAttributeLabelsReadable]', 'has a fade or mask'],
      },
    ],
  },
  {
    id: '31-header-delete-one-item-menu',
    patch: '31-header-delete-one-item-menu.patch',
    description: 'The header hides its one destructive action inside a one-item ⋯ menu (D12)',
    guards: [
      {
        kind: 'vitest',
        testFile: 'src/features/channel-detail/page/ChannelDetailPage/ChannelDetailPage.test.tsx',
        expectMatches: ['inline trash icon that confirms in place'],
      },
    ],
  },
  {
    id: '01-status-popover-mouseleave',
    patch: '01-status-popover-mouseleave.patch',
    description: 'EntityStatusBadge refusal popover opens on badge hover/mouseenter',
    guards: [
      {
        kind: 'vitest',
        testFile: 'src/shared/ui/status/EntityStatusBadge/EntityStatusBadge.test.tsx',
        expectMatches: ['neither focus nor hover opens the refusal explanation'],
      },
      {
        kind: 'playwright',
        spec: QUALITY_SPEC,
        grep: 'Setup refusal opens only through its info trigger',
        expectMatches: ['status-refusal-popover'],
      },
    ],
  },
  {
    id: '02-modal-close-button-28px',
    patch: '02-modal-close-button-28px.patch',
    description: 'EditChannelModal stock 28px Modal.CloseButton duplicating Cancel',
    guards: [
      {
        kind: 'playwright',
        spec: QUALITY_SPEC,
        grep: 'EditChannelModal passes size, touch-target',
        expectMatches: ['[oracle:expectTouchTargets44]'],
      },
    ],
  },
  {
    id: '03-description-no-wrap',
    patch: '03-description-no-wrap.patch',
    description: 'EntityHeader profile description/fields without wrapAnywhere on unbroken URLs',
    guards: [
      {
        kind: 'playwright',
        spec: QUALITY_SPEC,
        grep: 'wraps unbroken URL description and field values at 320px',
        expectMatches: ['[oracle:expectNoClippedText]'],
      },
    ],
  },
  {
    id: '04-outputs-card-no-compact',
    patch: '04-outputs-card-no-compact.patch',
    description: 'OutputPlanCard without compact timeline density (> 900px at 1440x900)',
    guards: [
      {
        kind: 'playwright',
        spec: QUALITY_SPEC,
        grep: 'Collapse boundaries pass oracles in every state',
        expectMatches: ['[oracle:expectCardsFitViewport]'],
      },
    ],
  },
  {
    id: '05-missing-review-map-anchor',
    patch: '05-missing-review-map-anchor.patch',
    description: 'OutputPlanCard missing id="production-plan" anchor target',
    guards: [
      {
        kind: 'playwright',
        spec: QUALITY_SPEC,
        grep: 'ActivityZone is absent when idle and resolves',
        expectMatches: ['[oracle:expectAnchorsResolve]'],
      },
    ],
  },
  {
    id: '06-toasts-bottom-right',
    patch: '06-toasts-bottom-right.patch',
    description:
      'EditorModal without its ToastSlot, so a drawer crossing the toast corner covers the toast instead of hosting it',
    guards: [
      {
        kind: 'playwright',
        spec: 'e2e/editor-drawer.spec.ts',
        grep: 'REQ-channel-041.S5',
        expectMatches: ['[oracle:expectToastsClearOfDialog]'],
      },
    ],
  },
  {
    id: '07-channel-card-hovercard-no-wrap',
    patch: '07-channel-card-hovercard-no-wrap.patch',
    description: 'FadeClamp without overflow-wrap overflowing 320px viewport on unbroken URLs',
    guards: [
      {
        kind: 'playwright',
        spec: QUALITY_SPEC,
        grep: 'channel descriptions expand deliberately without a hover layer',
        expectMatches: ['[oracle:expectNoClippedText]', 'expanded description'],
      },
    ],
  },
  {
    id: '08-drag-drop-race',
    patch: '08-drag-drop-race.patch',
    description: 'OutputPlanCard stock useMouseSensor dropping queued move on fast mouseup',
    guards: [
      {
        kind: 'playwright',
        spec: QUALITY_SPEC,
        grep: 'OutputPlanCard fast single-frame pointer drag',
        expectMatches: ['single-frame drag reorder in Assembly'],
      },
    ],
  },
  {
    id: '09-header-focus-obscured',
    patch: '09-header-focus-obscured.patch',
    description:
      'Document root without scroll-padding-top lets sticky AppShell.Header obscure focus',
    guards: [
      {
        kind: 'playwright',
        spec: QUALITY_SPEC,
        grep: 'focus walks stay below the sticky header',
        expectMatches: ['[oracle:expectFocusNotObscured]'],
      },
    ],
  },
  {
    id: '10-danger-filled-salmon-hover-lighter',
    patch: '10-danger-filled-salmon-hover-lighter.patch',
    description:
      'Lightened red[8] pale salmon danger button with black text and lighter shade - 1 hover',
    guards: [
      {
        kind: 'vitest',
        testFile: 'src/shared/ui/theme/theme.test.ts',
        expectMatches: [
          'expected 7 to be 9',
          "expected 'var(--mantine-color-black)' to be 'var(--mantine-color-white)'",
        ],
      },
    ],
  },
  {
    id: '11-toast-no-status-visual',
    patch: '11-toast-no-status-visual.patch',
    description:
      'ToastBody without status-specific ThemeIcon accent and CheckIcon / WarningCircleIcon',
    guards: [
      {
        kind: 'vitest',
        testFile: 'src/shared/ui/feedback/ToastProvider/ToastProvider.test.tsx',
        expectMatches: ["expected [] to include 'teal'"],
      },
      {
        kind: 'storybook',
        storyFile: 'src/shared/ui/feedback/ToastStatus.stories.tsx',
        expectMatches: ["expected [] to include 'teal'", "expected [] to include 'red'"],
      },
    ],
  },
  {
    id: '12-page-toast-covers-header',
    patch: '47-page-toast-top-right.patch',
    description:
      'Page-level top-right Notifications without below-header offset covering header controls',
    guards: [
      {
        kind: 'playwright',
        spec: QUALITY_SPEC,
        grep: 'page toasts dock top-left on desktop',
        expectMatches: ['[oracle:expectToastsTopLeft]', 'top-left corner'],
      },
    ],
  },
  {
    id: '13-modal-footer-not-sticky',
    patch: '13-modal-footer-not-sticky.patch',
    description:
      'EditorModalFooter without sticky bottom positioning pushes Cancel/Save out of modal viewport',
    guards: [
      {
        kind: 'playwright',
        spec: QUALITY_SPEC,
        grep: 'mobile EditChannelModal in nominal profile keeps sticky footer actions visible',
        expectMatches: ['[oracle:expectModalFooterVisible]'],
      },
    ],
  },
  {
    id: '14-attribute-name-clipped',
    patch: '14-attribute-name-clipped.patch',
    description:
      'AttributeTable Name column narrowed to 90px while the resting line paints a hard cut instead of an ellipsis',
    guards: [
      {
        kind: 'playwright',
        spec: QUALITY_SPEC,
        grep: 'desktop EditChannelModal in nominal profile keeps attribute field labels unclipped',
        expectMatches: ['[oracle:expectAttributeLabelsReadable]', 'paints a hard cut'],
      },
    ],
  },
  {
    id: '25-entity-status-pill-radius',
    patch: '25-entity-status-pill-radius.patch',
    description: 'EntityStatusBadge radius="sm" collapses the shared status pill to 10px',
    guards: [
      {
        kind: 'vitest',
        testFile: 'src/shared/ui/status/StatusBadge/StatusBadge.test.tsx',
        expectMatches: ["expected 'var(--mantine-radius-sm)' to be 'var(--mantine-radius-xl)'"],
      },
    ],
  },
  {
    id: '26-output-row-actions-menu',
    patch: '26-output-row-actions-menu.patch',
    description: 'Output row hides its two actions behind a row Menu instead of inline icons',
    guards: [
      {
        kind: 'vitest',
        testFile: 'src/features/channel-detail/components/OutputPlanCard/OutputPlanCard.test.tsx',
        expectMatches: ['Unable to find role="button" and name "Edit brief and checks of Script"'],
      },
    ],
  },
  {
    id: '27-move-up-down-on-output-rows',
    patch: '27-move-up-down-on-output-rows.patch',
    description: 'Output rows carry Move up / Move down controls (D11: drag only)',
    guards: [
      {
        kind: 'vitest',
        testFile: 'src/features/channel-detail/components/OutputPlanCard/OutputPlanCard.test.tsx',
        expectMatches: ['no output row may expose Move up or Move down'],
      },
    ],
  },
  {
    id: '28-success-toast-no-progress',
    patch: '28-success-toast-no-progress.patch',
    description: 'A self-closing success toast draws no auto-close progress line',
    guards: [
      {
        kind: 'vitest',
        testFile: 'src/shared/ui/feedback/ToastProvider/ToastProvider.test.tsx',
        expectMatches: ['expected null not to be null'],
      },
    ],
  },
  {
    id: '32-resting-cell-textarea-ellipsis',
    patch: '32-resting-cell-textarea-ellipsis.patch',
    description:
      'A resting attribute cell paints its ellipsis on the bare textarea, which Chrome 120 never renders',
    guards: [
      {
        kind: 'playwright',
        spec: QUALITY_SPEC,
        grep: 'every resting attribute cell',
        expectMatches: ['[oracle:expectAttributeLabelsReadable]', 'paints no text line'],
      },
    ],
  },
  {
    id: '33-success-toast-ready-after-autoclose',
    patch: '33-success-toast-ready-after-autoclose.patch',
    description:
      'The success story leaves its auto-close line running, so the ready signal lands after autoClose and the capture is blank',
    guards: [
      {
        kind: 'storybook',
        storyFile: 'src/shared/ui/feedback/ToastProvider/ToastProvider.stories.tsx',
        expectMatches: ['[toast:capture]'],
      },
      {
        kind: 'storybook',
        storyFile: 'src/shared/ui/feedback/ToastStatus.stories.tsx',
        expectMatches: ['[toast:capture]'],
      },
    ],
  },
  {
    id: '15-wrong-document-title-and-missing-favicon',
    patch: '15-wrong-document-title-and-missing-favicon.patch',
    description: 'Stale All-in-One Jobs document title and missing favicon returning HTTP 404',
    guards: [
      {
        kind: 'playwright',
        spec: QUALITY_SPEC,
        grep: 'routes set exact All-in-One Studio document titles',
        expectMatches: ['[oracle:expectDocumentTitleAndNo404s]'],
      },
    ],
  },
  {
    id: '34-segmented-gate-back',
    patch: '34-segmented-gate-back.patch',
    description:
      'The retired `Pause for me` / `Keep going` SegmentedControl and the full-width gate band return beside the review switch (D13: exactly one review control)',
    guards: [
      {
        kind: 'vitest',
        testFile: 'src/features/channel-detail/components/OutputPlanCard/OutputPlanCard.test.tsx',
        // With the test repaired, the returned gate controls fail on the intended D13 assertion:
        // the step's own node now carries the band copy the switch replaced.
        expectMatches: ['Expected element not to have text content', 'Pauses for your review'],
      },
    ],
  },
  {
    id: '35-row-two-lines',
    patch: '35-row-two-lines.patch',
    description:
      'Output row actions wrap to a second line at 375, so one row is taller than its siblings (D14)',
    guards: [
      {
        kind: 'playwright',
        spec: 'e2e/row-rhythm.spec.ts',
        grep: '[UIC-H7]',
        expectMatches: ['[oracle:expectRowRhythm]'],
        // RED-B's row-rhythm oracle lands on the r8-rhythm branch; until that merge this fault is
        // registered but cannot run, which the harness reports as PENDING-BASE (never CAUGHT).
        requiresFile: 'apps/web/e2e/row-rhythm.spec.ts',
      },
    ],
  },
  {
    id: '41-edit-series-basics-reset',
    patch: '41-edit-series-basics-reset.patch',
    description:
      'Edit series resets every basic to the server value whenever a new series arrives (P2-R8, REQ-series-ui-004 M1)',
    // The patch puts back the unconditional `setBasics(seriesBasics(series))`, so a live re-read
    // while the owner is drafting title, topic and episode target erases all three; the guard fails
    // on the intended assertion, which names the draft the owner typed.
    guards: [
      {
        kind: 'vitest',
        testFile: 'src/features/series-detail/page/SeriesDetailPage/SeriesDetailPage.test.tsx',
        expectMatches: ['expect(element).toHaveValue(Lease Draft)'],
      },
    ],
  },
  // Playbook list & shared guards (SF-P01..SF-P04, P3-RED-LIST)
  {
    id: '52-playbook-disabled-without-channel',
    patch: '52-playbook-disabled-without-channel.patch',
    description:
      'SF-P01: Disable sidebar Playbook link when no channel is selected (REQ-playbook-ui-001.S1)',
    guards: [
      {
        kind: 'vitest',
        testFile: 'src/routes/__root.test.tsx',
        testName: 'REQ-playbook-ui-001.S1',
        expectMatches: ['aria-disabled'],
      },
    ],
  },
  {
    id: '53-story-unfocused',
    patch: '53-story-unfocused.patch',
    description:
      'Backstop onBefore omits page.bringToFront(), leaving fresh Puppeteer pages unfocused',
    guards: [
      {
        kind: 'vitest',
        testFile: 'src/visual/visual-engine.test.ts',
        expectMatches: ['expected "vi.fn()" to be called once, but got 0 times'],
      },
    ],
  },
  {
    id: '53-scene-need-form-inline',
    patch: '53-scene-need-form-inline.patch',
    description:
      'SF-P02: Render the Test scene need input inline in the /playbook page flow instead of the EditorModal (REQ-playbook-ui-002.N1)',
    // The patch puts an inline `Intent` field back in the library's flow, so the state tests find
    // the field they assert is absent (`REQ-playbook-ui-001.S3`, `REQ-playbook-013.S2`).
    guards: [
      {
        kind: 'vitest',
        testFile: 'src/features/playbook-list/page/PlaybookListPage/PlaybookListPage.test.tsx',
        testName: 'REQ-playbook-ui-001.S3',
        expectMatches: ['expected document not to contain element', 'Intent'],
      },
    ],
  },
  {
    id: '54-move-card-unrequested-counts',
    patch: '54-move-card-unrequested-counts.patch',
    description:
      'SF-P03: Show unrequested slot/beat counts on a library move card (REQ-playbook-ui-001.N2 / D6)',
    // The patch prints `n slots · n beats` on every move card, so the zero-count assertion of
    // `REQ-playbook-ui-001.S4` finds the element it says must not exist.
    guards: [
      {
        kind: 'vitest',
        testFile: 'src/features/playbook-list/page/PlaybookListPage/PlaybookListPage.test.tsx',
        testName: 'REQ-playbook-ui-001.S4',
        // Two cards carry the count line, so the zero-count query throws with both of them.
        expectMatches: ['Found multiple elements with the text', 'slots'],
      },
    ],
  },
  {
    id: '55-checklist-exhaustion-from-error-text',
    patch: '55-checklist-exhaustion-from-error-text.patch',
    description:
      'SF-P04: Decide checklist exhaustion from failedError text instead of reviewRun (REQ-playbook-014.S2 / REQ-playbook-ui-004.S3)',
    guards: [
      {
        kind: 'vitest',
        testFile:
          'src/features/playbook-detail/page/PlaybookDetailPage/PlaybookDetailPage.test.tsx',
        testName: 'REQ-playbook-014.S2',
        expectMatches: ['expect(element).not.toBeInTheDocument()', 'Retry'],
      },
    ],
  },
  // Playbook detail guards (SF-P05..SF-P12, P3-RED-DETAIL)
  {
    id: '56-instant-reject',
    patch: '56-instant-reject.patch',
    description:
      'SF-P05: Reject a version immediately without in-place confirmation (REQ-playbook-ui-003.S3)',
    guards: [
      {
        kind: 'vitest',
        testFile:
          'src/features/playbook-detail/page/PlaybookDetailPage/PlaybookDetailPage.test.tsx',
        testName: 'confirms rejection in place before sending a request',
        expectMatches: ['to not be called at all'],
      },
    ],
  },
  {
    id: '57-optimistic-approve',
    patch: '57-optimistic-approve.patch',
    description:
      'SF-P06: Show Approved optimistically before server confirms status === approved (REQ-playbook-ui-004.S5)',
    guards: [
      {
        kind: 'vitest',
        testFile:
          'src/features/playbook-detail/page/PlaybookDetailPage/PlaybookDetailPage.scenarios.test.tsx',
        testName: 'async Approve survives replayed awaiting_approval without premature Approved',
        expectMatches: ['Expected element to have text content:', 'Received:\n  Approved'],
      },
    ],
  },
  {
    id: '58-nested-move-use-card',
    patch: '58-nested-move-use-card.patch',
    description: 'SF-P07: Nest a bordered Card around each Move uses row (REQ-playbook-ui-006.S3)',
    guards: [
      {
        kind: 'vitest',
        testFile:
          'src/features/playbook-detail/page/PlaybookDetailPage/PlaybookDetailPage.test.tsx',
        testName:
          'renders flat Move uses rows without nested cards and hides Add move use on rejected',
        expectMatches: ['Move uses'],
      },
    ],
  },
  {
    id: '59-hover-info-tip',
    patch: '59-hover-info-tip.patch',
    description:
      'SF-P08: Open (i) explanation on hover instead of click/Enter (REQ-playbook-ui-009.S1)',
    guards: [
      {
        kind: 'vitest',
        testFile:
          'src/features/playbook-detail/page/PlaybookDetailPage/PlaybookDetailPage.test.tsx',
        testName: 'info triggers open only on click/Enter and return focus on Escape',
        expectMatches: ['data-testid="info-tip-popover"'],
      },
    ],
  },
  {
    id: '60-discard-dirty-revise',
    patch: '60-discard-dirty-revise.patch',
    description: 'SF-P09: Discard a dirty Revise move draft on Escape (REQ-playbook-ui-007.S3)',
    guards: [
      {
        kind: 'vitest',
        testFile:
          'src/features/playbook-detail/page/PlaybookDetailPage/PlaybookDetailPage.test.tsx',
        testName: 'keeps a dirty revision draft when Escape is cancelled',
        expectMatches: ['Revise move'],
      },
    ],
  },
  {
    id: '61-inner-scroll-checklist',
    patch: '61-inner-scroll-checklist.patch',
    description:
      'SF-P10: Add inner overflow: auto scrollbar on Move checklist or modal body (REQ-playbook-ui-010.S4)',
    guards: [
      {
        kind: 'playwright',
        requiresFile: 'apps/web/e2e/playbook-oracles.spec.ts',
        spec: 'e2e/playbook-oracles.spec.ts',
        grep: 'REQ-playbook-ui-010.S4',
        expectMatches: ['[oracle:expectNoInnerScrollbars]', 'Revise move'],
      },
    ],
  },
  {
    id: '62-row-rhythm-wrap-320',
    patch: '62-row-rhythm-wrap-320.patch',
    description:
      'SF-P11: Wrap row actions or break equal sibling height at 320px (REQ-playbook-ui-008.S2)',
    guards: [
      {
        kind: 'playwright',
        requiresFile: 'apps/web/e2e/playbook-oracles.spec.ts',
        spec: 'e2e/playbook-oracles.spec.ts',
        grep: 'REQ-playbook-ui-008.S2',
        expectMatches: ['[oracle:expectRowRhythm]', 'specification slots'],
      },
    ],
  },
  {
    id: '63-review-switch-on-detail',
    patch: '63-review-switch-on-detail.patch',
    description:
      'SF-P12: Render a Pause for review switch or Move up button on Playbook detail (REQ-playbook-ui-010.S3)',
    guards: [
      {
        kind: 'playwright',
        requiresFile: 'apps/web/e2e/playbook-oracles.spec.ts',
        spec: 'e2e/playbook-oracles.spec.ts',
        grep: 'REQ-playbook-ui-010.S3',
        expectMatches: ['expect(locator).toHaveCount(expected) failed', "getByRole('switch')"],
      },
    ],
  },
  {
    id: '81-episode-title-unclamped',
    patch: '81-episode-title-unclamped.patch',
    description:
      'SF-V04: Episode header renders an unclamped title without a title attribute (REQ-video-ui-003.S1)',
    guards: [
      {
        kind: 'vitest',
        testFile: 'src/features/episode-detail/page/EpisodeDetailPage/EpisodeDetailPage.test.tsx',
        testName: 'REQ-video-ui-003.S1',
        expectMatches: ['REQ-video-ui-003.S1', 'toHaveAttribute("title"'],
      },
    ],
  },
  {
    id: '82-episode-activity-idle-placeholder',
    patch: '82-episode-activity-idle-placeholder.patch',
    description:
      'SF-V05: Episode detail renders an idle placeholder inside the activity zone when idle (REQ-video-ui-004.S1)',
    guards: [
      {
        kind: 'vitest',
        testFile: 'src/features/episode-detail/page/EpisodeDetailPage/EpisodeDetailPage.test.tsx',
        testName: 'REQ-video-ui-004.S1',
        expectMatches: ['REQ-video-ui-004.S1'],
      },
    ],
  },
  {
    id: '83-episode-retry-when-exhausted',
    patch: '83-episode-retry-when-exhausted.patch',
    description:
      'SF-V06: Episode detail offers Retry when checklistExhausted is true (REQ-video-ui-004.S3)',
    guards: [
      {
        kind: 'vitest',
        testFile:
          'src/features/episode-detail/page/EpisodeDetailPage/EpisodeDetailPage.scenarios.test.tsx',
        testName: 'REQ-video-ui-004.S3',
        expectMatches: ['REQ-video-ui-004.S3'],
      },
    ],
  },
  {
    id: '84-episode-rework-inline-form',
    patch: '84-episode-rework-inline-form.patch',
    description:
      'SF-V07: Rework renders an inline form inside the step row instead of opening a Modal (REQ-video-ui-008.S1)',
    guards: [
      {
        kind: 'vitest',
        testFile: 'src/features/episode-detail/page/EpisodeDetailPage/EpisodeDetailPage.test.tsx',
        testName: 'REQ-video-ui-008.S1',
        expectMatches: ['REQ-video-ui-008.S1'],
      },
    ],
  },
  {
    id: '85-episode-steps-review-switch',
    patch: '85-episode-steps-review-switch.patch',
    description:
      'SF-V08: Production steps section renders a review Switch or Move up button (REQ-video-ui-005.S4)',
    guards: [
      {
        kind: 'vitest',
        testFile: 'src/features/episode-detail/page/EpisodeDetailPage/EpisodeDetailPage.test.tsx',
        testName: 'REQ-video-ui-005.S4',
        expectMatches: ['REQ-video-ui-005.S4'],
      },
    ],
  },
  {
    id: '86-episode-cut-pinned-version-link',
    patch: '86-episode-cut-pinned-version-link.patch',
    description:
      'SF-V09: Cut row uses moveId instead of pinned version move segment (REQ-video-ui-006.S1)',
    guards: [
      {
        kind: 'vitest',
        testFile: 'src/features/episode-detail/page/EpisodeDetailPage/EpisodeDetailPage.test.tsx',
        testName: 'REQ-video-ui-006.S1',
        expectMatches: ['REQ-video-ui-006.S1'],
      },
    ],
  },
  {
    id: '87-episode-composition-no-painted',
    patch: '87-episode-composition-no-painted.patch',
    description:
      'SF-V10: EpisodeComposition omits data-preview-painted="true" readiness attribute (REQ-video-ui-007.S1)',
    guards: [
      {
        kind: 'vitest',
        testFile: 'src/features/episode-detail/components/EpisodePlayer/EpisodePlayer.test.tsx',
        testName: 'REQ-video-ui-007.S1',
        expectMatches: ['REQ-video-ui-007.S1'],
      },
    ],
  },
  {
    id: '88-episode-edit-fields-stays-open-on-save',
    patch: '88-episode-edit-fields-stays-open-on-save.patch',
    description:
      'SF-V11: Edit episode fields stays open after a successful save instead of closing (DR8, REQ-video-ui-008.S2)',
    guards: [
      {
        kind: 'vitest',
        testFile: 'src/features/episode-detail/page/EpisodeDetailPage/EpisodeDetailPage.test.tsx',
        testName: 'REQ-video-ui-008.S2',
        expectMatches: ['REQ-video-ui-008.S2'],
      },
    ],
  },
  {
    id: '89-video-page-toast-top-right',
    patch: '89-video-page-toast-top-right.patch',
    description:
      'SF-V13: Video page toasts sit top-right on desktop (1440px) instead of top-left (REQ-video-ui-008.S4)',
    guards: [
      {
        kind: 'playwright',
        requiresFile:
          'apps/web/src/features/episode-detail/modals/ReworkStepModal/ReworkStepModal.tsx',
        spec: VIDEO_ORACLES_SPEC,
        grep: 'REQ-video-ui-008.S4',
        expectMatches: ['[oracle:expectToastsTopLeft]'],
      },
    ],
  },
  {
    id: '90-video-hover-info-tip',
    patch: '90-video-hover-info-tip.patch',
    description:
      'SF-V15: Open (i) explanation on hover instead of click/Enter on Video routes (REQ-video-ui-010.S3)',
    guards: [
      {
        kind: 'playwright',
        requiresFile:
          'apps/web/src/features/episode-detail/modals/ReworkStepModal/ReworkStepModal.tsx',
        spec: VIDEO_ORACLES_SPEC,
        grep: 'REQ-video-ui-010.S3',
        expectMatches: ['[oracle:expectNoHoverOnlyLayers]'],
      },
    ],
  },
  {
    id: '92-attribute-table-related-target-blur',
    patch: '92-attribute-table-related-target-blur.patch',
    description:
      'AttributeTable collapses editing row on blur using relatedTarget containment alone (RULE-inside-press-keeps-open)',
    guards: [
      {
        kind: 'vitest',
        testFile:
          'src/features/channel-detail/components/AttributeTable/AttributeTable.scenarios.test.tsx',
        expectMatches: ['data-expanded="true"'],
      },
    ],
  },
  {
    id: '93-double-framed-key-box',
    patch: '93-double-framed-key-box.patch',
    description:
      'AttributeTable .keyBox wraps Code in a bordered rounded box, creating a double frame (RULE-no-touching-radii)',
    guards: [
      {
        kind: 'storybook',
        storyFile: 'src/features/channel-detail/stories/Radii.stories.tsx',
        expectMatches: ['[radii:double-frame]'],
      },
    ],
  },
  {
    id: '94-proposal-status-plain-text',
    patch: '94-proposal-status-plain-text.patch',
    description:
      'ProposalCard row status renders as plain text instead of StatusPill dot+word (UIC-H3)',
    guards: [
      {
        kind: 'playwright',
        spec: 'e2e/ai-support-oracles.spec.ts',
        grep: 'REQ-ai-support-008.S1',
        expectMatches: ['[oracle:expectTokenForms]'],
      },
    ],
  },
  {
    id: '95-proposed-badge-duplicate-names',
    patch: '95-proposed-badge-duplicate-names.patch',
    description:
      'ProposedBadge renders duplicate "Open in assistant" accessible button names for distinct proposal threads',
    guards: [
      {
        kind: 'playwright',
        spec: 'e2e/ai-support-oracles.spec.ts',
        grep: 'REQ-ai-support-001.S3',
        expectMatches: ['[oracle:expectUniqueInteractiveNames]'],
      },
    ],
  },
  {
    id: '96-proposal-card-nested-framed-rows',
    patch: '96-proposal-card-nested-framed-rows.patch',
    description:
      'ProposalCard wraps each action row in a bordered Paper frame inside the card (RULE-no-touching-radii)',
    guards: [
      {
        kind: 'storybook',
        storyFile: 'src/features/assistant-panel/components/ProposalCard/ProposalCard.stories.tsx',
        expectMatches: ['[radii:double-frame]'],
      },
    ],
  },
  {
    id: '97-assistant-panel-toast-covers-card',
    patch: '97-assistant-panel-toast-covers-card.patch',
    description:
      'AssistantPanel omits ToastSlot so phone Apply failed toast overlaps the proposal card and controls (UIC-C4)',
    guards: [
      {
        kind: 'playwright',
        spec: 'e2e/ai-support-oracles.spec.ts',
        grep: 'REQ-ai-support-008.S1',
        expectMatches: ['[oracle:expectToastsClearOfDialog]'],
      },
    ],
  },
  {
    id: '98-assistant-raw-lowercase-enum',
    patch: '98-assistant-raw-lowercase-enum.patch',
    description:
      'AssistantPanel paints raw lowercase enum values instead of sentence-case labels (docs/ui-guide.md)',
    guards: [
      {
        kind: 'playwright',
        spec: 'e2e/ai-support-oracles.spec.ts',
        grep: 'REQ-ai-support-008.S1',
        expectMatches: ['[oracle:expectTokenForms]'],
      },
    ],
  },
  {
    id: '99-proposal-raw-workflow-action-id',
    patch: '99-proposal-raw-workflow-action-id.patch',
    description:
      'ProposalCard paints raw dotted workflow actionId instead of human step name (REQ-ai-support-008)',
    guards: [
      {
        kind: 'playwright',
        spec: 'e2e/ai-support-oracles.spec.ts',
        grep: 'REQ-ai-support-008.S1',
        expectMatches: ['[oracle:expectTokenForms]'],
      },
    ],
  },
  {
    id: '100-proposal-diff-raw-field-code',
    patch: '100-proposal-diff-raw-field-code.patch',
    description:
      'ProposalCard paints raw field key in <Code> chip instead of edit-screen field label (docs/ui-guide.md)',
    guards: [
      {
        kind: 'playwright',
        spec: 'e2e/ai-support-oracles.spec.ts',
        grep: 'REQ-ai-support-008.S1',
        expectMatches: ['[oracle:expectTokenForms]'],
      },
    ],
  },
  {
    id: '101-checklist-truncated',
    patch: '101-checklist-truncated.patch',
    description: 'ChecklistRow cuts the criterion to one line (RULE-checklist)',
    guards: [
      {
        kind: 'vitest',
        testFile: 'src/shared/ui/primitives/ChecklistRow/ChecklistRow.test.tsx',
        expectMatches: ['shows the mark, whole criterion and whole note'],
      },
    ],
  },
  {
    id: '102-job-title-internal-key',
    patch: '102-job-title-internal-key.patch',
    description: 'A production run is titled by its internal prompt key (RULE-human-titles)',
    guards: [
      {
        kind: 'vitest',
        testFile: 'src/shared/ui/lib/jobTitle.test.ts',
        expectMatches: ['not its internal prompt key'],
      },
    ],
  },
  {
    id: '103-language-free-text',
    patch: '103-language-free-text.patch',
    description: 'Language accepts free text again (RULE-choice-select)',
    guards: [
      {
        kind: 'vitest',
        testFile: 'src/shared/ui/primitives/LanguageSelect/LanguageSelect.test.tsx',
        expectMatches: ['never keeps free text'],
      },
    ],
  },
  {
    id: '104-assistant-in-page-flow',
    patch: '104-assistant-in-page-flow.patch',
    description:
      'The assistant takes space in the page and moves its content (RULE-assistant-layer)',
    guards: [
      {
        kind: 'playwright',
        spec: 'e2e/ai-support-panel.spec.ts',
        grep: 'UIC-C7',
        expectMatches: ['the page keeps its layout under the open panel'],
      },
    ],
  },
  {
    id: '105-mantine-styles-after-modules',
    patch: '105-mantine-styles-after-modules.patch',
    description:
      'Mantine styles load after component CSS modules and win, greying the entity avatar (RULE-style-order)',
    guards: [
      {
        kind: 'playwright',
        spec: 'e2e/series-list.spec.ts',
        grep: 'drawn exactly like a channel card',
        expectMatches: ['avatarFont'],
      },
    ],
  },
  {
    id: '106-infotip-drawer-panel-scrolls',
    patch: '106-infotip-drawer-panel-scrolls.patch',
    description:
      'A long (i) explanation drawer drops drawerShell so its whole panel scrolls its header off screen (DR4)',
    guards: [
      {
        kind: 'storybook',
        storyFile: 'src/shared/ui/primitives/InfoTip/InfoTip.stories.tsx',
        expectMatches: ['expected', 'to be less than or equal to'],
      },
    ],
  },
  {
    id: '107-leaving-drawer-takes-presses',
    patch: '107-leaving-drawer-takes-presses.patch',
    description:
      'EditorModal omits leavingPanelProps so a leaving drawer still takes presses and steals focus from the opener (DR6)',
    guards: [
      {
        kind: 'playwright',
        spec: 'e2e/editor-drawer.spec.ts',
        grep: 'Cancel pressed while the drawer is leaving keeps focus on the opener',
        expectMatches: ['toBeFocused'],
      },
    ],
  },
  {
    id: '108-toast-band-touches-drawer-edges',
    patch: '108-toast-band-touches-drawer-edges.patch',
    description:
      'In-drawer toast band below md drops its horizontal inset and bottom margin, touching drawer edges (DR9)',
    guards: [
      {
        kind: 'storybook',
        storyFile: 'src/shared/ui/overlays/EditorModal/EditorModal.stories.tsx',
        testName: 'Toast band below md is inset',
        expectMatches: ['Toast band below md is inset'],
      },
    ],
  },
  {
    id: '109-mobile-drawer-control-under-44px',
    patch: '109-mobile-drawer-control-under-44px.patch',
    description:
      'Theme drops the 44px mobile min-height floor on form inputs inside drawers below sm (UIC-B7)',
    guards: [
      {
        kind: 'storybook',
        storyFile: 'src/shared/ui/overlays/EditorModal/EditorModal.stories.tsx',
        testName: 'clear 44px below sm',
        expectMatches: ['clear 44px below sm'],
      },
    ],
  },
  {
    id: '110-tablet-drawer-covers-full-page',
    patch: '110-tablet-drawer-covers-full-page.patch',
    description:
      'Right drawer between sm and md drops its max-width cap and covers the full 768px viewport (DR2)',
    guards: [
      {
        kind: 'storybook',
        storyFile: 'src/shared/ui/overlays/EditorModal/EditorModal.stories.tsx',
        testName: 'Right drawer at 768px leaves a 64px clickable page strip',
        expectMatches: ['Right drawer at 768px leaves a 64px clickable page strip'],
      },
    ],
  },
  {
    id: '111-drawer-resting-with-transform',
    patch: '111-drawer-resting-with-transform.patch',
    description:
      'Drawer rests with translateX(0)/translateY(0) instead of transform: none, breaking fixed dragged rows (DR5)',
    guards: [
      {
        kind: 'storybook',
        storyFile: 'src/shared/ui/overlays/EditorModal/EditorModal.stories.tsx',
        testName: 'Resting panel has no transform',
        expectMatches: ['Resting panel has no transform'],
      },
    ],
  },
  {
    id: '112-drawer-shell-single-class-specificity',
    patch: '112-drawer-shell-single-class-specificity.patch',
    description:
      'drawerShell .content drops to single-class specificity, losing to Mantine Drawer.Content in production CSS chunk order (DR2, DR4)',
    guards: [
      {
        kind: 'vitest',
        testFile: 'src/shared/ui/overlays/drawerShell.test.ts',
        expectMatches: ['must repeat its class at least twice'],
      },
    ],
  },
  {
    id: '113-stale-apply-success-toast',
    patch: '113-stale-apply-success-toast.patch',
    description:
      'AssistantPanel apply drops resultError so a stale proposal settles as a green auto-closing success toast',
    guards: [
      {
        kind: 'vitest',
        testFile:
          'src/features/assistant-panel/components/AssistantPanel/AssistantPanel.scenarios.test.tsx',
        expectMatches: ['data-status="error"'],
      },
    ],
  },
  {
    id: '114-undo-output-says-created',
    patch: '114-undo-output-says-created.patch',
    description:
      'restoreRemovedOutput toasts "Output created" instead of "Output restored" when undoing a removed output',
    guards: [
      {
        kind: 'vitest',
        testFile: 'src/features/channel-detail/components/OutputPlanCard/OutputPlanCard.test.tsx',
        expectMatches: ['Output restored'],
      },
    ],
  },
];

/** Extracts repo-relative file paths touched by a unified diff (`+++ b/<path>`). */
function touchedFilesOf(patchPath) {
  const content = readFileSync(patchPath, 'utf8');
  const files = new Set();
  for (const line of content.split(/\r?\n/)) {
    const match = /^\+\+\+\s+b\/(.+)$/.exec(line);
    if (match && match[1] !== '/dev/null') {
      files.add(match[1].trim());
    }
  }
  return [...files];
}

/** Resolves `DATABASE_URL` from env, `.env`, or `.env.example` (never touching the `app` DB). */
function resolveDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  for (const candidate of ['.env', '.env.example']) {
    const full = join(REPO_ROOT, candidate);
    if (!existsSync(full)) continue;
    for (const raw of readFileSync(full, 'utf8').split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const idx = line.indexOf('=');
      if (idx > 0 && line.slice(0, idx).trim() === 'DATABASE_URL') {
        return line.slice(idx + 1).trim();
      }
    }
  }
  return undefined;
}

function gitStatusShort() {
  return execFileSync('git', ['status', '--short'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  }).trim();
}

/** Formats a short human-readable label for a guard entry. */
function guardLabel(guard) {
  if (guard.kind === 'playwright') {
    return `${guard.spec} (${guard.grep})`;
  }
  if (guard.kind === 'vitest') {
    return `vitest:${guard.testFile}`;
  }
  if (guard.kind === 'storybook') {
    return `storybook:${guard.storyFile}`;
  }
  throw new Error(`Unknown guard kind: ${guard.kind}`);
}

/** Builds the `pnpm` argument vector for one guard entry. */
function guardArgs(guard) {
  if (guard.kind === 'playwright') {
    return [
      '--filter',
      '@aio/web',
      'exec',
      'playwright',
      'test',
      guard.spec,
      '--workers=1',
      '--grep',
      guard.grep,
    ];
  }
  if (guard.kind === 'vitest') {
    return [
      '--filter',
      guard.package ?? '@aio/web',
      'exec',
      'vitest',
      'run',
      ...(guard.config ? ['--config', guard.config] : []),
      guard.testFile,
      ...(guard.testName ? ['-t', guard.testName] : []),
    ];
  }
  if (guard.kind === 'storybook') {
    return [
      '--filter',
      '@aio/web',
      'exec',
      'vitest',
      'run',
      '--config',
      'vitest.storybook.config.ts',
      '--project=storybook',
      guard.storyFile,
      ...(guard.testName ? ['-t', guard.testName] : []),
    ];
  }
  throw new Error(`Unknown guard kind: ${guard.kind}`);
}

/** Extracts the first diagnostic oracle or assertion line from Playwright/Vitest output. */
function summarizeFailure(output) {
  const lines = output.split(/\r?\n/);
  const idx = lines.findIndex(
    (line) =>
      line.includes('[oracle:') ||
      line.includes('Error: expect(') ||
      line.includes('AssertionError:') ||
      line.includes('Expected:') ||
      line.includes('Expected substring:'),
  );
  if (idx === -1) return 'suite exited non-zero';
  let text = lines[idx].trim();
  if (text.endsWith('AssertionError:')) {
    const next = lines.slice(idx + 1).find((line) => line.trim().length > 0);
    if (next) text = `${text} ${next.trim()}`;
  }
  return text.slice(0, 140);
}

let activeRestore = null;

function handleSignal(signal) {
  console.error(`\n[seeded-faults] caught ${signal}; restoring patched files…`);
  if (activeRestore) {
    try {
      activeRestore();
    } catch (err) {
      console.error(`[seeded-faults] restore error: ${err.message}`);
    }
  }
  process.exit(130);
}

process.on('SIGINT', () => handleSignal('SIGINT'));
process.on('SIGTERM', () => handleSignal('SIGTERM'));

function parseOnlyArg(argv) {
  const idx = argv.indexOf('--only');
  if (idx === -1) return null;
  return argv[idx + 1] ?? null;
}

export function buildChildEnv(env = process.env, databaseUrl = resolveDatabaseUrl()) {
  const e2eRedisUrl = env.E2E_REDIS_URL?.trim();
  const redisUrl = env.REDIS_URL?.trim();
  return {
    ...env,
    ...(databaseUrl ? { DATABASE_URL: databaseUrl } : {}),
    ...(!redisUrl && e2eRedisUrl ? { REDIS_URL: e2eRedisUrl } : {}),
  };
}

export function validateSlotEnvForFaults(selected, env) {
  const needsApiE2e = selected.some((fault) =>
    fault.guards.some(
      (g) => g.kind === 'vitest' && g.package === '@aio/api' && g.config === 'vitest.e2e.config.ts',
    ),
  );
  if (needsApiE2e) {
    const missing = ['REDIS_URL', 'E2E_DB_PREFIX'].filter((k) => !env[k]?.trim());
    if (missing.length > 0) {
      throw new Error(
        `[seeded-faults] api e2e guards require ${missing.join(', ')} (set E2E_REDIS_URL or REDIS_URL, and E2E_DB_PREFIX)`,
      );
    }
  }
}

function main() {
  for (const fault of FAULTS) {
    if (!Array.isArray(fault.guards) || fault.guards.length === 0) {
      throw new Error(`Fault ${fault.id} must declare at least one guard`);
    }
    for (const guard of fault.guards) {
      if (!Array.isArray(guard.expectMatches) || guard.expectMatches.length === 0) {
        throw new Error(
          `Fault ${fault.id} guard ${guardLabel(guard)} must declare non-empty expectMatches`,
        );
      }
    }
  }

  const only = parseOnlyArg(process.argv.slice(2));
  const selected = only ? FAULTS.filter((f) => f.id === only) : FAULTS;
  if (selected.length === 0) {
    console.error(`[seeded-faults] unknown fault id: ${only}`);
    process.exit(1);
  }

  const databaseUrl = resolveDatabaseUrl();
  const childEnv = buildChildEnv(process.env, databaseUrl);
  validateSlotEnvForFaults(selected, childEnv);

  const baselineStatus = gitStatusShort();
  const startedAll = Date.now();
  const results = [];

  console.log(`[seeded-faults] running ${selected.length} seeded fault(s) against targeted guards`);

  for (const fault of selected) {
    if (fault.expectedRed) {
      const guard = fault.guards[0];
      const baseline = spawnSync('pnpm', guardArgs(guard), {
        cwd: REPO_ROOT,
        env: childEnv,
        encoding: 'utf8',
        maxBuffer: 20 * 1024 * 1024,
      });
      const output = `${baseline.stdout ?? ''}\n${baseline.stderr ?? ''}`.replace(ANSI_ESCAPE, '');
      if (baseline.status !== 0 && guard.expectMatches.every((marker) => output.includes(marker))) {
        results.push({ ...fault, caught: false, statusTag: 'PENDING-BASE' });
        console.log(
          `  [PENDING-BASE] ${fault.id} — guard is already red on the expected missing gate`,
        );
        continue;
      }
      if (baseline.status !== 0)
        throw new Error(
          `Fault ${fault.id} baseline failed for an unexpected reason: ${summarizeFailure(output)}`,
        );
    }
    const patchPath = join(HERE, fault.patch);
    const touched = touchedFilesOf(patchPath);
    if (touched.length === 0) {
      throw new Error(`Patch ${fault.patch} touches no files`);
    }

    const backupDir = mkdtempSync(join(tmpdir(), `aio-seeded-fault-${fault.id}-`));
    const restore = () => {
      for (const rel of touched) {
        const backupFile = join(backupDir, rel);
        if (existsSync(backupFile)) {
          copyFileSync(backupFile, join(REPO_ROOT, rel));
        }
      }
      rmSync(backupDir, { recursive: true, force: true });
      activeRestore = null;
    };

    for (const rel of touched) {
      const dst = join(backupDir, rel);
      mkdirSync(dirname(dst), { recursive: true });
      copyFileSync(join(REPO_ROOT, rel), dst);
    }
    activeRestore = restore;

    const started = Date.now();
    let caught = true;
    let statusTag = 'CAUGHT';
    const guardDetails = [];

    try {
      execFileSync('git', ['apply', patchPath], { cwd: REPO_ROOT, stdio: 'pipe' });

      for (const guard of fault.guards) {
        // A guard whose spec lands on a later branch (RED-B's row-rhythm oracle for fault 35) cannot
        // run before that merge. Declaring the file keeps the harness honest: it reports PENDING-BASE
        // only while the file is genuinely absent, and runs the real guard the moment it exists.
        if (guard.requiresFile && !existsSync(join(REPO_ROOT, guard.requiresFile))) {
          caught = false;
          if (statusTag === 'CAUGHT') statusTag = 'PENDING-BASE';
          guardDetails.push(
            `PENDING-BASE ${guardLabel(guard)} — guard file ${guard.requiresFile} is not on this branch yet; it is registered and runs on the merge`,
          );
          continue;
        }

        const run = spawnSync('pnpm', guardArgs(guard), {
          cwd: REPO_ROOT,
          env: childEnv,
          encoding: 'utf8',
          maxBuffer: 20 * 1024 * 1024,
        });

        const plain = `${run.stdout ?? ''}\n${run.stderr ?? ''}`.replace(ANSI_ESCAPE, '');
        const label = guardLabel(guard);
        if (run.status === 0) {
          caught = false;
          statusTag = 'SURVIVED';
          guardDetails.push(`SURVIVED ${label} — guard exited 0 despite seeded fault!`);
          continue;
        }

        const missing = guard.expectMatches.filter((marker) => !plain.includes(marker));
        if (missing.length > 0) {
          caught = false;
          if (statusTag === 'CAUGHT') statusTag = 'WRONG-FAILURE';
          guardDetails.push(
            `WRONG-FAILURE ${label} — missing expected marker(s) [${missing.join(', ')}]; got: ${summarizeFailure(plain)}`,
          );
          continue;
        }

        guardDetails.push(`${label}: ${summarizeFailure(plain)}`);
      }
    } finally {
      restore();
    }

    const diffAfter = execFileSync('git', ['diff', '--name-only', '--', ...touched], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    }).trim();
    if (diffAfter.length > 0) {
      throw new Error(`Failed to restore clean files after ${fault.id}: ${diffAfter}`);
    }

    const elapsedSec = ((Date.now() - started) / 1000).toFixed(1);
    const detail = guardDetails.join(' | ');
    results.push({ ...fault, caught, statusTag, elapsedSec, detail });
    console.log(`  [${statusTag}] ${fault.id} (${elapsedSec}s) — ${detail}`);
  }

  const finalStatus = gitStatusShort();
  if (finalStatus !== baselineStatus) {
    console.error(
      `[seeded-faults] git status changed during run!\nBefore:\n${baselineStatus}\nAfter:\n${finalStatus}`,
    );
    process.exit(1);
  }

  const totalSec = ((Date.now() - startedAll) / 1000).toFixed(1);
  const caughtCount = results.filter((r) => r.caught).length;
  const pending = results.filter((r) => r.statusTag === 'PENDING-BASE');
  const pendingNote =
    pending.length > 0
      ? `, ${pending.length} pending a later branch: ${pending.map((r) => r.id).join(', ')}`
      : '';
  console.log(
    `\n[seeded-faults] summary: ${caughtCount}/${results.length} faults caught by expected oracle${pendingNote} in ${totalSec}s (git status verified clean)`,
  );

  // Uncaught faults still fail the harness. A PENDING-BASE fault is not proof either way, so it is
  // reported loudly rather than counted as caught; it becomes a real guard on the merge.
  if (caughtCount + pending.length !== results.length) {
    process.exit(1);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
