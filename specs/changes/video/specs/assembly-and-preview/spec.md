# Capability: Assembly & Preview

## Requirements

### REQ-video-016: One fixed episode composition, played in the web from the render's props

- **v3 sources**: `[REQ-video-frameworks]`, `[DES-remotion-assembly]`, `[DES-remotion-edit-props]`, `[DES-remotion-player]`, `[DES-remotion-player-takes]`
- **Description**: `packages/video` (`@aio/video`) holds the fixed compositions: `MovePreviewComposition` (moved from Stage 3's `playbook-detail`, same behaviour and `data-beat` markers) and `EpisodeComposition`. The `cut-renders` output (`episode.material.cut-renders`) lays every composed cut on the narration at 30 fps (`startFrame = round(startSec × 30)`, `durationFrames = round((endSec − startSec) × 30)`, chapters back to back) and its measure requires contiguous, non-overlapping cuts each with a `MoveUse`. `buildEpisodeCompositionProps` builds `EpisodeCompositionProps` from the cuts, their pinned versions and `MoveUse`s and the narration; `episodes.composition({ episodeId })` returns them (or `null` before `cut-renders` exists). `EpisodeComposition` renders each cut in a `<Sequence>` with `MovePreviewComposition` from its version spec and `MoveUse` (variant, fills, beats anchored to narration word frames) and plays each chapter's `audioRef` as `<Audio>`. The episode page plays it in `@remotion/player` with those same props. No agent-written code is executed anywhere.

#### Scenario: Composition props from cuts and narration

- **Given** chapter 1 (2.2 s) has cuts `cut_1` (0–1.2 s) and `cut_2` (1.2–2.2 s), each with a `MoveUse`
- **When** `episodes.composition({ episodeId: "ep_1" })` is called after `cut-renders`
- **Then** `fps` is `30`, `cut_1` has `startFrame: 0`, `durationFrames: 36`, `cut_2` has `startFrame: 36`, `durationFrames: 30`, and `durationInFrames` is `66`

#### Scenario: Player renders each cut's move

- **Given** the props above where `cut_2` uses a move with beat `land` anchored to word 3
- **When** the `EpisodePlayer` is seeked to frame 50
- **Then** the rendered `MovePreviewComposition` of `cut_2` shows its fills and an element with `data-beat="land"`

---

### REQ-video-017: Assembly renders and audits a draft; release ends at approval

- **v3 sources**: `[DES-remotion-assembly-host]`, `[DEF-audit]`, `[REQ-video-frameworks]`, decision 4 of `designs/step-review.md`
- **Description**: The `video` output (`episode.assembly.video`) renders `EpisodeComposition` with `buildEpisodeCompositionProps` through `VideoRendererPort.renderDraft` (`RemotionRenderer`: `@remotion/renderer`, 640×360, 30 fps, to `MEDIA_DIR/episodes/<episodeId>/draft.mp4`; `FakeRenderer` in tests) and saves `VideoContent { draft: { path, durationSec, renderedAt } }`. The audit measure checks the draft's duration is within one frame of the narration total and every cut is composed; the reviewer checks the channel's Video checklist (`VIDEO_CORE_CHECKLIST` from the finance preset). When step `assembly` passes its gate (the owner approves `Video` if its approver is `owner`), the graph's `finish` sets the episode `done`. Nothing is uploaded. The API serves `MEDIA_DIR` at `/media/*`.

#### Scenario: Draft rendered and audited

- **Given** `ep_1` reached step `assembly` with composed cuts totalling 66 frames
- **When** `episode.assembly.video` runs with `FakeRenderer`
- **Then** `Video.content.draft.path` is `"/media/episodes/ep_1/draft.mp4"` and `durationSec` is `2.2`
- **And** `Video.reviewRun.passed` is `true`

#### Scenario: Owner approval of the video finishes the episode

- **Given** `Video` has `approver: "owner"` and is `proposed`, and step `assembly` is `held`
- **When** the owner approves `Video`
- **Then** after the resume `ep_1.status` is `"done"` and step `assembly` is `done`

---

### REQ-video-018: Episode and production pages

- **v3 sources**: `[DES-shown]`, `[RULE-steps-shown]`, `[REQ-channel-activity]`, `[REQ-action-feedback]`, `[REQ-clean-layers]`, `[REQ-configuration]`, `[REQ-episode-cap]`
- **Description**: The series page's planned-episode cards show status (`Planned`, `Waiting · {n}th in line`, `Producing`, `Waiting for review`, `Failed`, `Cancelled`, `Done`), a **Produce** button only when `planned` or `cancelled`, and a link to `/episodes/$episodeId`. The episode page shows: header with status, line position and **Cancel**; a live banner (current task from SSE; on failure the failed task, its error and **Retry**, hidden when `checklistExhausted`); five step sections (step 1 = the series plan, read-only) each with its state badge, its outputs (name, kind, `Proposed`/`Approved`/`Outdated`/`Skipped` badge, approver, content summary, only that output's own checklist results, **Approve** on a `proposed` owner output) and a **Rework** form on started steps; the cuts table (time range, narration, scene need, link to the pulled/created move at `/playbook/$moveId`, status); the `EpisodePlayer` and the draft link once rendered. `/settings` edits `episodesInProduction`. Every mutation goes through `useActionToast` (pending toast at once, then success or error).

#### Scenario: Held step shows Approve on its owner outputs only

- **Given** `ep_1` is `held` at `investigation` with `Research` (`owner`, `proposed`) and `Clippings` (`skipped`)
- **When** the owner opens `/episodes/ep_1`
- **Then** step `investigation` shows `Waiting for review`, `Research` shows `Proposed` with an **Approve** button, `Clippings` shows `Skipped` with no button

#### Scenario: Failure banner names the task and retries it

- **Given** `ep_1` is `failed` with `failedTask: "episode.script.voice-over"`
- **When** the owner opens the episode page and clicks **Retry**
- **Then** the banner names `episode.script.voice-over` and its error, a pending toast appears at once, and `episodes.retry` is called with `{ episodeId: "ep_1" }`

#### Scenario: Waiting episode shows its place in line

- **Given** `ep_2` is `waiting` with `linePosition: 2`
- **When** the owner opens the series page
- **Then** `ep_2`'s card shows `Waiting · 2nd in line` and no Produce button
