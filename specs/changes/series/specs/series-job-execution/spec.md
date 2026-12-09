# Capability: Series Job Execution & Live Progress

Terms in _italics_ are defined in `design.md → Definitions`.

## Requirements

### REQ-series-010: Live SSE progress stream for the series' active run (resumable by seq)

- **v3 sources**: `[RULE-steps-shown]`, `[REQ-easy-ui]`, `docs/architecture-design.md` (Job event protocol, PII rules)
- **Description**: Plan jobs persist every `AgentEvent` to `run_events` and publish it on `run:{runId}:events`. `series.planEvents({ seriesId, afterSeq? })` streams the events of the series' _active run_ as it is when the stream opens: the stored events after `afterSeq`, then live ones, until that run's _terminal event_. Spans carry only ids, task names, rounds and sizes.
- **MUST**:
  - M1. The stream yields the stored events of the active run with `seq > afterSeq` in seq order, then live events in seq order.
  - M2. The stream follows the run that is active when it opens and ends right after that run's terminal event (`completed`, `failed`, `cancelled`); `awaiting_approval` does not end it.
  - M3. Worker spans carry `aio.run_id`, `aio.series_id`, `aio.task_name` and `aio.round`.
  - M4. The `series-plan:start`, `series-plan:resume` and `series-plan:retry` payloads are validated by their schemas, and resume/retry carry the _plan thread_ (`threadId`).
- **MUST NOT**:
  - N1. No event with `seq <= afterSeq` is sent, and no event is sent twice.
  - N2. No span attribute holds the title, topic, owner notes, channel brief or any drafted plan text.
  - N3. A stream never ends on the terminal event of another run (an older run of the series).

#### Scenario REQ-series-010.S6: Both run streams deliver out-of-order publications in stored order

Proves: M1, M2, N1
Layers: it

- **Given** a live Series or Jobs stream has yielded sequence 1 and sequences 2 and 3 are committed
- **When** the terminal event at sequence 3 is published before sequence 2
- **Then** the stream yields sequence 2 and then 3 exactly once and ends; reconnecting after sequence 1 gives the same ordered suffix

#### Scenario REQ-series-010.S1: Stream live progress and resume after disconnect

Proves: M1, N1
Layers: ut, api-e2e

- **Given** a drafting run of `ser_1` that stored events `seq: 1..3`
- **When** a client opens `series.planEvents({ seriesId: "ser_1", afterSeq: 2 })` and the run then emits `seq: 4`
- **Then** the client receives `3` from replay and then `4` live
- **And** no event with `seq <= 2` is sent

#### Scenario REQ-series-010.S2: Spans omit raw prompts and plan content

Proves: M3, N2
Layers: ut

- **Given** a plan job for `ser_1` with a title, topic, notes and channel brief made of unique marker words
- **When** the job runs to `awaiting_approval` and its spans are recorded
- **Then** the task spans carry `aio.run_id`, `aio.series_id`, `aio.task_name` and `aio.round`
- **And** no attribute of any span contains a marker word or drafted plan text

#### Scenario REQ-series-010.S3: After Retry the stream delivers the new run's progress

Proves: M2, N3
Layers: ut, api-e2e

- **Given** run `run_1` of `ser_1` ended `failed` at seq 3 and the owner retried (new run `run_2`)
- **When** a client opens `series.planEvents({ seriesId: "ser_1" })` and `run_2` emits `running`, `step`, `awaiting_approval`
- **Then** the client receives `run_2`'s `queued`, `running`, `step` and `awaiting_approval`, and the stream is still open
- **And** it receives none of `run_1`'s events

#### Scenario REQ-series-010.S4: A stream of a superseded run ends with its cancelled event

Proves: M2
Layers: ut, api-e2e

- **Given** a client streams `ser_1`'s drafting run `run_1`
- **When** the owner reworks `ser_1`
- **Then** the client receives `cancelled` for `run_1` and the stream ends

#### Scenario REQ-series-010.S5: Job payloads are validated and carry the plan thread

Proves: M4
Layers: ut

- **Given** the agent-events package
- **When** start, resume and retry payloads are parsed
- **Then** well-formed payloads pass, malformed ones fail, and a resume or retry payload keeps its `threadId`

---

### REQ-series-011: Failure names the exact failed task; Retry starts a new run that re-runs only that task

