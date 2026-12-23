# Playbook UI test list

Stage 3 covers `/playbook` (global library) and `/playbook/$moveId` (move detail + Remotion preview) on the Studio desk guideline. The shared header renders `UI.channelSwitcher` (D15) without filtering the global library. Apply example mapping, SFDIPOT, EP/BVA, per-component state tables, pairwise contexts, shared data profiles, quality oracles, and seeded faults before Red. Scenarios and declared layers live in [the Playbook UI spec](specs/playbook-ui/spec.md) (`REQ-playbook-ui-001`–`010`) and core [UI and preview spec](specs/playbook-ui-and-preview/spec.md) (`REQ-playbook-013`–`015`). Dialog save classifications are in [guideline additions](guideline-additions.md).

## Example maps

| REQ                 | Rules and examples / questions                                                                                                                                                                       |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| REQ-playbook-013    | Global `/playbook` navigation without channel; active move cards + `No moves yet`; `playbook.resolveSceneNeed` with toast feedback and pulled/created outcome.                                       |
| REQ-playbook-014    | Version switcher clearing stale events; async Approve through `building`; structural failure vs checklist exhaustion; SSE reconnect/`afterSeq`/foreign `runId`; global pending lock; error re-read.  |
| REQ-playbook-015    | Deterministic 30 fps beat frames from `PLAYBOOK_DEFAULTS.timing` + `holdSec`; fixed `MovePreviewComposition` with `data-beat="<name>"`; variant & MoveUse source switchers; zero dynamic TSX.        |
| REQ-playbook-ui-001 | Sidebar `Playbook` always enabled and active on detail (no `Breadcrumbs`); D15 `UI.channelSwitcher` does not filter; loading/error/empty/populated flat `ClickableCard`s; `Show more`/`Show less`.   |
| REQ-playbook-ui-002 | `Test scene need` in `EditorModal`; validation (intent/feel/materialKinds); `pulled` closes + `Move matched` + focused banner; `created` closes + `Move created` + navigate; pending & dirty close.  |
| REQ-playbook-ui-003 | `EntityHeader` profile + `Version` `Select`; dot-form status pills + click `(i)` status info; single primary button; in-place `Reject` confirm (`Confirm reject`/`Cancel`); tablet 768/800 fit.      |
| REQ-playbook-ui-004 | Conditional `MoveActivityZone` (omitted when idle); `Timeline` canonical `Code` steps; `#move-checklist` anchors; structural `Retry` vs `Revise move`; SSE backoff/dedupe/foreign-run; pending lock. |
| REQ-playbook-ui-005 | Mantine `Select` `Variant` & `Preview source`; version-switch reset; `sample: null` placeholder slots; responsive 16:9 fit 320–1440px in light/dark; click `(i)` info (no inline subtitle).          |
| REQ-playbook-ui-006 | Flat shared-grid `Slots` & `Beats`; scoped `Move checklist` with expandable rows + turning decorative caret; flat `Move uses` (no nested cards); `Add move use` hidden on `rejected`; no counts.     |
| REQ-playbook-ui-007 | `Revise move` & `Add move use` `EditorModal`s (`RULE-dialog-save` trigger/creation); dirty-close confirm; mobile full-screen + sticky footer; top-left (`RULE-toast-place`) desktop page toasts.     |
| REQ-playbook-ui-008 | Phosphor icons only; Studio desk token grammar (`EntityStatusBadge`, `CategoryText`, `Code`, icon-only `ActorChip`); `expectRowRhythm` across all repeated lists; light/dark & OS-dark parity.       |
| REQ-playbook-ui-009 | Click-only `(i)` `Popover`/`Drawer` + `Escape` focus return; zero inline explainer paragraphs; concise sentence-case copy & toasts; colour-only hover (`expectHoverColourOnly`).                     |
| REQ-playbook-ui-010 | 320/375px & 200% zoom reflow, `≥44px` touch, `Burger` nav, focus clearance; distinct loading/`NOT_FOUND`/error; explicit absence of row `Menu`, reorder grip, D17/D18 switch, and passive writes.    |

## SFDIPOT

