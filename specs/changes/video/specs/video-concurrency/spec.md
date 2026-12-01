# Capability: Video Concurrency & State Invariants (owner always wins)

Terms in _italics_ are defined in `design.md → Definitions`. The full list of write pairs is in `design.md → Concurrency → Concurrency matrix`.

## Requirements

### REQ-video-011: Job-side writes are compare-and-set; owner action always wins

- **v3 sources**: `[REQ-no-lost-work]`, `[REQ-proposed-approved]`, `[REQ-easy-ui]`, `[RULE-steps-shown]`, `[DES-one-chain]`
- **Description**: Worker writes for run `r` of episode `ep` are only valid while `ep.active_run_id = r` and `ep` (and target step/output) are in the expected status. An `approved` output is never in a job's expected status set. Cut and `MoveUse` inserts run inside a transaction that locks the `episodes` row `FOR UPDATE` and verifies the same predicate. If the owner cancelled, reworked, approved, re-produced, or deleted the parent series/channel while the job ran, the worker's compare-and-set write updates 0 rows (or event append is refused because the run is terminal): the job is _superseded_, stops quietly without writing anything more or appending any event after the terminal event, resolves without error, and enqueues `episode:admit`.
- **MUST**:
  - M1. Every _job write_ (`markStepRunning`, `saveOutput`, `saveCuts`, `updateCutMove`, `markHeld`, `markDone`, `markFailed`, `sweepDead`) is compare-and-set on `episodes.active_run_id = $runId` and expected episode/step/output status (never including `approved` outputs), with cut/`MoveUse` writes verifying the predicate under `episodes FOR UPDATE`.
  - M2. When a job write updates 0 rows or an event append is refused because the run is terminal/missing, the job is _superseded_: it stops without running further nodes, writes nothing more (no status, output, cut, `MoveUse`, failure, or render), appends no event (including in `catch` / abort paths), resolves its BullMQ job without error, and enqueues `episode:admit`.
  - M3. A start, resume, recheck, or retry job whose run is already terminal when picked up does nothing.
  - M4. Stage 2/3 parent deletion (`series.delete`, `channel.delete`) cascades and stops any in-flight episode job quietly without resurrecting any row, and `episode:sweep` CAS never overwrites an owner action (`approveOutput`, `rework`, `cancel`).
- **MUST NOT**:
  - N1. A worker write never overwrites an owner's `cancel`, `rework`, `approveOutput`, or `produce` (and never modifies an `approved` output).
  - N2. No event is ever appended to a run after its terminal event (`completed`, `failed`, `cancelled`).
  - N3. A superseded job never records `failed` on the episode or run, never rejects its BullMQ job, and never resurrects deleted rows.
  - N4. A stale outside-needs recheck or sweeper run never mutates an episode driven by a newer run or owner state.

#### Scenario REQ-video-011.S1: Owner cancel commits while worker saveOutput is held (Postgres)

Proves: M1, M2, N1, N2, N3
Layers: it, web-e2e

- **Given** `ep_1` is `producing` on `run_1` and the worker's `saveOutput` for `Script` is _held at its lock_
- **When** the owner's `episodes.cancel` commits (`ep_1` is `cancelled`, `run_1` is `cancelled` with terminal `cancelled` event) and `saveOutput` goes on
- **Then** 0 rows are updated, `ep_1.status` stays `"cancelled"`, `Script` is not written as `proposed`, step `script` is not marked `done`
- **And** the job resolves without error, `run_1` has `cancelled` as its last event (no `failed` or second event), and `episode:admit` is enqueued

#### Scenario REQ-video-011.S2: Owner rework commits while stale episode:resume job is held (Postgres)

Proves: M1, M2, N1, N2, N3
Layers: it, web-e2e

- **Given** `ep_1` is `held` at `script` on `run_1` and a stale `episode:resume` job for `run_1` is _held at its lock_
- **When** the owner's `episodes.rework` for `script` commits (`run_1` `cancelled`, new `activeRunId: "run_2"`, `pendingAction.kind: "rework"`) and the stale resume job goes on
- **Then** the stale job updates 0 rows, writes nothing, resolves without error, and leaves `ep_1` on `activeRunId: "run_2"` with `pendingAction.kind === "rework"`

