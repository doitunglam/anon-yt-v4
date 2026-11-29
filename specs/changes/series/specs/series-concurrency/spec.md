# Capability: Series Concurrency (owner always wins)

Terms in _italics_ are defined in `design.md → Definitions`. The full list of write pairs is `design.md → Concurrency → Concurrency matrix`; every cell with an owner-visible outcome names a scenario below or in another capability.

## Requirements

### REQ-series-016: Job-side writes are compare-and-set; a superseded run stops and writes nothing more

- **v3 sources**: `[REQ-no-lost-work]`, `[REQ-proposed-approved]`, `[REQ-no-dead-items]`, `[RULE-steps-shown]`; Channel design → Concurrency (binding on Stage 2+)
- **Description**: The worker's writes for run `r` of series `s` are only valid while `r` is the series' active run and the plan is `drafting`. When the owner reworked or deleted meanwhile, the run is _superseded_: its write updates 0 rows, and the job stops.
- **MUST**:
  - M1. Every _job series write_ (draft save, proposed, failed, rejected reset) is one statement `UPDATE series … WHERE id = $s AND active_run_id = $r AND plan_status = 'drafting'` (or the same check on the row locked `FOR UPDATE` first, in the transaction that writes).
  - M2. Every _event append_ for run `r` locks the `runs` row and appends only when `r` is not terminal; a terminal event and the run status change are one transaction.
  - M3. When a job write or event append changes 0 rows, the job is superseded: it runs no further node, writes nothing more, appends no event, and its BullMQ job completes without an error (it is not retried).
  - M4. Materialize first takes the series row lock with the M1 check, and only then replaces the `planned` episodes and stores `approved`, all in one transaction.
  - M5. A start, resume or retry job whose run is already terminal when the worker picks it up does nothing.
- **MUST NOT**:
  - N1. A job write never changes `plan`, `planStatus`, `reviewRun`, `activeRunId`, the failure columns or episodes after the owner reworked or deleted the series.
  - N2. No event is appended to a run after its terminal event.
  - N3. A superseded job never records `failed` on the series or on its run.
  - N4. The worker never writes `plan_status = 'drafting'` (only owner actions start drafting).

#### Scenario REQ-series-016.S1: The owner reworks while the job's draft save is held (Postgres)

Proves: M1, M3, N1, N3

- **Given** `ser_1` is `drafting` on `run_1` and the worker's draft save for `run_1` is _held at its lock_
- **When** the owner's rework commits (`ser_1` drafting on `run_2`, `run_1` cancelled with its `cancelled` event) and the draft save goes on
- **Then** `ser_1`'s `plan`, status, active run and failure columns are exactly the rework's
- **And** the job resolves without error, `run_1` is still `cancelled` with `cancelled` as its last event, and no `failed` was recorded

#### Scenario REQ-series-016.S2: The owner deletes the series while the job's proposed write is held (Postgres)

Proves: M1, M3, N3

- **Given** `ser_1` is `drafting` on `run_1` and the worker's proposed write is held
- **When** the owner's delete commits (row gone, `run_1` cancelled) and the write goes on
- **Then** no `series` row for `ser_1` exists, the job resolves without error and appends no event after `cancelled`

#### Scenario REQ-series-016.S3: The owner reworks while materialize is held (Postgres)

Proves: M4, N1

- **Given** `ser_1` is approving on `run_1` with 2 `planned` episodes and the worker's materialize is held
- **When** the owner's rework commits and materialize goes on
- **Then** the 2 original episodes are unchanged (same ids), `ser_1` is `drafting` on the rework run and not `approved`

#### Scenario REQ-series-016.S4: The owner deletes the series while materialize is held (Postgres)

Proves: M4, N3

- **Given** `ser_1` is approving on `run_1` and materialize is held
- **When** the owner's delete commits and materialize goes on
- **Then** no episode of `ser_1` exists, the job resolves without error and `run_1` stays `cancelled` without a `failed` event

#### Scenario REQ-series-016.S5: The owner reworks while an event append is held (Postgres)

Proves: M2, M3, N2

- **Given** `ser_1` is `drafting` on `run_1` and the worker's first event append (`running`) is held
- **When** the owner's rework commits (`run_1` cancelled with its `cancelled` event) and the append goes on
- **Then** `cancelled` is still `run_1`'s last event and no node of `run_1` ran (no `step` event, no series write)

#### Scenario REQ-series-016.S6: The owner deletes the series while an event append is held (Postgres)

Proves: M2, N2

- **Given** `ser_1` is `drafting` on `run_1` and the worker's `step` append is held
- **When** the owner's delete commits and the append goes on
- **Then** `run_1`'s last event is `cancelled` and the job resolves without error

#### Scenario REQ-series-016.S7: A job picked up for a cancelled run does nothing (Postgres)

Proves: M5, N2

- **Given** run `run_1` of `ser_1` was cancelled by a rework before the worker picked up its start job
- **When** the worker processes that start job
- **Then** `run_1` has no event after `cancelled`, the graph ran no node and `ser_1` is unchanged

