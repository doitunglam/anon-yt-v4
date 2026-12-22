# Video UI test list

Stage 4 covers `/channels/$channelId/series/$seriesId` (`PlannedEpisodesCard` Video extension), `/episodes/$episodeId` (`EpisodeDetailPage` + `EpisodePlayer`), and `/settings` (`ProductionSettingsPage`) on the Studio desk guideline. The shared header renders `UI.channelSwitcher` (D15), synced to `episode.channelId` on `/episodes/$episodeId` and persisted channel on `/settings`. Apply example mapping, SFDIPOT, EP/BVA, per-component state tables, pairwise contexts, shared data profiles, quality oracles, and seeded faults before Red. Scenarios and declared layers live in [the Video UI spec](specs/video-ui/spec.md) (`REQ-video-ui-001`–`010`) and core [assembly & preview spec](specs/assembly-and-preview/spec.md) (`REQ-video-016`–`018`). Dialog save classifications and preview readiness are in [guideline additions](guideline-additions.md).

## Example maps

| REQ              | Rules and examples / questions                                                                                                                                                                          |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| REQ-video-016    | Deterministic 30 fps `EpisodeCompositionProps` (`null` before `cut-renders`); fixed `EpisodeComposition` inside `EpisodePlayer` with fills and `data-beat`; zero dynamic TSX.                           |
| REQ-video-017    | Draft MP4 rendered and audited within 1 frame of narration; owner approval of `Video` finishes episode `done` without external upload.                                                                  |
| REQ-video-018    | Series episode cards (`Waiting · 2nd in line`, `Produce` gating), `EpisodeDetailPage` (scoped outputs, `Approve`, `Retry` vs `Rework`, cuts links, player, draft link), `/settings`, SSE & locks.       |
| REQ-video-ui-001 | Sidebar `Settings` always enabled (`aria-current="page"`); `/episodes/$episodeId` syncs `UI.channelSwitcher` & `UI.seriesNav` without `Breadcrumbs`; Select focus retention; exact `<title>`.           |
| REQ-video-ui-002 | `PlannedEpisodesCard` flat shared-grid rows (`#order`, `Link`, `StatusPill`, `Produce` on `planned`/`cancelled`, sibling pitch toggle); no nested interactive elements; `Produce` lock & refresh.       |
| REQ-video-ui-003 | `EntityHeader` profile + 2-line title clamp + `title`; unified dot `StatusPill`; `(i)` `About episode status` on `failed`; read-only episode custom fields; `C1` primary button; distinct states.       |
| REQ-video-ui-004 | Conditional `EpisodeActivityZone` (omitted idle); `waiting` polling; live SSE `Timeline` (`Code` tasks, zero unrequested counts, backoff/dedupe/runId); `held` anchor; `Retry` vs `Rework`; locks.      |
| REQ-video-ui-005 | `Steps` vertical Mantine `Timeline` (no `1. 2. 3.` / nested cards); flat output rows; `Approve` (`light`) only on `held` + `proposed` + `owner`; scoped checks; zero switches/reorder/menus.            |
| REQ-video-ui-006 | Flat shared-grid `Cuts` rows (no raw `<table>`); `Move` links to `/playbook/$moveId` (no `-vN`); expandable full narration/scene need; bounded `Show more`/`Show less` without counts; 320px fit.       |
| REQ-video-ui-007 | `EpisodePlayer` `data-preview-frame` / `data-preview-buffering` + `EpisodeComposition` `data-preview-painted`; click `(i)` preview info; `Download draft` on `proposed`/`approved`; 320–1440px 16:9.    |
| REQ-video-ui-008 | `Rework step` (`Trigger/creation`) & `Edit fields` (`Multi-section entity editor`) `EditorModal`s (`RULE-dialog-save`); dirty close; `P2-R8` draft survival; top-left (`RULE-toast-place`) page toasts. |
| REQ-video-ui-009 | `ProductionSettingsPage` (`/settings`) with Mantine `Card`, `@mantine/form`, `NumberInput` (`1..10`), click `(i)` info, loading/error states, pending disable, `useActionToast`, dirty-draft keep.      |
| REQ-video-ui-010 | Phosphor icons; zero raw HTML/inline styles; `>=12.5px` floor; Studio desk token forms; `expectRowRhythm` across all Video lists; click-only `(i)`; colour-only hover; 320px/200% zoom/light/dark.      |

## SFDIPOT