- **v3 sources**: `[RULE-steps-shown]`, `[REQ-no-dead-items]`, `[REQ-no-lost-work]`
- **Description**: Every node emits `step` with its canonical task name. A node failure ends the run `failed` with `failedTask`. Retry starts a **new run** on the same _plan thread_: LangGraph resumes from the last checkpoint and re-runs only the failed task and what follows. A run never gets events after its terminal event.
- **MUST**:
  - M1. A node failure emits `failed` with `failedTask` set to that node's task name and stores `planStatus: "failed"`, `failedTask` and a non-empty `failedError`.
  - M2. `retryPlanTask` on a series that is `failed` by a task failure creates, in one transaction, a new run (row + `queued` event), stores `planStatus: "drafting"`, the new `activeRunId`, `failedTask: null`, `failedError: null`, keeps the _plan thread_, and after commit enqueues `series-plan:retry` with the new `runId`, `threadId` and `failedTask`; it answers `{ runId: <new run>, failedTask }`.
  - M3. The retry job resumes the plan thread from its checkpoint and re-runs only `failedTask` and the nodes after it.
  - M4. The retry decision is taken from the _locked_ row.
  - M5. Every action that creates a run (start, rework, retry) stores that run's _start input_ with the run in Postgres, in the same transaction that creates the run (a retry inherits the failed run's start input). The repository method that creates the run writes it: `beginPlanRun` builds it from the locked row, the channel read `FOR SHARE` and the field values, and `beginRetry` copies the failed run's. It goes into the `startInput` of the run's seq-1 `queued` event, in the same transaction, on both backends (`REQ-series-019`). The service makes no other write for it, and the port has no extra or optional method for it. Every retry job the API enqueues carries it as `startInput`; the payload schema has `startInput` as an optional field (the start payload's fields without `kind`, `runId`, `traceId`), validates it when present and keeps it. The start job payload is the start input plus `runId` and `traceId`.
  - M6. A retry job resumes the plan thread from its checkpoint when the thread has one; when it has none (the failed run never ran: its enqueue failed, or its worker stopped before the graph's first checkpoint) it runs the graph on that thread from `startInput`, starting at `series.plan.draft`, on the new run.
  - M7. **A read error is a job failure, never a default.** A checkpointer read error (such as `checkpointer.getTuple` throwing) is a job failure, never "no checkpoint". More generally, no error on any read may be turned into a default that changes which path the job takes: the error propagates to the job's failure path, so the retry records `failed` on the retried task (`series.plan.materialize` for an approved run).
- **MUST NOT**:
  - N1. A task that succeeded before the failure is not executed again.
  - N2. Retry on a series that is not failed by a task failure answers `CONFLICT` and creates no run and no job.
  - N3. No event is appended to a run after its terminal event; the failed run stays `failed`.
  - N4. Two retries (sequential or racing) never create two runs or two retry jobs.
  - N5. A retry job never invokes a plan thread that has no checkpoint without input (no `EmptyInputError`): a Retry the page offers always runs.
  - N6. When the start-input write fails, the action creates no run and no event, leaves the series exactly as it was (never `drafting`), enqueues nothing and answers an error. A later action on that series is decided as if the failed one never happened.
  - N7. A checkpointer read error on a retry job never falls back to `startInput`, never restarts from `series.plan.draft`, never emits `awaiting_approval`, and never leaves the series `drafting` on an `awaiting_approval` run.

#### Scenario REQ-series-011.S1: Task failure records failedTask and Retry re-runs only the failed task

Proves: M1, M3, N1
Layers: ut

- **Given** a plan job where `series.plan.draft` and `series.plan.measure` succeed and `series.plan.review` throws on its first attempt
- **When** the job fails, and then the retry job runs on the same plan thread
- **Then** `ser_1` is `failed` with `failedTask: "series.plan.review"` and a non-empty `failedError`, and the `failed` event names that task
- **And** on retry `series.plan.draft` is not executed again and `series.plan.review` runs and the plan becomes `proposed`

#### Scenario REQ-series-011.S2: Retry is refused when the series is not failed

Proves: N2
Layers: ut, api-e2e

- **Given** series in `none`, `drafting`, `proposed` and `approved`
- **When** the owner calls `series.retryPlanTask` on each
- **Then** each answers `CONFLICT` and no run or job is created

#### Scenario REQ-series-011.S3: Retry starts a new run on the same plan thread

Proves: M2, N3
Layers: ut, api-e2e

- **Given** `ser_1` failed on `run_1` (plan thread `run_1`) with `failedTask: "series.plan.review"` after a task error
- **When** the owner calls `retryPlanTask`
- **Then** it answers a new run id `run_2` with `failedTask: "series.plan.review"`, `run_2` exists with a `queued` event, and `ser_1` is `drafting` on `run_2`
- **And** the retry job carries `runId: "run_2"` and `threadId: "run_1"`, and `run_1` is still `failed` with `failed` as its last event

#### Scenario REQ-series-011.S4: Two racing retries create one run (Postgres)

Proves: M4, N4
Layers: it

- **Given** `ser_1` failed by a task failure
- **When** retry A is _held at its lock_ while retry B commits
- **Then** B succeeds and A answers `CONFLICT`
- **And** exactly one new run and one retry job exist

#### Scenario REQ-series-011.S5: Retry after a failed enqueue carries the start input of the failed attempt (Postgres)

Proves: M5
Layers: it

- **Given** the queue refuses every job with `"Redis down"`, and the owner starts `ser_a` (`none`) and reworks `ser_b` (`approved`) with notes `"Sharper angle"`, so both are `failed` with `failedTask: "series.plan.draft"`
- **When** the queue works again and the owner calls `retryPlanTask` on each
- **Then** each answers a new run, and each retry job carries `startInput` equal to the start payload the failed action built (`ser_a`: `mode: "initial"`, its title, topic and episode count; `ser_b`: `mode: "rework"`, `ownerNotes: "Sharper angle"`, its `previousPlan` and `lockedEpisodes`), without `kind`, `runId` or `traceId`

#### Scenario REQ-series-011.S6: A retry job on an empty plan thread runs from the start input (Postgres)

Proves: M6, N5
Layers: it

- **Given** `ser_1` failed on `run_1` because its start enqueue failed (`run_1` has only `queued` and `failed`, its plan thread has no checkpoint), and the owner's retry committed `run_2` (`drafting` on `run_2`, plan thread `run_1`)
- **When** the worker processes the retry job of `run_2` with `failedTask: "series.plan.draft"` and the stored `startInput`
- **Then** the job resolves without error, `series.plan.draft` ran on `run_2`, `ser_1` is `proposed` with a plan and a passed review run, and `run_2` is `awaiting_approval`

#### Scenario REQ-series-011.S7: The retry payload keeps its start input

Proves: M5
Layers: ut

- **Given** the agent-events package
- **When** a `series-plan:retry` payload with `startInput` (the start payload fields without `kind`, `runId`, `traceId`) is parsed
- **Then** the parsed payload keeps `startInput` unchanged, and a `startInput` without `title` fails validation

#### Scenario REQ-series-011.S8: When the start-input write fails, nothing is created and nothing is drafting (Postgres)

Proves: M5, N6
Layers: it

- **Given** the real service and Drizzle repository on Postgres. `ser_a` is `none`, `ser_b` is `approved`, and `ser_c` is `failed` on `run_1` by a failed enqueue. Each series has a unique marker title. The test database fails the first statement of the action that writes the start input: the first `INSERT` / `UPDATE` whose parameters contain the series' marker title, or whose SQL text names `startInput`. It fails with `"connection terminated unexpectedly"`
- **When** the owner starts `ser_a`, reworks `ser_b` with notes `"Sharper angle"`, and retries `ser_c`
- **Then** each call answers an error, and the failing statement was sent (the start input is written in a statement of the action)
- **And** no run row and no run event was created by the action, nothing was enqueued, and each series row is exactly as it was before the call: `ser_a` `none`, `ser_b` `approved` with its episodes, `ser_c` `failed` on `run_1` with its failure columns. None of them is `drafting`
- **And** with the database working again, `startPlan` on `ser_a` and `retryPlanTask` on `ser_c` are accepted, and each job payload carries the start input

#### Scenario REQ-series-011.S9: A checkpointer read error on a materialize retry fails cleanly on materialize (Postgres)

Proves: M7, N7
Layers: it

- **Given** `ser_1` was proposed on `run_1`, the owner's Approve committed, and `run_1`'s resume failed with `failedTask: "series.plan.materialize"`. The owner's Retry committed `run_2` (`drafting` on `run_2`, same plan thread `run_1`). On `run_2`'s retry job, `checkpointer.getTuple` throws `"transient checkpointer read error"` once on the first call, then succeeds on subsequent calls
- **When** the worker processes the `series-plan:retry` job of `run_2` (carrying `failedTask: "series.plan.materialize"` and `startInput`)
- **Then** the retry job fails cleanly on `series.plan.materialize`: `ser_1` is `failed` with `failedTask: "series.plan.materialize"` and `failedError: "transient checkpointer read error"`, `run_2` is `failed` with `failed` as its last event (`failedTask: "series.plan.materialize"`), and no run of `ser_1` is live
- **And** `run_2` ran no `series.plan.draft` step, emitted no `awaiting_approval` event, and never left `ser_1` `drafting` on an `awaiting_approval` run
- **And** a subsequent Retry (`run_3`) with `checkpointer.getTuple` working again runs `series.plan.materialize` and reaches `approved` with 3 `planned` episodes

---

### REQ-series-012: Durable pause and resume across worker restarts

- **v3 sources**: `docs/architecture-design.md` (Domain agent durable checkpointer), `[REQ-no-lost-work]`
- **Description**: The `series-plan` graph uses `PostgresSaver` with `thread_id` = the _plan thread_. A run paused at `approval_gate` survives a worker restart and resumes on approve.
- **MUST**:
  - M1. A paused run resumes on a fresh worker from its checkpoint, runs `series.plan.materialize`, and the series becomes `approved` with its ordered `planned` episodes.
- **MUST NOT**:
  - N1. A resume job delivered twice for the same run materializes once and appends no event after the run's terminal event.

#### Scenario REQ-series-012.S1: A paused plan resumes and materializes after a worker restart

Proves: M1
Layers: ut

- **Given** a plan run paused at `awaiting_approval` with its checkpoint stored
- **And** the worker shuts down and a new worker instance starts
- **When** the owner approves
- **Then** the new worker resumes the plan thread, runs `series.plan.materialize`, and `ser_1` is `approved` with its ordered `planned` episodes

#### Scenario REQ-series-012.S2: A resume job delivered twice materializes once (Postgres)

Proves: N1
Layers: it

- **Given** `ser_1` was approved and its resume job completed (`completed` is the run's last event)
- **When** the same resume job is delivered again
- **Then** the episodes are unchanged (same ids) and no event is appended to the run
