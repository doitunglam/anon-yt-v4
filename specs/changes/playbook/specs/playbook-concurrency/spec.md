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

- **Given** `mv_1` is `proposed` + `building` on `run_1` and the worker's `saveDraft` for `run_1` is _held at its lock_
- **When** the owner's `rejectVersion` commits (`mv_1` is `rejected` + `idle`, `run_1` is `cancelled` with terminal `cancelled` event) and `saveDraft` goes on
- **Then** `mv_1` remains `status: "rejected"`, `buildStatus: "idle"` with its pre-draft spec unchanged
- **And** the job resolves without error, `run_1` stays `cancelled` with `cancelled` as its last event, and no `failed` event is recorded

#### Scenario REQ-playbook-016.S2: Owner rejects while worker's markReadyForApproval is held (Postgres)

Proves: M1, M2, M3, N1, N3, N4

- **Given** `mv_1` is `proposed` + `building` on `run_1` and the worker's `markReadyForApproval` for `run_1` is _held at its lock_
- **When** the owner's `rejectVersion` commits (`mv_1` is `rejected` + `idle`, `run_1` is `cancelled`) and `markReadyForApproval` goes on
- **Then** `mv_1` remains `status: "rejected"`, `buildStatus: "idle"` (NEVER overwritten back to `proposed` + `ready`)
- **And** the job resolves without error and `run_1` has no `awaiting_approval` or `failed` event after `cancelled`

#### Scenario REQ-playbook-016.S3: Owner rejects while worker's markApproved (finalize) is held during approving (Postgres)

Proves: M1, M2, M3, N1, N3, N4

- **Given** `mv_1` is _approving_ (`proposed` + `building` on resumed `run_1`) and the worker's `markApproved` is _held at its lock_
- **When** the owner's `rejectVersion` commits (`mv_1` is `rejected` + `idle`, `run_1` is `cancelled`) and `markApproved` goes on
- **Then** `mv_1` remains `status: "rejected"`, `buildStatus: "idle"` (NEVER overwritten to `approved`)
- **And** the job resolves without error and `run_1` has no `completed` event after `cancelled`

#### Scenario REQ-playbook-016.S4: Owner rejects while worker's markFailed is held (Postgres)

Proves: M1, M2, M3, N1, N3, N4

- **Given** `mv_1` is `proposed` + `building` on `run_1`, `playbook.move.review` throws `"Model timeout"`, and the worker's failure write is _held at its lock_
- **When** the owner's `rejectVersion` commits (`mv_1` is `rejected` + `idle`, `run_1` is `cancelled`) and the failure write goes on
- **Then** `mv_1` remains `status: "rejected"`, `buildStatus: "idle"`, `failedTask: null`
- **And** the job resolves without error and `run_1` has `cancelled` as its only terminal event (no `failed` event)

#### Scenario REQ-playbook-016.S5: Owner rejects during a model call and cancel control aborts it (Postgres)

Proves: M3, N3, N4

