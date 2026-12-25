# Capability: Assembly & Preview

Terms in _italics_ are defined in `design.md → Definitions`.

## Requirements

### REQ-video-016: One fixed episode composition, played in the web from the render's props

- **v3 sources**: `[REQ-video-frameworks]`, `[DES-remotion-assembly]`, `[DES-remotion-edit-props]`, `[DES-remotion-player]`, `[DES-remotion-player-takes]`
- **Description**: `packages/video` (`@aio/video`) holds the fixed Remotion compositions: `MovePreviewComposition` (moved from Stage 3 `playbook-detail` with identical behaviour and `data-beat` markers) and `EpisodeComposition`. `episode.material.cut-renders` computes 30 fps frame ranges (`startFrame = round(startSec × 30)`, `durationFrames = round((endSec − startSec) × 30)`, chapters back to back) and verifies contiguous, non-overlapping composed cuts. `buildEpisodeCompositionProps` builds `EpisodeCompositionProps` shared by both the web player (`episodes.composition`, returning `null` before `cut-renders` exists) and the draft renderer. `EpisodeComposition` renders each cut in `<Sequence>` with `MovePreviewComposition` and each chapter's `audioRef` in `<Audio>` inside a `<Sequence>` from that chapter's start frame to the next chapter's. An episode cut shows only its content, moved by its beats. No agent-written TSX is ever executed.
- **MUST**:
  - M1. `buildEpisodeCompositionProps` and `episodes.composition` compute deterministic 30 fps `startFrame`, `durationFrames`, and total `durationInFrames` from composed cuts and narration (and `episodes.composition` returns `null` before `cut-renders` exists).
  - M2. `EpisodePlayer` renders fixed `EpisodeComposition` (and `MovePreviewComposition` from `@aio/video`) inside `@remotion/player` from those exact props, displaying fills and `data-beat="<name>"` markers for active cuts.
  - M3. Each chapter's audio starts at that chapter's own start frame and ends before the next chapter starts.
  - M4. An episode cut shows only its content (no cut id, variant, family, frame counter, beat name or frame range). Its beats move that content, a beat with an anchor starting on its spoken word; `data-beat` markers stay. The Playbook move preview keeps its technical labels.
- **MUST NOT**:
  - N1. `measureCutRenders` never passes cuts with gaps, overlaps, or missing `MoveUse`s.
  - N2. No agent-written TSX or dynamic code is ever evaluated in the browser or renderer.

#### Scenario REQ-video-016.S1: Composition props compute 30fps frames from cuts and narration; null before cut-renders

Proves: M1, N1
Layers: ut, api-e2e

- **Given** chapter 1 (`2.2 s`) has composed cuts `cut_1` (`0–1.2 s`) and `cut_2` (`1.2–2.2 s`), each with a `MoveUse`, and `ep_early` has no `cut-renders` output yet
- **When** `episodes.composition` is called for `ep_1` and `ep_early`, and `measureCutRenders` checks a cut missing a `MoveUse`
- **Then** `ep_1` returns `fps: 30`, `cut_1` (`startFrame: 0`, `durationFrames: 36`), `cut_2` (`startFrame: 36`, `durationFrames: 30`), `durationInFrames: 66`; `ep_early` returns `null`; and `measureCutRenders` fails the uncomposed cut

#### Scenario REQ-video-016.S2: EpisodePlayer renders fixed EpisodeComposition with fills and data-beat markers

Proves: M2, N2
Layers: ut, web-e2e, ui, visual

- **Given** `EpisodeCompositionProps` where `cut_2` (`startFrame: 36`, `durationFrames: 30`) uses a move with beat `"land"` anchored to word 3 and fill `"$3.4B"`
- **When** `EpisodePlayer` renders at frame `50`
- **Then** the fixed `MovePreviewComposition` for `cut_2` displays `"$3.4B"` and an element with `data-beat="land"`, without evaluating any agent-written code

#### Scenario REQ-video-016.S3: Each chapter's audio plays only inside its own frames

Proves: M3
Layers: ut

- **Given** `EpisodeCompositionProps` with chapter 1 at frame `0` and chapter 2 at frame `36`, each with its own `audioRef`
- **When** `EpisodePlayer` renders at frames `0`, `35`, `36` and `50`
- **Then** only chapter 1's audio is mounted at frames `0` and `35`, and only chapter 2's at frames `36` (its own frame `0`) and `50`

