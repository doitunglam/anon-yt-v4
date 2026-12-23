# Series UI test list

Stage 2 covers `/channels/$channelId/series` and `/channels/$channelId/series/$seriesId`; channel detail has no Series section. The shared header uses `UI.channelSwitcher`. Apply example mapping, SFDIPOT, EP/BVA, state tables, pairwise contexts, shared quality oracles and seeded faults before Red. Scenarios and their declared layers are in [the UI spec](specs/series-ui/spec.md); the API gate plan is in [guideline additions](guideline-additions.md). Save classification is pending owner confirmation.

## Example maps

| REQ               | Rules and examples / questions                                                                                                                                          |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| REQ-series-013    | List only selected channel, create once and close on success; refusal preserves draft. Empty, loading, error and populated lists.                                       |
| REQ-series-014    | Profile, series fields, scoped checklist, proposed slate and materialized episodes; only passing proposed plan can be approved; no optimistic episodes.                 |
| REQ-series-015    | Live SSE, replay and reconnect, foreign-run events, exact failure/retry, rework, global pending lock and error re-read.                                                 |
| REQ-series-ui-001 | Disabled Series plus focus tooltip before channel selection; enabled link afterward; switching channel; list/create/dirty/refusal; no Series section on channel detail. |
| REQ-series-ui-002 | Identity, unset field focus, inline delete and in-place confirmation, tablet fit.                                                                                       |
| REQ-series-ui-003 | Five status labels including No plan, click-open failure detail, icon-only Agent/You with accessible names.                                                             |
| REQ-series-ui-004 | Edit basics and fields independently/together; save clean-open, dirty close, partial save, owner may edit ai, agent cannot write owner, episode values deferred.        |
| REQ-series-ui-005 | Idle has no activity, drafting has live steps, waiting/failure anchors, reconnect/backoff and foreign run.                                                              |
| REQ-series-ui-006 | Proposed slate before approval, empty planned episodes, approval materializes only on server response, unpassed gate and rework dialog success.                         |
| REQ-series-ui-007 | Scoped multi-round checklist, ordered flat episodes, bounded disclosure, long text click expansion, no counts.                                                          |
| REQ-series-ui-008 | Phosphor and accessible actor tokens, ±1px resting row heights, responsive single-line controls and attribute rest/edit alignment.                                      |
| REQ-series-ui-009 | Click-only info, one explanation, concise toasts; exceptions only disabled Series navigation and D13 review Switch.                                                     |
| REQ-series-ui-010 | Reflow, focus, touch, one/two inline actions, 3+ menu, grip-only reorder, conditional D13 Switch, dialog save classes.                                                  |

## SFDIPOT

| Dimension  | Coverage and risks                                                                                                                                     |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Structure  | Separate shell/list/detail; no cross-feature imports or nested row cards; profile, activity, plan, checklist and episodes remain separately scannable. |
| Function   | Create/edit/delete, generate/approve/rework/retry, disclosure, keyboard reorder and actor gate; dirty drafts, pending locks and retry eligibility.     |
| Data       | Empty, boundaries, long unbroken strings, mixed field types and actors, stale/removed definitions, failed checks and kept episodes.                    |
| Interfaces | oRPC channel/series, trusted actor, transactional field writes, SSE run/sequence, anchors below header, dialog ToastSlot and page toast.               |
| Platform   | 320/375/768/1440, light/dark, mouse/keyboard/touch, 200% zoom, OS-dark first load, reduced motion and 44px targets.                                    |
| Operations | Fresh channel, switching channels, reload, two stale tabs, concurrent approval/rework, partial save, delete/cancel, navigate with open dialog.         |
| Time       | Pending duplicate suppression, reconnect backoff and empty close, replay after approval, delayed results, stale event, toast lifetime and focus.       |

## EP / BVA

| Dimension        | Partitions and boundaries                                                                                                                   |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Series title     | 0 invalid, 1, nominal, 120 characters, 160 valid and 161 invalid; long unbroken token.                                                      |
| Topic / value    | empty, short, 120 characters, 260-character unbroken URL, 2000/2001 topic boundary; verify fade/expansion or table ellipsis as appropriate. |
| Episode target   | 0 invalid, 1, default 5, 20 valid, 21 invalid.                                                                                              |
| Series list      | 0, 1, 3, 4, many; loading and error; no counts in UI.                                                                                       |
| Proposed ideas   | 0, 1, 3, 4, many; only proposed slate before approval.                                                                                      |
| Planned episodes | 0, 1, 3, 4, many including a kept scripting episode; no premature materialization.                                                          |
| Checklist        | 0/1/many rounds and 0/1/4/5/6/many checks, passed/failed, notes and long text.                                                              |
| Fields           | 0/1/3/many active, removed definitions, text/lines, empty/unset, owner/ai; owner and trusted agent writes, clear and mixed patch.           |
| Plan state       | none valid/invalid channel, drafting, proposed passed/unpassed, approved, task failure and checklist failure with misleading error text.    |
| SSE              | duplicate/next/foreign run sequence, empty closes, reconnect errors/backoff, resumed run and replayed approval pause.                       |

