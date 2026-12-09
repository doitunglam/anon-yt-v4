# Capability: Series Concurrency (owner always wins)

Terms in _italics_ are defined in `design.md → Definitions`. The full list of write pairs is `design.md → Concurrency → Concurrency matrix`; every cell with an owner-visible outcome names a scenario below or in another capability.

## Requirements

### REQ-series-016: Job-side writes are compare-and-set; a superseded run stops and writes nothing more

- **v3 sources**: `[REQ-no-lost-work]`, `[REQ-proposed-approved]`, `[REQ-no-dead-items]`, `[RULE-steps-shown]`; Channel design → Concurrency (binding on Stage 2+)
- **Description**: The worker's writes for run `r` of series `s` are only valid while `r` is the series' active run and the plan is `drafting`. When the owner reworked or deleted meanwhile, the run is _superseded_: its write updates 0 rows, and the job stops.
- **MUST**:
  - M1. Every _job series write_ (draft save, proposed, failed, rejected reset) is one statement `UPDATE series … WHERE id = $s AND active_run_id = $r AND plan_status = 'drafting'` (or the same check on the row locked `FOR UPDATE` first, in the transaction that writes).
  - M2. Every _event append_ for run `r` locks the `runs` row and appends only when `r` is not terminal; a terminal event and the run status change are one transaction.
  - M3. When a job write or event append changes 0 rows, the job is _superseded_: it runs no further node, writes nothing more, appends no event, leaves the run as it is, and its BullMQ job completes successfully (it is not retried).
  - M4. Materialize first takes the series row lock with the M1 check, and only then replaces the `planned` episodes and stores `approved`, all in one transaction.
  - M5. A start, resume or retry job whose run is already terminal when the worker picks it up does nothing.
  - M6. A refused event append or a 0-row write in any `catch`, abort or failure path of the job is swallowed: the job stops as superseded and its promise never rejects because of it (a `RunSupersededError` or `SeriesPlanSupersededError` never escapes the handler).
- **MUST NOT**:
  - N1. A job write never changes `plan`, `planStatus`, `reviewRun`, `activeRunId`, the failure columns or episodes after the owner reworked or deleted the series.
  - N2. No event is appended to a run after its terminal event.
  - N3. A superseded job never records `failed` on the series or on its run.
  - N4. The worker never writes `plan_status = 'drafting'` (only owner actions start drafting).
  - N5. A superseded job never ends its BullMQ job as failed and never writes or appends anything in its abort or failure path (no second `cancelled`, no `failed`).

#### Scenario REQ-series-016.S1: The owner reworks while the job's draft save is held (Postgres)

Proves: M1, M3, N1, N3
Layers: it

- **Given** `ser_1` is `drafting` on `run_1` and the worker's draft save for `run_1` is _held at its lock_
- **When** the owner's rework commits (`ser_1` drafting on `run_2`, `run_1` cancelled with its `cancelled` event) and the draft save goes on
- **Then** `ser_1`'s `plan`, status, active run and failure columns are exactly the rework's
- **And** the job resolves without error, `run_1` is still `cancelled` with `cancelled` as its last event, and no `failed` was recorded

#### Scenario REQ-series-016.S2: The owner deletes the series while the job's proposed write is held (Postgres)

Proves: M1, M3, N3
Layers: it

- **Given** `ser_1` is `drafting` on `run_1` and the worker's proposed write is held
- **When** the owner's delete commits (row gone, `run_1` cancelled) and the write goes on
- **Then** no `series` row for `ser_1` exists, the job resolves without error and appends no event after `cancelled`

#### Scenario REQ-series-016.S3: The owner reworks while materialize is held (Postgres)

Proves: M4, N1
Layers: it

- **Given** `ser_1` is approving on `run_1` with 2 `planned` episodes and the worker's materialize is held
- **When** the owner's rework commits and materialize goes on
- **Then** the 2 original episodes are unchanged (same ids), `ser_1` is `drafting` on the rework run and not `approved`

#### Scenario REQ-series-016.S4: The owner deletes the series while materialize is held (Postgres)

Proves: M4, N3
Layers: it

- **Given** `ser_1` is approving on `run_1` and materialize is held
- **When** the owner's delete commits and materialize goes on
- **Then** no episode of `ser_1` exists, the job resolves without error and `run_1` stays `cancelled` without a `failed` event

#### Scenario REQ-series-016.S5: The owner reworks while an event append is held (Postgres)

Proves: M2, M3, N2
Layers: it

- **Given** `ser_1` is `drafting` on `run_1` and the worker's first event append (`running`) is held
- **When** the owner's rework commits (`run_1` cancelled with its `cancelled` event) and the append goes on
- **Then** `cancelled` is still `run_1`'s last event and no node of `run_1` ran (no `step` event, no series write)

#### Scenario REQ-series-016.S6: The owner deletes the series while an event append is held (Postgres)

Proves: M2, N2
Layers: it

- **Given** `ser_1` is `drafting` on `run_1` and the worker's `step` append is held
- **When** the owner's delete commits and the append goes on
- **Then** `run_1`'s last event is `cancelled` and the job resolves without error