#### Scenario REQ-video-016.S4: An episode cut shows only its content, moved by beats on their spoken words

Proves: M4
Layers: ut

- **Given** a cut whose beat `"land"` is anchored to a word spoken `24` frames after the cut starts
- **When** `EpisodePlayer` renders before and after that word
- **Then** no cut id, variant, family, frame counter, beat name or frame range is shown, and the content inside `data-beat="land"` is dimmed before the word and fully shown once its transition ends

---

### REQ-video-017: Assembly renders and audits a draft; release ends at approval

- **v3 sources**: `[DES-remotion-assembly-host]`, `[DEF-audit]`, `[REQ-video-frameworks]`, decision 4 of `designs/step-review.md`
- **Description**: `episode.assembly.video` renders `EpisodeComposition` via `VideoRendererPort.renderDraft(props, outPath)` (`FakeRenderer` in tests; `RemotionRenderer` at 640×360, 30 fps to `MEDIA_DIR/episodes/<episodeId>/draft.mp4`) and persists `VideoContent { draft: { path, durationSec, renderedAt } }`. `measureVideo` audits that the rendered duration is within 1 frame (`1/30 s`) of narration total and every cut is composed; the reviewer checks `VIDEO_CORE_CHECKLIST`. When step `assembly` passes its gate, `finish` sets the episode `done` and `assembly` `done` in one transaction with terminal `completed` event. Nothing is uploaded. API serves `MEDIA_DIR` at `/media/*`.
- **MUST**:
  - M1. `episode.assembly.video` renders the draft via `VideoRendererPort.renderDraft`, audits duration within 1 frame of narration and all cuts composed via `measureVideo`, reviews against `VIDEO_CORE_CHECKLIST`, and stores `VideoContent.draft`.
  - M2. When the owner approves `Video` on a held `assembly` step (or in full vibe), `finish` commits episode `done`, step `assembly` `done`, and run `completed` in one transaction without uploading anything.
- **MUST NOT**:
  - N1. `measureVideo` never passes a draft whose duration differs from narration total by more than 1 frame or that has uncomposed cuts.
  - N2. Finishing an episode never attempts any external YouTube upload.

#### Scenario REQ-video-017.S1: Draft is rendered and audited within one frame of narration

Proves: M1, N1
Layers: ut

- **Given** `ep_1` reached step `assembly` with composed cuts totalling `66` frames (`2.2 s`)
- **When** `episode.assembly.video` runs with `FakeRenderer` (and in a negative check `measureVideo` receives a `3.0 s` draft)
- **Then** `Video.content.draft.path` is `"/media/episodes/ep_1/draft.mp4"`, `durationSec` is `2.2`, and `Video.reviewRun.passed` is `true`
- **And** `measureVideo` rejects the `3.0 s` draft

#### Scenario REQ-video-017.S2: Owner approval of Video finishes the episode without upload

Proves: M2, N2
Layers: ut, web-e2e

- **Given** `Video` has `approver: "owner"`, `status: "proposed"`, and step `assembly` is `held`
- **When** the owner calls `episodes.approveOutput` on `Video` and the resumed run executes `finish`
- **Then** `ep_1.status` becomes `"done"`, step `assembly` becomes `"done"`, the run ends `"completed"`, and no upload call is made

---

### REQ-video-018: Episode, series card, and production settings pages (Web UI)