## Interactive state tables

Run `expectRowRhythm`, reflow, clipping, touch, layers, focus, axe and toast oracles for every reachable state, across the applicable pairwise contexts. Inapplicable states are explicitly n/a, not silently omitted.

| Component              | Closed / idle                                         | Open / loaded                                                                                          | Dirty / edited                                          | Pending                                                   | Error / conflict                                                                 |
| ---------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------- | --------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Header and Series nav  | No channel: Series disabled; focus exposes tooltip.   | Select is searchable, keyboard accessible; select channel enables Series and route tracks it.          | Selection persists if valid; deleted selection clears.  | Channel list loading keeps state safe.                    | Failed load and stale channel do not route to missing entity.                    |
| Series list            | Page not mounted.                                     | Loading, empty, 1/3/4/many rows, bounded Show more/less; detail link.                                  | n/a                                                     | Refresh retains meaningful state.                         | Specific list failure and recovery.                                              |
| New series             | Closed, no inline form.                               | Open clean, default count and validation.                                                              | Dirty close offers Keep editing/Discard changes.        | Single request and disabled submit on double activation.  | Persistent specific error and preserved draft; conflict adds nothing.            |
| Profile / delete       | Profile with unset and filled fields; no edit inline. | Add value focuses editor; info opens by click; inline delete opens confirmation.                       | n/a                                                     | Confirm disables actions until settled.                   | Cancel sends nothing; failure keeps server state and error.                      |
| Edit series            | Closed or clean with No changes.                      | Opens focused on requested value; table one-line ellipsis at rest, click/focus expands and top-aligns. | Basics and values, clear, owner and ai; close confirms. | Only dirty endpoints called and duplicate submit blocked. | Preserve failed draft after partial save; re-read and expose conflict.           |
| Activity / stream      | Absent when idle.                                     | Drafting, waiting, task failure and checklist failure; anchor resolves.                                | n/a                                                     | Retry/rework disables competing actions.                  | Disconnect/backoff, replay, foreign run, refresh failure; server truth wins.     |
| Series plan / approval | No plan or closed disclosure.                         | Proposed slate, collapsed/expanded; unpassed hides approval.                                           | n/a                                                     | Approving is not optimistic.                              | Refusal links to channel plan; failed request re-reads.                          |
| Rework plan            | Closed.                                               | Open clean, empty notes invalid.                                                                       | Draft notes; discard or keep.                           | One submit, controls disabled.                            | Preserve notes after failure/conflict; success closes and focuses result.        |
| Checklist / episodes   | Empty/collapsed.                                      | Scoped rounds/checks and ordered flat episodes; Show more/less, click details.                         | n/a                                                     | Approval does not invent rows.                            | Long content fits, no other series data leaks.                                   |
| Status / info          | No casual hover explanation; status remains readable. | Click/tap/Enter info opens Popover/Drawer, Escape returns focus.                                       | n/a                                                     | n/a                                                       | Missing/long details stay within viewport.                                       |
| Row actions / reorder  | Rest with one or two inline actions or 3+ Menu.       | Menu actions and keyboard grip accessible.                                                             | Drag or Space/arrows updates draft order.               | CAS disables control.                                     | Conflict/error rolls back to server order; never Move up/down.                   |
| Review Switch if shown | Correct checked mode.                                 | Focus/hover specified consequence tooltip.                                                             | Toggle switches owner/auto.                             | One per step disabled during CAS.                         | Roll back on failure, no duplicate controls.                                     |
| Toast                  | No toast.                                             | Success uses concise copy in proper page/dialog slot.                                                  | n/a                                                     | Immediate pending toast.                                  | Persistent specific error; confirmed success plus refresh error remain distinct. |

## Pairwise context matrix

