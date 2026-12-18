# Video UI open product questions

Only real product decisions are listed below. Each includes options and a recommendation with a reason for the coordinator to decide.

## Q1. Episode detail route (`/episodes/$episodeId`) and D15 header `Channel` switcher (`UI.channelSwitcher`) scoping

Core `REQ-video-018` M3 links Series episode cards to `/episodes/$episodeId` (which has no `$channelId` segment in the URL), yet an episode belongs to `episode.channelId` (`EpisodeDetail.channelId`) and runs on its channel's output plan. How should `UI.channelSwitcher` (D15) and the sidebar `Series` row behave on `/episodes/$episodeId`?

- **Option A (Recommended):** Keep the route URL `/episodes/$episodeId` (preserving `REQ-video-018` links and existing e2e routes). Once `episodes.get` resolves, sync `UI.channelSwitcher` to `episode.channelId` (and enable the sidebar `Series` link to `/channels/${episode.channelId}/series`). Picking a different channel in `UI.channelSwitcher` persists the new channel and navigates to `/channels/$newChannelId`.
- **Option B:** Move the route to `/channels/$channelId/series/$seriesId/episodes/$episodeId` (and redirect `/episodes/$episodeId`).
- **Option C:** Treat `/episodes/$episodeId` as a global route like `/playbook/$moveId` (showing only the last stored browser channel in `UI.channelSwitcher`, leaving `Series` disabled on a fresh browser session).

**Reason:** Option A keeps core `REQ-video-018` URL stability while giving truthful D15 channel context and working `Series` navigation for a channel-owned episode.

## Q2. Episode status vocabulary and `Waiting · Nth in line` pill form (`RULE-token-forms`)

Today `EpisodeDetailPage.tsx` renders two adjacent badges when `waiting` (`Waiting` + `Waiting · 1st in line`) and labels `held` as `Held for review` on Episode detail while `SeriesDetailPage.tsx` labels `held` as `Waiting for review` (`REQ-video-018` M3).

- **Option A (Recommended):** Use **one** shared dot-form `StatusPill` (`TID.entityStatusBadge`) across both `PlannedEpisodesCard` and `EpisodeDetailPage`:
  - `planned` → `gray` dot, `Planned`
  - `waiting` → `gray` dot, `Waiting · {ordinal(linePosition)} in line` (or `Waiting` if `linePosition === null`)
  - `producing` → `cobalt` pulsing dot, `Producing`
  - `held` → `yellow` dot, `Waiting for review`
  - `failed` → `red` dot, `Failed` (plus click-activated `(i)` `About episode status` on detail)
  - `cancelled` → `gray` dot, `Cancelled`
  - `done` → `teal` dot, `Done`
- **Option B:** Keep `Held for review` and two separate badges (`Waiting` + `Waiting · 1st in line`) on `EpisodeDetailPage` while using `Waiting for review` on `PlannedEpisodesCard`.

**Reason:** Option A follows `docs/ui-guide.md` §1.7 ("One name per thing") and `RULE-token-forms` (one status pill per entity, no redundant double `Waiting` badges).

## Q3. `PlannedEpisodesCard` row layout with navigation link, `Produce`, and `pitch` expansion

In Stage 2 (`origin/develop`), `PlannedEpisodesCard` wraps each row in `<UnstyledButton>` (`ExpandableRow`) to expand `pitch`. Stage 4 adds an `<Anchor>`/`<Link>` to `/episodes/$episodeId` and a `Produce` button on `planned`/`cancelled` rows (`REQ-video-018` M3). Nesting `<a href>` or `<button>` inside `<UnstyledButton>` violates HTML/WCAG (`nested-interactive`).

- **Option A (Recommended):** Render each episode row as a flat shared-grid `<li>` (`#order · Link(title) · question [hidden < sm] · StatusPill · [Produce button when planned/cancelled] · [IconAction CaretDownIcon to expand pitch]`) — zero nested interactive elements, ≤ 2 inline row actions (`RULE-row-actions`), and equal resting height (`RULE-row-rhythm`).
- **Option B:** Remove `pitch` expansion from `PlannedEpisodesCard` in Stage 4 (pitch lives on `/episodes/$episodeId`), keeping only `Link(title)` + `StatusPill` + `[Produce]`.

**Reason:** Option A preserves Stage 2's `REQ-series-ui-007.S3` pitch disclosure while keeping `/episodes/$episodeId` navigation and `Produce` accessible as sibling controls.