- **v3 sources**: `[DES-shown]`, `[RULE-steps-shown]`, `[REQ-channel-activity]`, `[REQ-action-feedback]`, `[REQ-clean-layers]`, `[REQ-configuration]`, `[REQ-episode-cap]`, `[REQ-easy-ui]`
- **Description**: The series page's episode cards show status (`Planned`, `Waiting · {n}th in line`, `Producing`, `Waiting for review`, `Failed`, `Cancelled`, `Done`), a **Produce** button only for `planned`/`cancelled`, and a link to `/episodes/$episodeId`. `EpisodeDetailPage` (`/episodes/$episodeId`) shows header (status, line position, **Cancel**), live SSE banner (current task; on failure names `failedTask` + `failedError` + **Retry** hidden when `checklistExhausted`), five step sections (step 1 read-only series plan) with state badges, scoped outputs (only that output's own checklist results, **Approve** on `proposed` owner outputs only) and **Rework** form on started steps, cuts table (linking to `/playbook/$moveId`), `EpisodePlayer`, and draft download link. `/settings` renders `ProductionSettingsPage` editing `episodesInProduction`. All mutations use `useActionToast`, disable all action controls while pending, and re-read server state after errors. Live SSE reconnects with `afterSeq` and backoff on non-terminal disconnect and ignores events from other `runId`s.
- **MUST**:
  - M1. `EpisodeDetailPage` shows five step sections (step 1 read-only), scoped output checklist results, **Approve** only on `proposed` owner outputs, **Rework** on started steps, cuts table linking to `/playbook/$moveId`, and `EpisodePlayer` + draft link when available.
  - M2. Failure banner displays exact `failedTask` and `failedError` with **Retry** for _task failures_, and hides **Retry** (guiding to **Rework**) for _checklist-exhausted failures_.
  - M3. `SeriesDetailPage` episode cards display truthful status (including `Waiting · 2nd in line`), link to `/episodes/$episodeId`, and show **Produce** only when `planned` or `cancelled`.
  - M4. `ProductionSettingsPage` (`/settings`) loads and updates `episodesInProduction` through `production.updateSettings` with `useActionToast`.
  - M5. While any mutation is pending, all episode action buttons (**Cancel**, **Approve**, **Retry**, **Rework**) are disabled to prevent double-submit; when any mutation fails (e.g. `CONFLICT`), the page re-reads `episodes.get` so the UI matches true server state.
  - M6. While `waiting`, `EpisodeDetailPage` continues polling/refreshing so an admitted episode transitions to `producing` without a manual reload; while `producing`, live SSE reconnects with `afterSeq` = last `seq` shown and backoff whenever the stream closes before a terminal or `awaiting_approval` event (including after a stream that opened and closed with zero events or after a reconnect attempt throws), ignores events whose `runId !== episode.activeRunId` (re-reading `episodes.get` instead), ignores replayed pre-approve `awaiting_approval` events while `producing`, and clears stale live events when switching episodes or starting a new run.
  - M7. When any episode action (`Approve`, `Cancel`, `Retry`, `Rework`, or `Produce`) returns an error (including enqueue failure after commit or `CONFLICT`), the page re-reads server state so the UI matches the server; if the re-read itself fails, the page reports that refresh failed (never hiding the failure or claiming a confirmed write failed).
- **MUST NOT**:
  - N1. **Approve** is never shown on `skipped`, `approved`, `outdated`, or `failed` outputs or while the episode is `producing`; **Rework** is never shown while the episode is `producing` or `waiting`; **Retry** is never shown when `checklistExhausted === true`.
  - N2. **Produce** is never shown on `waiting`, `producing`, `held`, `failed`, or `done` episode cards.
  - N3. Double-clicking any action button while a mutation is pending never sends a second request, and a `CONFLICT` error never leaves stale status on screen.
  - N4. A dropped non-terminal SSE stream (including one that opened and closed with zero events or threw on reconnect) never stops reconnecting, a replayed pre-approve `awaiting_approval` never freezes the page while `producing`, and an event from another `runId` is never appended to the active run's live steps.
  - N5. An action error that followed a committed server transition (e.g. failed enqueue moving to `failed`) never leaves pre-action UI state on screen, and a failed post-action refresh never goes unreported.

#### Scenario REQ-video-018.S1: Held step shows Approve on proposed owner outputs only

Proves: M1, N1
Layers: ut, web-e2e, ui, visual

- **Given** `ep_1` is `held` at `investigation` with `Research` (`owner`, `proposed`, its own checklist) and `Clippings` (`skipped`)
- **When** the owner opens `/episodes/ep_1`
- **Then** step `investigation` shows `Waiting for review`, `Research` shows `Proposed` with an **Approve** button and its own checklist only, and `Clippings` shows `Skipped` with no **Approve** button

#### Scenario REQ-video-018.S2: Failure banner names exact failedTask and hides Retry when checklistExhausted

Proves: M2, N1
Layers: ut, web-e2e, ui, visual

- **Given** `ep_1` failed transiently with `failedTask: "episode.script.voice-over"`, `checklistExhausted: false`, and `ep_2` failed with `checklistExhausted: true`
- **When** `EpisodeDetailPage` renders `ep_1` and the owner clicks **Retry**
- **Then** the banner names `"episode.script.voice-over"` and its error, a pending toast appears at once, and `episodes.retry` is called with `{ episodeId: "ep_1" }`
- **When** `EpisodeDetailPage` renders `ep_2`
- **Then** **Retry** is NOT rendered and the banner guides the owner to **Rework**

