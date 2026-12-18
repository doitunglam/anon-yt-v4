# Proposed guideline additions (Stage 4 Video)

Extends `docs/ui-guide.md` (`RULE-dialog-save`, Studio desk preview readiness, and non-applicable rules) for Stage 4 Video, and records core API/contract gaps for the Stage 4 API/Green track (not implemented in this spec branch).

## UI guide editors section — Video dialog classifications (`RULE-dialog-save`)

| Dialog      | Job                       | On success                                                                                                                        |
| ----------- | ------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Rework step | Trigger / creation        | Close; bottom-right page toast `Rework started`; refresh `episodes.get` / `episodes.composition` and focus `EpisodeActivityZone`. |
| Edit fields | Multi-section entity edit | Stay open in clean `No changes` state (`Save fields` disabled); `ToastSlot` toast `Episode fields saved`; refresh episode fields. |

Notes:

- **No confirmation modal for `Cancel`:** `Cancel` on `waiting`, `producing`, or `held` episodes is reversible (`Produce` remains available on `cancelled` episodes), so it executes directly via `useActionToast` (`Cancelling episode…` → `Episode cancelled`).
- **No delete action on Episode detail:** Stage 4 has no `episodes.delete` endpoint; `EntityHeader` omits `Delete episode…`.
- **Failure behaviour:** On any failure (`CONFLICT`, validation, network), both `Rework step` and `Edit fields` stay open with the user's draft preserved, show a persistent specific error in `ToastSlot`, and re-read server state (`episodes.get` / `channels.getFieldValues`). Untouched rows in `Edit fields` follow server refreshes while dirty rows keep the owner's input (`P2-R8`).

## Preview readiness contract (`data-preview-painted`)

Extends the Playbook PR #9 readiness contract (`MovePreviewPlayer` / `MovePreviewComposition` + `apps/web/visual/engine_scripts/onReady.cjs`) to `@aio/video` (`packages/video`) and `EpisodePlayer`:

1. **`EpisodePlayer` frame wrapper:** sets `data-preview-frame` and `data-preview-buffering="true|false"` (driven by `@remotion/player`'s `waiting` and `resume` events) and passes `spaceKeyToPlayOrPause={false}` so mounting the player never steals keyboard focus.
2. **`EpisodeComposition` (`@aio/video`):** root `<AbsoluteFill>` carries `data-preview-composition` and `data-preview-content`, and sets `data-preview-painted="true"` inside `useLayoutEffect` after `document.fonts?.ready` resolves once visible content and at least one `[data-beat]` marker have painted in the active frame (supporting both frame `0` and non-zero `initialFrame` stories such as `MidCutWithFillAndBeatMarker`).
3. **Shared `MovePreviewComposition` (`@aio/video`):** moving `MovePreviewComposition` from `apps/web/src/features/playbook-detail` into `packages/video` MUST preserve `data-preview-composition`, `data-preview-content`, and `data-preview-painted="true"` so Stage 3 Playbook visual captures continue to pass `onReady.cjs`.

## Non-applicable Studio desk patterns on Episode routes

- **No pipeline review switch (`D17`/`D18`) and no `RULE-passive-submit`:** An episode's steps and output approvers are snapshotted from the channel's output plan when each step starts (`REQ-video-005` M1); there are no per-episode pipeline gate switches, no output drag-reorder handles, and no 250 ms debounced passive writes on `/episodes/$episodeId` or `/settings`. (Reconfiguring review gates lives on `/channels/$channelId` `Production plan`.)
- **No row overflow `Menu` (`RULE-row-actions`):** `PlannedEpisodesCard` (at most `Produce` + pitch toggle), `Steps` output rows (at most `Approve` + expand toggle), and `Cuts` rows (expand toggle + `Move` link) each have ≤ 2 actions and never render a 3-item `Menu`.

## Core API & contract gaps (not implemented here — see `ui-open-questions.md` Q5, Q7)

1. **Gap — `jobs.approve` / `jobs.cancel` and `JobDetailPage` guard for `episode` runs (mirrors Phase 2 `P2-R9` and Phase 3 `P3-R6`):**
   - **What the UI needs:** Episode production runs are decided exclusively on `/episodes/$episodeId` (`episodes.approveOutput`, `episodes.cancel`, `episodes.rework`, `episodes.retry`), keeping `episodes.status`, `episode_steps`, `episode_outputs`, `activeRunId`, and `runs.status` atomic. Today `feature/video` inserts episode runs into `runs` without a `kind` or `episodeId`, and `origin/develop`'s `jobs.service.ts` only guards `series_plan` and `playbook-move`.
   - **Exact API / contract change (Stage 4 API/Green track):**
     - `packages/contract/src/schemas.ts` (+ `openapi.json`): add `'episode'` to `JobKindSchema` (`z.enum(['job', 'series_plan', 'playbook-move', 'episode'])`) and add `episodeId: z.string().min(1).nullable().optional()` to `JobSchema`.
     - `apps/api`: persist `kind = 'episode'` and `episode_id` (nullable FK / detached to `null` on episode/series delete while preserving `kind = 'episode'`) on `runs` created by `beginProduce`, `beginRework`, `beginRetry`; `jobs.approve` and `jobs.cancel` reject any run with `kind === 'episode'` with `CONFLICT` (`EpisodeRunManagedOnEpisodePageError`: `"Episode production runs must be managed on the episode page"`) before publishing a control or queueing a job; `jobs.get` / `jobs.list` expose `episodeId`.
     - `apps/web` (`JobDetailPage.tsx`): for `job.kind === 'episode'`, hide `Approve`, `Reject`, and `Cancel` and render one link `Open episode` → `/episodes/${job.episodeId}` when `job.episodeId` is non-null (and neither when detached).
2. **Optional enhancement — Episode-level custom fields on `EpisodeDetailSchema` (Q5):**
   - **Today:** Works without contract changes via `channels.get({ channelId: episode.channelId })` + `channels.getFieldValues({ channelId: episode.channelId, level: 'episode', entityId: episode.id })` and `channels.setFieldValues`.
   - **Optional API convenience:** Embedding active `fieldDefinitions` (`level === 'episode'`) and `fieldValues` directly on `EpisodeDetailSchema` (matching `SeriesDetailSchema`) eliminates the second-round query waterfall after `episodes.get` resolves.