#### Scenario REQ-video-011.S3: Owner approval is never overwritten by a stale worker output write (Postgres)

Proves: M1, M2, N1, N3
Layers: it

- **Given** `Voice-over` is `approved` (`approvedBy: "owner"`) after `episodes.approveOutput` while a stale worker write for `episode.script.voice-over` is _held at its lock_
- **When** the stale job tries to save `Voice-over` as `proposed` with new content
- **Then** 0 rows are updated, `Voice-over` stays `approved` with `approvedBy: "owner"` and its approved content, and the stale job resolves without error

#### Scenario REQ-video-011.S4: Owner cancel beats queued retry and held markHeld / markDone / markFailed (Postgres)

Proves: M1, M2, M3, N1, N2, N3
Layers: it

- **Given** `ep_1` is `producing` on `run_1` with `markHeld` (and in additional cases `markDone`, `markFailed`, and a queued `episode:retry` job) _held at its lock_
- **When** the owner's `episodes.cancel` commits (`ep_1` `cancelled`, `run_1` `cancelled`) and the worker write/job goes on
- **Then** `ep_1.status` stays `"cancelled"`, `run_1` has `cancelled` as its only terminal event, and the job resolves without error

#### Scenario REQ-video-011.S5: Produce after cancel is not resurrected by old run's delayed outside recheck (Postgres)

Proves: M2, M3, N1, N4
Layers: it

- **Given** `ep_1` was cancelled while `run_1` was paused at `outside` with a delayed recheck queued
- **When** the owner produces `ep_1` again (`run_2`) and the delayed `episode:resume` (`{ recheck: true }`) for `run_1` runs
- **Then** the `run_1` recheck writes nothing, creates zero cuts or `MoveUse`s, resolves without error, and `ep_1` remains driven solely by `run_2`

#### Scenario REQ-video-011.S6: Deleting parent series or channel stops worker quietly without resurrecting rows (Postgres)

Proves: M1, M2, M4, N3
Layers: it

- **Given** `ep_1` is `producing` on `run_1` and a worker write (`saveCuts` / `saveOutput`) is _held at its lock_
- **When** the owner deletes the parent series via `series.delete` (cascading `ep_1`) and the worker write goes on
- **Then** 0 rows are updated, zero `episodes`, `episode_outputs`, `cuts`, or `playbook_move_uses` rows reappear for `ep_1`, the job resolves without error, and `episode:admit` is enqueued

#### Scenario REQ-video-011.S7: Sweeper CAS never overwrites an episode the owner just approved, reworked, or cancelled (Postgres)

Proves: M1, M4, N1, N4
Layers: it

- **Given** `episode:sweep` evaluated `ep_1` as orphaned `producing` on `run_1` and its `sweepDead` write is _held at its lock_
- **When** the owner's `episodes.cancel` (or `approveOutput` / `rework`) commits first and `sweepDead` goes on
- **Then** `sweepDead` updates 0 rows, `ep_1` stays in the owner's committed state, and no `failed` event is appended

#### Scenario REQ-video-011.S8: Owner cancel during in-flight model or TTS call aborts quietly (Postgres)

Proves: M2, N2, N3
Layers: it

- **Given** `ep_1` is `producing` on `run_1` and `episode.script.voice-over` is mid-`TtsPort.synthesize`
- **When** `episodes.cancel` commits (`run_1` `cancelled` with terminal `cancelled` event), the Redis cancel control aborts the job's signal, and `synthesize` throws `AbortError`
- **Then** the job resolves without error, `ep_1` stays `cancelled`, and `run_1` ends with the owner's single `cancelled` event (no `failed` event)

---

### REQ-video-019: Owner episode actions decide under row locks, once, and close failed enqueues