#### Scenario REQ-series-016.S7: A job picked up for a cancelled run does nothing (Postgres)

Proves: M5, N2
Layers: it

- **Given** run `run_1` of `ser_1` was cancelled by a rework before the worker picked up its start job
- **When** the worker processes that start job
- **Then** `run_1` has no event after `cancelled`, the graph ran no node and `ser_1` is unchanged

#### Scenario REQ-series-016.S8: A late retry job never puts the series back into drafting (Postgres)

Proves: M5, N4
Layers: it

- **Given** `ser_1` was retried on `run_2`, then reworked on `run_3` (`run_2` cancelled), and `run_3` failed on a task error
- **When** the retry job of `run_2` is delivered
- **Then** `ser_1` is still `failed` on `run_3` with its failure columns, and `run_2` has no event after `cancelled`

#### Scenario REQ-series-016.S9: The owner reworks during a model call and the cancel control then aborts it (Postgres)

Proves: M3, M6, N3, N5
Layers: it

- **Given** `ser_1` is `drafting` on `run_1` and the job's `series.plan.draft` model call is in flight
- **When** the owner's rework commits (`run_1` cancelled with its `cancelled` event, `ser_1` drafting on `run_2`), the cancel control aborts the job's signal and the model call throws `AbortError`
- **Then** the job resolves without error
- **And** `run_1`'s events end with exactly one `cancelled` (the owner's), it has no `failed` event, and `ser_1` is exactly as the rework left it

#### Scenario REQ-series-016.S10: The owner reworks while the job's failure write is held (Postgres)

Proves: M3, M6, N2, N5
Layers: it

- **Given** `ser_1` is `drafting` on `run_1` and `series.plan.review` throws `"Model timeout"`
- **When** the job's failure path is _held at_ its first statement on `runs` (the `failed` append) and the owner's rework commits; then the job goes on
- **Then** the job resolves without error
- **And** `run_1` has exactly one terminal event and it is its last event, `ser_1` is `drafting` on the rework's run, and that run is the only run of `ser_1` that is not terminal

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
  - M6. If anything fails after the run-creating commit and before the enqueue (a read for the response, building the payload, publishing), the service takes the M4 path: the new run ends `failed` and the series `failed` via `failQueuedRun`, with `failedError` = `"Could not queue the job: <reason>"`, and the action answers an error. Either the job is enqueued, or nothing is left drafting.
  - M7. **The first cause is the stored reason.** On the M4 / M6 path the `failedError` of the new run's `failed` event and of the series is `"Could not queue the job: <reason>"`, where `<reason>` is the message of the FIRST failure (the enqueue error, or the first error after the commit). If recording the failure (`failQueuedRun`) throws, the service tries it again with that same first reason (guarded on `firstErrorMessage !== null`, so even an empty message still triggers cleanup), so the run and the series still end `failed`. The action answers the first failure's error. A failure while recording may be logged.
  - M8. **Every committed failure event is published.** Any `failed` event committed on the M4 / M6 / M7 path — including one committed by the cleanup retry in `finally` — is published to the event bus (`eventBus.publishEvent`), so every live `streamPlanEvents` subscriber for that run receives the terminal `failed` event and terminates.