| Dimension  | Coverage and risks                                                                                                                                                                                       |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Structure  | Disjoint `episode-detail`, `production-settings`, and `series-detail` features; `routes -> features -> shared`; `@aio/video` shared by `episode-detail` & `playbook-detail`; zero nested cards.          |
| Function   | `episodes.produce`, `approveOutput`, `rework`, `retry`, `cancel`, `channels.setFieldValues` (`level: 'episode'`), `production.updateSettings`, cut move links, draft download, player.                   |
| Data       | Empty cuts, 0/1/4/12 episodes, 0/1/3/4/8 cuts, 120-char title, 400-char `question`/`pitch` with unbroken URL, 0/5 episode custom fields, `skipped` outputs, `composition === null`, `failed`.            |
| Interfaces | oRPC `episodes.*`, `production.*`, `channels.*`, resumable SSE `episodes.events`, `#steps` sticky-header clearance, `EditorModal` `ToastSlot` vs top-left (`RULE-toast-place`) page toasts, `MEDIA_DIR`. |
| Platform   | `320`, `375`, `768`, `800`, `1440` viewports; `light` / `dark`; `mouse` / `keyboard` / `touch`; `200%` zoom; OS-dark first load; `prefers-reduced-motion`; `44px` mobile touch targets.                  |
| Operations | Fresh session opening `/episodes/$id` or `/settings`; switching channel from Video routes; two tabs racing Approve/Cancel/Rework; SSE drop/reconnect; failed post-action refresh; dirty close.           |
| Time       | Pending lock suppressing double-clicks; `waiting` 1s polling to `producing`; SSE backoff (`250ms`→`5s`) & empty-close loops; replayed pre-approve `awaiting_approval`; `data-preview-painted`.           |

## EP / BVA

| Dimension              | Partitions and boundaries (`packages/contract/src/episode-schemas.ts` & `series-schemas.ts`)                                           |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Episode title          | 1 char, nominal (`"Why Debt Matters"`), 120 chars, long unbroken token (tests `lineClamp={2}` + `title` attribute).                    |
| Question / pitch       | Empty (`""`), short sentence, 400 chars with 90-char unbroken URL (tests `FadeClamp` + 320px reflow).                                  |
| `episodesInProduction` | `0` (invalid), `1` (min/default), `3` (nominal), `10` (max), `11` (invalid), non-integer / blank (invalid).                            |
| Line position          | `null` (non-waiting), `1` (`1st`), `2` (`2nd`), `3` (`3rd`), `4` (`4th`), `11`–`13` (`11th`–`13th`), `21` (`21st`).                    |
| Planned episodes       | 0 (`No planned episodes yet`), 1, 3, 7 (mixed statuses), 12 (bounded/scrolling without overflow).                                      |
| Steps & outputs        | 5 steps (`Series plan` + 4 production steps); 0 outputs (`planned`), 2 outputs (`investigation`), 5 outputs (`assembly` w/ `skipped`). |
| Output checklist       | 0 items, 1 item, 3 items, 6 items; `reviewRun: null` vs passed vs failed rounds; `skipped` note `"Not built in Stage 4"`.              |
| Cuts                   | 0 (card omitted), 1, 2, 4 (threshold), 8+ (`Show more`/`Show less`), `moveVersionId: null` vs `"move_1-v1"`.                           |
| Rework notes           | Blank / whitespace (invalid), 1 char, nominal (`"Open on the 2008 crash"`), 500 chars.                                                 |
| Episode custom fields  | 0 active fields (no `Edit fields` button), 1 (`text`), 5+ (`text` + `lines`, `owner` + `ai`, unset + set, long values).                |
| Episode statuses       | `planned`, `waiting`, `producing`, `held`, `failed` (`checklistExhausted: false` vs `true`), `cancelled`, `done`.                      |
| SSE stream             | `seq` 1..N, duplicate `seq <= highestSeq`, foreign `runId`, first-subscribe error, empty-close loop, pre-approve `awaiting_approval`.  |

## Shared data profiles

Reuse `apps/web/e2e/support/profiles.ts` conventions with `apps/web/e2e/support/video-profiles.ts` (and UT/Storybook mirror `apps/web/src/test/video-fixtures.ts`):