- **v3 sources**: `[REQ-no-lost-work]`, `[REQ-action-feedback]`, `[REQ-no-dead-items]`, `[REQ-easy-ui]`
- **Description**: Every owner action (`produce`, `approveOutput`, `rework`, `retry`, `cancel`, `updateSettings`) decides and writes inside a single DB transaction under the appropriate row lock (never from a pre-lock read). `cancel` and `rework` close any non-terminal active run (`queued`, `running`, `awaiting_approval`) in the SAME DB transaction and publish the `cancelled` event + Redis `cancel` control after commit. `episode:admit` serializes under `pg_advisory_xact_lock(hashtext('episode-admission'))`. If BullMQ enqueue fails after commit, `failQueuedRun` closes the queued run (`failed` + published `failed` event) or `revertApprove` restores `held` so no episode is left stuck.
- **MUST**:
  - M1. Every owner action (`produce`, `approveOutput`, `rework`, `retry`, `cancel`, `updateSettings`) locks its target row (`SELECT … FOR UPDATE`) before validating and writing.
  - M2. `cancel` and `rework` cancel any non-terminal active run (`runs.status = 'cancelled'` + terminal `cancelled` event) inside the SAME DB transaction and publish the `cancelled` event and Redis `cancel` control after commit.
  - M3. `episode:admit` runs in one transaction under `pg_advisory_xact_lock(hashtext('episode-admission'))` so concurrent admissions and `updateSettings` never exceed `episodesInProduction`.
  - M4. If BullMQ enqueue fails after commit: `failQueuedRun` CAS-marks the episode `failed` (`failedError: "Could not queue the job: <reason>"`) and run `failed` (publishing the `failed` event); for `approveOutput` gate release, `revertApprove` restores both `episodes.status = "held"` and the held step's `episode_steps.state = "held"` on the paused run (or marks `failed` if not revertible).
  - M5. On a double failure where enqueue throws `<reason>` (including an empty message `""`) AND the `catch`-block `failQueuedRun` throws once, the `finally` cleanup retry preserves the original `<reason>` (never `"unknown error"`) and publishes the committed `failed` event to `eventBus` so live SSE streams terminate.
  - M6. `series.delete` held at its lock while an owner action commits still deletes and cascades all rows cleanly (`series.delete` × `series.delete` returns `NOT_FOUND` to the loser), and `failQueuedRun`/`revertApprove` held at their lock while `cancel`/`rework`/`admit` commits are safe CAS no-ops.
- **MUST NOT**:
  - N1. Concurrent `produce`, `approveOutput`, `rework`, `retry`, or `cancel` on the same episode never produces duplicate runs or duplicate job enqueues — the loser gets `CONFLICT`.
  - N2. A refused action creates no run, no event, and enqueues no job.
  - N3. Concurrent `episode:admit` executions never exceed `episodesInProduction`.
  - N4. A failed enqueue never leaves an episode stuck in `waiting`/`producing` with a `queued` run.
  - N5. A `finally` cleanup retry never replaces the original enqueue error reason with `"unknown error"` and never discards its committed `failed` event without publishing to `eventBus`.

#### Scenario REQ-video-019.S1: Concurrent produce on the same episode returns CONFLICT to the loser (Postgres)

Proves: M1, N1, N2
Layers: it

- **Given** planned episode `ep_1` in Postgres
- **When** `episodes.produce` A is _held at its lock_ while `episodes.produce` B commits
- **Then** B succeeds (`waiting` with `run_B`), A responds with `CONFLICT`, and exactly one run and one `episode:admit` enqueue exist

#### Scenario REQ-video-019.S2: Concurrent approveOutput on the same held output returns CONFLICT to the loser (Postgres)

Proves: M1, N1, N2
Layers: it

- **Given** `ep_1` is `held` at `investigation` with `Research` (`proposed`, `owner`)
- **When** `episodes.approveOutput` A is _held at its lock_ while `episodes.approveOutput` B commits
- **Then** B succeeds (releasing the gate to `waiting`), A responds with `CONFLICT`, and exactly one `episode:admit` enqueue occurs

#### Scenario REQ-video-019.S3: approveOutput racing with cancel or rework on a held episode settles cleanly in both orders (Postgres)

Proves: M1, M2, N1, N2
Layers: it

