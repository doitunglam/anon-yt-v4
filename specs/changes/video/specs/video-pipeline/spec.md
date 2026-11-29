# Capability: Video Pipeline

## Requirements

### REQ-video-001: Produce an episode from an approved series plan

- **v3 sources**: `[REQ-steps]`, `[DES-steps]`, `[DES-one-chain]`, `[REQ-output-driven]`, `[REQ-action-feedback]`
- **Description**: `episodes.produce({ episodeId })` starts the episode's chain at step 2. It is allowed only when the episode is `planned` or `cancelled`, its series' `planStatus` is `approved`, and its channel's `planValidation.valid` is `true`. Before returning, the API creates a run, sets the episode `waiting` with `requestedAt = now()`, `pendingAction = { kind: "start" }`, creates the four `episode_steps` rows (`waiting`), and enqueues `episode:admit`. A second call while not `planned`/`cancelled` fails with `CONFLICT`.

#### Scenario: Produce a planned episode

- **Given** finance channel `ch_1` with a valid plan, series `se_1` with `planStatus: "approved"` and planned episode `ep_1`
- **When** the owner calls `episodes.produce({ episodeId: "ep_1" })`
- **Then** the response has a `runId` and `episode.status` is `"waiting"`
- **And** `episodes.get` shows steps `investigation`, `script`, `material`, `assembly` all `waiting` and step 1 shown as the approved series plan

#### Scenario: Refuse when the channel plan is invalid

- **Given** episode `ep_1` whose channel's `planValidation.refusal` is `"Script needs Fact sheet"`
- **When** the owner calls `episodes.produce({ episodeId: "ep_1" })`
- **Then** the call fails with a validation error carrying `"Script needs Fact sheet"` and the episode stays `planned`

#### Scenario: Double Produce is a conflict

- **Given** `ep_1` is `waiting` after a first Produce
- **When** the owner calls `episodes.produce({ episodeId: "ep_1" })` again
- **Then** the call fails with `CONFLICT` and no second run is created

---

### REQ-video-002: Episode cap and admission order

- **v3 sources**: `[REQ-episode-cap]`, `[DES-production-slots]`, `[MDL-episode-admission]`, `[REQ-configuration]`
- **Description**: At most `production.episodesInProduction` (default `1`, range 1–10, set by `production.updateSettings`) episodes are `producing` at once. Admission (worker, serialized) admits `waiting` episodes in `requestedAt` order while fewer than the cap are `producing`. A `held` episode gives up its slot; an episode re-entering `waiting` after a gate keeps its original `requestedAt`. Each `waiting` episode reports `linePosition` (1-based) on `episodes.get` and `series.get`. Raising the cap admits waiting episodes at once.

#### Scenario: Second episode waits its turn

- **Given** the cap is `1` and `ep_1` is `producing`
- **When** the owner produces `ep_2` and then `ep_3`
- **Then** `ep_2` is `waiting` with `linePosition: 1` and `ep_3` is `waiting` with `linePosition: 2`

#### Scenario: A held episode frees its slot and returns ahead of later askers

- **Given** the cap is `1`, `ep_1` (requested first) is `producing`, `ep_2` is `waiting`
- **When** `ep_1` holds at the `investigation` gate
- **Then** `ep_2` becomes `producing`
- **When** the owner approves `ep_1`'s held outputs and then produces `ep_3`
- **Then** `ep_1` is `waiting` with `linePosition: 1` and `ep_3` has `linePosition: 2`

#### Scenario: Raising the cap admits waiting episodes

- **Given** the cap is `1`, `ep_1` is `producing` and `ep_2` is `waiting`
- **When** the owner calls `production.updateSettings({ episodesInProduction: 2 })`
- **Then** `ep_2` becomes `producing` without any other action

---

### REQ-video-003: Steps run in order, each driven by the channel's output plan

- **v3 sources**: `[REQ-steps]`, `[REQ-output-driven]`, `[DEF-step]`, `[MDL-video-workflow]`, `[DES-runner]`
- **Description**: The `episode-production` graph runs `investigation` → `script` → `material` → `assembly`. A step starts only after the previous step is `done`. Each step produces exactly one `episode_outputs` row per output type the channel's plan places in that step, in plan order, consuming earlier outputs (proposed or approved) as inputs. Output kinds not built in Stage 4 (`clippings`, `package`, `thumbnail`, `shorts`, `fields`) get `status: "skipped"` with note `"Not built in Stage 4"` and satisfy `needs` with empty input. `document` outputs are drafted from their brief at any step.

#### Scenario: Finance preset outputs per step