- **`nominal`**: Finance channel with 2 episode-level custom fields (`Hook Angle` `ai`, `Key Tickers` `owner`); approved 3-episode series (`planned`, `waiting` `linePosition: 2`, `done`); episode in `held` / `done` with 5 steps, scoped checklists, 2 composed cuts, `EpisodeCompositionProps`, and `draft.mp4`.
- **`boundary`**: Episode in `planned` (0 outputs, 0 cuts, `composition: null`, 0 episode custom fields); 1-char title; `waiting` with `linePosition: 11`; `cut` with `moveVersionId: null`; `failed` (`checklistExhausted: true`) vs `failed` (`checklistExhausted: false`); `cancelled`; `episodesInProduction: 1` vs `10`.
- **`stress`**: 12 planned episodes on Series; 120-char episode title; 400-char `question`/`pitch` with 90-char unbroken URL; 5 active episode custom fields; 14-output Finance plan across 4 steps (incl. 120-char output names, 6-item checklists, `skipped` outputs); 8 cuts with 300-char narration and long `sceneNeed.intent`.

## Interactive state tables

Run `expectRowRhythm`, `expectReflow`, `expectNoClippedText`, `expectTouchTargets44`, `expectLayersInViewport`, `expectAnchorsResolve`, `expectToastsClearOfDialog`, `expectToastsTopLeft`, `expectNoInnerScrollbars`, `expectModalFooterVisible`, `expectHoverColourOnly`, `expectNoHoverOnlyLayers`, `expectFocusNotObscured`, and `expectAxeClean` across every reachable state in the pairwise contexts. Inapplicable states are marked `n/a`.

| Component                    | Closed / idle                                         | Open / loaded                                                                                                           | Dirty / edited                                                            | Pending                                                           | Error / conflict                                                                      |
| ---------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Shell, Settings nav & D15    | No channel: `Settings` enabled, `Series` disabled.    | `Settings` links `/settings`; `/episodes/$id` syncs `UI.channelSwitcher` & `UI.seriesNav`.                              | Picking channel on `/settings` or `/episodes/$id` routes `/channels/$id`. | Select retains focus across query refreshes (`UIC-E2`).           | Missing/stale channel never blocks `/settings` or `/episodes/$id`.                    |
| `PlannedEpisodesCard`        | `No planned episodes yet` when unapproved.            | Flat rows (`#order`, `Link`, `StatusPill`, `Produce` on `planned`/`cancelled`, sibling pitch toggle).                   | n/a                                                                       | Produce triggers disabled; 1 request; `Producing episode…` toast. | `CONFLICT` / plan error: persistent toast + `series.get` re-read.                     |
| `Episode` profile header     | Loading `Skeleton` or `Episode not found`.            | `EntityHeader`, 2-line `h1`, dot `StatusPill`, `(i)` failed details, `CategoryText`, custom fields, `Produce`/`Cancel`. | n/a                                                                       | Global lock disables `Produce`, `Cancel`, `Edit fields`.          | `NOT_FOUND` recovery link; load error `Alert`; action error re-reads `episodes.get`.  |
| `EpisodeActivityZone` / SSE  | Omitted completely on `planned`, `cancelled`, `done`. | `waiting` (1s poll), `producing` (`Timeline` `Code` tasks), `held` (`#steps` anchor), `failed` (`Retry` vs `Rework`).   | n/a                                                                       | `Retry` disabled while pending; single request.                   | Backoff reconnect (`Reconnecting to live updates…`), dedupe, foreign `runId` refresh. |
| `Steps` `Timeline` & outputs | Collapsible checklists collapsed; no inline forms.    | Vertical `Timeline` (no `1. 2. 3.`), flat output rows, `Approve` (`light`) on `held`+`proposed`+`owner`, scoped checks. | n/a                                                                       | `Approve` & `Rework {Step}` disabled while any action pending.    | Partial approval keeps `held`; `CONFLICT` re-reads `episodes.get`.                    |
| `Cuts` list                  | Omitted when `cuts.length === 0`.                     | Flat expandable rows, `Show more`/`Show less` (no counts), `Move` link to `/playbook/$moveId` (no `-vN`).               | n/a                                                                       | n/a                                                               | Unresolved cut (`moveVersionId: null`) shows `—`; long text wraps with zero scroll.   |
| `EpisodePlayer` & draft      | Omitted when `episodes.composition === null`.         | 30 fps `<Player>`, `data-beat`, `data-preview-painted`, click `(i)` info, `Download draft` on `proposed`/`approved`.    | n/a                                                                       | Buffering updates `data-preview-buffering`.                       | Never evaluates dynamic TSX; `outdated` video hides `Download draft`; 320–1440px fit. |
| `Rework step` modal          | Closed; zero inline rework forms; hidden when busy.   | Open clean (`Rework notes`); blank notes invalid.                                                                       | Dirty close confirms (`Discard changes` / `Keep editing`).                | Inputs read-only, submit disabled, 1 call.                        | Stays open, draft preserved, persistent `ToastSlot` error + `episodes.get` re-read.   |
| `Edit fields` modal          | Closed; omitted when 0 active episode fields.         | Open clean (`No changes`, `Save fields` disabled); `Not set · Add value` focuses row.                                   | Untouched rows follow refresh; dirty rows keep draft (`P2-R8`).           | Inputs read-only, submit disabled; stays open clean after save.   | Stays open, dirty rows preserved, persistent `ToastSlot` error.                       |
| `ProductionSettingsPage`     | Loading `Skeleton`.                                   | `Card`, `@mantine/form`, `NumberInput` (`1..10`), click `(i)` info, `Save`.                                             | Edited input survives background `getSettings` refresh.                   | `Save` disabled (`Saving…`), pending toast, 1 call.               | Client validation `1..10`; server error toast preserves typed value.                  |