| Dimension  | Coverage and risks                                                                                                                                                                           |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Structure  | Disjoint `playbook-list` and `playbook-detail` features; `routes -> features -> shared`; no cross-feature imports; no nested cards in `Move uses`; `EntityHeader` + `EditorModal`.           |
| Function   | `resolveSceneNeed` (pulled/created), `buildVersion`, `approveVersion`, `rejectVersion` (in-place confirm), `reviseMove`, `retryMoveBuild`, `createMoveUse`, preview source/variant.          |
| Data       | Empty library, 0/1/3/4/many moves/slots/beats/rounds/checks/uses; 120-char names; 500-char intent/guidance; 2000-char notes; `sample: null`; `reviewRun: null`; rejected versions.           |
| Interfaces | oRPC `playbook.*` via `@orpc/tanstack-query` (`orpc.playbook.*`), resumable SSE `playbook.moveEvents`, `#move-checklist` anchor clearance, `EditorModal` `ToastSlot` vs top-left page toast. |
| Platform   | `320`, `375`, `768`, `800`, `1440` viewports; `light` / `dark`; `mouse` / `keyboard` / `touch`; `200%` zoom; OS-dark first load; `prefers-reduced-motion`; `44px` touch targets.             |
| Operations | Fresh session without channel; channel switching from Playbook; version switching mid-build; two stale tabs racing Approve/Reject; partial refresh failure; reload; cancel confirm.          |
| Time       | Pending lock suppressing double-submit; SSE exponential backoff (`250ms`→`5s`) & empty-close loops; replayed `awaiting_approval` after Approve; foreign `runId` arrival; toast timing.       |

## EP / BVA

| Dimension         | Partitions and boundaries (from `packages/contract/src/playbook-schemas.ts`)                                                                          |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Move name         | 1 char, nominal (`"Number Lands"`), 120 chars (`MOVE_NAME_MAX_CHARS`), long unbroken token; digits forbidden at contract (`MoveNameSchema`).          |
| Move key          | kebab-case 1..80 chars (`MOVE_KEY_MAX_CHARS`), rendered in mono `Code`.                                                                               |
| Intent / feel     | `intent`: 0/whitespace invalid, 1, nominal, 500 chars (`MOVE_INTENT_MAX_CHARS`), 501 invalid; `feel`: 0/whitespace invalid, 1, 120, 121.              |
| Guidance          | `useWhen` / `avoidWhen`: empty (`""`), short, 500 chars (`MOVE_GUIDANCE_MAX_CHARS`), 260-char unbroken URL (tests `FadeClamp` + reflow).              |
| Revision notes    | 0/whitespace invalid, 1, nominal, 2000 chars (`MOVE_NOTES_MAX_CHARS`), 2001 invalid.                                                                  |
| Cut ref           | 0/whitespace invalid, 1, nominal (`"cut_09"`), 120 chars, 121 invalid.                                                                                |
| Material kinds    | 0 checked (invalid), 1 checked (`["figure"]`), all 5 checked (`filing-excerpt`, `figure`, `series`, `headline`, `phrase`).                            |
| Evidence types    | Each of 5 enums (`source-proof`, `mechanism`, `magnitude`, `consequence`, `context`); 1 vs all 5 on a card.                                           |
| Active moves      | 0 (`No moves yet`), 1, 3, 4, 12 (bounded `Show more`/`Show less`, zero counts); rejected-only excluded.                                               |
| Versions          | 1, 2, 5 versions (newest first in `Version` `Select`; mix of `approved`, `proposed`, `rejected`, `building`).                                         |
| Slots / beats     | Slots: 0, 1, 3, 6 (`maxChars: null` vs positive int, `required: true/false`); Beats: 1, 3, 6 (`fast`/`moderate`/`slow`, `holdSec` 0.1..30).           |
| Move checklist    | `reviewRun: null` (`No review run yet`), 1 round passed, 3 rounds failed (exhausted), 0/1/4/8 checks, long unbroken check `note`.                     |
| Move uses         | 0 (`No cut uses it yet`), 1, 3, 6 pinned uses; `rejected` version hides `Add move use`.                                                               |
| Lifecycle × build | `proposed × {idle, building, ready(passed), ready(unpassed), failed(transient), failed(checklist-exhausted)}`, `approved × ready`, `rejected × idle`. |
| SSE stream        | `seq` 1..N, duplicate `seq <= highestSeq`, foreign `runId`, first-subscribe error, empty-close loop, replayed `awaiting_approval` on resume.          |

## Shared data profiles

Reuse `apps/web/e2e/support/profiles.ts` conventions with a dedicated `apps/web/e2e/support/playbook-profiles.ts` (and UT/Storybook mirror `apps/web/src/test/playbook-fixtures.ts`):

