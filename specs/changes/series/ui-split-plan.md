# Stage 2 Series UI Split Plan (Red & Green) & Locked-Test Impact

Execution plan for migrating Stage 2 Series UI (`/channels/$channelId` Series section and `/channels/$channelId/series/$seriesId`) onto the Studio desk guideline (`AGENTS.md` UI rules 1–22, `docs/ui-guide.md` §12, `docs/ui-checklist.md`) after `develop` (containing Stage 1 Studio desk shared components and test oracles) is merged into `feature/series` and [`ui-open-questions.md`](ui-open-questions.md) is settled by the owner.

---

## 1. Prerequisites (Before Red Starts)

1. **Merge `develop` → `feature/series`** (parallel merge task): brings Mantine 9 theme (`theme.ts`), shared Studio desk primitives (`EntityHeader`, `EntityStatusBadge`, `EditorModal`, `AttributeTable` — see Green note below on lifting `AttributeTable` to `shared/ui`), `apps/web/src/shared/ui/test-ids.ts`, `apps/web/e2e/support/{oracles,profiles,contexts}.ts`, and updated `scripts/spec-coverage.mjs`.
2. **Pre-green review approval:** owner answers [`ui-open-questions.md`](ui-open-questions.md) and approves [`specs/series-ui/spec.md`](specs/series-ui/spec.md), [`ui-ids.md`](ui-ids.md), and [`test-list.md`](test-list.md).
3. **Zero backend / contract changes required:** all `packages/contract`, `packages/agent-events`, `packages/domain-agent`, `apps/api`, and `apps/worker` Stage 2 code and locked tests stay untouched and green.

---

## 2. Locked-Test Impact (`tests.lock`)

### 2.1 Unaffected Locked Files (0 Edits)

All non-web Stage 2 locked tests stay completely unchanged (`packages/contract/src/series-schemas.test.ts`, `packages/agent-events/src/series-plan-*.test.ts`, `packages/domain-agent/src/series-plan/graph.test.ts`, `apps/api/src/**/series*.test.ts`, `apps/api/test/series*.e2e-spec.ts`, `apps/worker/src/series-plan*.test.ts`, plus all Stage 1 Channel web tests).

### 2.2 Locked Web & Tooling Files Requiring Coordinated Re-Lock in Red

Every legacy Stage 2 web test file uses pre-Mantine CSS class / `#id` / tag selectors (`.badge`, `.card`, `#new-series-title`, `ol > li`, `section[aria-label=…] li`) forbidden by `scripts/spec-coverage.mjs` (`checkUiIds`), Title Case copy (`"Series Plan"`, `"Generate Plan"`, `"Approve Plan"`, `"Rework Plan"`, `"Planned Episodes"`, `"Series Custom Fields"`), explainer empty states, always-open inline forms, and unconfirmed deletes. They **must** be updated and re-locked by the Red phase (never by Green):

