# Capability: Playbook Concurrency & State Invariants (owner always wins)

Terms in _italics_ are defined in `design.md → Definitions`. The full list of write pairs is in `design.md → Concurrency → Concurrency matrix`.

## Requirements

### REQ-playbook-016: Job-side writes are compare-and-set; owner reject or supersede always wins

- **v3 sources**: `[REQ-no-lost-work]`, `[REQ-proposed-approved]`, `[REQ-no-dead-items]`, `[RULE-steps-shown]`
- **Description**: Worker writes for run `r` of move version `v` are only valid while `r` is `v`'s `active_run_id`, `v.status = 'proposed'`, and `v.build_status = 'building'`. If the owner rejected `v` (or the move/version was deleted) while the job ran, the job is _superseded_: its compare-and-set write updates 0 rows, and the job stops quietly without writing anything more.
- **MUST**:
  - M1. Every _job version write_ (`saveDraft`, `markReadyForApproval`, `markApproved`, `markFailed`) is compare-and-set on `WHERE id = $v AND active_run_id = $r AND status = 'proposed' AND build_status = 'building'` (or verifies the same condition under `SELECT … FOR UPDATE` in the writing transaction).
  - M2. Every _event append_ for run `r` locks the `runs` row and appends only when `r` is not terminal; a terminal or pause event (`awaiting_approval`, `completed`, `failed`) commits in ONE transaction with the corresponding version update (`markReadyForApproval`, `markApproved`, `markFailed`).
  - M3. When a job write updates 0 rows or an event append is refused, the job is _superseded_: it runs no further node, writes nothing more, appends no event (including in `catch` / abort / cancel paths), leaves the version and run as the owner left them, and resolves without error (never rejecting the BullMQ job).
  - M4. A start, resume, or retry job whose run is already terminal when picked up does nothing.
- **MUST NOT**:
  - N1. A worker write (`saveDraft`, `markReadyForApproval`, `markApproved`, `markFailed`, `markCancelled`) never overwrites an owner's `rejectVersion` (a `rejected` version stays `status = 'rejected'`, `buildStatus = 'idle'`).
  - N2. The worker never writes `build_status = 'building'` (`clearFailure` is removed; only owner actions enter `building`).
  - N3. No event is appended to a run after its terminal event (`completed`, `failed`, `cancelled`).
  - N4. A superseded job never records `failed` on the version or run, and never rejects its BullMQ job.

#### Scenario REQ-playbook-016.S1: Owner rejects while worker's saveDraft is held (Postgres)

Proves: M1, M3, N1, N4
Layers: it

- **Given** `mv_1` is `proposed` + `building` on `run_1` and the worker's `saveDraft` for `run_1` is _held at its lock_
- **When** the owner's `rejectVersion` commits (`mv_1` is `rejected` + `idle`, `run_1` is `cancelled` with terminal `cancelled` event) and `saveDraft` goes on
- **Then** `mv_1` remains `status: "rejected"`, `buildStatus: "idle"` with its pre-draft spec unchanged
- **And** the job resolves without error, `run_1` stays `cancelled` with `cancelled` as its last event, and no `failed` event is recorded

#### Scenario REQ-playbook-016.S2: Owner rejects while worker's markReadyForApproval is held (Postgres)

Proves: M1, M2, M3, N1, N3, N4
Layers: it

- **Given** `mv_1` is `proposed` + `building` on `run_1` and the worker's `markReadyForApproval` for `run_1` is _held at its lock_
- **When** the owner's `rejectVersion` commits (`mv_1` is `rejected` + `idle`, `run_1` is `cancelled`) and `markReadyForApproval` goes on
- **Then** `mv_1` remains `status: "rejected"`, `buildStatus: "idle"` (NEVER overwritten back to `proposed` + `ready`)
- **And** the job resolves without error and `run_1` has no `awaiting_approval` or `failed` event after `cancelled`

#### Scenario REQ-playbook-016.S3: Owner rejects while worker's markApproved (finalize) is held during approving (Postgres)

Proves: M1, M2, M3, N1, N3, N4
Layers: it

