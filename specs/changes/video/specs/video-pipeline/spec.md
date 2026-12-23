# Capability: Video Pipeline

Terms in _italics_ are defined in `design.md → Definitions`.

## Requirements

### REQ-video-001: Produce an episode from an approved series plan

- **v3 sources**: `[REQ-steps]`, `[DES-steps]`, `[DES-one-chain]`, `[REQ-output-driven]`, `[REQ-action-feedback]`
- **Description**: `episodes.produce({ episodeId })` starts an episode's production chain at step 2 (`investigation`). It is allowed only when the episode is `planned` or `cancelled`, its series' `planStatus` is `approved`, and its channel's `planValidation.valid` is `true`. Inside one locked transaction, the API creates a run with `startInput` in the seq-1 `queued` event, sets the episode `waiting` with `requestedAt = now()` and `pendingAction = { kind: "start" }`, initializes the four `episode_steps` rows (`waiting`), and enqueues `episode:admit` after commit.
- **MUST**:
  - M1. `episodes.produce` transitions a `planned` or `cancelled` episode to `waiting` with `requestedAt = now()`, `pendingAction = { kind: "start" }`, `activeRunId = runId`, and four `episode_steps` rows (`investigation`, `script`, `material`, `assembly`) in state `waiting`, and enqueues `episode:admit`.
  - M2. `episodes.produce` on a `cancelled` episode resets `requestedAt` to `now()` and starts a fresh run.
  - M3. `episodes.produce` refuses with a validation error carrying the channel's `planValidation.refusal` when the channel plan is invalid, or `CONFLICT` when the series `planStatus` is not `approved`.
  - M4. `episodes.produce` refuses with `CONFLICT` when the episode is not `planned` or `cancelled`, and `NOT_FOUND` when the episode does not exist.
- **MUST NOT**:
  - N1. Refused `episodes.produce` never creates a run, never mutates episode status or steps, and never enqueues `episode:admit`.
  - N2. A second `episodes.produce` while `waiting`, `producing`, `held`, `failed`, or `done` never creates a duplicate run.

#### Scenario REQ-video-001.S1: Produce a planned or cancelled episode initializes steps and queues admission

Proves: M1, M2
Layers: ut, api-e2e, web-e2e

- **Given** finance channel `ch_1` with a valid plan, series `se_1` with `planStatus: "approved"`, and planned episode `ep_1` (and in a second case `ep_2` in status `"cancelled"` with an older `requestedAt`)
- **When** the owner calls `episodes.produce({ episodeId: "ep_1" })` and `episodes.produce({ episodeId: "ep_2" })`
- **Then** each response returns `{ runId, episode }` with `episode.status === "waiting"`, `episode.activeRunId === runId`, and `episode:admit` enqueued
- **And** `episodes.get` shows steps `investigation`, `script`, `material`, `assembly` all `waiting` and step 1 (`topic`) as the approved series plan, and `ep_2`'s `requestedAt` is reset to `now()`

#### Scenario REQ-video-001.S2: Produce refused when channel plan is invalid or series plan is not approved

Proves: M3, N1
Layers: ut, api-e2e

- **Given** episode `ep_1` whose channel's `planValidation.refusal` is `"Script needs Fact sheet"`, and episode `ep_2` whose series has `planStatus: "proposed"`
- **When** the owner calls `episodes.produce` on `ep_1` and `ep_2`
- **Then** `ep_1` fails with a validation error carrying `"Script needs Fact sheet"` and `ep_2` fails with `CONFLICT`
- **And** both episodes remain `planned`, zero runs are created, and `episode:admit` is not enqueued

#### Scenario REQ-video-001.S3: Produce refused on non-producible status or missing episode

Proves: M4, N1, N2
Layers: ut, api-e2e