- **`nominal`**: 3 active moves (`Number Lands` `v1` approved, `Mechanism Flow` `v2` proposed+ready with 2 versions, `Context Frame` `v1` proposed+idle); 2 slots, 2 beats, 1 passing 4-check round, 1 sample, 1 recorded `MoveUse`.
- **`boundary`**: 0 moves (empty library); 1-char name/cutRef; `sample: null`; `reviewRun: null`; `useWhen: ""`, `avoidWhen: ""`; 0 slots, 1 beat; `rejected` version; 1-check failed round.
- **`stress`**: 12 active moves; 120-char move name; 500-char intent with 260-char unbroken URL; 5 versions (including one `building` and one `rejected`); 6 slots + 6 beats; 3 review rounds × 6 checks with 300-char notes; 6 `MoveUse` rows with long fills.

## Interactive state tables

Run `expectRowRhythm`, `expectReflow`, `expectNoClippedText`, `expectTouchTargets44`, `expectLayersInViewport`, `expectAnchorsResolve`, `expectToastsClearOfDialog`, `expectToastsTopLeft`, `expectNoInnerScrollbars`, `expectModalFooterVisible`, `expectHoverColourOnly`, `expectNoHoverOnlyLayers`, `expectFocusNotObscured`, and `expectAxeClean` across every reachable state in the pairwise contexts. Inapplicable states are marked `n/a`.

| Component                        | Closed / idle                                          | Open / loaded                                                                                                             | Dirty / edited                                              | Pending                                                               | Error / conflict                                                                      |
| -------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Shell & Playbook nav             | No channel: `Playbook` enabled, `Series` disabled.     | `Playbook` links `/playbook`; `aria-current="page"` on list & detail; `UI.channelSwitcher` visible.                       | Switching channel on Playbook routes to `/channels/$id`.    | Channel list loading keeps `Playbook` usable.                         | Stale/missing channel never blocks Playbook navigation.                               |
| Playbook library                 | Route unmounted.                                       | Loading `Skeleton`, empty `No moves yet`, 1/3/4/12 `ClickableCard`s, `Show more`/`Show less`.                             | n/a                                                         | Refresh keeps current list stable.                                    | Specific `Alert` naming failure + server reason.                                      |
| Test scene need modal            | Closed; zero inline form on `/playbook`.               | Open clean (`feel="impact"`, `evidence="magnitude"`, `materialKinds=["figure"]`).                                         | Dirty close confirms (`Discard changes` / `Keep editing`).  | Inputs read-only, submit disabled, pending toast, 1 call.             | Stays open, draft preserved, persistent error in `ToastSlot`.                         |
| Scene need match banner          | Absent before a `pulled` result.                       | Focused banner naming `matchedMove.name`, `v<n>`, `suggestedVariant`, `Open move`.                                        | n/a                                                         | n/a                                                                   | Replaced on next resolution or dismissed cleanly.                                     |
| Move profile & Version           | Loading `Skeleton` or `Move not found`.                | `EntityHeader`, dot status, `CategoryText`, `FadeClamp` intent, `Version` `Select`.                                       | Switching version clears stale SSE events & resets preview. | Action buttons disabled globally while any mutation runs.             | `NOT_FOUND` shows `Open playbook`; load error shows specific `Alert`.                 |
| In-place Reject confirm          | `Reject` button shown on `proposed` versions only.     | `Confirm reject` + `Cancel` inline (no modal).                                                                            | n/a                                                         | Disables all actions until settled.                                   | `Cancel` sends nothing; error re-reads `playbook.getMove` + persistent toast.         |
| MoveActivityZone / SSE           | Omitted completely on `idle`, `approved`, `rejected`.  | `building` (`Timeline`), `ready` (`Review checklist`), `failed` (`Retry` vs `Revise move`).                               | n/a                                                         | `Retry`/`Approve`/`Build` locks all actions; no premature `Approved`. | Backoff reconnect (`Reconnecting to live updates…`), dedupe, foreign `runId` re-read. |
| MovePreviewPlayer                | n/a (always rendered on loaded detail).                | 30 fps `<Player>`, `data-beat`, `Variant` & `Preview source` Mantine `Select`s, `sample: null` placeholders.              | Switching variant/source updates props without API write.   | n/a                                                                   | Never evaluates dynamic TSX; responsive 16:9 across 320–1440px.                       |
| Specification / Checklist / Uses | Collapsed lists (`Show more`), collapsed rows.         | Flat shared-grid rows; expandable checklist & use rows with turning `CaretDownIcon`; `Add move use` hidden on `rejected`. | n/a                                                         | `Add move use` button disabled while detail action pending.           | Scoped strictly to `selectedVersion`; long text expands without inner scroll.         |
| Revise move modal                | Closed; zero inline form; disabled while any building. | Open clean; blank notes invalid.                                                                                          | Dirty close confirms (`Discard changes` / `Keep editing`).  | Inputs read-only, submit disabled, 1 call.                            | Stays open, notes preserved, `ToastSlot` error + `playbook.getMove` re-read.          |
| Add move use modal               | Closed; zero inline form; absent on `rejected`.        | Open clean; blank `Cut ref` invalid; `Variant` defaults to first variant.                                                 | Dirty close confirms (`Discard changes` / `Keep editing`).  | Inputs read-only, submit disabled, 1 call.                            | Stays open, draft preserved, `ToastSlot` error + `playbook.getMove` re-read.          |
| InfoTip (`(i)`) & Toasts         | Closed; casual hover opens nothing.                    | Click/tap/`Enter` opens `Popover`/`Drawer`; `Escape` restores focus; top-left (`RULE-toast-place`) page toast.            | n/a                                                         | Immediate pending toast on explicit writes.                           | Confirmed action + refresh error stay distinct; error toast persistent.               |