## Q4. `Rework` trigger and form placement (`RULE-one-view`, `RULE-edit-in-modal`, `RULE-dialog-save`)

Today `EpisodeDetailPage.tsx` renders an inline `<form>` (`Rework <Step>` + text input + `Start`) inside every started step card. `RULE-one-view` forbids inline forms/editors on detail pages.

- **Option A (Recommended):** Replace all inline rework forms with a `Rework {Step}` button on each started step (`held`, `failed`, or `done`) that opens a `Rework step` `EditorModal` (`Rework notes` required; `RULE-dialog-save` trigger/creation class: close on success, bottom-right page toast `Rework started`, focus `EpisodeActivityZone`), matching `Rework plan` (Series) and `Revise move` (Playbook).
- **Option B:** Keep inline `<form>` inputs inside each started step card on `/episodes/$episodeId`.

**Reason:** Option A enforces `RULE-one-view` / `RULE-edit-in-modal` and avoids four duplicate inline forms cluttering the `Steps` `Timeline`.

## Q5. Episode-level custom fields in `EntityHeader` (`phase2-decisions.md` #6)

Stage 1 defines `episode`-level custom fields (`channels.get`), Stage 2 `phase2-decisions.md` #6 deferred episode-level values to Stage 4, and `channels.getFieldValues` / `channels.setFieldValues` already support `level: 'episode'` (`P2-R10`).

- **Option A (Recommended):** Show active `episode`-level custom fields read-only in `EpisodeDetailPage`'s `EntityHeader` (`Not set · Add value` + `(i)` description trigger) and edit them in an `Edit fields` `EditorModal` via existing `channels.getFieldValues` / `channels.setFieldValues` (`RULE-dialog-save` multi-section entity editor class: stay open clean with `No changes` and `ToastSlot` toast `Episode fields saved`). (Optionally embed `fieldDefinitions` + `fieldValues` on `EpisodeDetailSchema` like `SeriesDetailSchema` to remove the follow-up query waterfall.)
- **Option B:** Defer episode-level custom field values past Stage 4 and omit them from `EpisodeDetailPage`.

**Reason:** Option A completes the owner's Stage 2 commitment (`phase2-decisions.md` #6) using API procedures that already exist in `packages/contract`.

## Q6. `Download draft` link visibility when `Video` output is `proposed` vs `approved`

Today `EpisodeDetailPage.tsx` renders `Download draft` only when `video.status === 'approved'`. When `Video` has `approver: 'owner'`, step `assembly` pauses at `held` with `Video` in `status: 'proposed'` awaiting owner review.

- **Option A (Recommended):** Show `Download draft` whenever the `video` output has `content.draft.path` and `status` is `'proposed'` or `'approved'` (hidden when `drafting`, `outdated`, or `failed`), so the owner can download and inspect the rendered draft MP4 before clicking `Approve`.
- **Option B:** Keep `Download draft` hidden until `video.status === 'approved'`.

**Reason:** Option A lets the owner verify the actual rendered draft video before approving the `assembly` gate.

## Q7. Guarding `episode` runs on `jobs.approve` / `jobs.cancel` and `JobDetailPage` (mirrors `P2-R9` & `P3-R6`)

Phase 2 (`P2-R9`) and Phase 3 (`P3-R6`) updated `jobs.approve` / `jobs.cancel` to refuse `series_plan` and `playbook-move` runs with `CONFLICT`, and updated `JobDetailPage` to hide Approve/Reject/Cancel and show `Open series` / `Open move`. Today `feature/video` inserts episode runs into `runs` without a `kind` or `episodeId` guard.

- **Option A (Recommended):** Apply the same `P2-R9` / `P3-R6` guard to episode runs (`kind: 'episode'`, `episodeId` on `JobSchema` & `runs`): `jobs.approve` and `jobs.cancel` refuse `kind === 'episode'` with `CONFLICT` before publishing any control or queueing anything, and `JobDetailPage` hides Approve/Reject/Cancel and renders `Open episode` → `/episodes/$episodeId` when `episodeId` is non-null.
- **Option B:** Leave `jobs.*` and `JobDetailPage` unguarded for episode runs in Stage 4.

**Reason:** Option A prevents split-brain state where `/jobs/$runId` bypasses `EpisodesService.approveOutput` / `EpisodesService.cancel` / `activeRunId` CAS, keeping `JobDetailPage` consistent across Stages 2, 3, and 4.