- **Given** `ep_1` is `held` at `investigation` on `run_1` with `Research` (`proposed`, `owner`)
- **When** `approveOutput` A is held while `cancel` B commits
- **Then** B succeeds (`ep_1` `cancelled`, `run_1` `cancelled`), A responds with `CONFLICT`, and zero `episode:admit` jobs are enqueued
- **When** in a second case `cancel` B is held while `approveOutput` A commits (`ep_1` `waiting`), and in a third case `approveOutput` races with `rework`
- **Then** `cancel` B still succeeds (`ep_1` `cancelled`, `run_1` `cancelled`), and `approveOutput` vs `rework` leaves either `rework` active (`approveOutput` → `CONFLICT`) or `rework` → `CONFLICT` `"busy"` once `waiting`

#### Scenario REQ-video-019.S4: Concurrent rework, concurrent retry, and retry racing with cancel let one win (Postgres)

Proves: M1, M2, N1, N2
Layers: it

- **Given** `ep_1` `held` at `script` (for concurrent `rework`) and `ep_2` `failed` with transient error (for concurrent `retry` and `retry` vs `cancel`)
- **When** two `rework` calls race on `ep_1`, two `retry` calls race on `ep_2`, and `retry` races with `cancel` on `ep_3` (`waiting`)
- **Then** in each race the loser gets `CONFLICT`, at most one new run/retry is created, and `cancel` cancels any non-terminal run in the same transaction

#### Scenario REQ-video-019.S5: Concurrent cancel returns CONFLICT to the loser and refuses non-cancellable states (Postgres)

Proves: M1, M2, N1, N2
Layers: it, api-e2e

- **Given** `ep_1` is `producing` on `run_1`, and `ep_2` is `planned` (also tested for `done` and `failed`)
- **When** two `episodes.cancel` calls race on `ep_1` (A held while B commits), and `episodes.cancel` is called on `ep_2`
- **Then** B succeeds (`ep_1` `cancelled`, `run_1` `cancelled` with terminal `cancelled` event), A fails with `CONFLICT`, and `ep_2` fails with `CONFLICT`

#### Scenario REQ-video-019.S6: Concurrent episode:admit and updateSettings never exceed episodesInProduction (Postgres)

Proves: M1, M3, N3
Layers: it

- **Given** `episodesInProduction` is `1` and `ep_1`, `ep_2`, `ep_3` are `waiting` in Postgres
- **When** two `episode:admit` workers run concurrently (A _held at its lock_ while B commits), and in a second case `updateSettings({ episodesInProduction: 2 })` races with `episode:admit`
- **Then** at most `episodesInProduction` episodes are ever `producing`, admission follows `requestedAt` order, and no episode is enqueued twice

#### Scenario REQ-video-019.S7: Failed enqueue closes queued run or reverts gate release (Postgres)

Proves: M4, N4
Layers: it

- **Given** the job queue rejects every enqueue with `"Redis down"`, `ep_1` is `planned`, and `ep_2` is `held` at `investigation` on `run_2`
- **When** `episodes.produce` runs on `ep_1` and `episodes.approveOutput` (last owner output) runs on `ep_2`
- **Then** both calls throw an error
- **And** `ep_1` is `failed` (`failedError: "Could not queue the job: Redis down"`) with its run `failed` (never left `waiting` with a `queued` run), and `ep_2` is reverted to `held` on `run_2`

#### Scenario REQ-video-019.S8: Failed enqueue double failure preserves original reason and publishes failed event in finally (Postgres)

Proves: M5, N5
Layers: it

- **Given** `ep_1` (`planned`), `ep_2` (`planned`, empty error message `""`), and `ep_3` (`failed`, retryable) in Postgres with a live SSE subscriber and a failing job queue
- **When** enqueue throws `"Redis down"` (or `""`) AND the `catch`-block `failQueuedRun`'s first locking statement throws once so cleanup falls through to the `finally` retry
- **Then** each episode commits `status: "failed"` with `failedError: "Could not queue the job: <original reason>"` (never `"unknown error"`)
- **And** `eventBus.publishEvent` receives the `failed` event committed in `finally` and the live `episodes.events` subscriber terminates with `failed`

#### Scenario REQ-video-019.S9: series.delete vs owner actions and failQueuedRun/revertApprove vs cancel/rework settle cleanly (Postgres)

Proves: M6, N1, N4
Layers: it