## Pairwise context matrix

Cover every pair of values across viewport `{320, 375, 768, 1440}`, scheme `{light, dark}`, input `{mouse, keyboard, touch}`, data `{nominal, stress}`; supplement `800px` tablet, `200%` zoom, OS-dark first load, and `prefers-reduced-motion`.

| Context | Viewport | Scheme | Input    | Data    |
| ------- | -------- | ------ | -------- | ------- |
| CTX-01  | 320      | light  | mouse    | nominal |
| CTX-02  | 320      | light  | mouse    | stress  |
| CTX-03  | 320      | light  | keyboard | nominal |
| CTX-04  | 320      | light  | keyboard | stress  |
| CTX-05  | 320      | light  | touch    | nominal |
| CTX-06  | 320      | light  | touch    | stress  |
| CTX-07  | 320      | dark   | mouse    | nominal |
| CTX-08  | 320      | dark   | mouse    | stress  |
| CTX-09  | 320      | dark   | keyboard | nominal |
| CTX-10  | 320      | dark   | keyboard | stress  |
| CTX-11  | 320      | dark   | touch    | nominal |
| CTX-12  | 320      | dark   | touch    | stress  |
| CTX-13  | 375      | light  | mouse    | nominal |
| CTX-14  | 375      | light  | mouse    | stress  |
| CTX-15  | 375      | light  | keyboard | nominal |
| CTX-16  | 375      | light  | keyboard | stress  |
| CTX-17  | 375      | light  | touch    | nominal |
| CTX-18  | 375      | light  | touch    | stress  |
| CTX-19  | 375      | dark   | mouse    | nominal |
| CTX-20  | 375      | dark   | mouse    | stress  |
| CTX-21  | 375      | dark   | keyboard | nominal |
| CTX-22  | 375      | dark   | keyboard | stress  |
| CTX-23  | 375      | dark   | touch    | nominal |
| CTX-24  | 375      | dark   | touch    | stress  |
| CTX-25  | 768      | light  | mouse    | nominal |
| CTX-26  | 768      | light  | mouse    | stress  |
| CTX-27  | 768      | light  | keyboard | nominal |
| CTX-28  | 768      | light  | keyboard | stress  |
| CTX-29  | 768      | light  | touch    | nominal |
| CTX-30  | 768      | light  | touch    | stress  |
| CTX-31  | 768      | dark   | mouse    | nominal |
| CTX-32  | 768      | dark   | mouse    | stress  |
| CTX-33  | 768      | dark   | keyboard | nominal |
| CTX-34  | 768      | dark   | keyboard | stress  |
| CTX-35  | 768      | dark   | touch    | nominal |
| CTX-36  | 768      | dark   | touch    | stress  |
| CTX-37  | 1440     | light  | mouse    | nominal |
| CTX-38  | 1440     | light  | mouse    | stress  |
| CTX-39  | 1440     | light  | keyboard | nominal |
| CTX-40  | 1440     | light  | keyboard | stress  |
| CTX-41  | 1440     | light  | touch    | nominal |
| CTX-42  | 1440     | light  | touch    | stress  |
| CTX-43  | 1440     | dark   | mouse    | nominal |
| CTX-44  | 1440     | dark   | mouse    | stress  |
| CTX-45  | 1440     | dark   | keyboard | nominal |
| CTX-46  | 1440     | dark   | keyboard | stress  |
| CTX-47  | 1440     | dark   | touch    | nominal |
| CTX-48  | 1440     | dark   | touch    | stress  |