## Pairwise context matrix

Cover every 2-way pair across viewport `{320, 375, 768, 1440}`, scheme `{light, dark}`, input `{mouse, keyboard, touch}`, data `{nominal, stress}`; supplement `800px` tablet, `200%` zoom, OS-dark first load, and `prefers-reduced-motion`.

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

Run shared oracles in every reachable state (not only at rest): `expectRowRhythm`, `expectReflow`, `expectNoClippedText`, `expectTouchTargets44`, `expectLayersInViewport`, `expectAnchorsResolve`, `expectToastsClearOfDialog`, `expectToastsTopLeft`, `expectNoInnerScrollbars`, `expectModalFooterVisible`, `expectHoverColourOnly`, `expectNoHoverOnlyLayers`, `expectFocusNotObscured`, `expectAlignment`, `expectTokenForms`, `expectSentenceCase`, `expectNoCounts`, `expectMinFontSize`, `expectDocumentTitleAndNo404s`, and `expectAxeClean`. Tag automated `docs/ui-checklist.md` ⛔ tests with `[UIC-<id>]` and execute manual charters `CH-A1`, `CH-A7`, `CH-C1`, `CH-D4`, `CH-E2`, `CH-F1`, `CH-H2`, `CH-H3` in both light and dark. Never approve visual baselines automatically.

## Existing Video tests — forbidden CSS locators & structure consolidations to rewrite in Red

The pre-Studio-desk Video tests and helpers contain forbidden CSS class and structural tag locators across **10 files** (plus 2 extra UT files on `EpisodeDetailPage` and a second story file `SeriesEpisodeCards.stories.tsx` that must be consolidated to satisfy `scripts/test-structure-check.mjs`). Keep `[data-beat]` checks in `EpisodePlayer.stories.tsx`, `EpisodeDetailPage.scenarios.test.tsx`, and `video-full-vibe-run.spec.ts` (valid for `REQ-video-016` M2). Every file below is a mandatory red-phase rewrite item (requiring coordinator approval for locked files in `tests.lock`):