- **Given** `mv_1` is _approving_ (`proposed` + `building` on resumed `run_1`) and the worker's `markApproved` is _held at its lock_
- **When** the owner's `rejectVersion` commits (`mv_1` is `rejected` + `idle`, `run_1` is `cancelled`) and `markApproved` goes on
- **Then** `mv_1` remains `status: "rejected"`, `buildStatus: "idle"` (NEVER overwritten to `approved`)
- **And** the job resolves without error and `run_1` has no `completed` event after `cancelled`

#### Scenario REQ-playbook-016.S4: Owner rejects while worker's markFailed is held (Postgres)

Proves: M1, M2, M3, N1, N3, N4
Layers: it

- **Given** `mv_1` is `proposed` + `building` on `run_1`, `playbook.move.review` throws `"Model timeout"`, and the worker's failure write is _held at its lock_
- **When** the owner's `rejectVersion` commits (`mv_1` is `rejected` + `idle`, `run_1` is `cancelled`) and the failure write goes on
- **Then** `mv_1` remains `status: "rejected"`, `buildStatus: "idle"`, `failedTask: null`
- **And** the job resolves without error and `run_1` has `cancelled` as its only terminal event (no `failed` event)

#### Scenario REQ-playbook-016.S5: Owner rejects during a model call and cancel control aborts it (Postgres)

Proves: M3, N3, N4
Layers: it