## Quality oracles and checklist

Run shared oracles in every reachable state (not only at rest): `expectReflow`, `expectNoClippedText`, `expectTouchTargets44`, `expectLayersInViewport`, `expectAnchorsResolve`, `expectToastsClearOfDialog`, `expectToastsTopLeft`, `expectNoInnerScrollbars`, `expectModalFooterVisible`, `expectHoverColourOnly`, `expectNoHoverOnlyLayers`, `expectFocusNotObscured`, `expectRowRhythm`, `expectAlignment`, `expectTokenForms`, `expectSentenceCase`, `expectNoCounts`, `expectMinFontSize`, `expectDocumentTitleAndNo404s`, and `expectAxeClean`. Tag automated `docs/ui-checklist.md` ⛔ tests with `[UIC-<id>]` and execute manual charters `CH-A1`, `CH-A7`, `CH-C1`, `CH-D4`, `CH-E2`, `CH-F1`, `CH-H2`, `CH-H3` in both light and dark. Never approve visual baselines automatically.

## Existing Playbook tests — 7 forbidden CSS locator files to rewrite in Red

The pre-Studio-desk Playbook tests and helpers contain forbidden CSS class and structural tag locators across **7 files** (plus `[data-beat]` checks in `MovePreviewPlayer.test.tsx` / `MovePreviewPlayer.stories.tsx` which remain valid for `REQ-playbook-015` M2 `data-beat="<name>"` attribute assertions). Every file below is a mandatory red-phase rewrite item, migrating to `UI` / `TID` from `specs/changes/playbook/ui-ids.md` (with coordinator approval for any locked test file in `tests.lock`):

| #   | File                                                                   | Forbidden locators today                                                                                                                                                                                                                                           | Red-phase replacement (`ui-ids.md`)                                                                                                                                                                                                                   |
| --- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `apps/web/e2e/support/playbook.ts`                                     | `.channel-card` (L426), `.panel` (L431), `.page__header` (L436), `.badge.nth(1)` / `.badge.nth(2)` (L440, L444), `section[aria-label="Live Build Steps"] li` (L458), `section[aria-label="Move Checklist" \| "Move Uses" \| "Version History"]` (L463, L468, L478) | `TID.playbookMoveCard`, `UI.movePreviewSection`, `UI.moveDetailHeading` / `EntityHeader` scope, `TID.entityStatusBadge` / `TID.moveBuildStatusBadge`, `TID.moveActivityStep`, `UI.moveChecklistSection`, `UI.moveUsesSection`, `UI.moveVersionSelect` |
| 2   | `apps/web/e2e/playbook-library.spec.ts`                                | `card.locator('.badge')` (L125–127), `page.locator('.channel-card')` (L129)                                                                                                                                                                                        | `TID.playbookMoveCard`, `TID.entityStatusBadge`, `TID.categoryText`, and role/text assertions inside the scoped card                                                                                                                                  |
| 3   | `apps/web/e2e/playbook-live-update.spec.ts`                            | `liveSteps(page).locator('.badge')` (L90, L107, L111), `page.locator('section[aria-label="Build Failure"]')` (L212, L234, L327, L371), `failure.locator('code')` (L214, L329)                                                                                      | `UI.moveActivitySection`, `TID.moveActivityStep`, `TID.moveFailedTaskCode`                                                                                                                                                                            |
| 4   | `apps/web/e2e/playbook-concurrent-actions.spec.ts`                     | `section[aria-label="Live Build Steps"]` & `li` (L72, L137, L208, L215), `section[aria-label="Build Failure"]` (L82), `.toast--error` (L158)                                                                                                                       | `UI.moveActivitySection`, `TID.moveActivityStep`, `UI.toastRegion` + `TID.toastItem` (`data-toast-status="error"`)                                                                                                                                    |
| 5   | `apps/web/e2e/playbook-preview-and-revise.spec.ts`                     | `moveUses(page).locator('li')` (L71, L121), `recorded.locator('.badge')` (L73), `page.locator('section[aria-label="Revise Move"]')` (L90)                                                                                                                          | `TID.moveUseRow`, `UI.reviseMoveModal` (opened via `UI.reviseMoveButton`), `UI.movePreviewSection` (keep `[data-beat="land"]` per `REQ-playbook-015` M2)                                                                                              |
| 6   | `apps/web/src/features/playbook-list/PlaybookListPage.stories.tsx`     | `status.querySelector('.toast--pending')` (L175, L216, L353), `status.querySelector('.toast--error')` (L217, L352)                                                                                                                                                 | `TID.toastItem` with `data-toast-status` / `UI.toastRegion`                                                                                                                                                                                           |
| 7   | `apps/web/src/features/playbook-detail/PlaybookDetailPage.stories.tsx` | `getByRole('region', { name: 'Live Build Steps' }).querySelectorAll('li')` (L360), `getByRole('region', { name: 'Move Uses' }).querySelectorAll('li')` (L486), `status.querySelector('.toast--error')` (L735, L784, L838)                                          | `TID.moveActivityStep`, `TID.moveUseRow`, `TID.toastItem` (`data-toast-status="error"`)                                                                                                                                                               |