| #   | File                                                                                     | Forbidden locators / structure issue today                                                                                                                                                                             | Red-phase replacement (`ui-ids.md`)                                                                                                                                                                                         |
| --- | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `apps/web/e2e/support/video.ts`                                                          | `header.card` (L726), `.badge` / `.badge--info` (L731, L736, L815, L817), `ol > li` (L746, L806), `strong` (L753), `section[aria-label=...]` (L758, L763), `.card` (L768, L798), `form` (L793), `.page__header` (L813) | `TID.entityStatusBadge`, `UI.episodeStepsSection`, `TID.episodeStepSection`, `TID.episodeOutputRow`, `UI.episodeActivitySection`, `UI.episodeCutsSection`, `TID.episodePlayerFrame`, `UI.reworkStepModal`, `TID.episodeRow` |
| 2   | `apps/web/e2e/video-full-vibe-run.spec.ts`                                               | `header.card`, `.badge` (L41, L48), `tbody tr` / `td` (L86–L99)                                                                                                                                                        | `TID.entityStatusBadge`, `UI.episodeCutsSection`, `TID.episodeCutRow`, `UI.episodeCutMoveLink` (keep `[data-beat]` L116)                                                                                                    |
| 3   | `apps/web/e2e/video-live-update.spec.ts`                                                 | `.badge` (L51, L79–L141, L223–L324), `form` (L64), `ul li` (L87), `ol > li` (L94), `strong` (L276)                                                                                                                     | `TID.entityStatusBadge`, `TID.episodeStepSection`, `TID.episodeOutputRow`, `TID.episodeFailedTaskCode`, `UI.reworkStepButton`                                                                                               |
| 4   | `apps/web/e2e/video-owner-wins.spec.ts`                                                  | `.badge` (L97–L288), `section[aria-label="Live production"]` (L98)                                                                                                                                                     | `TID.entityStatusBadge`, `UI.episodeActivitySection`, `TID.episodeStepSection`                                                                                                                                              |
| 5   | `apps/web/e2e/video-series-cards-cap.spec.ts`                                            | `ol > li` (L53), `.badge` (L56, L133–L206), `form` (L211)                                                                                                                                                              | `UI.plannedEpisodesSection`, `TID.episodeRow`, `TID.episodePill`, `TID.entityStatusBadge`, `UI.reworkStepButton`                                                                                                            |
| 6   | `apps/web/e2e/video-step-rework.spec.ts`                                                 | `.badge` (L109–L111, L198, L230), `tbody tr` (L114, L220), `form` (L160)                                                                                                                                               | `TID.entityStatusBadge`, `TID.episodeStepSection`, `TID.episodeCutRow`, `UI.reworkStepButton`, `UI.reworkStepModal`                                                                                                         |
| 7   | `apps/web/src/features/episode-detail/EpisodeDetailPage.stories.tsx`                     | `.toHaveClass` (L708), `querySelector('button')` (L916), `.__remotion-player` (L1070), `.toast--pending`/`.toast--error` (L1100, L1145, L1185), `[data-step]`/`[data-output]`/`span`/`li`                              | `TID.episodeStepSection`, `TID.episodeOutputRow`, `TID.episodePlayerFrame`, `TID.toastItem` (`data-toast-status`), `TID.entityStatusBadge`                                                                                  |
| 8   | `apps/web/src/features/episode-detail/EpisodePlayer.stories.tsx`                         | `.__remotion-player` (L114, L163)                                                                                                                                                                                      | `TID.episodePlayerFrame` (`data-preview-frame`, `data-preview-buffering`), `[data-preview-composition]`, `[data-preview-painted="true"]` (keep `[data-beat]`)                                                               |
| 9   | `apps/web/src/features/production-settings/ProductionSettingsPage.stories.tsx`           | `.toast--pending`, `.toast--success`, `.toast--error` (L99, L138, L163)                                                                                                                                                | `UI.toastRegion` + `TID.toastItem` (`data-toast-status`)                                                                                                                                                                    |
| 10  | `apps/web/src/features/series-detail/SeriesEpisodeCards.stories.tsx`                     | `querySelectorAll('li')` (L107, L186, L243), `querySelector('a')` (L111, L124, L154), `.badge` (L138), `querySelector('button')` (L153, L197), `.toast--error` (L253); extra story file in `series-detail`             | Rewrite to `TID.episodeRow`, `UI.episodeRowLink`, `TID.episodePill`, `UI.produceEpisodeRow`, `TID.toastItem`; merge into `PlannedEpisodesCard.stories.tsx` / `SeriesDetailPage.stories.tsx`                                 |
| 11  | `EpisodeDetailPage.approved-resume.test.tsx` & `EpisodeDetailPage.live-preview.test.tsx` | `span[data-status=...]`, `li[data-step=...]`; exceeds 2-UT-file-per-target budget in `test-structure-check.mjs`                                                                                                        | Rewrite to `TID`/`UI` and merge into `EpisodeDetailPage.test.tsx` + `EpisodeDetailPage.scenarios.test.tsx`                                                                                                                  |

## Master test list