- **Given** `mv_1` is `proposed` + `building` on `run_1` and the `playbook.move.draft` model call is in flight
- **When** the owner's `rejectVersion` commits (`run_1` cancelled with terminal `cancelled` event), the cancel control aborts the job's signal, and the model call throws `AbortError`
- **Then** the job resolves without error
- **And** `run_1` ends with exactly one `cancelled` event (the owner's), no `failed` event, and `mv_1` stays `rejected` + `idle`

#### Scenario REQ-playbook-016.S6: Job picked up for an already-cancelled run does nothing (Postgres)

Proves: M4, N1, N3
Layers: it

- **Given** `mv_1` was rejected (`run_1` already `cancelled` with terminal `cancelled` event) before the worker picked up `playbook-move:start`
- **When** the worker processes that start job
- **Then** no graph node runs, `mv_1` remains `rejected` + `idle`, and `run_1` has no event after `cancelled`

#### Scenario REQ-playbook-016.S7: Late retry job never puts a rejected, approved, or failed version back into building (Postgres)

Proves: M4, N2, N3
Layers: it

- **Given** `mv_1` failed on `run_1`, was rejected (`status: "rejected"`, `buildStatus: "idle"`), and `run_1` is terminal
- **When** a late `playbook-move:retry` job for `run_1` is delivered to the worker
- **Then** `mv_1` stays `status: "rejected"`, `buildStatus: "idle"` (never flipped to `building`), and `run_1` has no new events

#### Scenario REQ-playbook-016.S8: Move or version deleted while worker write is held stops quietly (Postgres)

Proves: M1, M3, N4
Layers: it

- **Given** `mv_1` is `proposed` + `building` on `run_1` and the worker's `markReadyForApproval` write is _held at its lock_
- **When** the `playbook_moves` row is deleted (`mv_1` cascades) and the write goes on
- **Then** 0 rows are updated, the job resolves without error, and no `failed` event is appended

---

### REQ-playbook-017: Owner playbook actions decide under row locks, once, and close failed enqueues

- **v3 sources**: `[REQ-no-lost-work]`, `[REQ-action-feedback]`, `[REQ-no-dead-items]`, `[REQ-easy-ui]`
- **Description**: Every owner playbook action (`createMove`, `reviseMove`, `buildVersion`, `approveVersion`, `rejectVersion`, `retryMoveBuild`, `createMoveUse`) decides and writes inside a single DB transaction under the appropriate row lock, cancels any superseded active run in the same transaction, and closes any failed enqueue so nothing is left stuck in `building`.
- **MUST**:
  - M1. Each owner action takes the required row lock (`playbook_moves` `FOR UPDATE` for `reviseMove` and every build-start path — `buildVersion`, `retryMoveBuild`, `createMove` with `startBuild`, `resolveSceneNeed` — before checking for another `building` version, `playbook_move_versions` for version actions and `createMoveUse`, unique key constraint handling for `createMove`) before deciding; no decision is made from a pre-lock read.
  - M2. `rejectVersion` cancels any non-terminal active run (`queued`, `running`, `awaiting_approval`) inside the same DB transaction (`runs.status = 'cancelled'` + terminal `cancelled` event) and publishes the `cancelled` event and Redis `cancel` control after commit.
  - M3. If enqueueing fails after commit: for `start` / `build` / `revise` / `retry`, `failQueuedRun` marks the new run `failed` (with terminal `failed` event published) and sets `buildStatus: "failed"`, `failedTask` = first task (`playbook.move.draft` or retried task), `failedError: "Could not queue the job: <reason>"`; for `approveVersion`, `revertApprove` restores `buildStatus: "ready"` on the paused run.
- **MUST NOT**:
  - N1. Concurrent `createMove` with the same key or concurrent `reviseMove` on the same move never escapes as a raw Postgres unique-constraint error — the loser receives `CONFLICT`.
  - N2. Concurrent `approveVersion`, `buildVersion`, or `retryMoveBuild` on the same version never enqueues two jobs — the loser receives `CONFLICT`.
  - N3. A refused action creates no run, no event, no version, and enqueues no job.
  - N4. A failed enqueue never leaves a version stuck in `buildStatus: "building"` on a `queued` run.
  - N5. `createMoveUse` racing with `rejectVersion` never persists a `MoveUse` on a `rejected` version.
  - N6. Two concurrent `buildVersion` calls on different `idle` versions of the same move never both enter `building` (at most one version of a move is `building` at a time).

#### Scenario REQ-playbook-017.S1: Concurrent createMove with the same key returns CONFLICT to the loser (Postgres)

Proves: M1, N1, N3
Layers: it

- **Given** an empty playbook
- **When** `createMove` A (`key: "number-lands"`) is _held at its lock_ while `createMove` B (`key: "number-lands"`) commits
- **Then** B succeeds and A responds with `PlaybookConflictError` (`CONFLICT`, never a raw DB unique violation)
- **And** exactly one `playbook_moves` row and one `playbook_move_versions` row exist

#### Scenario REQ-playbook-017.S2: Concurrent reviseMove on the same move returns CONFLICT to the loser (Postgres)

Proves: M1, N1, N3
Layers: it

- **Given** move `"number-lands"` with `v1` (`approved`, `ready`)
- **When** `reviseMove` A is _held at its lock_ while `reviseMove` B commits (`v2` `proposed` + `building`)
- **Then** B succeeds and A responds with `PlaybookConflictError` (`CONFLICT`, never a raw DB unique violation on `(move_id, version_number)`)
- **And** exactly one `v2` row and one `playbook-move:start` job exist

#### Scenario REQ-playbook-017.S3: Concurrent approveVersion on a ready version enqueues one resume job (Postgres)

Proves: M1, N2, N3
Layers: it

- **Given** `v1` is `proposed` + `ready` with `reviewRun.passed: true` and paused `run_1` (`awaiting_approval`)
- **When** `approveVersion` A is _held at its lock_ while `approveVersion` B commits
- **Then** B succeeds (entering approving `building`) and A responds with `CONFLICT`
- **And** exactly one `playbook-move:resume` job is enqueued

#### Scenario REQ-playbook-017.S4: approveVersion racing with rejectVersion on a paused version lets one win cleanly (Postgres)

Proves: M1, M2, N3
Layers: it

- **Given** `v1` is `proposed` + `ready` with paused `run_1` (`awaiting_approval`)
- **When** `approveVersion` A is held while `rejectVersion` B commits
- **Then** B succeeds (`v1` is `rejected` + `idle`, `run_1` is `cancelled` with terminal `cancelled` event), A responds with `CONFLICT`, and no resume job is enqueued
- **When** in a second case `rejectVersion` B is held while `approveVersion` A commits (entering approving `building`)
- **Then** B still succeeds (`v1` becomes `rejected` + `idle` and `run_1` is `cancelled`)

#### Scenario REQ-playbook-017.S5: Concurrent buildVersion or retryMoveBuild enqueues one job (Postgres)

Proves: M1, N2, N3
Layers: it

- **Given** `v1` in `proposed` + `idle` (and in a second case `proposed` + `failed` by transient error)
- **When** two `buildVersion` calls (or two `retryMoveBuild` calls) race with A held while B commits
- **Then** B succeeds, A responds with `CONFLICT`, and exactly one job is enqueued

#### Scenario REQ-playbook-017.S6: createMoveUse held while rejectVersion commits fails with CONFLICT and persists no row (Postgres)

Proves: M1, N3, N5
Layers: it

- **Given** `v1` is `proposed` + `ready`
- **When** `createMoveUse` A is _held at its lock_ while `rejectVersion` B commits
- **Then** A responds with `CONFLICT` and zero `playbook_move_uses` rows exist for `v1`

#### Scenario REQ-playbook-017.S7: Failed enqueue after commit closes queued run or reverts approving state (Postgres)

Proves: M3, N4
Layers: it

- **Given** the job queue rejects every enqueue with `"Redis down"`
- **When** the owner calls `buildVersion` on `v1` (`idle`) and `approveVersion` on `v2` (`ready`, paused `run_2`)
- **Then** both calls throw an error
- **And** `v1` is `buildStatus: "failed"` with `failedTask: "playbook.move.draft"`, `failedError: "Could not queue the job: Redis down"`, and its run is `failed` (never left `building`/`queued`)
- **And** `v2` is reverted to `buildStatus: "ready"` on its paused `run_2`

#### Scenario REQ-playbook-017.S8: rejectVersion on a building version cancels the active run in the same DB transaction (Postgres)

Proves: M2
Layers: it, api-e2e, web-e2e

- **Given** `v1` is `proposed` + `building` with `activeRunId: run_1` (`runs.status = 'running'`)
- **When** the owner calls `playbook.rejectVersion({ versionId: v1.id, note: "Stop build" })`
- **Then** `v1.status` is `"rejected"`, `v1.buildStatus` is `"idle"`, `run_1.status` is `"cancelled"`, and `run_events` ends with a terminal `cancelled` event

#### Scenario REQ-playbook-017.S9: Concurrent buildVersion calls on two idle versions of the same move never both enter building (Postgres)

Proves: M1, N2, N3, N6
Layers: it

- **Given** a move with two `proposed` + `idle` versions `v1` and `v2`
- **When** `buildVersion(v1)` and `buildVersion(v2)` race concurrently (with `buildVersion(v1)` held before committing while `buildVersion(v2)` commits)
- **Then** `buildVersion(v2)` succeeds and `buildVersion(v1)` responds with `CONFLICT`
- **And** at most one version of the move has `buildStatus: "building"` and only one start job is enqueued

---

### REQ-playbook-018: Version and run state invariant (one live run per version, version and run agree)

- **v3 sources**: `[REQ-no-dead-items]`, `[REQ-easy-ui]`
- **Description**: Every `MoveVersion` has at most one non-terminal run (`activeRunId`), and at every committed point the version's `(status, buildStatus)` agrees with its active run's `runs.status`.
- **MUST**:
  - M1. At every committed point, `(status, buildStatus)` agrees with `activeRunId`'s `runs.status`:
    - `proposed + building` ↔ `queued` | `running` (or `awaiting_approval` ONLY while _approving_ before resume claims it)
    - `proposed + ready` ↔ `awaiting_approval` (or `activeRunId = null` for seeded versions)
    - `proposed + failed` ↔ `failed`
    - `proposed + idle` ↔ `activeRunId = null`
    - `approved + ready` ↔ `completed` (or `activeRunId = null` for seeded versions)
    - `rejected + idle` ↔ `cancelled` | `failed` (or `activeRunId = null`)
  - M2. Job transitions that pause or end a run (`markReadyForApproval` + `awaiting_approval`, `markApproved` + `completed`, `markFailed` + `failed`) commit version and run updates in ONE atomic transaction.
  - M3. `jobs.approve` and `jobs.cancel` refuse any run of kind `playbook-move` with `CONFLICT` before publishing a control message or enqueueing a job, and `jobs.get` reports that run's `kind` and `moveId` (null once the move is gone) so `JobDetailPage` links to `/playbook/$moveId` instead of offering the generic decision.
- **MUST NOT**:
  - N1. A `rejected` version never has a non-terminal active run (`queued`, `running`, `awaiting_approval`).
  - N2. A `proposed + ready`, `approved + ready`, or `proposed + failed` version never has its active run still `running`.
  - N3. A `playbook-move` run is never approved or cancelled through `jobs.approve` / `jobs.cancel`, and `JobDetailPage` never offers Approve, Reject, or Cancel for one.

#### Scenario REQ-playbook-018.S1: Job pause, finalize, and failure commit version and run together (Postgres)

Proves: M1, M2, N2
Layers: it

- **Given** `mv_1` is `proposed` + `building` on `run_1` (`running`)
- **When** the worker pauses at `approval_gate`, resumes to `approved`, or fails on a node error
- **Then** at commit time `(status, buildStatus)` and `run_1.status` agree (`proposed+ready ↔ awaiting_approval`, `approved+ready ↔ completed`, `proposed+failed ↔ failed`), and `run_1` is never still `running` once the version moved on

#### Scenario REQ-playbook-018.S2: Rejecting a paused or building version leaves version rejected and run cancelled (Postgres)

Proves: M1, N1
Layers: it

- **Given** `mv_1` in `proposed + ready` (`run_1` `awaiting_approval`) and `mv_2` in `proposed + building` (`run_2` `running`)
- **When** the owner calls `rejectVersion` on each
- **Then** both versions are `rejected + idle` and both `run_1` and `run_2` are `cancelled` (no non-terminal run remains)

#### Scenario REQ-playbook-018.S3: Jobs endpoints refuse a playbook-move run before any side effect

Proves: M3, N3
Layers: ut, api-e2e

- **Given** a `playbook-move` run that is `queued`, paused `awaiting_approval`, `completed`, or whose move (and version rows) was deleted
- **When** `jobs.approve` or `jobs.cancel` is called for that run
- **Then** the call answers `CONFLICT` naming the Playbook move page, publishes no control message, enqueues no resume job, and leaves `runs.status` unchanged

#### Scenario REQ-playbook-018.S4: The job page links a playbook-move run to its move

Proves: M3
Layers: ut, api-e2e

- **Given** `jobs.get` for a `playbook-move` run whose move still exists
- **When** `JobDetailPage` renders that run at `awaiting_approval` or `running`
- **Then** the page shows one `Open move` link to `/playbook/$moveId` and no Approve, Reject, or Cancel control
- **And** a run whose move was deleted shows no link and no decision control, and `jobs.get` reports `moveId: null`

---

### REQ-playbook-019: Intent-only PlaybookRepository port, start input in run transaction, and published terminal events

- **v3 sources**: `[REQ-no-lost-work]`, `[REQ-no-dead-items]`, `[REQ-easy-ui]`
- **Description**: `PlaybookService` passes only caller intent to required transactional methods on `PlaybookRepository` (no optional methods, no pre-lock read passed back to a full-row `updateVersion`). Every run-creating transaction stores `startInput` inside the seq-1 `queued` event payload in Postgres so the job payload comes solely from that committed row, and every committed terminal event (`failed` or `cancelled`) is published to `eventBus`.
- **MUST**:
  - M1. `PlaybookRepository` defines required intent-only transactional write methods implemented identically by `DrizzlePlaybookRepository` and the in-memory test double (no optional methods or full-row `updateVersion` fallback).
  - M2. Every run-creating transaction (`createMove` with `startBuild`, `resolveSceneNeed` create path, `buildVersion`, `reviseMove`, `retryMoveBuild`) stores `startInput` inside the seq-1 `queued` event payload in Postgres; the enqueued job payload is built solely from that committed `startInput` (and retries inherit it).
  - M3. Every committed terminal `failed` or `cancelled` event — including failed-enqueue cleanup in `finally` — is published to `eventBus.publishEvent` so live SSE subscribers terminate.
- **MUST NOT**:
  - N1. No service action passes a pre-lock read into an unlocked full-row `updateVersion`.
  - N2. A failed `startInput` write never leaves a `runs` row or a `building` version behind.
  - N3. A committed terminal `failed` or `cancelled` event is never discarded without publishing to `eventBus`.

#### Scenario REQ-playbook-019.S1: Run-creating actions store startInput in the seq-1 queued event in Postgres (Postgres)

Proves: M1, M2, N1, N2
Layers: it

- **Given** a `proposed` + `idle` version `v1` in Postgres
- **When** the owner calls `playbook.buildVersion({ versionId: v1.id, notes: "Tighten hold" })`
- **Then** the seq-1 `queued` event in `run_events` carries `payload.startInput` containing the locked version's spec, `ownerNotes`, `checklist`, and `maxRounds`
- **And** the enqueued `playbook-move:start` job payload matches that committed `startInput`

#### Scenario REQ-playbook-019.S2: Committed terminal failed and cancelled events are published to eventBus (Postgres)

Proves: M3, N3
Layers: it

- **Given** `v1` (`idle`) with a queue that throws `"Redis down"` and `v2` (`proposed + ready` on paused `run_2`)
- **When** `buildVersion` fails to enqueue on `v1` and `rejectVersion` runs on `v2`
- **Then** `eventBus.publishEvent` receives the committed `failed` event for `v1`'s run and the committed `cancelled` event for `run_2`

---

### REQ-playbook-020: At-least-once delivery, stalled jobs, durable owner approval, and strict read errors

- **v3 sources**: `[REQ-no-lost-work]`, `[REQ-proposed-approved]`, `[REQ-no-dead-items]`, `[RULE-steps-shown]`
- **Description**: BullMQ is at-least-once: a redelivered job whose run is past its claim is a no-op; stalled jobs (`maxStalledCount: 0`) are failed explicitly via `failAbandonedRun` so the owner can Retry; a Retry after the owner's Approve committed resumes with the durable approval decision and never asks again; and a checkpointer read error is always a job failure, never a fallback to `draft`.
- **MUST**:
  - M1. At most one non-terminal run exists per move (`playbook_moves`), and any redelivered job (`start`, `retry`, or `resume`) whose run is already past that step (`running`, `awaiting_approval` for `start`/`retry`, or terminal) is a no-op that appends nothing and runs no graph nodes.
  - M2. Stalled playbook jobs (`maxStalledCount: 0`) are closed by `failAbandonedRun`: a stalled `start`/`retry` run fails with the last step's task (or `playbook.move.draft` if none); a stalled _approving_ run fails with `failedTask: "playbook.move.finalize"`.
  - M3. **Durable owner's approval**: retrying a version that failed on `playbook.move.finalize` (after the owner's Approve committed) resumes `Command({ resume: { approved: true } })` directly into `playbook.move.finalize` and locks `status: "approved"` — never pausing at `awaiting_approval` again.
  - M4. A checkpointer read error (`getTuple` throwing) on `retry` or `resume` fails the job on the expected task (`failedTask`), never falling back to "empty thread" or restarting from `playbook.move.draft`.
  - M5. **Version checkpoint thread**: every fresh build (`createMove` with `startBuild`, `resolveSceneNeed` create, `buildVersion` on an `idle` or `failed` version, or `reviseMove`) starts a new checkpoint thread and sets the version's stored `thread_id` to that new build run in the same transaction. Only `retryMoveBuild` keeps the version's existing `thread_id` across retries of that build attempt. Every `retryMoveBuild` run and every `approveVersion` resume job targets the version's current stored `threadId`; both `playbook-move:resume` and `playbook-move:retry` job payloads carry `threadId`, and the worker uses `threadId ?? runId` for `PostgresSaver`.