- **Given** a finance channel with full-vibe review (all steps `auto`) and episode `ep_1` produced
- **When** the run completes
- **Then** `investigation` has `Research` (`fact-sheet`) and `Clippings` (`skipped`)
- **And** `script` has `Script`, `Disclaimer` (`document`), `Voice-over`, `Shot list` in that order
- **And** `material` has `Moves` and `Cut renders`, and `assembly` has `Video` plus `Package`, `Thumbnail A`, `Thumbnail B`, `Shorts` as `skipped`

#### Scenario: An output type removed from the plan is not produced

- **Given** a channel whose plan has no `Disclaimer` document
- **When** episode `ep_1` completes step `script`
- **Then** step `script` has no `document` output

---

### REQ-video-004: Every output passes its checklist before it is proposed or approved

- **v3 sources**: `[REQ-output-approver]`, `[RULE-checklist-gate]`, `[DES-hold-rule]`
- **Description**: Each built output runs draft → measure → review → revise on the deterministic fake model, against the output type's `checklist` (or the kind's default when empty), up to `maxRounds = 3`. The output's `reviewRun` records every round. When rounds run out with unticked items, the output is `failed`, the episode `failed` with `failedTask` = the output's task (e.g. `episode.script.script`), `checklistExhausted: true`, and nothing later runs. Skipping a review skips the owner, never the checklist.

#### Scenario: Revision loop passes in round 2

- **Given** the fake model leaves one checklist item unticked in round 1 for `Script`
- **When** step `script` runs
- **Then** `Script.reviewRun.rounds` has 2 rounds and `Script.reviewRun.passed` is `true`

#### Scenario: Exhausted checklist stops the episode

- **Given** the fake model never ticks one `Research` checklist item
- **When** step `investigation` runs 3 rounds
- **Then** `Research.status` is `"failed"`, `episode.status` is `"failed"`, `failedTask` is `"episode.investigation.fact-sheet"`, `checklistExhausted` is `true`
- **And** step `script` stays `waiting`

---

### REQ-video-005: Approvers and durable gates

- **v3 sources**: `[REQ-output-approver]`, `[REQ-proposed-approved]`, `[REQ-review-map]`, `[DEF-output-gate]`, `[DES-hold-rule]`
- **Description**: The approver is snapshotted from the plan when a step starts. An output whose approver is `agent` is set `approved` (`approvedBy: "agent"`) when its checklist passes; one whose approver is `owner` is set `proposed`. A step with any `proposed` owner output holds at its gate: LangGraph `interrupt()` with the Postgres checkpointer, episode `held`, step `held`, event `awaiting_approval`. The hold survives a worker restart. A step with only agent outputs passes its gate unattended; with every step `auto` (full vibe) the episode runs to `done` on its own. Later steps use `proposed` work exactly as `approved` work.

#### Scenario: Owner-reviewed step holds and survives a restart

- **Given** a finance channel where `Research` has `approver: "owner"`
- **When** step `investigation` finishes and the worker process is restarted
- **Then** `ep_1.status` is `"held"`, step `investigation` is `held`, `Research.status` is `"proposed"`
- **And** after the restart, approving `Research` resumes the same `runId` at the `investigation` gate without re-running `episode.investigation.fact-sheet`

#### Scenario: Full vibe goes to the end

- **Given** a channel with every step set to `auto`
- **When** the owner produces `ep_1`
- **Then** `ep_1` reaches `done` with no `awaiting_approval` event and every built output `approved` by `agent`

---

### REQ-video-006: Approving outputs releases the gate

- **v3 sources**: `[REQ-output-approver]`, `[DES-hold-rule]`, `[DES-shown]`, `[DES-production-slots]`
- **Description**: `episodes.approveOutput({ episodeId, outputId, note? })` approves a `proposed` output (`approvedBy: "owner"`). It fails with `CONFLICT` for any other status. When the last `proposed` owner output of the `held` step is approved, the API sets the episode `waiting` with `pendingAction = { kind: "resume" }` and enqueues `episode:admit`; once admitted the run resumes past the gate. The owner may approve a `proposed` output of an earlier, already passed step at any time; that changes only the output's status.

#### Scenario: Approving one of two owner outputs keeps the hold

- **Given** step `script` is `held` with `Script` and `Voice-over` both `proposed` owner outputs
- **When** the owner approves `Script`
- **Then** `Script.status` is `"approved"` and the episode stays `held`
- **When** the owner approves `Voice-over`
- **Then** the episode becomes `waiting` (or `producing` once admitted) and step `material` starts

#### Scenario: Approving a non-proposed output is a conflict

- **Given** `Research` is already `approved`
- **When** the owner calls `episodes.approveOutput` on it
- **Then** the call fails with `CONFLICT`

---

### REQ-video-007: Every step shows live on the episode