Cover every pair of values across viewport {320, 375, 768, 1440}, scheme {light, dark}, input {mouse, keyboard, touch}, data {nominal, stress}; supplement 800px, 200% zoom, OS dark and reduced motion. Apply each applicable state table and oracle, not only resting views.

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

Use shared `expectReflow`, `expectNoClippedText`, `expectTouchTargets44`, `expectLayersInViewport`, `expectAnchorsResolve`, `expectToastsClearOfDialog`, `expectCardsFitViewport`, `expectAxeClean`, `expectRowRhythm`, focus and alignment checks. Bound cards and modals with shared fade, with only document or full-viewport modal root scrolling. Keep modal footers visible. Attribute-table rest cells use ellipsis, not fade. Validate touch and keyboard parity; no CSS selector, DOM structure or unregistered identity. Test every state in Storybook with play functions and applicable visual captures; apply `docs/ui-checklist.md` ⛔ tags and manual charters A1, A7, C1, D4, E2, F1, H2 and H3, both schemes. Use real viewport checks and never approve baselines automatically.

## Master test list

Existing TL-S IDs are retained for all still-applicable technique rows; paths are assigned during the Series sync according to current feature layout and test lock ownership.

| ID      | Layer         | Coverage                                                                                                                          |
| ------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| TL-S001 | UT            | Status map and actor marker, reduced motion, boundary/mutation.                                                                   |
| TL-S002 | UT            | Pure checklist-exhaustion / failure recovery helper and mutation.                                                                 |
| TL-S003 | UT            | List, create validation, routing and refusal.                                                                                     |
| TL-S004 | UI/visual     | List and New series state-table stories and plays.                                                                                |
| TL-S005 | UT            | Profile, unset-field focus, delete confirmation, tablet.                                                                          |
| TL-S006 | UT            | Edit series state table, dirty and partial save.                                                                                  |
| TL-S007 | UT            | Plan, checklist, proposed slate and planned episodes.                                                                             |
| TL-S008 | UT            | SSE lifecycle, reconnect, replay, stale run and pending lock.                                                                     |
| TL-S009 | UT            | Token forms, click-only explanations and concise toasts.                                                                          |
| TL-S010 | UI/visual     | Detail page stories across all plan states and both schemes.                                                                      |
| TL-S011 | UI/visual     | All dialogs, confirmations, disclosures and toast states.                                                                         |
| TL-S012 | web-e2e       | Create, edit, fields and invalid channel plan journey.                                                                            |
| TL-S013 | web-e2e       | Proposed detail, scoped checklist, slate and empty episodes.                                                                      |
| TL-S014 | web-e2e       | Live progress, reconnect, approval and materialization.                                                                           |
| TL-S015 | web-e2e       | Replayed awaiting approval does not freeze.                                                                                       |
| TL-S016 | web-e2e       | Agent auto-approval materializes after passing checks.                                                                            |
| TL-S017 | web-e2e       | Rework dialog, series field values and kept episodes.                                                                             |
| TL-S018 | web-e2e       | Concurrent stale actions, conflict and error re-read.                                                                             |
| TL-S019 | web-e2e       | Inline delete, cancel and in-place confirm.                                                                                       |
| TL-S020 | web-e2e       | Pairwise contexts, stress and oracles in each reachable state.                                                                    |
| TL-S021 | web-e2e       | Failure info click, keyboard and touch behavior.                                                                                  |
| TL-S022 | manual        | CH-A1 hierarchy and primary action.                                                                                               |
| TL-S023 | manual        | CH-A7 layer depth.                                                                                                                |
| TL-S024 | manual        | CH-C1 action weight and colour feedback.                                                                                          |
| TL-S025 | manual        | CH-D4 concise copy and explanation audit.                                                                                         |
| TL-S026 | manual        | CH-E2 keyboard focus and header clearance.                                                                                        |
| TL-S027 | manual        | CH-F1 Studio desk and theme hygiene.                                                                                              |
| TL-S028 | manual        | CH-H2 alignment and row rhythm.                                                                                                   |
| TL-S029 | manual        | CH-H3 status, category and actor token grammar.                                                                                   |
| TL-S030 | UT/web-e2e/UI | Header channel selection and disabled/focus Series navigation.                                                                    |
| TL-S031 | UT/IT         | Trusted agent gate: agent owner-field patch rejected atomically, ai allowed, clear/mixed patch and concurrent definition changes. |
| TL-S032 | UT/UI/web-e2e | Dialog save class, page/dialog toast and focus outcome.                                                                           |
| TL-S033 | UT/UI/web-e2e | Row action threshold, drag-only keyboard/pointer and conditional D13 CAS rollback.                                                |