- **MUST NOT**:
  - N1. A redelivered `start`, `retry`, or `resume` job never moves a `running`, paused (`awaiting_approval`), or terminal run backwards, never appends a duplicate event (such as a second `resumed`), and never runs graph nodes a second time.
  - N2. Retrying after an approved run's `finalize` failure never asks for owner approval a second time.
  - N3. A checkpointer read error never silently falls back to restarting from `playbook.move.draft`.
  - N4. A retry or approve-resume after one or more retries never targets a newer retry run's id as its checkpoint thread and never restarts the graph from `playbook.move.draft` when the original checkpoint exists.
  - N5. A fresh `buildVersion` on a `failed` version never retains a prior failed build's `thread_id`, so a subsequent `approveVersion` or `retryMoveBuild` never targets the stale failed thread.

#### Scenario REQ-playbook-020.S1: Redelivered start job on a running or awaiting_approval run is a no-op (Postgres)

Proves: M1, N1
Layers: it

- **Given** `v1` has its `activeRunId` already in `status: "running"` (and in a second case `status: "awaiting_approval"` with `buildStatus: "ready"`)
- **When** a redelivered `playbook-move:start` job for that same `runId` is processed by the worker
- **Then** the job resolves without error, zero graph nodes run (`draftCalls === 0`), and neither the version row nor `run_events` changes