- **Given** `ep_1` (`planned`), `ep_2` (`waiting` on `run_2`), and `ep_3` (`held` on `run_3`) in Postgres
- **When** `series.delete` A is _held at its lock_ while `episodes.produce` B commits on `ep_1` (and in a second case `series.delete` races with `series.delete`)
- **Then** A deletes the series and cascades all rows for `ep_1` leaving 0 rows (and in the double-delete race the loser gets `NOT_FOUND`)
- **When** `failQueuedRun` is _held at its lock_ on `ep_2` while `episodes.cancel` commits first
- **Then** `failQueuedRun` updates 0 rows (returns `{ failedEvent: null }`) and `ep_2` stays `cancelled`

#### Scenario REQ-video-019.S10: episode:admit enqueues episode:retry with failedTask and retryCount (never episode:resume) (Postgres)

Proves: M3, N3
Layers: it

- **Given** `ep_1` is `waiting` in Postgres with `pending_action = { kind: "retry", failedTask: "episode.script.voice-over" }` and `retry_count = 1`
- **When** `handleEpisodeAdmitJob` admits `ep_1`
- **Then** the enqueued job name is `"episode:retry"` (never `"episode:resume"`) with `failedTask: "episode.script.voice-over"` and `threadId` matching `episodes.thread_id`, and `episodes.status` is already committed `"producing"` when the enqueue fires

#### Scenario REQ-video-019.S11: approveOutput returns post-write waiting status and revertApprove restores step state to held (Postgres)

Proves: M1, M4, N4
Layers: it

- **Given** `ep_1` and `ep_2` are `held` at `investigation` with `Research` (`proposed`, `owner`) in Postgres
- **When** `episodes.approveOutput` releases `ep_1`'s gate, and `episodes.approveOutput` on `ep_2` hits a failing queue (`"Redis down"`)
- **Then** `ep_1`'s response returns `episode.status === "waiting"`, and `ep_2`'s `revertApprove` restores both `episodes.status = "held"` AND `episode_steps.state = "held"` for `investigation`

---

### REQ-video-020: Episode and run state invariants, startInput in seq-1 queued event, and published terminal events

- **v3 sources**: `[REQ-no-lost-work]`, `[REQ-no-dead-items]`, `[REQ-easy-ui]`
- **Description**: Every episode has at most one non-terminal run (`activeRunId`). Ending or pausing a run commits the episode/step state and `runs.status` + event in ONE atomic transaction. Every run-creating transaction stores `startInput` inside the seq-1 `queued` event payload in Postgres so the job payload comes solely from that committed row. Every committed terminal `failed` or `cancelled` event is published to `eventBus`.
- **MUST**:
  - M1. At most one non-terminal run (`queued`, `running`, `awaiting_approval`) exists per episode, and ending or pausing a run (`markHeld`+`awaiting_approval`, `markDone`+`completed`, `markFailed`+`failed`, `cancel`/`rework`+`cancelled`) commits entity state and run state in ONE atomic transaction.
  - M2. Every run-creating transaction (`produce`, `rework`, `retry`) stores `startInput` inside the seq-1 `queued` event payload in Postgres, and the enqueued job payload is built solely from that committed `startInput`.
  - M3. Every committed run event — including `running` (with `workerId`), `step` (with `node` = canonical task name), `awaiting_approval`, `completed`, `failed`, and `cancelled` (from `failQueuedRun`, `cancel`, `rework`, `markFailed`, `sweepDead`, `failAbandonedRun`) — conforms to `AgentEventSchema` and is published to `eventBus.publishEvent` so `episodes.events` replays and streams without error.
- **MUST NOT**:
  - N1. An episode never has two concurrent non-terminal runs, and a `held`, `done`, `failed`, or `cancelled` episode never has its active run still `running`.
  - N2. A failed `startInput` write never leaves an orphaned `runs` row or `waiting` episode behind.
  - N3. A committed terminal `failed` or `cancelled` event is never discarded without publishing to `eventBus`.

#### Scenario REQ-video-020.S1: Ending or pausing a run commits episode and run state in one atomic transaction (Postgres)

Proves: M1, N1
Layers: it

- **Given** `ep_1` is `producing` on `run_1` (`running`)
- **When** the worker commits `markHeld`, `markDone`, or `markFailed`, or the owner commits `cancel` / `rework`
- **Then** at every committed point episode status and `run_1.status` agree (`held ↔ awaiting_approval`, `done ↔ completed`, `failed ↔ failed`, `cancelled ↔ cancelled`), at most one non-terminal run exists for `ep_1`, and `run_1` is never still `running` once `ep_1` moved on