## Master test list

| ID      | Layer     | Coverage                                                                                                                                                                                                                                                                                                                                                         |
| ------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TL-P001 | UT        | Pure helpers: `isChecklistExhaustedFailure`, status label/colour map, 30 fps beat frame calculator (`REQ-playbook-015.S1`).                                                                                                                                                                                                                                      |
| TL-P002 | UT        | Shell navigation: sidebar `Playbook` enabled without channel, active on detail (no `Breadcrumbs`), D15 `UI.channelSwitcher` routing.                                                                                                                                                                                                                             |
| TL-P003 | UT        | `PlaybookListPage`: loading, error, empty `No moves yet`, populated `ClickableCard`s, token forms, `Show more`/`Show less`, no counts.                                                                                                                                                                                                                           |
| TL-P004 | UT        | `TestSceneNeedModal`: `@mantine/form` validation, pending lock, `pulled` banner + focus, `created` navigation, refusal & dirty close.                                                                                                                                                                                                                            |
| TL-P005 | UI/visual | `PlaybookListPage` stories + `play` functions: empty, loading, error, populated, stress bounded list, `TestSceneNeedModal` open/pending/error/pulled, light & dark.                                                                                                                                                                                              |
| TL-P006 | UT        | `PlaybookDetailPage` profile: `EntityHeader`, `h1`, dot statuses, `Version` switcher clearing stale events, in-place `Reject` confirm/cancel, disallowed actions hidden.                                                                                                                                                                                         |
| TL-P007 | UT        | `MoveActivityZone` & SSE scenarios: omitted when idle, live `Timeline` steps, waiting anchor, transient `Retry` vs checklist-exhausted `Revise move`, reconnect backoff, dedupe, foreign `runId`, replayed `awaiting_approval`, global pending lock, error re-read & refresh-error separation.                                                                   |
| TL-P008 | UT        | `MovePreviewPlayer`: 30 fps composition, `data-beat`, `Variant` & `Preview source` Mantine `Select`s, version-switch reset, `sample: null` placeholders, zero dynamic TSX.                                                                                                                                                                                       |
| TL-P009 | UT        | `Specification`, `Move checklist`, `Move uses`: flat shared-grid rows, scoped checklist + expandable caret row, flat uses (no nested cards), `Add move use` hidden on `rejected`, `Show more`/`Show less`, zero counts.                                                                                                                                          |
| TL-P010 | UT        | `ReviseMoveModal` & `AddMoveUseModal`: validation, pending/building guards, `RULE-dialog-save` close/toast/focus, dirty-close confirm, refusal draft preservation, mobile `data-full-screen`.                                                                                                                                                                    |
| TL-P011 | UT        | Token forms, Phosphor icons, click-only `(i)` explanations + `Escape` focus return, concise copy, absence of row menus/reorder grips/review switches/passive writes.                                                                                                                                                                                             |
| TL-P012 | UI/visual | `PlaybookDetailPage` stories + `play` functions: loading, `NOT_FOUND`, load error, `proposed+idle`, `proposed+building`, `reconnecting`, `proposed+ready`, `approved`, `rejected`, `failed(transient)`, `failed(checklist-exhausted)`, `Reject` in-place confirm, `ReviseMoveModal`, `AddMoveUseModal`, stress detail, mobile 320 modals, light & dark.          |
| TL-P013 | UI/visual | `MovePreviewPlayer` stories + `play` functions: sample default, variant switched, MoveUse source selected, `sample: null` placeholder slots, light & dark.                                                                                                                                                                                                       |
| TL-P014 | web-e2e   | `playbook-library.spec.ts` (rewritten): global access without channel, D15 channel switcher non-filtering & navigation, empty/populated cards, `Test scene need` pulled & created journeys, bounded disclosure.                                                                                                                                                  |
| TL-P015 | web-e2e   | `playbook-live-update.spec.ts` (rewritten): `Build version`, live `Timeline` steps, SSE drop/reconnect/`afterSeq`, foreign `runId`, async `Approve` (no premature `Approved`, replayed `awaiting_approval`), transient `Retry`, checklist-exhausted `Revise move` + `#move-checklist` anchor.                                                                    |
| TL-P016 | web-e2e   | `playbook-concurrent-actions.spec.ts` (rewritten): stale two-tab race (`CONFLICT` re-read), global pending lock, in-place `Reject` cancel/confirm, version-switch clearing stale events, confirmed action + failed refresh separation.                                                                                                                           |
| TL-P017 | web-e2e   | `playbook-preview-and-revise.spec.ts` (rewritten): Remotion preview `data-beat`, `Variant` & `Preview source` selects, `Add move use` modal creation & pinning across `Revise move` modal, `Move uses` flat rows, `rejected` hides `Add move use`.                                                                                                               |
| TL-P018 | web-e2e   | `playbook-oracles.spec.ts` (new): pairwise contexts (`CTX-01`..`CTX-48`), `800px` tablet, `200%` zoom, OS-dark first load, colour scheme toggle, click-only `(i)` explanations, hover colour-only, `expectRowRhythm`, `expectNoInnerScrollbars`, `expectModalFooterVisible`, `expectToastsTopLeft`, absence of row menus/reorder/review switches/passive writes. |
| TL-P019 | manual    | `CH-A1` hierarchy and primary action scan on `/playbook` and `/playbook/$moveId`.                                                                                                                                                                                                                                                                                |
| TL-P020 | manual    | `CH-A7` layer map and max depth 2 audit.                                                                                                                                                                                                                                                                                                                         |
| TL-P021 | manual    | `CH-C1` primary vs peer action visual weight.                                                                                                                                                                                                                                                                                                                    |
| TL-P022 | manual    | `CH-D4` zero explainer paragraphs and concise consequence copy audit.                                                                                                                                                                                                                                                                                            |
| TL-P023 | manual    | `CH-E2` visible `:focus-visible` ring contrast and header clearance walk.                                                                                                                                                                                                                                                                                        |
| TL-P024 | manual    | `CH-F1` Studio desk and Mantine theme token hygiene audit.                                                                                                                                                                                                                                                                                                       |
| TL-P025 | manual    | `CH-H2` alignment sweep and row rhythm verification.                                                                                                                                                                                                                                                                                                             |
| TL-P026 | manual    | `CH-H3` status, category, code, and actor token grammar audit.                                                                                                                                                                                                                                                                                                   |