#### Scenario REQ-series-016.S8: A late retry job never puts the series back into drafting (Postgres)

Proves: M5, N4

- **Given** `ser_1` was retried on `run_2`, then reworked on `run_3` (`run_2` cancelled), and `run_3` failed on a task error
- **When** the retry job of `run_2` is delivered
- **Then** `ser_1` is still `failed` on `run_3` with its failure columns, and `run_2` has no event after `cancelled`

---

### REQ-series-017: Owner plan actions decide under the series row lock, once

- **v3 sources**: `[REQ-no-lost-work]`, `[REQ-action-feedback]`, `[REQ-no-dead-items]`, `[REQ-easy-ui]`; Channel design → Concurrency rule 5 (intent only)
- **Description**: `startPlan`, `approvePlan`, `reworkPlan`, `retryPlanTask`, `update` and `delete` pass only the caller's intent to one repository method, which reads, decides and writes from the locked row. Side effects outside the database (queue, Redis) happen after the commit.
- **MUST**:
  - M1. Each of those actions is one repository call that takes the series row lock before it reads what it decides from; the service makes no decision from a read taken before the lock.
  - M2. The state change, the new run row with its `queued` event, and the cancel of a superseded run (row + terminal `cancelled` event) are one transaction; the job is enqueued and events and cancel controls are published only after it commits.
  - M3. Job ids are deterministic: `<runId>-series-plan-start`, `<runId>-series-plan-resume`, `<runId>-series-plan-retry`.
  - M4. If enqueueing fails after the commit, the action answers an error and nothing is left drafting: for start, rework and retry the new run ends `failed` (terminal `failed` event) and the series is `failed` with `failedTask` = the task the job would have run first (`series.plan.draft` for start and rework, the retried task for retry) and `failedError` = `"Could not queue the job: <reason>"`; for approve the series goes back to `proposed` on the same run.
  - M5. The job payload is built from the locked row: `title`, `topic`, `episodeCount`, `previousPlan` and `lockedEpisodes` as they are when the action commits.
- **MUST NOT**:
  - N1. A refused action creates no run row and no event.
  - N2. An action that wrote nothing never answers success.
  - N3. A refused action enqueues no job and publishes nothing.

#### Scenario REQ-series-017.S1: Two racing starts create one run (Postgres)

Proves: M1, N1, N3

- **Given** `ser_1` is in `none`
- **When** start A is held at its lock while start B commits
- **Then** B succeeds and A answers `CONFLICT`
- **And** exactly one run, one `queued` event and one start job exist

#### Scenario REQ-series-017.S2: A start held while a rework or retry commits is refused (Postgres)

Proves: M1, N1, N3

- **Given** `ser_1` is `failed` by a task failure
- **When** start A is held while a rework (or, in a second case, a retry) commits
- **Then** A answers `CONFLICT`, and only the committed action's run and job exist

#### Scenario REQ-series-017.S3: A plan action held while delete commits answers Not Found (Postgres)

Proves: M1, N1, N2, N3

- **Given** `ser_1` in the state each action needs (start: `none`; approve: `proposed`; rework: `approved`; retry: `failed`)
- **When** the action is held at its lock while the delete commits
- **Then** the action answers `NOT_FOUND`
- **And** no run row or event of that action exists and no job was enqueued

#### Scenario REQ-series-017.S4: The job payload is built from the locked row (Postgres)

Proves: M5

- **Given** `ser_1` (start: `none`; rework: `drafting` on `run_1`)
- **When** the action is held while an `update` of the title and topic commits, or (rework) while the worker's draft save or materialize of `run_1` commits
- **Then** the enqueued payload carries the updated title and topic, and the rework's `previousPlan` and `lockedEpisodes` are the committed ones

#### Scenario REQ-series-017.S5: An approve held while a rework commits is refused (Postgres)

Proves: M1, N2, N3

- **Given** `ser_1` is `proposed` on `run_1`
- **When** approve A is held while a rework commits
- **Then** A answers `CONFLICT`, no resume job exists and `run_1` is `cancelled`

#### Scenario REQ-series-017.S6: A retry held while a start or rework commits is refused (Postgres)

Proves: M1, N1, N3

- **Given** `ser_1` is `failed` by a task failure on `run_1`
- **When** retry A is held while a start (or, in a second case, a rework) commits
- **Then** A answers `CONFLICT` and no retry run or retry job exists

#### Scenario REQ-series-017.S7: A rework held while another plan action commits supersedes that action's run (Postgres)

Proves: M1, M2

- **Given** `ser_1` in the state both actions allow
- **When** rework A is held while B commits: a start (from `failed`), an approve (from `proposed`), another rework, or a retry (from `failed`)
- **Then** A succeeds: B's run is `cancelled` with a terminal `cancelled` event, `ser_1` is `drafting` on A's run, and exactly one run of `ser_1` is not terminal

#### Scenario REQ-series-017.S8: A failed enqueue leaves nothing drafting

Proves: M4, N2