#### Scenario REQ-video-020.S2: Run-creating transactions store startInput in seq-1 queued event and drive the job payload from it (Postgres)

Proves: M2, N2
Layers: it

- **Given** planned episode `ep_1` in Postgres
- **When** the owner calls `episodes.produce({ episodeId: "ep_1" })` (and later `episodes.rework`)
- **Then** the seq-1 `queued` event in `run_events` carries `payload.startInput` with the locked episode idea, channel brief, snapshotted `outputPlan`, `fromStep`, and `notes`
- **And** the admitted `episode:start` job payload equals that committed `startInput`, and if the seq-1 insert fails no `runs` row or `waiting` state is left behind

#### Scenario REQ-video-020.S3: Every committed terminal failed or cancelled event is published to eventBus (Postgres)

Proves: M3, N3
Layers: it

- **Given** `ep_1` (`planned`) with a failing queue (`"Redis down"`), `ep_2` (`producing` on `run_2`), and `ep_3` (`held` on `run_3`)
- **When** `produce` fails enqueue on `ep_1`, `cancel` runs on `ep_2`, and `rework` runs on `ep_3`
- **Then** `eventBus.publishEvent` receives the committed `failed` event for `ep_1`'s run and the committed `cancelled` events for `run_2` and `run_3`

#### Scenario REQ-video-020.S4: Worker events conform to AgentEventSchema, publish to eventBus, and never append after terminal cancelled (Postgres)

Proves: M3, N3
Layers: it

- **Given** `ep_1` runs with an observed `eventBus` publisher, and `ep_2` is cancelled right after `markStepRunning` before `publishStepEvent`
- **When** `ep_1` executes and `ep_2`'s cancelled worker reaches `publishStepEvent`
- **Then** every persisted and published event for `ep_1` parses cleanly against `AgentEventSchema` (`running` carries `workerId`, `step` carries `node`), and `ep_2`'s `run_events` ends at `cancelled` with no trailing `step` event

#### Scenario REQ-video-020.S5: sweepDead and failAbandonedRun roll back on terminal runs without diverging episode and run state (Postgres)

Proves: M1, N1
Layers: it

- **Given** `ep_1` is `producing` while its `runs` row is already `cancelled`
- **When** `EpisodeProductionStore.sweepDead` runs on `ep_1`
- **Then** `sweepDead` returns `false`, rolls back its transaction, and leaves `ep_1.status` unchanged (never committing `failed` while `runs.status` is `cancelled`)

---

### REQ-video-021: At-least-once delivery, stalled jobs, durable approval retry, and strict checkpointer read errors

- **v3 sources**: `[REQ-no-lost-work]`, `[REQ-proposed-approved]`, `[REQ-no-dead-items]`, `[RULE-steps-shown]`
- **Description**: BullMQ is at-least-once: a redelivered `episode:start`, `episode:resume`, or `episode:retry` job whose run is past its claim is a no-op; stalled jobs (`maxStalledCount: 0`) are closed via `failAbandonedRun` naming the last step's task so the owner can Retry; retrying after owner approval resumes the stored approval decision directly without pausing at the gate again; and a checkpointer read error (`getTuple` throwing) on resume/retry always fails the job on `failedTask` rather than silently restarting from `investigation`.
- **MUST**:
  - M1. A redelivered `episode:start`, `episode:resume`, or `episode:retry` job whose run is already `running`, `awaiting_approval`, or terminal does nothing (zero graph nodes run, no DB/event changes).
  - M2. Stalled episode jobs (`maxStalledCount: 0`) are closed by `failAbandonedRun`, setting `status: "failed"`, `checklistExhausted: false`, `failedTask` = last step's task (or `"episode.investigation.fact-sheet"` if none), marking the run `failed`, and enqueueing `episode:admit` so the owner can Retry.
  - M3. **Durable approval retry**: retrying an episode that failed after owner approval released a gate resumes with the stored approval decision directly into the next step without holding at the gate again; if `episode:resume` fails before the next step's first task starts, `failedTask` is recorded as that next step's first task (never `episode.investigation.fact-sheet`).
  - M4. A checkpointer read error (`getTuple` throwing) on `episode:resume` or `episode:retry` fails the job on the expected `failedTask` and never falls back to restarting from `episode.investigation.fact-sheet`.
  - M5. **Retry of a never-ran thread**: when `episode:retry` runs on a thread with no PostgresSaver checkpoint (`getTuple` returns `undefined`, e.g. after a failed initial enqueue), it starts fresh from the committed `startInput` rather than failing with `EmptyInputError`.
  - M6. **Non-superseded claim error**: if claiming a run (`running` / `resumed` status read or event insert) fails with a non-superseded DB error, the job rejects so `failAbandonedRun` closes the run and episode (never resolving quietly leaving a `producing` episode on a `queued` or `awaiting_approval` run).