#### Scenario REQ-playbook-020.S2: Retry after a finalize failure resumes with the durable approval decision without pausing again (Postgres)

Proves: M3, N2
Layers: it

- **Given** `v1` passed review, paused at `awaiting_approval` in PostgresSaver, the owner approved it (`playbook-move:resume`), and `playbook.move.finalize` failed transiently (`buildStatus: "failed"`, `failedTask: "playbook.move.finalize"`)
- **When** the worker processes `playbook-move:retry` with `failedTask: "playbook.move.finalize"`
- **Then** the job resumes with `{ approved: true }` without pausing at `awaiting_approval` again, executes `playbook.move.finalize`, sets `v1.status = "approved"`, and emits `completed`

#### Scenario REQ-playbook-020.S3: Checkpointer read error on retry fails the job on the retried task and never restarts from draft (Postgres)

Proves: M4, N3
Layers: it

- **Given** `v1` is `proposed` + `building` for a retry of `failedTask: "playbook.move.review"`, and `checkpointer.getTuple` throws `"Postgres connection reset"`
- **When** the worker processes `playbook-move:retry`
- **Then** `draft` does NOT run (`draftCalls === 0`), `v1` becomes `buildStatus: "failed"` with `failedTask: "playbook.move.review"`, and the run ends `failed`