- **v3 sources**: `[RULE-steps-shown]`, `[DES-shown]`, `[REQ-action-feedback]`, `[REQ-channel-activity]`
- **Description**: The worker persists every `AgentEvent` of the run to `run_events` and publishes it; `episodes.events({ episodeId, afterSeq? })` streams them over SSE, resuming after `afterSeq` with no gap or duplicate, and keeps streaming across a retry or a resume on the same `runId`. Each `step` event carries the canonical task name. `episodes.get` returns each step's state (`waiting | running | held | done | failed | outdated`). Channel activity is computed from episodes: `producing` = any episode `producing`, `waitingCount` = episodes `held` (waiting for the owner), `activeItemsCount` = episodes `waiting | producing | held` (plus the Stage 2 series counts).

#### Scenario: Resume the stream after a disconnect

- **Given** `ep_1`'s run has emitted events up to `seq: 6`
- **When** a client connects to `episodes.events({ episodeId: "ep_1", afterSeq: 4 })`
- **Then** it receives `seq: 5` and `seq: 6` and then live events, each `step` event naming a task such as `"episode.script.voice-over"`

#### Scenario: Channel shows what waits for the owner

- **Given** channel `ch_1` with `ep_1` `held` and `ep_2` `producing`
- **When** `channels.get({ channelId: "ch_1" })` is called
- **Then** `activity.producing` is `true` and `activity.waitingCount` counts `ep_1`

---

### REQ-video-008: A failure names its task and Retry re-runs exactly it

- **v3 sources**: `[RULE-steps-shown]`, `[REQ-no-dead-items]`
- **Description**: A node error sets the episode `failed`, its step `failed`, `failedTask` (e.g. `episode.script.voice-over`) and `failedError`, emits `failed` with `failedTask`, and frees the slot. `episodes.retry({ episodeId })` is allowed only when the episode is `failed` and `checklistExhausted` is `false`; it sets the episode `waiting`→admitted (`pendingAction` resumes from the checkpoint), clears `failedTask`/`failedError`, increments `retryCount`, and enqueues `episode:retry` with jobId `${runId}-episode-retry-${retryCount}`. The retried run resumes on the same `runId` from the checkpoint before `failedTask`: earlier tasks are not executed again. Retry on a checklist-exhausted failure fails with `CONFLICT` (the owner uses Rework).

#### Scenario: Transient TTS failure retried

- **Given** `episode.script.script` succeeded and `TtsPort.synthesize` throws once in `episode.script.voice-over`
- **When** the episode fails and the owner calls `episodes.retry`
- **Then** before the retry `failedTask` is `"episode.script.voice-over"`
- **And** after the retry `episode.script.script` is not executed again and `Voice-over` reaches `proposed` or `approved`

#### Scenario: Retry refused after an exhausted checklist

- **Given** `ep_1` failed with `checklistExhausted: true`
- **When** the owner calls `episodes.retry`
- **Then** the call fails with `CONFLICT`

---

### REQ-video-009: No dead items

- **v3 sources**: `[REQ-no-dead-items]`, `[DEF-dead-item]`
- **Description**: The repeatable `episode:sweep` job finds every episode `producing` whose run has no BullMQ job in `waiting`, `active` or `delayed` and whose last run event is older than `EPISODE_DEAD_AFTER_MS`. It sets the episode `failed` (compare-and-set on `activeRunId`) with `failedTask` = the task of the last `step` event and `failedError = "No worker was running <task>"`, emits `failed`, and runs admission so the slot is reused. An episode waiting on a delayed outside-needs recheck is not dead.

#### Scenario: Orphaned run is cleared

- **Given** `ep_1` is `producing`, its last event is a `step` for `episode.material.moves` older than the threshold, and no job exists for its run
- **When** `episode:sweep` runs
- **Then** `ep_1.status` is `"failed"`, `failedTask` is `"episode.material.moves"`, `failedError` is `"No worker was running episode.material.moves"`
- **And** the next `waiting` episode is admitted

---

### REQ-video-010: Rework from any started step (minimal)

- **v3 sources**: `[REQ-review-anytime]`, `[DES-one-chain]`, `[MDL-rework-salvage]`, `tasks/rework.md`
- **Description**: `episodes.rework({ episodeId, step, notes })` is allowed for a step whose state is `held`, `done` or `failed` while the episode is not `producing` or `waiting`. It closes the current run, increments the step's `round`, marks every output of later steps and those steps `outdated`, sets the reworked step `waiting`, removes the episode's cuts and their `MoveUse`s when the step is `investigation` or `script` (only the `MoveUse`s when it is `material`), creates a new run and queues `pendingAction = { kind: "rework", fromStep: step, notes }`. The new run starts at that step with the notes given to its drafters and redoes every later step. Refusals (`CONFLICT`): `"busy"` while `producing`/`waiting`, `"not started"` for a `waiting` step, and `topic` (rework the series plan). Salvage choices (reuse/revise) are out of scope.