| ID      | Layer     | Coverage                                                                                                                                                                                                                                                                                                                                                       |
| ------- | --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TL-V001 | UT        | Pure helpers: unified episode status label/colour map (`Waiting · Nth in line`, `Waiting for review`), `cutMoveId` version stripping, `ordinal` formatting.                                                                                                                                                                                                    |
| TL-V002 | UT        | Shell navigation: sidebar `Settings` enabled without channel (`aria-current="page"`), `/episodes/$episodeId` syncs `UI.channelSwitcher` & `UI.seriesNav` without `Breadcrumbs`, `Select` focus retention across refreshes, exact `<title>` strings.                                                                                                            |
| TL-V003 | UT        | `PlannedEpisodesCard` Video extension: all 7 statuses + `linePosition`, `/episodes/$episodeId` links, `Produce` gated to `planned`/`cancelled`, pending lock & toast feedback, `CONFLICT` refresh, sibling pitch disclosure with zero nested `<button>`s.                                                                                                      |
| TL-V004 | UI/visual | `PlannedEpisodesCard` / `SeriesDetailPage` stories + `play` functions: 7 mixed states, `Produce` pending & conflict, stress titles/URLs, light & dark.                                                                                                                                                                                                         |
| TL-V005 | UT        | `EpisodeDetailPage` profile: `EntityHeader`, 2-line clamped `h1` + `title`, dot `StatusPill`, `(i)` `About episode status` on `failed`, read-only episode custom fields (`Not set · Add value`), `Produce`/`Cancel`/`Edit fields`, loading/`NOT_FOUND`/error.                                                                                                  |
| TL-V006 | UT        | `EpisodeActivityZone` & SSE scenarios: omitted when idle (`planned`/`cancelled`/`done`), `waiting` 1s polling to `producing`, live `Timeline` canonical `Code` tasks (zero counts), reconnect backoff / empty close / foreign `runId` / replayed pause, pending lock.                                                                                          |
| TL-V007 | UT        | `Steps` `Timeline` & outputs: vertical `Timeline` (no `1. 2. 3.` / nested cards), `Approve` (`light`) on `held`+`proposed`+`owner` only, partial vs last approval, scoped checklists, `Rework {Step}` triggers, explicit absence of switches/reorder/menus.                                                                                                    |
| TL-V008 | UT        | `Cuts` list: flat shared-grid rows (no raw `<table>`), `/playbook/$moveId` links stripped of `-vN`, unresolved `—`, expandable narration/scene need, `Show more`/`Show less` without counts.                                                                                                                                                                   |
| TL-V009 | UT        | `EpisodePlayer` & `@aio/video`: 30 fps `EpisodeComposition`, fills, `[data-beat]`, `data-preview-frame`/`data-preview-buffering`/`data-preview-painted` readiness (frame 0 & `initialFrame > 0`), `Download draft` on `proposed`/`approved` vs `outdated`, zero TSX.                                                                                           |
| TL-V010 | UT        | `ReworkStepModal` & `EditEpisodeFieldsModal`: `@mantine/form` validation, `RULE-dialog-save` outcome classes (close vs stay open clean `No changes`), `P2-R8` dirty draft survival, dirty-close confirm & focus return, mobile `data-full-screen`.                                                                                                             |
| TL-V011 | UT        | `ProductionSettingsPage`: `@mantine/form` + `NumberInput` (`1..10`), click `(i)` info, loading/error states, `useActionToast`, pending lock, dirty input survival across refresh.                                                                                                                                                                              |
| TL-V012 | UT        | Token forms, Phosphor icons, click-only `(i)` explanations + `Escape` focus return, concise sentence-case copy, zero explainer paragraphs, absence of pipeline switches/reorder/row menus/passive writes.                                                                                                                                                      |
| TL-V013 | UI/visual | `EpisodeDetailPage` stories + `play` functions: loading, `NOT_FOUND`, load error, `planned`, `waiting`, `producing`, `reconnecting`, `held`, `failed(transient)`, `failed(checklist-exhausted)`, `cancelled`, `done`, `ReworkStepModal`, `EditEpisodeFieldsModal`, stress detail, mobile 320 modals, light & dark.                                             |
| TL-V014 | UI/visual | `EpisodePlayer` stories + `play` functions: multi-cut frame 0, mid-cut `initialFrame={50}` with fill & `[data-beat]`, minimal single-cut fallback, `data-preview-painted="true"`, light & dark.                                                                                                                                                                |
| TL-V015 | UI/visual | `ProductionSettingsPage` stories + `play` functions: loaded, loading, load error, save pending disabled, save success toast, save error toast, light & dark.                                                                                                                                                                                                   |
| TL-V016 | web-e2e   | `video-series-cards-cap.spec.ts` (rewritten): `PlannedEpisodesCard` statuses, `Waiting · Nth in line`, `Produce` gating, `/settings` raising cap & reload persistence, `waiting`→`producing` auto-poll on open episode tab.                                                                                                                                    |
| TL-V017 | web-e2e   | `video-live-update.spec.ts` (rewritten): `Produce`, live `Timeline` SSE, dropped SSE reconnect/`afterSeq`, `held` scoped `Approve`, transient `Retry`, partial vs last gate approval, `Done` + `Download draft`.                                                                                                                                               |
| TL-V018 | web-e2e   | `video-full-vibe-run.spec.ts` (rewritten): unattended `auto` run to `Done`, flat `Cuts` rows + `/playbook/$moveId` links, `EpisodePlayer` `[data-beat]` & `data-preview-painted`, `Download draft`.                                                                                                                                                            |
| TL-V019 | web-e2e   | `video-step-rework.spec.ts` (rewritten): `Rework {Step}` opening `Rework step` `EditorModal`, `Rework started` toast, later steps `Outdated`, cuts cleared until rebuilt, `EpisodeActivityZone` focused.                                                                                                                                                       |
| TL-V020 | web-e2e   | `video-owner-wins.spec.ts` (rewritten): owner `Cancel` / `Rework` racing live worker (owner wins), two stale tabs `Approve`/`Cancel` `CONFLICT` re-read, global pending lock, episode custom fields edit & `P2-R8` refresh.                                                                                                                                    |
| TL-V021 | web-e2e   | `video-oracles.spec.ts` (new): pairwise contexts (`CTX-01`..`CTX-48`), `800px` tablet, `200%` zoom, OS-dark first load, scheme toggle, D15 switcher on `/episodes/$id` & `/settings`, `expectRowRhythm`, `expectNoInnerScrollbars`, `expectModalFooterVisible`, `expectToastsTopLeft`, click-only `(i)`, hover colour-only, absence of switches/reorder/menus. |
| TL-V022 | manual    | `CH-A1` hierarchy and primary action scan on `/episodes/$episodeId`, `/settings`, and `PlannedEpisodesCard`.                                                                                                                                                                                                                                                   |
| TL-V023 | manual    | `CH-A7` layer map and max depth 2 audit across `Rework step`, `Edit fields`, `(i)` popovers, and `FadeClamp`.                                                                                                                                                                                                                                                  |
| TL-V024 | manual    | `CH-C1` primary vs peer action visual weight (`Approve` `light` vs header `filled`, `Produce` in series rows).                                                                                                                                                                                                                                                 |
| TL-V025 | manual    | `CH-D4`, `CH-E2`, `CH-F1`, `CH-H2`, `CH-H3` exploratory charters in both light and dark.                                                                                                                                                                                                                                                                       |