## Seeded-fault plan

After green, prove each guard catches its minimal fault patch:

| ID     | Seeded fault                                                                   | Expected guard                                          |
| ------ | ------------------------------------------------------------------------------ | ------------------------------------------------------- |
| SF-P01 | Disable sidebar `Playbook` when no channel is selected.                        | `REQ-playbook-ui-001.S1` shell navigation test.         |
| SF-P02 | Render `Test scene need` or `Revise move` / `Add move use` form inline.        | `REQ-playbook-ui-002.S1` / `007.S1` modal-only test.    |
| SF-P03 | Show unrequested slot/beat counts on move cards or counts in `Show more`.      | `REQ-playbook-ui-001.S4` / `006.S1` / `expectNoCounts`. |
| SF-P04 | Decide checklist exhaustion from `failedError` text instead of `reviewRun`.    | `REQ-playbook-ui-004.S3` structural failure test.       |
| SF-P05 | Reject a version immediately without in-place confirmation.                    | `REQ-playbook-ui-003.S3` request-count test.            |
| SF-P06 | Show `Approved` optimistically before server confirms `status === 'approved'`. | `REQ-playbook-ui-004.S5` async approve test.            |
| SF-P07 | Nest a bordered `Card` around each `Move uses` row.                            | `REQ-playbook-ui-006.S3` flat-row test.                 |
| SF-P08 | Open `(i)` explanation on hover instead of click/Enter.                        | `REQ-playbook-ui-009.S1` / `expectNoHoverOnlyLayers`.   |
| SF-P09 | Discard a dirty `Test scene need` or `Revise move` draft on `Escape`.          | `REQ-playbook-ui-002.S5` / `007.S3` dirty-close test.   |
| SF-P10 | Add inner `overflow: auto` scrollbar on `Move checklist` or modal body.        | `REQ-playbook-ui-010.S4` / `expectNoInnerScrollbars`.   |
| SF-P11 | Wrap row actions or break equal sibling height at `320px`.                     | `REQ-playbook-ui-008.S2` / `expectRowRhythm`.           |
| SF-P12 | Render a `Pause for review` switch or `Move up` button on Playbook detail.     | `REQ-playbook-ui-010.S3` absence test.                  |
| SF-P13 | Place page toasts top-right on desktop (`1440px`).                             | `REQ-playbook-ui-007.S5` / `expectToastsTopLeft`.       |
| SF-P14 | Break `#move-checklist` anchor scroll clearance under sticky header.           | `REQ-playbook-ui-004.S2` / `expectAnchorsResolve`.      |
| SF-P15 | Fail to clear previous version's live SSE steps on `Version` switch.           | `REQ-playbook-ui-003.S2` version-switch test.           |
| SF-P16 | Render `MoveActivityZone` with an idle placeholder on `proposed + idle`.       | `REQ-playbook-ui-004.S1` conditional activity test.     |