- **MUST NOT**:
  - N1. A redelivered job never moves a `running` or `awaiting_approval` run backwards or runs graph nodes twice.
  - N2. Retrying after owner approval never pauses at `awaiting_approval` for the same gate a second time, and a resume failure before the next task starts never records `episode.investigation.fact-sheet`.
  - N3. A checkpointer read error never silently falls back to an empty thread or restarts from `investigation`.
  - N4. Retrying a failed-enqueue run with `startInput` never fails with `EmptyInputError`.
  - N5. A non-superseded DB error during run claim never resolves quietly leaving a `producing` episode on a `queued` or `awaiting_approval` run.

#### Scenario REQ-video-021.S1: Redelivered start, resume, or retry job past its claim is a no-op (Postgres)

Proves: M1, N1
Layers: it

- **Given** `ep_1` has `activeRunId: run_1` already in `status: "running"` (and in a second case `awaiting_approval` / `held`, and in a third case `completed`)
- **When** a redelivered `episode:start` (or `episode:resume` / `episode:retry`) job for `run_1` is processed by the worker
- **Then** the job resolves without error, zero graph nodes execute, and neither `episodes` nor `run_events` changes

#### Scenario REQ-video-021.S2: Stalled episode job closes run via failAbandonedRun and frees slot for Retry (Postgres)

Proves: M2
Layers: it

- **Given** `ep_1` is `producing` on `run_1` (`running`) whose last step event was `"episode.script.voice-over"`
- **When** BullMQ reports the job stalled (`job stalled more than allowable limit`) and `failAbandonedRun` executes
- **Then** `ep_1` becomes `failed` (`checklistExhausted: false`, `failedTask: "episode.script.voice-over"`), `run_1` ends `failed`, `episode:admit` is enqueued, and `episodes.retry` succeeds

#### Scenario REQ-video-021.S3: Retry after gate approval resumes stored approval decision without re-holding (Postgres)

Proves: M3, N2
Layers: it

- **Given** `ep_1` held at `investigation` gate in PostgresSaver, the owner approved `Research`, and the resumed run failed transiently on `"episode.script.script"` (or during gate resume)
- **When** the owner calls `episodes.retry` and the worker processes `episode:retry`
- **Then** the run resumes with the stored approval decision, does NOT pause at `investigation` gate again, and completes `episode.script.script`

#### Scenario REQ-video-021.S4: Checkpointer read error on resume or retry fails on expected task and never restarts from investigation (Postgres)

Proves: M4, N3
Layers: it

- **Given** `ep_1` is `producing` for a retry of `failedTask: "episode.script.voice-over"` and `checkpointer.getTuple` throws `"Postgres connection reset"`
- **When** the worker processes `episode:retry`
- **Then** `episode.investigation.fact-sheet` does NOT run (`factSheetCalls === 0`), `ep_1` becomes `failed` with `failedTask: "episode.script.voice-over"`, and the run ends `failed`

#### Scenario REQ-video-021.S5: Pre-task resume failure names next task, never-ran retry starts from startInput, and claim DB error rejects (Postgres)

Proves: M3, M5, M6, N2, N4, N5
Layers: it