- **Given** the queue refuses every job with `"Redis down"`
- **When** the owner starts `ser_a` (`none`) and approves `ser_b` (`proposed`)
- **Then** both calls answer an error
- **And** `ser_a` is `failed` with `failedTask: "series.plan.draft"`, `failedError: "Could not queue the job: Redis down"` and its run `failed`; `ser_b` is `proposed` on its paused run again

#### Scenario REQ-series-017.S9: Job ids are deterministic

Proves: M3

- **Given** the BullMQ queue adapter
- **When** start, resume and retry jobs are enqueued for run `run_7`
- **Then** their job ids are `run_7-series-plan-start`, `run_7-series-plan-resume` and `run_7-series-plan-retry` (BullMQ forbids `:` in custom ids)

#### Scenario REQ-series-017.S10: Two updates of the same series both keep their fields (Postgres)

Proves: M1

- **Given** `ser_1` titled `"A"` with topic `"T"`
- **When** update A (`title: "From A"`) is held while update B (`topic: "From B"`) commits
- **Then** `ser_1` has title `"From A"` and topic `"From B"`

#### Scenario REQ-series-017.S11: An update held while the job commits keeps the job's state (Postgres)

Proves: M1

- **Given** `ser_1` is `drafting` on `run_1`
- **When** an update of the title is held while the worker's proposed write (or materialize) of `run_1` commits
- **Then** `ser_1` has the new title and is `proposed` with the job's plan and `reviewRun` (or `approved` with its episodes)

#### Scenario REQ-series-017.S12: A delete held while a plan action commits cancels that action's run (Postgres)

Proves: M1, M2

- **Given** `ser_1` in the state the action needs
- **When** a delete is held while a start, approve, rework or retry commits
- **Then** the delete succeeds, and the run the action made active is `cancelled` with a terminal `cancelled` event

#### Scenario REQ-series-017.S13: A write held while a delete commits answers Not Found (Postgres)

Proves: N2

- **Given** series `ser_1`
- **When** an update, or a second delete, is held while a delete commits
- **Then** it answers `NOT_FOUND` and no series row for `ser_1` exists

---

### REQ-series-018: Deleting a series closes its active run

- **v3 sources**: `[REQ-no-dead-items]`, `[REQ-no-lost-work]`, `[RULE-steps-shown]`
- **Description**: A series can be deleted in any state. The delete closes the run that is still active so nothing is left running or waiting for a series that no longer exists.
- **MUST**:
  - M1. In the delete transaction, an active run that is not terminal (queued, running, `awaiting_approval`) becomes `cancelled` with a terminal `cancelled` event (`reason: "Series deleted"`); after commit the API publishes that event and a `cancel` control for the run.
- **MUST NOT**:
  - N1. After a delete, no run of the series is `queued`, `running` or `awaiting_approval`.
  - N2. A job of the deleted series never re-creates a series or episode row and appends no event after `cancelled`.

#### Scenario REQ-series-018.S1: Deleting a drafting series cancels its running run

Proves: M1, N1

- **Given** `ser_1` is `drafting` on `run_1` (`running`)
- **When** the owner deletes `ser_1`
- **Then** `run_1` is `cancelled` with last event `cancelled` (`reason: "Series deleted"`), that event and a cancel control were published, and the series is gone

#### Scenario REQ-series-018.S2: Deleting a proposed series closes its paused run

Proves: M1, N1

- **Given** `ser_1` is `proposed`, paused on `run_1`
- **When** the owner deletes `ser_1`
- **Then** `run_1` is `cancelled` with last event `cancelled`

#### Scenario REQ-series-018.S3: The job of a deleted series writes nothing (Postgres)

Proves: N2

- **Given** `ser_1` was deleted while its start job for `run_1` was still queued
- **When** the worker processes the job
- **Then** no `series` or `episodes` row of `ser_1` exists and `run_1` has no event after `cancelled`

---

### REQ-series-019: One required series repository port with the same semantics on every backend

- **v3 sources**: `[REQ-no-lost-work]`; Channel design → Repository port (`REQ-channel-024`)
- **Description**: `SeriesRepository` (design → Repository port) has only required methods; each write is one atomic step that decides from the locked row. The in-memory double (`apps/api/src/test/in-memory-series.ts`) used by service tests implements the same port with the same semantics.
- **MUST**:
  - M1. The write methods are exactly `create`, `updateMetadata`, `beginPlanRun`, `approve`, `beginRetry`, `failQueuedRun`, `revertApprove` and `delete`, with the semantics of design → Repository port.
  - M2. The in-memory double and `DrizzleSeriesRepository` give the same results for the same calls (states, errors, runs, events).
- **MUST NOT**:
  - N1. There is no whole-row `update(series)`, no optional write method and no fallback write path.

#### Scenario REQ-series-019.S1: The in-memory double and Postgres agree on a plan-action sequence

Proves: M1, M2, N1

- **Given** a finance channel and a new series, on the in-memory double and on Postgres
- **When** the same sequence runs on both: start, start again, (job proposes), approve, approve again, rework, retry, delete
- **Then** each step gives the same answer or error code and the same series status, active-run status and event types on both
- **And** neither repository has an `update` method