## Exploratory reviewer charters

Inspect empty and populated `/playbook` and every `/playbook/$moveId` lifecycle/build state at `375×667` and `1440×900` in both `light` and `dark`: `CH-A1` hierarchy, `CH-A7` layer map, `CH-C1` action weight and colour-only feedback, `CH-D4` zero explainer paragraphs and concise copy, `CH-E2` focus ring contrast and header clearance, `CH-F1` Mantine/theme hygiene, `CH-H2` alignment and row rhythm, and `CH-H3` token grammar. Exercise all three `EditorModal`s, in-place `Reject` confirm, Remotion preview controls, bounded disclosures, `200%` zoom, and stress data; tick every `docs/ui-checklist.md` item (`[x]`, `[ ]`, `n/a`, `?`).

## P3-RED-API: jobs guard for `playbook-move` runs (own section)

Scenarios `REQ-playbook-018.S3`–`S4` in [playbook-concurrency spec](../specs/playbook-concurrency/spec.md) cover the `P3-R6` guard; this area changes no Playbook page, so the UI rows above stand as written.

| ID      | Layer   | Test file                                                                    | Coverage                                                                                                                                                                                                                          |
| ------- | ------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TL-P027 | ut      | `apps/api/src/application/jobs.service.test.ts`                              | `jobs.approve` / `jobs.cancel` refuse a `playbook-move` run before publishing a control or queueing a resume, and `jobs.get` reports its `kind` and `moveId` (`REQ-playbook-018.S3`, `S4`).                                       |
| TL-P028 | ut      | `apps/web/src/features/job-detail/page/JobDetailPage/JobDetailPage.test.tsx` | `JobDetailPage` renders one `Open move` link to `/playbook/$moveId` and no Approve/Reject/Cancel for a `playbook-move` run at `awaiting_approval` and `running`, and shows neither when the move is gone (`REQ-playbook-018.S4`). |
| TL-P029 | api-e2e | `apps/api/test/e2e/playbook-jobs-guard.e2e-spec.ts`                          | Building, paused, finished, and detached `playbook-move` runs are refused with `CONFLICT`, no resume job, and an unchanged run status; `jobs.get` reports `kind`/`moveId` (`REQ-playbook-018.S3`, `S4`).                          |

Seeded fault for this area (continues the `SF-P` series; `SF-P15`/`SF-P16` stay with the detail area):

| ID     | Seeded fault                                                                    | Expected guard                                                                   |
| ------ | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| SF-P17 | Let `jobs.approve` / `jobs.cancel` accept `playbook-move` runs (guard removed). | `REQ-playbook-018.S3` API e2e test (CAUGHT when the `CONFLICT` assertion fails). |

## Drawer redesign (2026-12-22)

DR1–DR10 supersede conflicting historical modal placement, inner-scroll and stay-open assertions in this test list. Reuse the shared state, boundary and context matrix in `specs/changes/channel/test-list.md` for this feature's editor drawers. Feature-specific successful writes close with a page toast and opener/result focus; errors, conflicts and partial saves preserve drafts. Cover feature-specific save transitions at web-e2e, local dismissal states at UI, and responsive appearances at visual; use the shared reflow, clipping, target, layer, toast and accessibility oracles in every reachable state.