- **Given** `mv_1` is `proposed` + `building` on `run_1` and the `playbook.move.draft` model call is in flight
- **When** the owner's `rejectVersion` commits (`run_1` cancelled with terminal `cancelled` event), the cancel control aborts the job's signal, and the model call throws `AbortError`
- **Then** the job resolves without error
- **And** `run_1` ends with exactly one `cancelled` event (the owner's), no `failed` event, and `mv_1` stays `rejected` + `idle`

#### Scenario REQ-playbook-016.S6: Job picked up for an already-cancelled run does nothing (Postgres)

Proves: M4, N1, N3

- **Given** `mv_1` was rejected (`run_1` already `cancelled` with terminal `cancelled` event) before the worker picked up `playbook-move:start`
- **When** the worker processes that start job
- **Then** no graph node runs, `mv_1` remains `rejected` + `idle`, and `run_1` has no event after `cancelled`

#### Scenario REQ-playbook-016.S7: Late retry job never puts a rejected, approved, or failed version back into building (Postgres)

Proves: M4, N2, N3

- **Given** `mv_1` failed on `run_1`, was rejected (`status: "rejected"`, `buildStatus: "idle"`), and `run_1` is terminal
- **When** a late `playbook-move:retry` job for `run_1` is delivered to the worker
- **Then** `mv_1` stays `status: "rejected"`, `buildStatus: "idle"` (never flipped to `building`), and `run_1` has no new events

#### Scenario REQ-playbook-016.S8: Move or version deleted while worker write is held stops quietly (Postgres)

Proves: M1, M3, N4

- **Given** `mv_1` is `proposed` + `building` on `run_1` and the worker's `markReadyForApproval` write is _held at its lock_
- **When** the `playbook_moves` row is deleted (`mv_1` cascades) and the write goes on
- **Then** 0 rows are updated, the job resolves without error, and no `failed` event is appended

---

### REQ-playbook-017: Owner playbook actions decide under row locks, once, and close failed enqueues

- **v3 sources**: `[REQ-no-lost-work]`, `[REQ-action-feedback]`, `[REQ-no-dead-items]`, `[REQ-easy-ui]`
- **Description**: Every owner playbook action (`createMove`, `reviseMove`, `buildVersion`, `approveVersion`, `rejectVersion`, `retryMoveBuild`, `createMoveUse`) decides and writes inside a single DB transaction under the appropriate row lock, cancels any superseded active run in the same transaction, and closes any failed enqueue so nothing is left stuck in `building`.
- **MUST**:
  - M1. Each owner action takes the required row lock (`playbook_moves` for `reviseMove`, `playbook_move_versions` for version actions and `createMoveUse`, unique key constraint handling for `createMove`) before deciding; no decision is made from a pre-lock read.
  - M2. `rejectVersion` cancels any non-terminal active run (`queued`, `running`, `awaiting_approval`) inside the same DB transaction (`runs.status = 'cancelled'` + terminal `cancelled` event) and publishes the `cancelled` event and Redis `cancel` control after commit.
  - M3. If enqueueing fails after commit: for `start` / `build` / `revise` / `retry`, `failQueuedRun` marks the new run `failed` (with terminal `failed` event published) and sets `buildStatus: "failed"`, `failedTask` = first task (`playbook.move.draft` or retried task), `failedError: "Could not queue the job: <reason>"`; for `approveVersion`, `revertApprove` restores `buildStatus: "ready"` on the paused run.
- **MUST NOT**:
  - N1. Concurrent `createMove` with the same key or concurrent `reviseMove` on the same move never escapes as a raw Postgres unique-constraint error — the loser receives `CONFLICT`.
  - N2. Concurrent `approveVersion`, `buildVersion`, or `retryMoveBuild` on the same version never enqueues two jobs — the loser receives `CONFLICT`.
  - N3. A refused action creates no run, no event, no version, and enqueues no job.
  - N4. A failed enqueue never leaves a version stuck in `buildStatus: "building"` on a `queued` run.
  - N5. `createMoveUse` racing with `rejectVersion` never persists a `MoveUse` on a `rejected` version.

#### Scenario REQ-playbook-017.S1: Concurrent createMove with the same key returns CONFLICT to the loser (Postgres)

Proves: M1, N1, N3

- **Given** an empty playbook
- **When** `createMove` A (`key: "number-lands"`) is _held at its lock_ while `createMove` B (`key: "number-lands"`) commits
- **Then** B succeeds and A responds with `PlaybookConflictError` (`CONFLICT`, never a raw DB unique violation)
- **And** exactly one `playbook_moves` row and one `playbook_move_versions` row exist

#### Scenario REQ-playbook-017.S2: Concurrent reviseMove on the same move returns CONFLICT to the loser (Postgres)

Proves: M1, N1, N3

- **Given** move `"number-lands"` with `v1` (`approved`, `ready`)
- **When** `reviseMove` A is _held at its lock_ while `reviseMove` B commits (`v2` `proposed` + `building`)
- **Then** B succeeds and A responds with `PlaybookConflictError` (`CONFLICT`, never a raw DB unique violation on `(move_id, version_number)`)
- **And** exactly one `v2` row and one `playbook-move:start` job exist

#### Scenario REQ-playbook-017.S3: Concurrent approveVersion on a ready version enqueues one resume job (Postgres)

Proves: M1, N2, N3

- **Given** `v1` is `proposed` + `ready` with `reviewRun.passed: true` and paused `run_1` (`awaiting_approval`)
- **When** `approveVersion` A is _held at its lock_ while `approveVersion` B commits
- **Then** B succeeds (entering approving `building`) and A responds with `CONFLICT`
- **And** exactly one `playbook-move:resume` job is enqueued

#### Scenario REQ-playbook-017.S4: approveVersion racing with rejectVersion on a paused version lets one win cleanly (Postgres)

Proves: M1, M2, N3

- **Given** `v1` is `proposed` + `ready` with paused `run_1` (`awaiting_approval`)
- **When** `approveVersion` A is held while `rejectVersion` B commits
- **Then** B succeeds (`v1` is `rejected` + `idle`, `run_1` is `cancelled` with terminal `cancelled` event), A responds with `CONFLICT`, and no resume job is enqueued
- **When** in a second case `rejectVersion` B is held while `approveVersion` A commits (entering approving `building`)
- **Then** B still succeeds (`v1` becomes `rejected` + `idle` and `run_1` is `cancelled`)

#### Scenario REQ-playbook-017.S5: Concurrent buildVersion or retryMoveBuild enqueues one job (Postgres)

Proves: M1, N2, N3

- **Given** `v1` in `proposed` + `idle` (and in a second case `proposed` + `failed` by transient error)
- **When** two `buildVersion` calls (or two `retryMoveBuild` calls) race with A held while B commits
- **Then** B succeeds, A responds with `CONFLICT`, and exactly one job is enqueued

#### Scenario REQ-playbook-017.S6: createMoveUse held while rejectVersion commits fails with CONFLICT and persists no row (Postgres)

Proves: M1, N3, N5

- **Given** `v1` is `proposed` + `ready`
- **When** `createMoveUse` A is _held at its lock_ while `rejectVersion` B commits
- **Then** A responds with `CONFLICT` and zero `playbook_move_uses` rows exist for `v1`

#### Scenario REQ-playbook-017.S7: Failed enqueue after commit closes queued run or reverts approving state (Postgres)

Proves: M3, N4

- **Given** the job queue rejects every enqueue with `"Redis down"`
- **When** the owner calls `buildVersion` on `v1` (`idle`) and `approveVersion` on `v2` (`ready`, paused `run_2`)
- **Then** both calls throw an error
- **And** `v1` is `buildStatus: "failed"` with `failedTask: "playbook.move.draft"`, `failedError: "Could not queue the job: Redis down"`, and its run is `failed` (never left `building`/`queued`)
- **And** `v2` is reverted to `buildStatus: "ready"` on its paused `run_2`

#### Scenario REQ-playbook-017.S8: rejectVersion on a building version cancels the active run in the same DB transaction (Postgres)

Proves: M2

- **Given** `v1` is `proposed` + `building` with `activeRunId: run_1` (`runs.status = 'running'`)
- **When** the owner calls `playbook.rejectVersion({ versionId: v1.id, note: "Stop build" })`
- **Then** `v1.status` is `"rejected"`, `v1.buildStatus` is `"idle"`, `run_1.status` is `"cancelled"`, and `run_events` ends with a terminal `cancelled` event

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
- **MUST NOT**:
  - N1. A `rejected` version never has a non-terminal active run (`queued`, `running`, `awaiting_approval`).
  - N2. A `proposed + ready`, `approved + ready`, or `proposed + failed` version never has its active run still `running`.

#### Scenario REQ-playbook-018.S1: Job pause, finalize, and failure commit version and run together (Postgres)

Proves: M1, M2, N2

- **Given** `mv_1` is `proposed` + `building` on `run_1` (`running`)
- **When** the worker pauses at `approval_gate`, resumes to `approved`, or fails on a node error
- **Then** at commit time `(status, buildStatus)` and `run_1.status` agree (`proposed+ready ↔ awaiting_approval`, `approved+ready ↔ completed`, `proposed+failed ↔ failed`), and `run_1` is never still `running` once the version moved on

#### Scenario REQ-playbook-018.S2: Rejecting a paused or building version leaves version rejected and run cancelled (Postgres)

Proves: M1, N1

- **Given** `mv_1` in `proposed + ready` (`run_1` `awaiting_approval`) and `mv_2` in `proposed + building` (`run_2` `running`)
- **When** the owner calls `rejectVersion` on each
- **Then** both versions are `rejected + idle` and both `run_1` and `run_2` are `cancelled` (no non-terminal run remains)