- **MUST NOT**:
  - N1. A refused action creates no run row and no event.
  - N2. An action that wrote nothing never answers success.
  - N3. A refused action enqueues no job and publishes nothing.
  - N4. After start, rework or retry answers (with success or an error), the series is never `drafting` on a `queued` run for which no job was enqueued.
  - N5. A later failure while recording the failure never replaces the stored reason: `failedError` is never `"Could not queue the job: unknown error"` (or any text without the first failure's message) when the first failure had a message, and the action never answers with the recording failure's error instead of the first one.
  - N6. A `failed` event committed by the cleanup retry in `finally` is never discarded without publishing to `eventBus`, and a live `streamPlanEvents` subscriber on that run never hangs open after `finally` commits `failed`.

#### Scenario REQ-series-017.S1: Two racing starts create one run (Postgres)

Proves: M1, N1, N3
Layers: it

- **Given** `ser_1` is in `none`
- **When** start A is held at its lock while start B commits
- **Then** B succeeds and A answers `CONFLICT`
- **And** exactly one run, one `queued` event and one start job exist

#### Scenario REQ-series-017.S2: A start held while a rework or retry commits is refused (Postgres)

Proves: M1, N1, N3
Layers: it

- **Given** `ser_1` is `failed` by a task failure
- **When** start A is held while a rework (or, in a second case, a retry) commits
- **Then** A answers `CONFLICT`, and only the committed action's run and job exist

#### Scenario REQ-series-017.S3: A plan action held while delete commits answers Not Found (Postgres)

Proves: M1, N1, N2, N3
Layers: it, api-e2e

- **Given** `ser_1` in the state each action needs (start: `none`; approve: `proposed`; rework: `approved`; retry: `failed`)
- **When** the action is held at its lock while the delete commits
- **Then** the action answers `NOT_FOUND`
- **And** no run row or event of that action exists and no job was enqueued

#### Scenario REQ-series-017.S4: The job payload is built from the locked row (Postgres)

Proves: M5
Layers: it

- **Given** `ser_1` (start: `none`; rework: `drafting` on `run_1`)
- **When** the action is held while an `update` of the title and topic commits, or (rework) while the worker's draft save or materialize of `run_1` commits
- **Then** the enqueued payload carries the updated title and topic, and the rework's `previousPlan` and `lockedEpisodes` are the committed ones

#### Scenario REQ-series-017.S5: An approve held while a rework commits is refused (Postgres)

Proves: M1, N2, N3
Layers: it

- **Given** `ser_1` is `proposed` on `run_1`
- **When** approve A is held while a rework commits
- **Then** A answers `CONFLICT`, no resume job exists and `run_1` is `cancelled`

#### Scenario REQ-series-017.S6: A retry held while a start or rework commits is refused (Postgres)

Proves: M1, N1, N3
Layers: it

- **Given** `ser_1` is `failed` by a task failure on `run_1`
- **When** retry A is held while a start (or, in a second case, a rework) commits
- **Then** A answers `CONFLICT` and no retry run or retry job exists

#### Scenario REQ-series-017.S7: A rework held while another plan action commits supersedes that action's run (Postgres)

Proves: M1, M2
Layers: it

- **Given** `ser_1` in the state both actions allow
- **When** rework A is held while B commits: a start (from `failed`), an approve (from `proposed`), another rework, or a retry (from `failed`)
- **Then** A succeeds: B's run is `cancelled` with a terminal `cancelled` event, `ser_1` is `drafting` on A's run, and exactly one run of `ser_1` is not terminal

#### Scenario REQ-series-017.S8: A failed enqueue leaves nothing drafting

Proves: M4, N2
Layers: ut

- **Given** the queue refuses every job with `"Redis down"`
- **When** the owner starts `ser_a` (`none`) and approves `ser_b` (`proposed`)
- **Then** both calls answer an error
- **And** `ser_a` is `failed` with `failedTask: "series.plan.draft"`, `failedError: "Could not queue the job: Redis down"` and its run `failed`; `ser_b` is `proposed` on its paused run again

#### Scenario REQ-series-017.S9: Job ids are deterministic

Proves: M3
Layers: ut

- **Given** the BullMQ queue adapter
- **When** start, resume and retry jobs are enqueued for run `run_7`
- **Then** their job ids are `run_7-series-plan-start`, `run_7-series-plan-resume` and `run_7-series-plan-retry` (BullMQ forbids `:` in custom ids)

#### Scenario REQ-series-017.S10: Two updates of the same series both keep their fields (Postgres)

Proves: M1
Layers: it

- **Given** `ser_1` titled `"A"` with topic `"T"`
- **When** update A (`title: "From A"`) is held while update B (`topic: "From B"`) commits
- **Then** `ser_1` has title `"From A"` and topic `"From B"`

#### Scenario REQ-series-017.S11: An update held while the job commits keeps the job's state (Postgres)

Proves: M1
Layers: it

- **Given** `ser_1` is `drafting` on `run_1`
- **When** an update of the title is held while the worker's proposed write (or materialize) of `run_1` commits
- **Then** `ser_1` has the new title and is `proposed` with the job's plan and `reviewRun` (or `approved` with its episodes)

#### Scenario REQ-series-017.S12: A delete held while a plan action commits cancels that action's run (Postgres)

Proves: M1, M2
Layers: it

- **Given** `ser_1` in the state the action needs
- **When** a delete is held while a start, approve, rework or retry commits
- **Then** the delete succeeds, and the run the action made active is `cancelled` with a terminal `cancelled` event

#### Scenario REQ-series-017.S13: A write held while a delete commits answers Not Found (Postgres)

Proves: N2
Layers: it, api-e2e

- **Given** series `ser_1`
- **When** an update, or a second delete, is held while a delete commits
- **Then** it answers `NOT_FOUND` and no series row for `ser_1` exists

#### Scenario REQ-series-017.S14: A failure after the commit and before the enqueue never leaves the series drafting (Postgres)

Proves: M6, N4
Layers: it

- **Given** the real service and Drizzle repository on Postgres, and `ser_a` in `none`, `ser_b` `approved`, `ser_c` `failed` by a task failure. The first `listEpisodes` read after the action's commit throws `"read timeout"`
- **When** the owner starts `ser_a`, reworks `ser_b` and retries `ser_c`
- **Then** for each action exactly one of these holds: the job was enqueued and the series is `drafting` on the new run; or nothing was enqueued, the new run is `failed` with a terminal `failed` event, and the series is `failed` with `failedError` starting `"Could not queue the job: "`
- **And** no series is `drafting` on a `queued` run for which no job was enqueued

#### Scenario REQ-series-017.S15: A failure while recording a failed enqueue keeps the first reason (Postgres)

Proves: M4, M7, N4, N5
Layers: it

- **Given** the real service and Drizzle repository on Postgres, `ser_a` in `none` and `ser_c` `failed` by a task failure (`series.plan.review`). The queue refuses every job with `"redis down"`. When the enqueue is refused, the test database fails the next locking statement (the first statement of `failQueuedRun`) with `"connection terminated unexpectedly"`, once
- **When** the owner starts `ser_a`, and then retries `ser_c`
- **Then** each action answers an error whose message is `"redis down"`, and the failing statement was sent
- **And** each new run is `failed`, its last event is `failed` with `error` `"Could not queue the job: redis down"`, and the series is `failed` with that `failedError` (`ser_a`: `failedTask: "series.plan.draft"`, `ser_c`: `"series.plan.review"`). No `failedError` or event says `"unknown error"`
- **And** no run of either series is live, and neither series is `drafting`

#### Scenario REQ-series-017.S16: Cleanup retry in finally publishes its failed event so live streams terminate (Postgres)

Proves: M8, N6
Layers: it

- **Given** the real service and Drizzle repository on Postgres with an in-process event bus that delivers published events to `subscribeRunEvents` subscribers, `ser_a` in `none`, `ser_b` in `none`, and `ser_c` `failed` by a task failure (`series.plan.review`). The queue refuses every job: with `"redis down"` for `ser_a` and `ser_c`, and with an empty message `""` for `ser_b`. Before refusing each job, a live `streamPlanEvents` subscriber opens on the newly committed `queued` run, and the test database fails the next locking statement (the first statement of `failQueuedRun` in `catch`) once with `"connection terminated unexpectedly"`
- **When** the owner starts `ser_a`, starts `ser_b`, and retries `ser_c`
- **Then** for every case the cleanup retry in `finally` commits `failed` and publishes that `failed` event to `eventBus.publishEvent` (`ser_a`: `failedTask: "series.plan.draft"`, `error: "Could not queue the job: redis down"`; `ser_b`: `failedTask: "series.plan.draft"`, `error: "Could not queue the job: "`; `ser_c`: `failedTask: "series.plan.review"`, `error: "Could not queue the job: redis down"`)
- **And** every live `streamPlanEvents` subscriber receives that `failed` event as its last event and terminates cleanly without hanging

#### Scenario REQ-series-017.S17: Failed rework enqueue publishes the superseded run cancellation

Proves: M2, M4
Layers: it

- **Given** a series with a running plan and a queue that refuses the new rework job
- **When** the owner reworks, including when publication of the old run's cancellation event fails
- **Then** the old run is cancelled, its cancellation event and control are attempted, the new run is failed, and the original enqueue error is returned

#### Scenario REQ-series-017.S18: Post-commit publish failures never skip remaining notifications or fail a committed action

Proves: M2, M4
Layers: it

- **Given** a series whose rework, retry, or delete commits and enqueues successfully, while `eventBus.publishEvent` throws on the first event
- **When** the owner reworks a drafting series, retries a failed series, or deletes a drafting series
- **Then** every subsequent post-commit notification (the cancel control and the new run's `queued` event) is still attempted
- **And** the committed action returns success to the owner instead of an error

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
Layers: ut, api-e2e, web-e2e

- **Given** `ser_1` is `drafting` on `run_1` (`running`)
- **When** the owner deletes `ser_1`
- **Then** `run_1` is `cancelled` with last event `cancelled` (`reason: "Series deleted"`), that event and a cancel control were published, and the series is gone

#### Scenario REQ-series-018.S2: Deleting a proposed series closes its paused run

Proves: M1, N1
Layers: ut, api-e2e

- **Given** `ser_1` is `proposed`, paused on `run_1`
- **When** the owner deletes `ser_1`
- **Then** `run_1` is `cancelled` with last event `cancelled`

#### Scenario REQ-series-018.S3: The job of a deleted series writes nothing (Postgres)

Proves: N2
Layers: it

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
  - M3. Both backends store the _start input_ inside `beginPlanRun` and `beginRetry` (`REQ-series-011` M5). `beginPlanRun` returns it and `beginRetry` returns the failed run's, and they give the same value for the same calls.
- **MUST NOT**:
  - N1. There is no whole-row `update(series)`, no optional write method and no fallback write path. In particular there is no `saveRunStartInput`, on the port or on either backend.

#### Scenario REQ-series-019.S1: The in-memory double and Postgres agree on a plan-action sequence

Proves: M1, M2, N1
Layers: it

- **Given** a finance channel and a new series, on the in-memory double and on Postgres
- **When** the same sequence runs on both: start, start again, (job proposes), approve, approve again, rework, retry, delete
- **Then** each step gives the same answer or error code and the same series status, active-run status and event types on both
- **And** neither repository has an `update` method

#### Scenario REQ-series-019.S2: Both backends store the start input with the run and a retry returns it

Proves: M2, M3, N1
Layers: it

- **Given** a finance channel, on the in-memory double and on Postgres, and the queue refusing every job with `"Redis down"`
- **When** the owner starts a new series (it ends `failed`, enqueue failed), the queue works again, and the owner retries it
- **Then** on both backends the retry job carries a `startInput` equal to the failed start payload without `runId` and `traceId`. The two backends give the same `mode`, `title`, `topic`, `episodeCount`, `checklist`, `planBrief`, `approver`, `lockedEpisodes` and `maxRounds`
- **And** neither repository object has a `saveRunStartInput` method

---

### REQ-series-020: A series has at most one live run, and the series and its run never disagree

- **v3 sources**: `[REQ-no-dead-items]`, `[RULE-steps-shown]`, `[REQ-easy-ui]`, `[REQ-no-lost-work]`
- **Description**: The _invariant_ (design → Definitions): a series has at most one run that is not terminal, and the series' plan status and its active run's status always _agree_. So every job write that ends or pauses a run commits together with the run event that ends or pauses it.
- **MUST**:
  - M1. A job's `failed` series write (task failure or checklist exhausted) and the run's terminal `failed` event (row + `runs.status`) commit in ONE transaction.
  - M2. A job's `proposed` series write and the run's `awaiting_approval` event commit in ONE transaction.
  - M3. Materialize (`planned` episodes + `approved`) and the run's terminal `completed` event commit in ONE transaction; the rejected-at-the-gate reset and the run's terminal `cancelled` event commit in ONE transaction.
  - M4. Each of those transactions locks the series row and then the `runs` row, and writes only when the series is `drafting` with `active_run_id = r` AND run `r` is `running`; when either check fails it writes nothing at all (the job is _superseded_, `REQ-series-016` M3).
- **MUST NOT**:
  - N1. At no committed point does a series have two runs that are not terminal.
  - N2. At no committed point do a series and its active run disagree (design → Definitions → Agreement): no `failed` or `proposed` or `approved` series whose run is still `running`.
  - N3. An Approve on a `proposed` series is never refused because its run is not yet `awaiting_approval`.

#### Scenario REQ-series-020.S1: Task failure and checklist exhaustion never leave the series failed with its run running (Postgres)

Proves: M1, M4, N2
Layers: it

- **Given** `ser_1` is `drafting` on `run_1`, in case A with `series.plan.review` throwing on its first attempt, in case B with a checklist that never passes
- **When** the job runs and is held before every write or locking statement it sends, and the committed state of `ser_1` and `run_1` is read at each hold and after the job
- **Then** at every read the series and its run agree, and at the end `ser_1` is `failed` and `run_1` is `failed` with `failed` as its last event

#### Scenario REQ-series-020.S2: The pause never leaves the series proposed with its run running (Postgres)

Proves: M2, N2, N3
Layers: it

- **Given** `ser_1` is `drafting` on `run_1` and the checklist passes
- **When** the job runs to the gate and is held before every write or locking statement, and the committed state is read at each hold
- **Then** at every read where `ser_1` is `proposed`, `run_1` is `awaiting_approval` (so an Approve decided from that state is accepted), and at every read where `run_1` is `running`, `ser_1` is `drafting`

#### Scenario REQ-series-020.S3: Materialize and the rejected reset commit with their terminal event (Postgres)

Proves: M3, N2
Layers: it

- **Given** `ser_1` approving on `run_1` (case A: approved, case B: rejected at the gate)
- **When** the resume job runs and is held before every write or locking statement, and the committed state is read at each hold
- **Then** at every read the series and its run agree; case A ends `approved` with episodes and `run_1` `completed`, case B ends `none` with `run_1` `cancelled`

#### Scenario REQ-series-020.S4: An owner Retry while the job's failure is held never makes a second live run (Postgres)

Proves: M1, M4, N1
Layers: it

- **Given** `ser_1` is `drafting` on `run_1` and `series.plan.review` throws `"Model timeout"`
- **When** the job's failure path is held at its first statement on `runs` and the owner's retry (decided under the series row lock: allowed only when `ser_1` is `failed` by a task failure) runs and commits or is refused; then the job goes on
- **Then** right after the retry settled, `ser_1` has at most one run that is not terminal
- **And** at the end either the retry was refused (`ser_1` was still `drafting`) and `ser_1` is `failed` on `run_1`, or it was accepted after `run_1` was `failed` and `ser_1` is `drafting` on the retry run; in both cases `run_1` is `failed` with `failed` as its last event

#### Scenario REQ-series-020.S5: A refused completion leaves episodes unchanged

Proves: M3, M4
Layers: it

- **Given** a drafting series with an existing planned episode and its active run is no longer running
- **When** a late materialization attempts to replace the episode and append a completed event
- **Then** the attempt is refused and the series, episodes and run events remain exactly unchanged

---

### REQ-series-021: At-least-once delivery: a redelivered job is a no-op, and a stalled job never leaves its run running

- **v3 sources**: `[REQ-no-dead-items]`, `[RULE-steps-shown]`, `[REQ-no-lost-work]`; BullMQ delivery is at-least-once (a job can be processed again after a lock loss or a manual retry)
- **Description**: A job _claims_ its run with its first event append, a compare-and-set on the run status its kind expects. A delivery that finds the run past that step does nothing. Chosen stall handling (the simpler of the two BullMQ supports): a stalled job is **not** redelivered (`maxStalledCount: 0`); BullMQ fails it, and the worker then fails its run so the owner can Retry from the checkpoint. Resuming a redelivered job from its checkpoint is not used.
- **MUST**:
  - M1. A start or retry job proceeds only when its run is `queued`; a resume job only when its run is `awaiting_approval` and the series is approving on it. The first event append (`running` for start and retry, `resumed` for resume) is the claim: under the `runs` row lock it appends only when the run has that expected status.
  - M2. A delivery whose run is not in the status its kind expects (already `running` from an earlier delivery, `awaiting_approval` for a start or retry job, or terminal) runs no node, writes nothing, appends nothing and completes successfully.
  - M3. Pickup never changes an existing run: `RunEventStore.ensureRunRow` only inserts a missing run row and never changes the status of an existing one.
  - M4. The worker is created with `maxStalledCount: 0` (exported as `seriesPlanWorkerOptions(config)` from `apps/worker/src/worker.ts`), so a job whose lock expired is failed by BullMQ (`job stalled more than allowable limit`) and never redelivered. Every worker listens to the queue's `failed` events (`QueueEvents`) and, for a series-plan job, calls `SeriesPlanStore.failAbandonedRun({ seriesId, runId, jobKind, failedTask?, error })`.
  - M5. `failAbandonedRun` is one transaction that locks the series row, then the `runs` row, and only when the series is `drafting` on that run and the run is `queued` or `running`: appends the terminal `failed` event and sets the series `failed` with `failedTask` = the node of the last `step` event after the run's last `running` / `resumed` event, else the job kind's first task (`series.plan.draft` for start, the payload's `failedTask` for retry, `series.plan.materialize` for resume), and `failedError` as M10 says. It returns the `failed` event, or `null` when it wrote nothing. (M8 adds the approving run that is still `awaiting_approval`.)
  - M6. A series failed by `failAbandonedRun` is a _task failure_: Retry is offered and accepted (`REQ-series-011`).
  - M7. **The owner's Approve is durable and always wins.** A Retry of a series failed with `failedTask: "series.plan.materialize"` (only reachable after a committed Approve: design → Definitions → _Owner's decision_) never asks for approval again. Its retry job resumes the plan thread with the owner's stored decision (`{ approved: true }`) when the thread is still at `approval_gate`'s interrupt, or continues from the checkpoint when the thread is past the gate. Either way the retry run claims (`running`), runs `series.plan.materialize`, and ends `completed` with the series `approved` and its `planned` episodes, in one transaction (`REQ-series-020` M3).
  - M8. When the job of an _approving_ run ends failed before its claim (BullMQ failed the resume job while the run is still `awaiting_approval` and the series is `drafting` on it), `failAbandonedRun` for that resume job closes it exactly as M5 does for a `running` run: the run ends `failed` and the series ends `failed` with `failedTask: "series.plan.materialize"`, in one transaction. Retry then continues as M7 says.
  - M9. **Worker lock configuration is validated at startup.** `loadWorkerConfig` throws an error naming `WORKER_LOCK_DURATION_MS` when the value is below `10000`. `seriesPlanWorkerOptions(config)` returns `lockDuration`, `lockRenewTime`, `stalledInterval` and `maxStalledCount`, with `0 < lockRenewTime` and `2 × lockRenewTime ≤ lockDuration` for every accepted config. So the lock is renewed at least twice before it can expire. `startAgentWorker` takes these four values from `seriesPlanWorkerOptions(config)` and computes none of them itself.
  - M10. `failAbandonedRun` takes BullMQ's failed reason as `error`. Its `failedError` is `"The worker stopped while running <failedTask>"` only when that reason is BullMQ's stall reason (_stall reason_: `job stalled more than allowable limit`). For any other reason it is `"The job failed while running <failedTask>: <reason>"`.
  - M11. **The claim path never leaves a dead item.** When the claim fails with an error that is not superseded (the claim append, or the status read before it, throws), the job does one of two things. It either fails the run and the series together in one transaction (run `failed` with its terminal event, series `failed` with `failedTask` = the job kind's first task as M5 defines it), or it writes nothing and rejects, so that BullMQ ends the job failed and `failAbandonedRun` (M4, M5, M8) closes both. It never resolves while the series is still `drafting` on a run that is `queued`, or `awaiting_approval` after an Approve.
  - M12. **A run whose Approve committed fails on materialize.** Every failure write of a run whose owner's Approve committed (design → Definitions → _Approved run_) stores `failedTask: "series.plan.materialize"` on the series and on the run's `failed` event, wherever the resume job failed: in `approval_gate` re-running on resume (its `markProposed` write throwing included), reading the plan thread's checkpoint, or in materialize. The failure write (`SeriesPlanStore.markFailed`, and `failAbandonedRun` as M5 / M8 say) derives that task in its own transaction from the run's committed state under the series and `runs` row locks. It does not take it from the handler's current task or from a fallback such as `series.plan.draft`.
  - M13. **A Retry of it takes the M7 path explicitly.** The retry job of a series failed with `failedTask: "series.plan.materialize"` resumes the plan thread with the owner's decision (`Command({ resume: { approved: true } })`) whenever the thread is at `approval_gate`'s interrupt. It does so whether or not the thread still holds a resume value from the failed attempt (LangGraph pending writes are not relied on), and then runs materialize as M7 says. A checkpointer read error on this retry is a job failure on `series.plan.materialize`, never "no checkpoint" (`REQ-series-011` M7, N7).
- **MUST NOT**:
  - N1. A redelivered job never moves a run from `awaiting_approval` or a terminal status back to `running`, and appends no event.
  - N2. No run is left `queued` or `running` after its BullMQ job ended failed (thrown or stalled), and no approving run is left `awaiting_approval` after its resume job ended failed.
  - N3. `failAbandonedRun` never changes a run that already ended or paused, a series the owner moved to another run, or a deleted series. A run paused while the series is `proposed` (no Approve committed) is "paused" here.
  - N4. A retry of `series.plan.materialize` never pauses. It appends no `awaiting_approval` event and never stores `proposed`. At no committed point is the series `drafting` on a run that is `awaiting_approval`, unless an Approve of that same run committed and its resume job has not claimed it yet (design → Definitions → Agreement).
  - N5. A live job is never failed as stalled: no accepted worker config lets the lock expire between two renewals (`lockRenewTime ≥ lockDuration` and a `WORKER_LOCK_DURATION_MS` below `10000` are rejected at startup).
  - N6. `failAbandonedRun` never stores or emits a `failedError` that says the worker stopped unless BullMQ's reason was the stall reason.
  - N7. A job never completes while it leaves its series `drafting` on a run that no job will process (a `queued` run after its claim failed, or an approving run after its resume claim failed).
  - N8. A run whose Approve committed is never recorded `failed` with `series.plan.draft` or any task before `series.plan.materialize`, on the series or on its `failed` event.
  - N9. A Retry after the failure of an approved run never appends `awaiting_approval`, never stores `proposed`, and never leaves the series `drafting` on an `awaiting_approval` run, also when the plan thread holds no resume value from the failed attempt or when a checkpointer read throws (`REQ-series-011` N7).

#### Scenario REQ-series-021.S1: A job redelivered after its run paused or ended is a no-op (Postgres)

Proves: M1, M2, M3, N1
Layers: it

- **Given** `run_1` of `ser_1` paused at the gate (`ser_1` `proposed`, last event `awaiting_approval`)
- **When** its start job is processed again the way the worker does (pickup + handler); and, in further cases, a retry job of a paused run, the start job of a `completed` run and the resume job of a `failed` run are processed
- **Then** each job resolves without error, the run's status and events are unchanged (no `running`, no `step`), and `ser_1` is unchanged (still `proposed` with the same plan and review run), so Approve still works

#### Scenario REQ-series-021.S2: A second delivery while the first is running appends nothing (Postgres)

Proves: M1, M2
Layers: it

- **Given** the start job of `run_1` claimed the run (`running`) and is held before its draft save
- **When** the same start job is delivered a second time and processed; and, in a second case, a resume job is delivered again while its first delivery is held after `resumed`
- **Then** the second delivery resolves without error and appends no event, and after the first delivery goes on `run_1` has exactly one `running` (or `resumed`) event from this attempt and each task's `step` once

#### Scenario REQ-series-021.S3: A stalled job's run is failed and Retry becomes possible (Postgres)

Proves: M4, M5, M6, N2
Layers: it

- **Given** the worker died while running `run_1` of `ser_1`: case A `drafting`, last events `running`, `step(series.plan.draft)`, `step(series.plan.review)`; case B picked up but not yet claimed (`queued`); case C approving, last events `resumed` after the pause
- **When** BullMQ fails the stalled job and the worker calls `failAbandonedRun` with the error `job stalled more than allowable limit`
- **Then** `run_1` is `failed` with a terminal `failed` event naming `failedTask` (A: `series.plan.review`, B: `series.plan.draft`, C: `series.plan.materialize`), `ser_1` is `failed` with that task and `failedError` `"The worker stopped while running <task>"`, and the series counts as a task failure (Retry allowed)
- **And** the worker options have `maxStalledCount: 0`

#### Scenario REQ-series-021.S4: Closing an abandoned run never overrides the owner or a finished run (Postgres)

Proves: N3
Layers: it

- **Given** `run_1` of `ser_1` that was cancelled by a rework (`ser_1` drafting on `run_2`), `completed`, paused at `awaiting_approval`, or whose series was deleted
- **When** `failAbandonedRun` is called for `run_1`
- **Then** it returns `null`, `run_1`'s status and events are unchanged, and `ser_1` (when it exists) is unchanged

#### Scenario REQ-series-021.S5: A Retry after a failed resume materializes with the owner's Approve and never asks again (Postgres)

Proves: M7, M8, N2, N4
Layers: it

- **Given** `ser_1` was proposed on `run_1` and the owner's Approve committed (approving), and then:
  - case A: the resume job claimed `run_1` (`resumed`, run `running`) and its worker died before the graph checkpointed past `approval_gate`, and BullMQ failed the job as stalled;
  - case B: the resume job ran past `approval_gate`, and its materialize write threw `"connection reset"` once (a task failure on `series.plan.materialize`);
  - case C: BullMQ failed the resume job before its claim (`run_1` still `awaiting_approval`).
- **When**, in cases A and C, the worker calls `failAbandonedRun` for the resume job. Then in every case the owner's Retry commits `run_2`, and the retry job of `run_2` is processed, held before every write or locking statement it sends, with the committed state read at each hold.
- **Then** `ser_1` was `failed` with `failedTask: "series.plan.materialize"` before the Retry, and the Retry was accepted
- **And** the retry job resolves without error. `run_2`'s events start with `queued`, `running`, include `step(series.plan.materialize)` and end with `completed`. None is `awaiting_approval`, and no `series.plan.draft`, `measure`, `review` or `revise` step ran on `run_2`. `ser_1` is `approved` with 3 `planned` episodes, and `run_2` is `completed`
- **And** at every read the series and its run agree under the tightened Agreement: `ser_1` is never `drafting` while `run_2` is `awaiting_approval`, and never `proposed`

#### Scenario REQ-series-021.S6: The worker's lock configuration is validated at startup

Proves: M9, N5
Layers: ut

- **Given** the worker config loader and `seriesPlanWorkerOptions`
- **When** `loadWorkerConfig` is called with `WORKER_LOCK_DURATION_MS` = `5000`, `9999`, `10000`, `30000` and the default (unset)
- **Then** `5000` and `9999` throw an error whose message names `WORKER_LOCK_DURATION_MS`. `10000`, `30000` and the default are accepted
- **And** for every accepted config the options have `maxStalledCount: 0`, `lockDuration` equal to the configured value, and `lockRenewTime > 0` with `2 × lockRenewTime ≤ lockDuration`

#### Scenario REQ-series-021.S7: Closing an abandoned run says what BullMQ reported (Postgres)

Proves: M10, N6
Layers: it

- **Given** `ser_1` is `drafting` on `run_1`. Its start job claimed the run, ran `series.plan.draft` and is held before its draft save (the job is alive)
- **When** BullMQ reports the job failed with the reason `"Missing lock for job run_1-series-plan-start. moveToFinished"` (its lock was lost, not stalled), the worker calls `failAbandonedRun` with that reason, and then the held job goes on
- **Then** `run_1` is `failed` and `ser_1` is `failed` with `failedTask: "series.plan.draft"` and `failedError: "The job failed while running series.plan.draft: Missing lock for job run_1-series-plan-start. moveToFinished"`, which does not say the worker stopped
- **And** the live job resolves without error and writes nothing more: `failed` is still `run_1`'s last event and `ser_1` is unchanged
- **And** in a second case, the reason `job stalled more than allowable limit` stores `"The worker stopped while running series.plan.draft"`

#### Scenario REQ-series-021.S8: A failed claim never leaves the series drafting on a run no job serves (Postgres)

Proves: M11, N2, N7
Layers: it

- **Given** three runs whose job claim will throw `"connection terminated unexpectedly"` on the claim's event insert: case A, the start job of `run_1` (`queued`); case B, the retry job of `run_2` (`queued`, after a task failure of `run_1`); case C, the resume job of an approving `run_1` (`awaiting_approval`, Approve committed)
- **When** the job is processed the way the worker does. If the job rejects, the worker's `failed` handler calls `failAbandonedRun` with the rejection's message
- **Then** at the end the run is `failed` with `failed` as its last event. The series is `failed` with the job kind's first task (A: `series.plan.draft`, B: the retried task, C: `series.plan.materialize`), and no run of the series is live
- **And** the job never resolved while the series was `drafting` on a run that was still `queued` or `awaiting_approval`

#### Scenario REQ-series-021.S9: Every failure of an approved run's resume job records materialize, and Retry resumes with the Approve (Postgres)

Proves: M12, M13, N8, N9
Layers: it

- **Given** `ser_1` was proposed on `run_1` and the owner's Approve committed. The resume job of `run_1` runs on a copy of the plan thread, so the resume value it writes is not kept (the retry job later sees the thread at `approval_gate`'s interrupt with no pending resume value), and:
  - case A: the store's `markProposed` throws `"connection reset"` once while `approval_gate` re-runs on resume;
  - case B: the plan thread's checkpoint read throws `"connection reset"` once after the claim;
  - case C: no job error; `SeriesPlanStore.markFailed` is called for `run_1` after its `resumed` claim with `failedTask: "series.plan.draft"` (a handler fallback).
- **When** the resume job is processed the way the worker does (cases A and B), or `markFailed` is called (case C). Then the owner's Retry commits `run_2`, and the retry job of `run_2`, carrying the series' stored `failedTask`, is processed, held before every write or locking statement it sends, with the committed state read at each hold.
- **Then** in every case the resume job resolved without error, `run_1` is `failed`, its last event is `failed` with `failedTask: "series.plan.materialize"`, and `ser_1` is `failed` with `failedTask: "series.plan.materialize"`. Neither says `series.plan.draft`
- **And** the retry job resolves without error. `run_2`'s events are `queued`, `running`, `step(series.plan.materialize)`, `completed`, with no `awaiting_approval`. `ser_1` is `approved` with 3 `planned` episodes on `run_2`, and no run is live
- **And** at every read the series and its run agree under the tightened Agreement: `ser_1` is never `drafting` while `run_2` is `awaiting_approval`, and never `proposed`