#### Scenario REQ-playbook-020.S4: Stalled playbook job closes running and approving runs explicitly via failAbandonedRun (Postgres)

Proves: M2
Layers: it

- **Given** `v1` is `proposed` + `building` on a `running` run whose last step was `playbook.move.review`, and `v2` is _approving_ (`proposed` + `building` on an `awaiting_approval` run)
- **When** BullMQ reports each job stalled (`job stalled more than allowable limit`) and `failAbandonedRun` runs
- **Then** `v1` becomes `buildStatus: "failed"`, `failedTask: "playbook.move.review"` with its run `failed`, and `v2` becomes `buildStatus: "failed"`, `failedTask: "playbook.move.finalize"` with its run `failed`

#### Scenario REQ-playbook-020.S5: Redelivered resume job on an already-running run is a no-op that appends nothing (Postgres)

Proves: M1, N1
Layers: it

- **Given** `v1` passed review and paused at `awaiting_approval` on `run_1`, the owner approved it (`buildStatus: "building"`), and the first `playbook-move:resume` delivery already claimed `run_1` (emitting `resumed` so `runs.status = 'running'`)
- **When** a redelivered `playbook-move:resume` job for `run_1` is processed by the worker
- **Then** the job resolves without error, zero graph nodes run, `run_events` has no second `resumed` event (event count unchanged), and `v1` is not completed out from under the first delivery