- **Given** `ep_1` is `waiting` after a first Produce (and also tested for `producing`, `held`, `failed`, `done`), plus unknown id `"ep_missing"`
- **When** the owner calls `episodes.produce({ episodeId: "ep_1" })` and `episodes.produce({ episodeId: "ep_missing" })`
- **Then** `ep_1` fails with `CONFLICT` with no second run created, and `"ep_missing"` fails with `NOT_FOUND`

---

### REQ-video-002: Episode cap and admission order

- **v3 sources**: `[REQ-episode-cap]`, `[DES-production-slots]`, `[MDL-episode-admission]`, `[REQ-configuration]`
- **Description**: At most `production_settings.episodes_in_production` (default `1`, integer range `1..10`, updated by `production.updateSettings`) episodes are `producing` at once. Serialized worker admission (`episode:admit`) admits `waiting` episodes in ascending `requestedAt` order while `producingCount < cap`. A `held` episode gives up its slot; when it re-enters `waiting` after owner approval, it keeps its original `requestedAt`. Each `waiting` episode reports its 1-based `linePosition` on `episodes.get` and `series.get`. Raising the cap enqueues `episode:admit` immediately.
- **MUST**:
  - M1. `selectAdmissions` and `episode:admit` admit at most `cap - producingCount` waiting episodes in ascending `requestedAt` order, transitioning each to `producing` and enqueueing its `pendingAction` job after commit (`start`/`rework` → `episode:start`, `resume` → `episode:resume`, `retry` → `episode:retry` carrying `failedTask` and `retryCount`; never turning `retry` into `episode:resume`).
  - M2. `episodes.get` and `series.get` report 1-based `linePosition` for `waiting` episodes in `requestedAt` order and `null` for non-waiting episodes.
  - M3. Holding an episode frees its slot and triggers admission; approving its last held output re-enters `waiting` with the original `requestedAt` preserved so it precedes later askers.
  - M4. `production.updateSettings` with `episodesInProduction` validates integer range `1..10`, persists the setting, and enqueues `episode:admit` so newly freed slots admit waiting episodes immediately.
- **MUST NOT**:
  - N1. Admission never admits more episodes than `episodesInProduction` allows (`producingCount <= cap` always).
  - N2. Re-entering `waiting` from `held` never resets `requestedAt` to `now()`.
  - N3. `production.updateSettings` never accepts values outside `1..10`.

#### Scenario REQ-video-002.S1: Waiting episodes queue in requestedAt order with 1-based linePosition

Proves: M1, M2, N1
Layers: ut, api-e2e

- **Given** `episodesInProduction` is `1` and `ep_1` is `producing`
- **When** the owner produces `ep_2` and then `ep_3`, and `episode:admit` runs
- **Then** neither `ep_2` nor `ep_3` is admitted (`producingCount` stays `1`)
- **And** `episodes.get` and `series.get` report `ep_2` `waiting` with `linePosition: 1`, `ep_3` `waiting` with `linePosition: 2`, and `ep_1` with `linePosition: null`

#### Scenario REQ-video-002.S2: Held episode frees its slot and returns ahead of later askers

Proves: M3, N2
Layers: ut

- **Given** `episodesInProduction` is `1`, `ep_1` (requested first) is `producing`, and `ep_2` is `waiting`
- **When** `ep_1` holds at the `investigation` gate and admission runs
- **Then** `ep_2` becomes `producing`
- **When** the owner approves `ep_1`'s held output and then produces `ep_3`
- **Then** `ep_1` keeps its original `requestedAt` and reports `linePosition: 1`, while `ep_3` reports `linePosition: 2`

#### Scenario REQ-video-002.S3: Raising cap admits waiting episodes; out-of-range cap is refused

Proves: M4, N1, N3
Layers: ut, api-e2e, web-e2e

- **Given** `episodesInProduction` is `1`, `ep_1` is `producing`, and `ep_2` is `waiting`
- **When** the owner calls `production.updateSettings({ episodesInProduction: 2 })` and `episode:admit` runs
- **Then** `ep_2` transitions to `producing` without any other action
- **When** the owner calls `production.updateSettings({ episodesInProduction: 0 })` or `{ episodesInProduction: 11 }`
- **Then** both fail validation (`BAD_REQUEST`) and the stored cap stays `2`