## Seeded-fault plan

After green, prove each guard catches its minimal fault patch:

| ID     | Seeded fault                                                                                    | Expected guard                                                   |
| ------ | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| SF-V01 | Disable sidebar `Settings` when no channel is selected.                                         | `REQ-video-ui-001.S1` shell navigation test.                     |
| SF-V02 | Show `Produce` on a `waiting` or `producing` row in `PlannedEpisodesCard`.                      | `REQ-video-ui-002.S1` `Produce` gating test.                     |
| SF-V03 | Nest `<Link>` or `Produce` button inside an outer `<UnstyledButton>` in `PlannedEpisodesCard`.  | `REQ-video-ui-002.S1` / `expectAxeClean` nested-interactive.     |
| SF-V04 | Leave `EpisodeDetailPage` `<h1>` unclamped (> 2 lines) or omit `title` attribute.               | `REQ-video-ui-003.S1` / `S5` title bound test.                   |
| SF-V05 | Render `EpisodeActivityZone` with an idle placeholder on `planned` or `done`.                   | `REQ-video-ui-004.S1` conditional activity test.                 |
| SF-V06 | Render `Retry` when `checklistExhausted === true`.                                              | `REQ-video-ui-004.S3` checklist-exhausted test.                  |
| SF-V07 | Render `Rework` inline `<form>` inside a step card instead of `Rework step` `EditorModal`.      | `REQ-video-ui-005.S4` / `REQ-video-ui-008.S1` modal-only.        |
| SF-V08 | Render `Pause for review` switch or `Move up` button on episode `Steps`.                        | `REQ-video-ui-005.S4` absence test.                              |
| SF-V09 | Link a cut row to `/playbook/<move>-v1` instead of `/playbook/<move>`.                          | `REQ-video-ui-006.S1` move link test.                            |
| SF-V10 | Omit `data-preview-painted="true"` on `EpisodeComposition` (or break `MovePreviewComposition`). | `REQ-video-ui-007.S1` readiness signal test.                     |
| SF-V11 | Close `Edit fields` on save instead of staying open clean in `No changes`.                      | `REQ-video-ui-008.S2` `RULE-dialog-save` test.                   |
| SF-V12 | Discard dirty `Rework step` or `Edit fields` draft on `Escape` without confirmation.            | `REQ-video-ui-008.S3` dirty-close test.                          |
| SF-V13 | Place page toasts top-right on desktop (`1440px`).                                              | `REQ-video-ui-008.S4` / `expectToastsTopLeft`.                   |
| SF-V14 | Overwrite edited `episodesInProduction` input on background `production.getSettings` refresh.   | `REQ-video-ui-009.S3` dirty survival test.                       |
| SF-V15 | Open `(i)` explanation on hover instead of click/`Enter`.                                       | `REQ-video-ui-010.S3` / `expectNoHoverOnlyLayers`.               |
| SF-V16 | Wrap `Cuts` rows or break equal sibling height at `320px` (e.g. raw `<table>` overflow).        | `REQ-video-ui-006.S3` / `REQ-video-ui-010.S2` `expectRowRhythm`. |