#### Scenario: Rework the script outdates later work

- **Given** `ep_1` is `held` at step `material` with cuts and move uses
- **When** the owner calls `episodes.rework({ episodeId: "ep_1", step: "script", notes: "Open on the 2008 crash" })`
- **Then** `material` and `assembly` outputs are `outdated`, the episode's cuts are removed, step `script` is `waiting` with `round: 1`
- **And** the new run redrafts `Script` with the notes and continues through `material`

#### Scenario: Rework of a step not yet started is refused

- **Given** `ep_1` is `held` at step `investigation`
- **When** the owner calls `episodes.rework` for step `assembly`
- **Then** the call fails with `CONFLICT` `"not started"`

---

### REQ-video-011: Owner action always wins over automation

- **v3 sources**: `[REQ-no-lost-work]`, `[REQ-easy-ui]`, `[DES-one-chain]`, binding owner rule (coordinator, 2026-11-29)
- **Description**: No automated write (worker node, job, resume, recheck, retry, sweep, admission) may override an owner action (Produce, approve, rework, retry, cancel, edit, or a Stage 2/3 delete). `episodes.cancel({ episodeId })` sets a `waiting`, `producing` or `held` episode `cancelled` (Produce may start it again). Every owner action on an episode with a paused or running run **closes that run first**, in the same transaction: `runs.status = "cancelled"`, the episode's new state and new (or null) `activeRunId`, then the cancel signal. Every job-side write is compare-and-set on `episodes.active_run_id = runId` and the expected episode/step/output status; an `approved` output is never in a job's expected set. A write that updates 0 rows means the run was superseded: the handler stops, emits `cancelled` with `reason: "superseded"`, writes nothing more (no status, output, cut, move use, failure or render), and runs admission.

#### Scenario: Cancel races a running node

- **Given** `ep_1` is `producing` and `episode.script.script` is mid-draft on `run_1`
- **When** the owner calls `episodes.cancel` and the node then finishes and tries to save `Script` as `proposed`
- **Then** `ep_1.status` stays `"cancelled"`, `Script` is not written as `proposed`, step `script` is not marked `done`
- **And** `run_1` ends with a `cancelled` event with `reason: "superseded"` and no later events

#### Scenario: Rework races the gate resume

- **Given** `ep_1` is `held` at `script` and a `episode:resume` job for `run_1` is already queued
- **When** the owner calls `episodes.rework` for step `script` (new run `run_2`) and the stale resume job then runs
- **Then** the stale job writes nothing (its CAS on `run_1` updates 0 rows) and ends `cancelled`
- **And** `ep_1` carries `activeRunId: "run_2"` with `pendingAction.kind: "rework"`

#### Scenario: Owner approval is never overwritten by an agent write

- **Given** the owner approves `Voice-over` on a held step while a stale retry job of the same run is running `episode.script.voice-over`
- **When** the stale job tries to set `Voice-over` to `proposed` with new content
- **Then** `Voice-over` stays `approved` with `approvedBy: "owner"` and its approved content
- **And** the stale run ends `cancelled` with `reason: "superseded"`

#### Scenario: Retry races a second owner action

- **Given** `ep_1` failed and the owner calls `episodes.retry` (enqueueing a retry on `run_1`)
- **When** the owner then calls `episodes.cancel` before the retry job runs
- **Then** the retry job writes nothing and `ep_1` stays `cancelled`

#### Scenario: Produce after cancel is not resurrected by the old run

- **Given** `ep_1` was cancelled while `run_1` was paused at `outside` with a delayed recheck queued
- **When** the owner produces `ep_1` again (`run_2`) and the delayed recheck for `run_1` fires
- **Then** the recheck writes nothing and does not create move uses or cuts, and only `run_2` drives `ep_1`

#### Scenario: Deleting the series stops the run without errors or resurrection

- **Given** `ep_1` is `producing` and the owner deletes its series (Stage 2 `series.delete`)
- **When** the running node next writes
- **Then** no `episodes`, `episode_outputs`, `cuts` or `playbook_move_uses` row for `ep_1` reappears
- **And** the run ends `cancelled` with `reason: "superseded"` and the slot is freed

#### Scenario: The sweeper does not fail an episode the owner just approved

- **Given** `ep_1` was `held` and the owner approves its last owner output (episode now `waiting`, new pending resume) while `episode:sweep` evaluates a stale snapshot of `ep_1` as `producing`
- **When** the sweeper writes `failed`
- **Then** its CAS updates 0 rows and `ep_1` stays `waiting`