---

### REQ-video-003: Steps run in order, each driven by the channel's output plan

- **v3 sources**: `[REQ-steps]`, `[REQ-output-driven]`, `[DEF-step]`, `[MDL-video-workflow]`, `[DES-runner]`
- **Description**: The `episode-production` graph runs `investigation` → `script` → `material` → `assembly`. A step starts only after the previous step is `done`. Each step produces exactly one `episode_outputs` row per output type the channel's plan places in that step, in plan order, consuming earlier outputs (`proposed` or `approved`) as inputs. Out-of-scope kinds (`clippings`, `package`, `thumbnail`, `shorts`, `fields`) receive `status: "skipped"` with `note: "Not built in Stage 4"` and satisfy `needs` with empty input. `document` outputs draft from their brief at any step.
- **MUST**:
  - M1. The graph runs steps strictly in order `investigation` → `script` → `material` → `assembly`, starting each step only after the previous step reaches `done`.
  - M2. Each step produces one `episode_outputs` row per output type listed for that step in the channel's output plan, in plan order, including `document` outputs drafted from their brief.
  - M3. Out-of-scope kinds (`clippings`, `package`, `thumbnail`, `shorts`, `fields`) are persisted with `status: "skipped"` and `note: "Not built in Stage 4"` and satisfy downstream `needs` with empty input.
- **MUST NOT**:
  - N1. No output type absent from the channel's output plan is produced.
  - N2. No later step starts before its preceding step is `done`.

#### Scenario REQ-video-003.S1: Finance preset produces all planned outputs in order with out-of-scope kinds skipped

Proves: M1, M2, M3, N2
Layers: ut

- **Given** a finance channel with full-vibe review (all steps `auto`) and episode `ep_1` produced
- **When** the `episode-production` graph runs to completion
- **Then** steps complete in order `investigation` → `script` → `material` → `assembly`
- **And** `investigation` has `Research` (`fact-sheet`) and `Clippings` (`skipped`, `"Not built in Stage 4"`); `script` has `Script`, `Disclaimer` (`document`), `Voice-over`, `Shot list` in plan order; `material` has `Moves`, `Cut renders`; `assembly` has `Video` plus `Package`, `Thumbnail A`, `Thumbnail B`, `Shorts` as `skipped`

#### Scenario REQ-video-003.S2: An output type removed from the plan is not produced

Proves: M2, N1
Layers: ut

- **Given** a channel whose output plan omits the `Disclaimer` (`document`) output from step `script`
- **When** episode `ep_1` completes step `script`
- **Then** step `script` has no `document` output row

---

### REQ-video-004: Every output passes its checklist before it is proposed or approved