## Exploratory reviewer charters

Inspect `/channels/$channelId/series/$seriesId` (`PlannedEpisodesCard`), `/episodes/$episodeId` (every lifecycle/step/cuts/preview state), and `/settings` at `375×667` and `1440×900` in both `light` and `dark`: `CH-A1` hierarchy, `CH-A7` layer map, `CH-C1` action weight and colour-only feedback, `CH-D4` zero explainer paragraphs and concise copy, `CH-E2` focus ring contrast and header clearance, `CH-F1` Mantine/theme hygiene, `CH-H2` alignment and row rhythm, and `CH-H3` token grammar. Exercise `Rework step`, `Edit fields`, `EpisodePlayer`, `Download draft`, bounded `Cuts` disclosure, `200%` zoom, and stress data; tick every `docs/ui-checklist.md` item (`[x]`, `[ ]`, `n/a`, `?`).

## P4-RED-API: jobs guard for `episode` runs (`P4-R7` decided)

Coordinator-approved `P4-R7` (mirroring `P2-R9` for Series and `P3-R6` for Playbook; requires a new migration numbered after `0010_video_tables`):

| ID      | Layer   | Test file                                                                    | Coverage                                                                                                                                                                             |
| ------- | ------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| TL-V027 | ut      | `apps/api/src/application/jobs.service.test.ts`                              | `jobs.approve` / `jobs.cancel` refuse an `episode` run with `CONFLICT` before publishing control or queueing resume, and `jobs.get` reports `kind: "episode"` and `episodeId`.       |
| TL-V028 | ut      | `apps/web/src/features/job-detail/page/JobDetailPage/JobDetailPage.test.tsx` | `JobDetailPage` renders one `Open episode` link to `/episodes/$episodeId` and no Approve/Reject/Cancel for an `episode` run at `awaiting_approval`/`running`, and neither when null. |
| TL-V029 | api-e2e | `apps/api/test/e2e/video-jobs-guard.e2e-spec.ts`                             | Waiting, producing, held, finished, and detached `episode` runs are refused with `CONFLICT` on `jobs.approve`/`jobs.cancel`, and `jobs.get` reports `kind`/`episodeId`.              |

Seeded fault: `SF-V17` — let `jobs.approve` / `jobs.cancel` accept `episode` runs (`REQ-video-ui` / `P4-R7` API e2e test fails when `CONFLICT` is missing).

## Drawer redesign (2026-12-22)

DR1–DR10 supersede conflicting historical modal placement, inner-scroll and stay-open assertions in this test list. Reuse the shared state, boundary and context matrix in `specs/changes/channel/test-list.md` for this feature's editor drawers. Feature-specific successful writes close with a page toast and opener/result focus; errors, conflicts and partial saves preserve drafts. Cover feature-specific save transitions at web-e2e, local dismissal states at UI, and responsive appearances at visual; use the shared reflow, clipping, target, layer, toast and accessibility oracles in every reachable state.