#### Scenario REQ-video-018.S3: Series episode cards show line position and gate Produce to planned/cancelled

Proves: M3, N2
Layers: ut, web-e2e, ui, visual

- **Given** a series with `ep_1` (`planned`), `ep_2` (`waiting`, `linePosition: 2`), and `ep_3` (`producing`)
- **When** the owner opens the series page
- **Then** `ep_1` shows `Planned` with a **Produce** button, `ep_2` shows `Waiting · 2nd in line` with no **Produce** button, `ep_3` shows `Producing` with no **Produce** button, and each links to `/episodes/$episodeId`

#### Scenario REQ-video-018.S4: Production settings page updates episodesInProduction with toast feedback

Proves: M4
Layers: ut, web-e2e, ui, visual

- **Given** `production.getSettings` returns `{ episodesInProduction: 1 }`
- **When** the owner opens `/settings`, enters `3`, and saves
- **Then** `production.updateSettings` is called with `{ episodesInProduction: 3 }` via `useActionToast` and displays the updated value

#### Scenario REQ-video-018.S5: Pending action disables controls and error refreshes server state

Proves: M5, N3
Layers: ut, web-e2e, ui, visual

- **Given** `ep_1` is `held` at `investigation` with `Research` (`proposed`, `owner`)
- **When** the owner clicks **Approve** twice while the first request is in flight
- **Then** all action controls (**Approve**, **Cancel**, **Rework**) are disabled while pending and `episodes.approveOutput` is called only once
- **When** an action fails with `CONFLICT` (server already moved `ep_1` to `cancelled`)
- **Then** the page re-reads `episodes.get` and displays `Cancelled` (never leaving stale `Waiting for review` on screen)

#### Scenario REQ-video-018.S6: Live SSE reconnects with afterSeq and backoff, ignores other runIds, and clears stale events

Proves: M6, N4
Layers: ut, web-e2e, ui, visual

- **Given** `ep_1` is `producing` on `activeRunId: "run_ep_1"`
- **When** the SSE stream delivers `seq: 2` (`episode.script.script`) and closes without a terminal event
- **Then** `EpisodeDetailPage` reconnects `episodes.events` with `afterSeq: 2` after backoff
- **When** an event with `runId: "run_other"` arrives on the stream
- **Then** that event is NOT shown in live steps and `episodes.get` is re-read
- **When** the user navigates to `ep_2`
- **Then** stale live events from `ep_1` are cleared

#### Scenario REQ-video-018.S7: Empty SSE close and failed reconnect keep retrying, pre-approve awaiting_approval is ignored while producing, and action errors refresh or report refresh failure

Proves: M6, M7, N4, N5
Layers: ut, ui, visual

- **Given** `ep_1` is `producing` on `activeRunId: "run_ep_1"` after approving a gate
- **When** the SSE stream delivers `seq: 1`, closes, the reconnect opens and closes with zero events, and the next reconnect throws once
- **Then** `EpisodeDetailPage` keeps reconnecting with `afterSeq: 1` until a live event arrives (never stopping after an empty close or failed reconnect)
- **When** a replayed pre-approve `awaiting_approval` event arrives while `ep_1` is `producing`
- **Then** live updates do NOT stop; subsequent `step` and `completed` events are rendered
- **When** `Retry` (or `Cancel` / `Rework`) rejects after the server moved `ep_1` to `failed`, and in a second case the subsequent `episodes.get` refresh also throws
- **Then** in the first case the page re-reads `episodes.get` and displays the server's `failed` state, and in the second case the page reports that refresh failed

#### Scenario REQ-video-018.S8: EpisodeDetailPage hides Approve and Rework while producing and auto-refreshes from waiting to producing

Proves: M1, M6, N1
Layers: ut, web-e2e, ui, visual

- **Given** `ep_1` is `producing` with a `proposed` owner output and a started step, and `ep_2` is `waiting` and then admitted to `producing` on the server
- **When** `EpisodeDetailPage` renders `ep_1`, and in a second case renders `ep_2` while `waiting`
- **Then** on `ep_1`, neither **Approve** nor **Rework** is rendered while `status === "producing"`
- **And** on `ep_2`, the page refreshes while `waiting` and transitions to `Producing` without a manual reload