### P2-R6 ownership gate coverage

- `REQ-series-002.S3` / `REQ-channel-011.S6`: actor × filledBy × set/clear × series/channel domain matrix; service mixed patch and Postgres atomic rejection, plus allowed ai overwrite.
- `REQ-series-002.S4`: gate the first transaction before its lock and exercise both commit orders against real Postgres.
- `REQ-channel-011.S7`: public contract rejects or strips a client actor; Stage 2 has no agent HTTP path.
- Fault 37 removes the domain ownership gate and is expected-red until green implements it.

## Seeded-fault plan

After green, use minimal patches and prove each corresponding test catches the fault. Preserve existing fault intent where valid and adapt removed hover behavior to click-only explanations.

| ID     | Seeded fault                                                         | Expected guard                          |
| ------ | -------------------------------------------------------------------- | --------------------------------------- |
| SF-S01 | Decide checklist exhaustion from error text.                         | Structural failure and Retry test.      |
| SF-S02 | Nest a card around a list or episode row.                            | Flat row/card fit test.                 |
| SF-S03 | Render New series or rework form inline.                             | Modal-only and idle-state test.         |
| SF-S04 | Remove bounded disclosure from long slate or episodes.               | Viewport/card fit and fade test.        |
| SF-S05 | Break plan or checklist anchor.                                      | Anchor resolution and header clearance. |
| SF-S06 | Open failure explanation on hover or lose click/keyboard activation. | Click-only info and focus test.         |
| SF-S07 | Discard a dirty editor on Escape.                                    | Dirty-close preservation test.          |
| SF-S08 | Delete immediately without confirmation.                             | Cancel/confirm request-count test.      |
| SF-S09 | Overflow unbroken value at 320px.                                    | Reflow and clipping oracle.             |
| SF-S10 | Restore verbose success copy or unrequested counts.                  | Exact concise copy oracle.              |
| SF-S11 | Enable Series with no selected channel.                              | Focusable disabled navigation test.     |
| SF-S12 | Let an agent overwrite an owner field in a mixed patch.              | Atomic rejection and race tests.        |
| SF-S13 | Wrap row actions or alter sibling row height.                        | Row rhythm across widths/states.        |
| SF-S14 | Add move buttons or duplicate a review switch.                       | Grip-only and D13 control count test.   |
| SF-S15 | Close the multi-section editor after save.                           | Clean editor and ToastSlot state test.  |

## Exploratory reviewer charters

Inspect empty/populated list and each detail state at mobile/desktop, light/dark: CH-A1 hierarchy, CH-A7 layer map, CH-C1 action weight and colour-only feedback, CH-D4 concise copy, CH-E2 focus, CH-F1 theme, CH-H2 row rhythm/alignment and CH-H3 token grammar. Exercise all dialogs, disclosure and error states, touch and keyboard, 200% zoom and long values; record each checklist item as pass, fail, n/a or unknown.

## Shell and list red coverage

| Scenario                                      | Automated coverage                                                                    | Red baseline                                                                                |
| --------------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| REQ-series-ui-001.S3/S4/S5                    | `__root.test.tsx`; `series-create-edit.spec.ts` navigation                            | Sidebar Series row and page-kind switch absent; channel detail absence is already green.    |
| REQ-series-ui-001.S1                          | `SeriesListPage.test.tsx`; `SeriesListPage.stories.tsx`; `series-create-edit.spec.ts` | Empty copy, links and disclosure are red; loading and error already green.                  |
| REQ-series-013.S1/S2; REQ-series-ui-001.S2/S6 | List page tests/stories and create journey                                            | New series dialog absent; pending, create success and refusal are exercised after it opens. |
| REQ-series-ui-003.S1                          | List page status test and story                                                       | `No plan` absent.                                                                           |
| REQ-series-ui-008.S2; REQ-series-ui-010.S1    | List journey pairwise contexts, shared state oracles and row rhythm                   | Blocked at missing Series list heading in current baseline.                                 |
| REQ-series-ui-009.S2/S3                       | Create success and disabled navigation tests                                          | Toast and tooltip assertions follow the missing dialog and navigation row.                  |
| SF-S11 / fault 38                             | `__root.test.tsx` disabled navigation                                                 | PENDING-BASE until the Series sidebar baseline is green.                                    |

## Detail area test map (P2 red)