| Locked File(s) in `tests.lock`                                                                                                                                                        | Impact                                                                                                                  | Action in Red                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scripts/spec-coverage.mjs` (+ `spec-coverage.test.mjs`)                                                                                                                              | `checkUiIds` currently reads only `specs/changes/channel/ui-ids.md`                                                     | Extend `checkUiIds` to union every `specs/changes/*/ui-ids.md` against `apps/web/src/shared/ui/test-ids.ts`; add unit test; re-lock.                                                                                                                                                                  |
| `apps/web/src/shared/ui/test-ids.ts`                                                                                                                                                  | Missing Stage 2 Series keys                                                                                             | Mirror every key from `specs/changes/series/ui-ids.md` into `TID` / `UI` (zero duplicate shared keys).                                                                                                                                                                                                |
| `apps/web/src/test/fake-series-server.ts`                                                                                                                                             | Needs `plan.episodes`, `fieldDefinitions` `instruction`/`filledBy`, and partial-save fault injection                    | Extend port-faithfully in Red (`EditSeriesModal` partial-save & `Proposed slate` tests); re-lock.                                                                                                                                                                                                     |
| `apps/web/src/features/series-list/ChannelSeriesSection.test.tsx`                                                                                                                     | Asserts inline form, `.badge`, `"None"`, explainer empty state                                                          | Rewrite against `NewSeriesModal`, `"No plan"`, `Collapse`, `UI`/`TID`; add `REQ-series-ui-001.S1/S2`; re-lock.                                                                                                                                                                                        |
| `apps/web/src/features/series-list/ChannelSeriesSection.stories.tsx`                                                                                                                  | Raw HTML stories + inline form `play` functions                                                                         | Update stories + `play` for Studio desk (`Empty`, `Loading`, `LoadError`, `PopulatedMixedStatuses`, `StressCollapse`, `NewSeriesModalOpen` `visual-viewport`, `CreatePendingDisabled`, `CreateErrorToast`); re-lock.                                                                                  |
| `apps/web/src/features/series-detail/SeriesDetailPage.test.tsx`                                                                                                                       | Asserts Title Case headings/buttons, inline custom fields card, raw `<ol>`                                              | Update for Studio desk `SeriesPlanCard`, `Proposed slate`, `ReworkPlanModal`, `Checklist` collapse, flat `PlannedEpisodesCard`; re-lock.                                                                                                                                                              |
| `apps/web/src/features/series-detail/SeriesDetailPage.scenarios.test.tsx`, `SeriesDetailPage.round2.test.tsx`, `SeriesDetailPage.round3.test.tsx`, `SeriesDetailPage.round5.test.tsx` | Legacy `*.roundN.*` names (violates `AGENTS.md` naming rule) + inline form / Title Case / unconfirmed delete assertions | **Consolidate** all 4 files into one behaviour-named file `SeriesDetailPage.sse.test.tsx` preserving 100% of `[REQ-series-015.S1..S16]`, `[REQ-series-007.S4]`, `[REQ-series-014.S3/S4]` + adding `[REQ-series-ui-005.S1/S2]`; remove old 4 entries from `tests.lock` and lock the consolidated file. |
| `apps/web/src/features/series-detail/SeriesDetailPage.stories.tsx`                                                                                                                    | Pre-Mantine stories & Title Case `play` functions                                                                       | Update stories + `play` for Studio desk (light & dark, `EntityHeader`, `Timeline` activity, `Collapse`, in-place delete); re-lock.                                                                                                                                                                    |
| `apps/web/e2e/support/series.ts`                                                                                                                                                      | Uses forbidden `.locator('.badge')`, `.locator('.card')`, `section[aria-label=…] li`                                    | Rewrite helpers strictly on `UI`/`TID` from `shared/ui/test-ids.ts`; re-lock.                                                                                                                                                                                                                         |
| `apps/web/e2e/series-*.spec.ts` (all 8 files)                                                                                                                                         | Use forbidden `#id`/`.badge`/`ol > li`, inline forms, Title Case buttons, instant delete                                | Update journeys to Studio desk modals, `Breadcrumbs`, `⋯` → `Delete series…` → `Confirm delete`, sentence-case copy, and `UI`/`TID`; re-lock.                                                                                                                                                         |
| `apps/web/visual/backstop_data/bitmaps_reference/aio_web_Features_Series*` (32 PNGs)                                                                                                  | Captures pre-Mantine raw HTML UI                                                                                        | Regenerate & commit via `backstop approve` in a dedicated commit after Green passes all gates.                                                                                                                                                                                                        |

---

## 3. Red Split Plan (Disjoint Files — Parallelizable)

Red runs in two short waves so shared identities and harnesses land first, then 4 parallel tester workers write disjoint test suites with **zero overlapping files**, followed by one `chore(lock)` commit:

### Wave R0 — Shared Harness & Registry Wiring (1 worker, sequential prerequisite)

- **Owned files (disjoint):**
  - `scripts/spec-coverage.mjs`, `scripts/spec-coverage.test.mjs`
  - `apps/web/src/shared/ui/test-ids.ts`
  - `apps/web/src/test/fake-series-server.ts`
  - `apps/web/e2e/support/oracles.ts` (additive Series selector support for `expectAlignment`, `expectCardsFitViewport`, `expectExplainTooltips`)
  - `apps/web/e2e/support/series.ts` (migrate helpers to `UI`/`TID`)
  - `apps/web/e2e/support/series-profiles.ts` (new: `nominal`, `boundary`, `stress` series seeders)
- **Done when:** `pnpm --filter @aio/web typecheck` passes and `scripts/spec-coverage.test.mjs` passes.

### Wave R1 — Parallel Red Test Suites (4 workers, strictly disjoint file sets)

| Worker           | Scope & Test-List Rows                                                                                                                              | Exclusively Owned Files                                                                                                                                                                                                                                                                                                                                                                                            |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **R1-list-ut**   | Series list UT + shared status UT + pure helper UT (`TL-S001`, `TL-S002`, `TL-S003`)                                                                | `apps/web/src/shared/ui/EntityStatusBadge.test.ts` (Series cases), `apps/web/src/features/series-list/ChannelSeriesSection.test.tsx`, `apps/web/src/features/series-detail/series-detail-helpers.test.ts`                                                                                                                                                                                                          |
| **R1-detail-ut** | Series detail UT: header/profile/delete, `EditSeriesModal`, plan/checklist/episodes, SSE/live/pending/error, tooltips/toasts (`TL-S005`..`TL-S009`) | `apps/web/src/features/series-detail/SeriesDetailPage.header.test.tsx`, `apps/web/src/features/series-detail/EditSeriesModal.test.tsx`, `apps/web/src/features/series-detail/SeriesDetailPage.test.tsx`, `apps/web/src/features/series-detail/SeriesDetailPage.sse.test.tsx` (replaces `scenarios`/`round2`/`round3`/`round5`), `apps/web/src/features/series-detail/SeriesDetailPage.explain.test.tsx`            |
| **R1-stories**   | Storybook `ui` + `visual` stories & `play` functions (`TL-S004`, `TL-S010`, `TL-S011`)                                                              | `apps/web/src/features/series-list/ChannelSeriesSection.stories.tsx`, `apps/web/src/features/series-detail/SeriesDetailPage.stories.tsx`, `apps/web/src/features/series-detail/SeriesDetailOverlays.stories.tsx`                                                                                                                                                                                                   |
| **R1-e2e**       | Playwright journeys + pairwise quality/oracle suite (`TL-S012`..`TL-S021`)                                                                          | `apps/web/e2e/series-agent-approval.spec.ts`, `apps/web/e2e/series-concurrent-actions.spec.ts`, `apps/web/e2e/series-create-edit.spec.ts`, `apps/web/e2e/series-delete.spec.ts`, `apps/web/e2e/series-live-update.spec.ts`, `apps/web/e2e/series-proposed-detail.spec.ts`, `apps/web/e2e/series-replayed-pause.spec.ts`, `apps/web/e2e/series-rework-custom-fields.spec.ts`, `apps/web/e2e/series-quality.spec.ts` |

### Wave R2 — Red Gate & Lock (coordinator / single tester)

- Verify every new/updated test fails on current pre-Mantine code for the exact stated Studio desk reason.
- Run `pnpm typecheck && pnpm lint && pnpm test:structure && node scripts/spec-coverage.mjs` (0 spec, layer, `ui-ids`, and `ui-checklist` gaps).
- Commit `chore(lock): lock Stage 2 Studio desk Series UI red tests` updating `tests.lock`.

---

## 4. Green Split Plan (By Area — Disjoint Files)

Green never edits any file in `tests.lock`. It runs in two waves so shared primitives land cleanly before feature areas parallelize:

### Wave G0 — Shared Primitives Extension (1 worker)

- **Why first:** Avoids cross-feature imports (`AGENTS.md` layer rule: `features/*` never import another feature!). `AttributeTable` currently lives in `apps/web/src/features/channel-detail/AttributeTable.tsx` — lifting its core into `apps/web/src/shared/ui/` (and re-exporting from `channel-detail`) lets both `EditChannelModal` and `EditSeriesModal` share one `AttributeTable` cleanly!
- **Owned files (disjoint):**
  - `apps/web/src/shared/ui/EntityStatusBadge.tsx` (+ `.module.css`) — add series status map (`none` → `No plan`, `drafting` → `Drafting`, `proposed` → `Proposed`, `approved` → `Approved`, `failed` → `Failed` + `Popover`) & episode status map (`planned`, `scripting`) alongside existing channel map.
  - `apps/web/src/shared/ui/AttributeTable.tsx` (+ `.module.css`) — promote from `channel-detail` and add `'entity-values'` mode (`# · Name · Description (i) · Filled by · Value (i) · ☰` with `Expand`/`Collapse` & `Clear value`), keeping `'channel'` and `'series-episode'` modes 100% intact.
  - `apps/web/src/features/channel-detail/AttributeTable.tsx` — thin re-export of shared `AttributeTable` so zero Channel imports break.
  - `apps/web/src/shared/ui/EntityHeader.tsx` — verify `fields` prop supports optional `ActorChip` / `InfoTip` cleanly (no breaking change to Channel).
- **Gate:** `pnpm --filter @aio/web typecheck && pnpm --filter @aio/web test` (all Channel UT + new `EntityStatusBadge.test.ts` pass).

### Wave G1 — Parallel Feature Implementation (3 workers, strictly disjoint file sets)

| Worker              | Area                                                                                                                  | Exclusively Owned Files (No Test Files!)                                                                                                                                                                                                                                                                             |
| ------------------- | --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **G1-list**         | Series section on `/channels/$channelId` + `NewSeriesModal` + route `<Stack>` wrapper                                 | `apps/web/src/features/series-list/ChannelSeriesSection.tsx`, `apps/web/src/features/series-list/NewSeriesModal.tsx`, `apps/web/src/features/series-list/ChannelSeriesSection.module.css`, `apps/web/src/features/series-list/index.ts`, `apps/web/src/routes/channels/$channelId.tsx`                               |
| **G1-detail-core**  | Series detail helpers, SSE hook, Profile `EntityHeader`, `EditSeriesModal`, `SeriesDetailSkeleton`                    | `apps/web/src/features/series-detail/seriesDetailHelpers.ts`, `apps/web/src/features/series-detail/useSeriesPlanStream.ts`, `apps/web/src/features/series-detail/SeriesDetailSkeleton.tsx`, `apps/web/src/features/series-detail/EditSeriesModal.tsx`, `apps/web/src/features/series-detail/seriesDetail.module.css` |
| **G1-detail-cards** | `SeriesActivityZone` (`Timeline`), `SeriesPlanCard` + `ReworkPlanModal`, `SeriesChecklistCard`, `PlannedEpisodesCard` | `apps/web/src/features/series-detail/SeriesActivityZone.tsx`, `apps/web/src/features/series-detail/SeriesPlanCard.tsx`, `apps/web/src/features/series-detail/ReworkPlanModal.tsx`, `apps/web/src/features/series-detail/SeriesChecklistCard.tsx`, `apps/web/src/features/series-detail/PlannedEpisodesCard.tsx`      |

### Wave G2 — Composition, Visual Baselines & Full Gates (1 worker)

- **Owned files:** `apps/web/src/features/series-detail/SeriesDetailPage.tsx`, `apps/web/src/features/series-detail/index.ts`, `apps/web/src/routes/channels/$channelId_.series.$seriesId.tsx`.
- Wire `SeriesDetailPage` cleanly from `G1-detail-core` + `G1-detail-cards` components (`useSeriesPlanStream`, `EntityHeader`, `SeriesActivityZone`, `SeriesPlanCard`, `SeriesChecklistCard`, `PlannedEpisodesCard`, `EditSeriesModal`, `ReworkPlanModal`).
- Run full gates:
  1. `pnpm verify` (typecheck, lint, `css:colors`, `test:structure`, `spec:coverage`, build, UT, IT)
  2. `pnpm verify:e2e` (API e2e, Playwright including `series-quality.spec.ts` + all Channel e2e, Storybook Vitest addon)
  3. Inspect rendered Storybook captures and commit approved Series BackstopJS baselines via `backstop approve` (`test(visual): approve Studio desk Series baselines`).
- **Post-green:** Independent reviewer executes manual charters `CH-A1..CH-H3` on rendered pages; tester lands seeded faults `SF-S01..SF-S10` under `scripts/seeded-faults/` and locks them in `tests.lock`.