#### Scenario REQ-playbook-020.S6: Approve after one retry resumes the original checkpoint thread without re-running draft (Postgres)

Proves: M5, N4
Layers: it, web-e2e

- **Given** `v1`'s first build run (`run_1`) saved a checkpoint on `thread_id = run_1` and failed transiently at `playbook.move.review`, and Retry #1 (`run_2`) resumed `thread_id = run_1`, passed review, and paused at `approval_gate` (`buildStatus: "ready"`, `activeRunId: run_2`, `runs(run_2).status = "awaiting_approval"`)
- **When** the owner calls `approveVersion` on `v1` and the worker processes the enqueued `playbook-move:resume` job
- **Then** `approveVersion` enqueues `playbook-move:resume` with `runId: run_2` and `threadId: run_1`
- **And** the worker resumes `PostgresSaver` on `thread_id = run_1` without re-running `playbook.move.draft` (`draftCalls === 0`), sets `v1.status = "approved"`, `v1.buildStatus = "ready"`, and completes `run_2`

#### Scenario REQ-playbook-020.S7: Second retry after a finalize failure still targets the original checkpoint thread and resumes durable approval without re-running draft (Postgres)

Proves: M3, M5, N2, N4
Layers: it

- **Given** `v1` paused at `approval_gate` on `thread_id = run_1`, failed transiently at `playbook.move.finalize`, Retry #1 (`run_2`) targeted `thread_id = run_1` and failed transiently at `playbook.move.finalize` a second time
- **When** the owner calls `retryMoveBuild` a second time (creating `run_3`) and the worker processes `playbook-move:retry`
- **Then** `retryMoveBuild` enqueues `playbook-move:retry` with `runId: run_3` and `threadId: run_1` (NOT `run_2`)
- **And** the worker resumes `PostgresSaver` on `thread_id = run_1` with the durable approval without re-running `playbook.move.draft` (`draftCalls === 0`), sets `v1.status = "approved"`, and completes `run_3`