`UT` = `features/series-detail/page/SeriesDetailPage/SeriesDetailPage.test.tsx`, `UT-S` = its `.scenarios.test.tsx`, `UI` = its `.stories.tsx`, `E2E` = `apps/web/e2e/<file>`. Shared data and locators: `src/test/series-detail-fixtures.ts`, `e2e/support/series-detail.ts`. The series detail page shows no production pipeline steps, so the D13 review `Switch` (REQ-series-ui-010.S5) is n/a on this page; drag reorder (ui-010.S4) belongs to the attribute editors of channel detail.

| Scenario                     | Layers and tests                                                                                                                                                                     |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| REQ-series-014.S1            | UT (proposed plan, neighbour checklist), UI `ProposedWithSlate`, E2E `series-proposed-detail`                                                                                        |
| REQ-series-014.S2            | UT (failed + proposed unpassed), UI `FailedChecklistExhausted`; seeded fault 40                                                                                                      |
| REQ-series-014.S3            | UT, UI `ApprovedWithEpisodes`, E2E `series-live-update`                                                                                                                              |
| REQ-series-014.S4            | UT (valid / refused), UI `NonePlanValid` / `NoneChannelInvalid`, E2E `series-detail`                                                                                                 |
| REQ-series-014.S5            | E2E `series-detail` (sidebar Series active, no Breadcrumbs; P2-R2)                                                                                                                   |
| REQ-series-015.S1–S16        | UT-S (all), UI (S1, S2, S3, S7, S8, S11, S12, S16), E2E `series-live-update` / `series-replayed-pause` / `series-concurrent-actions`                                                 |
| REQ-series-ui-002.S1–S4      | UT (S1–S3), UI `DeleteConfirmInPlace`, E2E `series-detail` (S1, S2, S4 pairwise), `series-delete` (S3)                                                                               |
| REQ-series-ui-003.S1–S3      | UT, UI `FailedTaskRetry` / `FailureInfoOpen` / `EditSeriesClean`, E2E `series-detail`                                                                                                |
| REQ-series-ui-004.S1–S4, S6  | UT (S1, S2, S4, S6), UI `EditSeriesClean` / `EditSeriesSaved` / `EditSeriesDirtyClose`, E2E `series-detail` (S1–S4); S5 is api-e2e (API area)                                        |
| REQ-series-ui-005.S1–S3      | UT, UT-S (S3), UI `DraftingLiveSteps` / `Reconnecting`, E2E `series-detail`, `series-live-update`                                                                                    |
| REQ-series-ui-006.S1–S4      | UT, UI `ProposedWithSlate` / `SlateCollapsed` / `ReworkDialogOpen` / `ReworkStarted`, E2E `series-detail`; seeded fault 39                                                           |
| REQ-series-ui-007.S1–S2      | UT, UI `ChecklistShowMore` / `ApprovedWithEpisodes`, E2E `series-detail`; S3 (truncated-text expansion) needs a real layout: covered by the pairwise oracles (`expectNoClippedText`) |
| REQ-series-ui-008.S2         | UI (`expectStoryRowRhythm` on ideas, checks, episodes, field rows), E2E `series-detail` (`expectRowRhythm` in every pairwise context)                                                |
| REQ-series-ui-009.S1–S2      | UT, UI `FailureInfoOpen`, E2E `series-detail`                                                                                                                                        |
| REQ-series-ui-010.S1, S2, S6 | UT (S2, S6), UI `Loading` / `LoadError`, E2E `series-detail` (S1 pairwise + 320 editor, S6), `series-delete` (missing series)                                                        |

Seeded faults (detail area): 39 `Planned episodes shows the proposed slate before approval`, 40 `Approve enabled while the checklist is unpassed`. Both are registered with `expectedRed: true`: the harness reports PENDING-BASE while their UT guard is red on its current marker; green rewrites the patch hunk against the new component and retargets the marker to the fault's own failure.

### Detail layout follow-up (P2 red)