- **Given** case A: `ep_1` held at `investigation` gate, owner approved, and `episode:resume` throws before `episode.script.script` starts; case B: `ep_2` failed initial enqueue (no checkpoint in PostgresSaver) with `startInput` in seq-1 `queued` event; case C: `ep_3` `episode:start` hits a non-superseded DB error during claim
- **When** each job runs in Postgres
- **Then** in case A `ep_1` fails with `failedTask: "episode.script.script"` (never `"episode.investigation.fact-sheet"`); in case B `episode:retry` starts fresh from `startInput` and completes without `EmptyInputError`; in case C `handleEpisodeProductionJob` rejects (never resolving quietly on a `queued` run) so `failAbandonedRun` closes `ep_3` and its run

#### Scenario REQ-video-021.S6: Canonical fallback task names for material/assembly, redelivered retry on awaiting_approval is a no-op, and outside recheck runs while producing (Postgres)

Proves: M1, M2, N1
Layers: it

- **Given** `ep_1` stalls with `current_step = "material"` (and `ep_1b` with `"assembly"`), `ep_2` has `runs.status = "awaiting_approval"` when a redelivered `episode:retry` arrives, and `ep_3` is `producing`/`running` waiting on an outside move when `episode:resume` (`{ recheck: true }`) arrives
- **When** `failAbandonedRun` runs on `ep_1`/`ep_1b` and `handleEpisodeProductionJob` processes `ep_2` and `ep_3`
- **Then** `ep_1.failedTask` is `"episode.material.moves"` and `ep_1b.failedTask` is `"episode.assembly.video"` (never `"episode.material.material"` or `"episode.assembly.assembly"`), `ep_2`'s run stays `"awaiting_approval"`, and `ep_3`'s recheck executes instead of returning superseded

---

### REQ-video-022: Required repository ports with identical semantics on Postgres and in-memory doubles

- **v3 sources**: `[REQ-no-lost-work]`, `[REQ-easy-ui]`
- **Description**: `EpisodeRepository` and `ProductionSettingsRepository` in `apps/api/src/domain/ports.ts` define required, intent-only transactional write methods (no optional methods, no pre-lock read passed back to a full-row `updateEpisode`). `DrizzleEpisodeRepository` and `InMemoryEpisodeRepository` implement identical semantics.
- **MUST**:
  - M1. `EpisodeRepository` and `ProductionSettingsRepository` declare all write methods as required intent-only transactional methods (`beginProduce`, `approveOutput`, `beginRework`, `beginRetry`, `cancelEpisode`, `failQueuedRun`, `revertApprove`, `getSettings`, `updateSettings`); `EpisodesService` never performs a pre-lock read before calling a write method.
  - M2. `InMemoryEpisodeRepository` enforces the exact same status guards, `startInput` seq-1 storage, run cancellation, and CAS semantics as `DrizzleEpisodeRepository`.
- **MUST NOT**:
  - N1. No `EpisodesService` write method calls `findById` or `getEpisode` before its repository write method, and no optional fallback write method exists on `EpisodeRepository`.
  - N2. `InMemoryEpisodeRepository` never diverges from Postgres semantics on `CONFLICT`, `NOT_FOUND`, run cancellation, or `startInput` persistence.

#### Scenario REQ-video-022.S1: EpisodesService passes only caller intent to required repository write methods

Proves: M1, N1
Layers: ut

- **Given** `EpisodesService` wired to an observed `InMemoryEpisodeRepository`
- **When** the owner invokes `produce`, `approveOutput`, `rework`, `retry`, and `cancel`
- **Then** zero calls reach `findById` / `getDetail` before the corresponding repository write method, and every write method on `EpisodeRepository` is required (non-optional)

#### Scenario REQ-video-022.S2: InMemoryEpisodeRepository matches Postgres guards, startInput, cancellation, and CAS semantics

Proves: M2, N2
Layers: ut

- **Given** `InMemoryEpisodeRepository` seeded with an approved series and planned episode `ep_1`
- **When** `beginProduce`, `approveOutput`, `beginRework`, `beginRetry`, `cancelEpisode`, `failQueuedRun`, and `revertApprove` execute across valid and invalid states
- **Then** every guard (`CONFLICT` / `NOT_FOUND`), `startInput` seq-1 `queued` event, atomic run cancellation, and CAS cleanup behaves identically to `DrizzleEpisodeRepository`