#### Scenario REQ-playbook-020.S8: Approve after two retries resumes the original checkpoint thread without re-running draft (Postgres)

Proves: M5, N4
Layers: it

- **Given** `v1`'s first build run (`run_1`) failed at `playbook.move.review`, Retry #1 (`run_2`) failed transiently at `playbook.move.review`, and Retry #2 (`run_3`) resumed `thread_id = run_1`, passed review, and paused at `approval_gate` (`buildStatus: "ready"`, `activeRunId: run_3`, `runs(run_3).status = "awaiting_approval"`)
- **When** the owner calls `approveVersion` on `v1` and the worker processes `playbook-move:resume`
- **Then** both Retry #2 and `approveVersion` target `threadId: run_1` (the version's stored checkpoint thread id, never `run_2` or `run_3`)
- **And** the worker resumes `PostgresSaver` on `thread_id = run_1` without re-running `playbook.move.draft` (`draftCalls === 0`), sets `v1.status = "approved"`, and completes `run_3`

#### Scenario REQ-playbook-020.S9: Fresh buildVersion after a failure starts a new checkpoint thread so approveVersion finalizes cleanly (Postgres)

Proves: M5, N5
Layers: it

- **Given** `v1`'s first build (`run_1`) saved a checkpoint on `thread_id = run_1` and failed at `playbook.move.review`, and the owner starts a fresh `buildVersion` (`run_2`) which runs `playbook-move:start` on `thread_id = run_2` and pauses at `approval_gate` (`buildStatus: "ready"`, `activeRunId: run_2`, `runs(run_2).status = "awaiting_approval"`)
- **When** the owner calls `approveVersion` on `v1` and the worker processes the enqueued `playbook-move:resume` job on real `PostgresSaver`
- **Then** `beginBuildVersion` set `v1.thread_id = run_2` (NOT stale `run_1`) in the same transaction, `approveVersion` enqueues `playbook-move:resume` with `runId: run_2` and `threadId: run_2` (NOT `run_1`), and the worker resumes `PostgresSaver` on `thread_id = run_2`, finalizes `v1` (`status: "approved"`, `buildStatus: "ready"`), and completes `run_2` without re-running `playbook.move.draft` or `playbook.move.review`

#### Scenario REQ-playbook-020.S10: Retry after a fresh buildVersion on a failed version keeps the fresh build's checkpoint thread (Postgres)

Proves: M5, N4, N5
Layers: it

- **Given** `v1`'s first build (`run_1`) failed at `playbook.move.review`, the owner started a fresh `buildVersion` (`run_2`), and `run_2` saved a checkpoint on `thread_id = run_2` and failed transiently at `playbook.move.review`
- **When** the owner calls `retryMoveBuild` (`run_3`), the worker processes `playbook-move:retry` to `ready` (`awaiting_approval`), and the owner then calls `approveVersion`
- **Then** `v1.thread_id` stays `run_2`, both `retryMoveBuild` (`run_3`) and `approveVersion` target `threadId: run_2` (NOT stale `run_1` and NOT `run_3`), and the worker resumes `PostgresSaver` on `thread_id = run_2` without re-running `playbook.move.draft`, approving `v1` and completing `run_3`