| Scenario             | Layers and tests                                                                                                                                          |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| REQ-series-ui-002.S4 | UT (long title whole in the h1, label/value pairs), UI `StressProfile`, E2E pairwise contexts at 768                                                      |
| REQ-series-ui-004.S3 | UT (phone: `data-full-screen`, `data-layout="stacked"`), UI `EditSeriesMobile` (320), E2E full-screen editor at 320                                       |
| REQ-series-ui-006.S4 | UT, UI `FailedChecklistExhausted`, E2E unpassed latest round (read rewritten in the browser): no Approve plan, no approve request, no episodes            |
| REQ-series-ui-007.S3 | UT (note and episode detail by click and Enter), UI `LongNoteExpands`, E2E long note by Enter with no hover layer or inner scrollbar                      |
| REQ-series-ui-008.S2 | UT (`data-truncate="end"` on idea, check and episode names), UI row rhythm stories, E2E `expectRowRhythm`                                                 |
| REQ-series-ui-008.S3 | UT (`data-expanded` rest/edit, focus moves the edit), UI `AttributeCellsRestAndEdit`, E2E painted ellipsis at rest and full top-aligned wrap while edited |
| REQ-series-ui-010.S1 | UT (phone editor full-screen), UI `EditSeriesMobile`, E2E pairwise contexts                                                                               |

Not on the detail page (no test here): REQ-series-ui-009.S3 (disabled sidebar `Series` tooltip: shell, RED-LIST / green-list). `REQ-series-ui-010.S3` is the one two-page absence scenario — no row actions menu, reorder grip or `Move up` / `Move down`, and no review switch on the Series list or detail — proved in `SeriesListPage.test.tsx`, `SeriesDetailPage.test.tsx` and the list/detail web-e2e journeys. The former S4 (drag-only reorder) and S5 (review switch) are deleted: Stage 2 Series has no reorderable list and no production pipeline steps (spec.md REQ-series-ui-010, M1/N1), so they had no element to prove. `REQ-series-ui-004.S5` is tagged `ut, it` on the existing `REQ-series-002.S3` tests (agent writes cannot reach an owner field).

| Scenario           | Coverage                                                                                                                                                                                      |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| REQ-series-020.S5  | Postgres: refused materialization preserves all existing episodes, series data and events.                                                                                                    |
| REQ-series-017.S17 | Postgres: failed rework enqueue still attempts both old-run cancellation notifications, including when publishing fails.                                                                      |
| REQ-series-010.S6  | Postgres: both streams preserve order when publications arrive in reverse order.                                                                                                              |
| REQ-series-001.S7  | Postgres: Series field save/delete races and stale or foreign targets preserve deletion.                                                                                                      |
| REQ-series-017.S18 | Postgres: post-commit publish failures on rework, retry and delete still attempt remaining publishes and return success.                                                                      |
| REQ-series-005.S4  | IT + API e2e + Web e2e: jobs.approve/cancel refuse Series runs (active/superseded/finished/deleted), worker generic start/resume writes nothing, job page hides controls and links to Series. |

### P2 review escapes (P2-R10)

| Scenario                | Technique and layer                                                     | Oracle                                                                                                             |
| ----------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| REQ-series-ui-002.S5/S6 | Boundary stress profile, 320/375/1440 × light/dark; ui, visual, web-e2e | Two-line title, one-line URL with accessible full values and hover/focus tooltip, expanded FadeClamp; no overflow. |
| REQ-series-ui-009.S4    | Disabled navigation focus at phone width; ui, visual, web-e2e           | `expectLayersInViewport` on the open tooltip.                                                                      |
| REQ-channel-023.S8      | Editor pending/conflict state; web-e2e                                  | Focus stays on Save while pending, then moves to Load latest fields on conflict; never body.                       |
| REQ-channel-034.S6      | Phone editor add at sticky footer; ui, web-e2e                          | Focused Name input bounding box clears footer.                                                                     |
| REQ-series-ui-004.S7    | Series editor pending state; web-e2e                                    | Focus stays on Save while pending, never body.                                                                     |

The web journeys are `apps/web/e2e/series-profile.spec.ts` (S5, S6 and S4) and `apps/web/e2e/editor-focus.spec.ts` (004.S7). Storybook and visual captures use `apps/web/src/features/series-detail/stories/ProfileBounds.stories.tsx` and `apps/web/src/features/shell/stories/NavigationTooltip.stories.tsx`; visual baselines remain unapproved.

## Drawer redesign (2026-12-22)

DR1–DR10 supersede conflicting historical modal placement, inner-scroll and stay-open assertions in this test list. Reuse the shared state, boundary and context matrix in `specs/changes/channel/test-list.md` for this feature's editor drawers. Feature-specific successful writes close with a page toast and opener/result focus; errors, conflicts and partial saves preserve drafts. Cover feature-specific save transitions at web-e2e, local dismissal states at UI, and responsive appearances at visual; use the shared reflow, clipping, target, layer, toast and accessibility oracles in every reachable state.