- **v3 sources**: `[REQ-output-approver]`, `[RULE-checklist-gate]`, `[DES-hold-rule]`
- **Description**: Every built output runs draft → measure → review → revise on `EpisodeWriterModelPort`, checked against the output type's `checklist` (or the kind's default checklist when empty), up to `maxRounds = 3`. `reviewRun` records every round. When rounds run out with unticked items, the output is `failed`, the episode is `failed` with `failedTask` = the output's canonical task (e.g. `episode.investigation.fact-sheet`) and `checklistExhausted: true`, and no later output or step runs.
- **MUST**:
  - M1. Every built output runs draft → measure → review → revise up to `maxRounds` (the owner's `episodeReviewRounds`, default `3`, `REQ-video-ui-009`) against the output type's checklist (or kind default), persisting all rounds in `reviewRun`.
  - M2. When `maxRounds` is exhausted with unticked items, the output is saved as `failed`, the step and episode become `failed` with `failedTask = episode.<step>.<kind>` and `checklistExhausted = true`, and execution stops immediately.
- **MUST NOT**:
  - N1. An output that fails its checklist is never saved as `proposed` or `approved`, even when `approver === "agent"` (full vibe).
  - N2. After a _checklist-exhausted failure_, no subsequent output or step runs.

#### Scenario REQ-video-004.S1: Revision loop passes in round 2 and records every round

Proves: M1
Layers: ut

- **Given** the fake model leaves one checklist item unticked in round 1 for `Script` and fixes it in round 2
- **When** step `script` runs
- **Then** `Script.reviewRun.rounds` has 2 rounds, `Script.reviewRun.passed` is `true`, and `Script` reaches `proposed` or `approved`

#### Scenario REQ-video-004.S2: Exhausted checklist stops the episode and marks checklistExhausted

Proves: M2, N1, N2
Layers: ut

- **Given** the fake model never ticks one `Research` checklist item across 3 rounds (even with `approver: "agent"`)
- **When** step `investigation` runs
- **Then** `Research.status` is `"failed"` (never `proposed` or `approved`), `episode.status` is `"failed"`, `failedTask` is `"episode.investigation.fact-sheet"`, `checklistExhausted` is `true`
- **And** step `script` stays `waiting`

---

### REQ-video-005: Approvers and durable gates

- **v3 sources**: `[REQ-output-approver]`, `[REQ-proposed-approved]`, `[REQ-review-map]`, `[DEF-output-gate]`, `[DES-hold-rule]`
- **Description**: Each output's `approver` (`agent | owner`) is snapshotted from the channel plan when its step starts. When its checklist passes: `approver = 'agent'` → `status = 'approved'`, `approvedBy = 'agent'`; `approver = 'owner'` → `status = 'proposed'`. A step with any `proposed` owner output pauses at its gate via LangGraph `interrupt({ kind: 'gate', step })` with PostgresSaver: episode `held`, step `held`, run `awaiting_approval` with `awaiting_approval` event. The hold survives a worker restart. Full vibe (all steps `auto`) runs to `done` unattended. Later steps consume `proposed` and `approved` outputs alike.
- **MUST**:
  - M1. Approver is snapshotted at step start: `agent` outputs become `approved` (`approvedBy: "agent"`) on checklist pass; `owner` outputs become `proposed`.
  - M2. A step with at least one `proposed` owner output pauses at `episode.<step>.gate` (`interrupt({ kind: "gate", step })`), setting episode `held`, step `held`, and run `awaiting_approval` in one transaction, surviving a worker restart so resume continues on the same `runId` without re-running completed tasks.
  - M3. A step with only `agent` outputs passes its gate unattended; when all steps are `auto` (full vibe), the episode reaches `done` with no `awaiting_approval` event.
- **MUST NOT**:
  - N1. An owner-approved output is never auto-approved (`approvedBy: "agent"`).
  - N2. Resuming after a worker restart never re-runs tasks completed before the gate.

#### Scenario REQ-video-005.S1: Owner-reviewed step holds durably and survives a worker restart

Proves: M1, M2, N1, N2
Layers: ut, web-e2e

- **Given** a finance channel where `Research` has `approver: "owner"`
- **When** step `investigation` completes and the worker instance is replaced (restarted) against the same PostgresSaver
- **Then** `ep_1.status` is `"held"`, step `investigation` is `"held"`, `Research.status` is `"proposed"` (`approvedBy: null`), and run status is `"awaiting_approval"`
- **When** the owner approves `Research` and the new worker instance resumes `runId`
- **Then** `episode.investigation.fact-sheet` is NOT executed again and step `script` starts

#### Scenario REQ-video-005.S2: Full vibe runs to completion unattended

Proves: M1, M3
Layers: ut, web-e2e

- **Given** a channel with every step set to `auto` (all outputs `approver: "agent"`)
- **When** the owner produces `ep_1` and the worker runs it
- **Then** `ep_1` reaches `done` with zero `awaiting_approval` events and every built output `approved` with `approvedBy: "agent"`

---

### REQ-video-006: Approving outputs releases the gate

- **v3 sources**: `[REQ-output-approver]`, `[DES-hold-rule]`, `[DES-shown]`, `[DES-production-slots]`
- **Description**: `episodes.approveOutput({ episodeId, outputId, note? })` approves a `proposed` output (`status = 'approved'`, `approvedBy = 'owner'`, optional `note`). When it approves the last remaining `proposed` owner output of a `held` step, the same locked transaction sets the episode `waiting` with `pendingAction = { kind: "resume" }` (preserving `requestedAt`) and enqueues `episode:admit` after commit. Approving a `proposed` output of an earlier already-passed step updates only that output.
- **MUST**:
  - M1. `episodes.approveOutput` transitions a `proposed` output to `approved` (`approvedBy: "owner"`, storing `note` when provided).
  - M2. If the episode is `held` and other `proposed` owner outputs remain in the held step, the episode stays `held`; when the last `proposed` owner output of the held step is approved, the episode becomes `waiting` (`pendingAction: { kind: "resume" }`), `approveOutput` returns the post-write `episode` with `status: "waiting"`, and `episode:admit` is enqueued.
  - M3. Approving a `proposed` output of an earlier already-passed step updates only that output without changing episode status or enqueueing admission.
  - M4. Calling `episodes.approveOutput` on a non-`proposed` output (`drafting`, `approved`, `outdated`, `skipped`, `failed`) or on a `planned`, `failed`, or `cancelled` episode fails with `CONFLICT`.
- **MUST NOT**:
  - N1. Approving one of multiple pending owner outputs never releases the gate prematurely.
  - N2. Approving a non-`proposed` output never modifies the output or episode.

#### Scenario REQ-video-006.S1: Partial approval keeps hold; approving the last owner output releases the gate

Proves: M1, M2, N1
Layers: ut, api-e2e, web-e2e

- **Given** step `script` is `held` with `Script` and `Voice-over` both `proposed` owner outputs
- **When** the owner approves `Script` with note `"Great pacing"`
- **Then** `Script.status` is `"approved"`, `Script.approvedBy` is `"owner"`, `Script.note` is `"Great pacing"`, and `ep_1` stays `held` with no `episode:admit` enqueued
- **When** the owner approves `Voice-over`
- **Then** `ep_1` becomes `waiting` (`pendingAction.kind === "resume"`) and `episode:admit` is enqueued so step `material` starts once admitted

#### Scenario REQ-video-006.S2: Non-proposed approval is CONFLICT; earlier-step approval changes only that output

Proves: M3, M4, N2
Layers: ut, api-e2e

- **Given** `Research` in `investigation` is already `approved` (and in a second case `Disclaimer` in already-passed step `script` is `proposed` while `ep_1` is `held` at `material`)
- **When** the owner calls `episodes.approveOutput` on `Research`
- **Then** it fails with `CONFLICT` and leaves `Research` and `ep_1` unchanged
- **When** the owner calls `episodes.approveOutput` on `Disclaimer`
- **Then** `Disclaimer.status` becomes `"approved"` while `ep_1` stays `held` at `material` with no `episode:admit` enqueued

---

### REQ-video-007: Every step shows live on the episode and updates channel activity

- **v3 sources**: `[RULE-steps-shown]`, `[DES-shown]`, `[REQ-action-feedback]`, `[REQ-channel-activity]`
- **Description**: The worker persists every `AgentEvent` to `run_events` and publishes it; `episodes.events({ episodeId, afterSeq? })` streams events over SSE resuming strictly after `afterSeq` with no gaps or duplicates, staying open across gate resumes on the same `runId`. Each `step` event carries the canonical task name (`episode.<step>.<kind>`). Channel activity aggregates episodes: `producing` is true iff any episode is `producing`, `waitingCount` counts `held` episodes, and `activeItemsCount` counts `waiting | producing | held` episodes plus Stage 2 series counts.
- **MUST**:
  - M1. `episodes.events({ episodeId, afterSeq })` replays persisted events with `seq > afterSeq` in order and then streams live events without gaps or duplicates, staying open on a historical `awaiting_approval` event while the episode is `producing` or `waiting` on that `runId`.
  - M2. Every `step` event carries the canonical task name matching `^episode\.(investigation|script|material|assembly)\.[a-z-]+$`.
  - M3. `channels.get` computes `activity.producing` (any episode `producing`), `activity.waitingCount` (episodes `held`), and `activity.activeItemsCount` (episodes `waiting | producing | held` + active series).
- **MUST NOT**:
  - N1. `episodes.events` never drops or duplicates events across `afterSeq` reconnection, and never closes prematurely on a historical `awaiting_approval` event while the run is resuming.
  - N2. OTel spans and logs never include raw script text, narration, or model prompts (IDs, task names, and round numbers only).

#### Scenario REQ-video-007.S1: Resumable SSE replays afterSeq with canonical task names and survives gate resume

Proves: M1, M2, N1, N2
Layers: ut, api-e2e, web-e2e

- **Given** `ep_1`'s run has persisted events `seq: 1..6` (including a historical `awaiting_approval` at `seq: 5` before gate approval and `resumed` at `seq: 6`) and is currently `producing`
- **When** a client subscribes to `episodes.events({ episodeId: "ep_1", afterSeq: 4 })` while live `seq: 7` (`step` for `"episode.script.voice-over"`) and `seq: 8` (`completed`) are published
- **Then** the client receives `seq: 5, 6, 7, 8` in exact order with no duplicates, each `step` event carries a canonical task name, and OTel span attributes contain only `aio.run_id`, `aio.episode_id`, `aio.channel_id`, `aio.task_name`, `aio.round`

#### Scenario REQ-video-007.S2: Channel activity reflects episode producing, held, and waiting counts

Proves: M3
Layers: ut, api-e2e

- **Given** channel `ch_1` with `ep_1` `held`, `ep_2` `producing`, `ep_3` `waiting`, and `ep_4` `done`
- **When** `channels.get({ channelId: "ch_1" })` is called
- **Then** `activity.producing` is `true`, `activity.waitingCount` includes `ep_1` (`1`), and `activity.activeItemsCount` includes `ep_1`, `ep_2`, `ep_3` (`3`)

---

### REQ-video-008: A failure names its task and Retry re-runs exactly it

- **v3 sources**: `[RULE-steps-shown]`, `[REQ-no-dead-items]`
- **Description**: A transient node error sets the episode `failed`, its step `failed`, `failedTask` (canonical task name), `failedError`, and `checklistExhausted = false`, emits `failed` with `failedTask`, and frees the production slot (`episode:admit`). `episodes.retry({ episodeId })` is allowed only when `status === "failed"` and `checklistExhausted === false`; under the episode row lock it creates a new `runId` (`queued` with seq-1 `startInput` copied from the previous run) while keeping `episodes.thread_id` unchanged so the failed run stays immutably `failed`, clears `failedTask`/`failedError`, increments `retryCount`, sets `waiting` with `pendingAction = { kind: "retry", failedTask }`, and enqueues `episode:admit` (which enqueues `episode:retry` with deterministic jobId `${runId}-episode-retry-${retryCount}`). Resuming from PostgresSaver on `thread_id` skips already-completed tasks.
- **MUST**:
  - M1. A transient node error commits episode `failed` (`checklistExhausted: false`), step `failed`, exact `failedTask` and `failedError`, and terminal `failed` event in one transaction, then triggers `episode:admit`.
  - M2. `episodes.retry` on a _task failure_ creates a new `runId` (`queued`, seq-1 `startInput` copied) on the same `threadId` (leaving the failed run immutable), clears `failedTask`/`failedError`, increments `retryCount`, transitions to `waiting` (`pendingAction: { kind: "retry", failedTask }`), and resumes from the PostgresSaver checkpoint without re-executing earlier completed tasks.
  - M3. `episodes.retry` fails with `CONFLICT` when `checklistExhausted === true` or when the episode is not `failed`.
- **MUST NOT**:
  - N1. Retrying a failed task never re-executes tasks that succeeded before the failure.
  - N2. Blind Retry is never allowed on a _checklist-exhausted failure_.

#### Scenario REQ-video-008.S1: Transient TTS failure names exact task and Retry skips completed earlier tasks

Proves: M1, M2, N1
Layers: ut, api-e2e, web-e2e

- **Given** `episode.script.script` succeeded and `TtsPort.synthesize` throws once during `episode.script.voice-over`
- **When** the episode fails and the owner calls `episodes.retry({ episodeId: "ep_1" })` and the retry job runs
- **Then** before retry `ep_1.status` is `"failed"`, `failedTask` is `"episode.script.voice-over"`, `checklistExhausted` is `false`, and the slot was freed
- **And** after retry `episode.script.script` is NOT executed again and `Voice-over` reaches `proposed` or `approved`

#### Scenario REQ-video-008.S2: Retry refused on checklist-exhausted failure or non-failed episode

Proves: M3, N2
Layers: ut, api-e2e

- **Given** `ep_1` failed with `checklistExhausted: true` and `ep_2` is `held`
- **When** the owner calls `episodes.retry` on `ep_1` and `ep_2`
- **Then** both fail with `CONFLICT` and neither increments `retryCount` or enqueues a job

---

### REQ-video-009: No dead items (`episode:sweep`)

- **v3 sources**: `[REQ-no-dead-items]`, `[DEF-dead-item]`
- **Description**: The repeatable `episode:sweep` job finds every `producing` episode whose `activeRunId` has no BullMQ job in `waiting`, `active`, or `delayed` and whose latest `run_events` row is older than `EPISODE_DEAD_AFTER_MS`. It CAS-updates the episode to `failed` (`failedTask` = last `step` event's task or `"episode.investigation.fact-sheet"`, `failedError = "No worker was running <task>"`, `checklistExhausted = false`), marks the run `failed` with a terminal `failed` event in one transaction, publishes the event, and runs admission. An episode waiting on a delayed outside-needs recheck job is not dead.
- **MUST**:
  - M1. `episode:sweep` CAS-fails any `producing` episode whose run has no `waiting|active|delayed` BullMQ job and whose last event is older than `EPISODE_DEAD_AFTER_MS`, setting `failedTask` to the last `step` event's task and `failedError` to `"No worker was running <task>"`, and runs admission so the next waiting episode is admitted.
  - M2. `episode:sweep` leaves any `producing` episode with an active, waiting, or delayed job (including a delayed outside-needs recheck) untouched.
- **MUST NOT**:
  - N1. `episode:sweep` never fails an episode that has a delayed outside-needs recheck job or recent event within `EPISODE_DEAD_AFTER_MS`.

#### Scenario REQ-video-009.S1: Orphaned producing run is swept to failed and frees its slot

Proves: M1
Layers: ut

- **Given** `ep_1` is `producing` with last `step` event `"episode.material.moves"` older than `EPISODE_DEAD_AFTER_MS`, no BullMQ job exists for its run, and `ep_2` is `waiting`
- **When** `episode:sweep` runs
- **Then** `ep_1.status` is `"failed"`, `failedTask` is `"episode.material.moves"`, `failedError` is `"No worker was running episode.material.moves"`, `ep_1`'s run ends `failed`
- **And** `ep_2` is admitted to `producing`

#### Scenario REQ-video-009.S2: Producing episode with a delayed outside-needs recheck is not swept

Proves: M2, N1
Layers: ut

- **Given** `ep_1` is `producing` waiting on a created playbook move with a `delayed` `episode:resume` (`{ recheck: true }`) job in BullMQ
- **When** `episode:sweep` runs even if the last `run_events` row is older than `EPISODE_DEAD_AFTER_MS`
- **Then** `ep_1` stays `producing` and no `failed` event is written

---

### REQ-video-010: Rework from any started step (minimal)

- **v3 sources**: `[REQ-review-anytime]`, `[DES-one-chain]`, `[MDL-rework-salvage]`, `tasks/rework.md`
- **Description**: `episodes.rework({ episodeId, step, notes })` is allowed when the episode is `held`, `failed`, or `done` and `step` is in `held`, `done`, or `failed`. Under the episode row lock, it closes any non-terminal active run (`cancelled` + terminal `cancelled` event), increments `step`'s `round`, sets `step` to `waiting`, marks every later step and its outputs `outdated`, deletes the episode's `cuts` and their `MoveUse`s when `step` is `investigation` or `script` (or only `MoveUse`s when `step` is `material`), creates a new run with `startInput` carrying `fromStep: step` and `notes`, sets episode `waiting` with `pendingAction = { kind: "rework", fromStep: step, notes }`, and enqueues `episode:admit`.
- **MUST**:
  - M1. `episodes.rework` on `investigation` or `script` closes the active run, increments the step's `round`, marks later steps and outputs `outdated`, deletes the episode's cuts and their `MoveUse`s, creates a new run starting at `fromStep` with `notes`, and transitions the episode to `waiting`.
  - M2. `episodes.rework` on `material` deletes the episode's `MoveUse`s while keeping `investigation` and `script` outputs and cuts intact.
  - M3. `episodes.rework` fails with `CONFLICT` carrying `"busy"` when the episode is `producing` or `waiting`, `"not started"` when the target step is `waiting` or `outdated`, and validation/`CONFLICT` when `step` is `topic` or `notes` is empty.
- **MUST NOT**:
  - N1. Rework never runs while an episode is `producing` or `waiting`, and never leaves an old paused run non-terminal.
  - N2. Reworking a later step never outdates or deletes outputs of earlier steps.

#### Scenario REQ-video-010.S1: Reworking script outdates later work, deletes cuts and MoveUses, and passes notes to new run

Proves: M1, N2
Layers: ut, api-e2e, web-e2e

- **Given** `ep_1` is `held` at `material` with completed `investigation`, `script`, cuts, and `MoveUse`s
- **When** the owner calls `episodes.rework({ episodeId: "ep_1", step: "script", notes: "Open on the 2008 crash" })`
- **Then** the old run is `cancelled`, `investigation` outputs remain untouched, `material` and `assembly` steps/outputs are `outdated`, all cuts and `MoveUse`s for `ep_1` are deleted, step `script` is `waiting` with `round: 1`
- **And** the new run starts at `script` with `notes: "Open on the 2008 crash"` and redoes `script` through `assembly`

#### Scenario REQ-video-010.S2: Reworking material deletes MoveUses while preserving cuts and earlier steps

Proves: M2, N2
Layers: ut, api-e2e

- **Given** `ep_1` is `done` with cuts and `MoveUse`s
- **When** the owner calls `episodes.rework({ episodeId: "ep_1", step: "material", notes: "Use cleaner chart moves" })`
- **Then** `MoveUse`s for `ep_1` are deleted, cuts remain with `status: "planned"` (`moveVersionId: null`, `moveUseId: null`), `assembly` outputs are `outdated`, and `investigation`/`script` outputs stay unchanged

#### Scenario REQ-video-010.S3: Rework refused when busy, not started, or targeting topic

Proves: M3, N1
Layers: ut, api-e2e

- **Given** `ep_1` is `producing`, `ep_2` is `held` at `investigation` (`assembly` is `waiting`), and `ep_3` is `held` at `script`
- **When** the owner calls `episodes.rework` on `ep_1` (`script`), `ep_2` (`assembly`), and `ep_3` (`topic` or blank notes)
- **Then** `ep_1` fails with `CONFLICT` `"busy"`, `ep_2` fails with `CONFLICT` `"not started"`, and `ep_3` fails validation/`CONFLICT`, with zero runs created and no rows modified
