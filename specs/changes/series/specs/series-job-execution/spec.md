# Capability: Series Job Execution & Live Progress

## Requirements

### REQ-series-010: Live SSE progress stream for series plan jobs (resumable by seq)

- **v3 sources**: `[RULE-steps-shown]`, `docs/architecture-design.md` (Job event protocol, PII rules)
- **Description**: Series plan jobs persist every `AgentEvent` (`queued`, `running`, `step`, `awaiting_approval`, `resumed`, `completed`, `failed`, `cancelled`) to `run_events` and publish to Redis pub/sub (`run:{runId}:events`). Clients subscribe via `series.planEvents({ seriesId, afterSeq? })` (an oRPC `eventIterator(AgentEventSchema)`). Reconnecting with `afterSeq` replays only missed events from Postgres without duplicates or gaps. OTel spans emitted by the API and worker carry only IDs, task names, round numbers, and lengths/hashes — never raw prompts, owner notes, or plan text.

#### Scenario: Stream live progress events and resume after disconnect

- **Given** a running `series-plan` job for series `ser_1` that has emitted events `seq: 1..3`
- **When** a client connects to `series.planEvents({ seriesId: "ser_1", afterSeq: 2 })`
- **Then** the client receives `seq: 3` from Postgres replay followed immediately by live events (`seq: 4`, ...) as subsequent graph nodes (`series.plan.review`, `series.plan.revise`, `awaiting_approval`) execute
- **And** no event with `seq <= 2` is re-sent

#### Scenario: OTel spans omit raw prompts and plan content

- **Given** a `series-plan` job runs for series `ser_1` with a prompt and owner notes
- **When** worker spans are recorded
- **Then** span attributes include `aio.run_id`, `aio.series_id`, `aio.task_name`, and `aio.round`
- **And** no span attribute contains raw prompt text, owner notes, or drafted premise/episode text

---

### REQ-series-011: Failure names the exact failed task and Retry re-runs only that task

- **v3 sources**: `[RULE-steps-shown]`
- **Description**: Every graph node in `series-plan` emits step events with its canonical task name (`series.plan.draft`, `series.plan.measure`, `series.plan.review`, `series.plan.revise`, `series.plan.materialize`). When a node fails, the worker emits a `failed` event with `failedTask` set to that exact task name and persists `planStatus: "failed"`, `failedTask`, and `failedError` on the series. Calling `series.retryPlanTask({ seriesId })` enqueues a `series-plan:retry` job on the same `runId` (`thread_id`) so LangGraph resumes from the last completed checkpoint and re-runs only `failedTask` and downstream nodes without re-executing earlier succeeded tasks.

#### Scenario: Task failure records failedTask and Retry re-runs only the failed task

- **Given** a `series-plan` job where `series.plan.draft` and `series.plan.measure` succeed, and `series.plan.review` throws a transient error on its first attempt
- **When** the job fails
- **Then** `series.get({ seriesId: "ser_1" })` reports `planStatus: "failed"`, `failedTask: "series.plan.review"`, and a non-empty `failedError`
- **And** the emitted `failed` event carries `failedTask: "series.plan.review"`
- **When** the owner calls `series.retryPlanTask({ seriesId: "ser_1" })` and the worker processes `series-plan:retry`
- **Then** `series.plan.draft` is NOT executed again
- **And** `series.plan.review` runs from the checkpoint, succeeds, and advances the series to `proposed` (or `approved` if agent-approved)

#### Scenario: Retry is refused when the series is not in failed state

- **Given** a series `ser_1` with `planStatus: "proposed"`
- **When** the owner calls `series.retryPlanTask({ seriesId: "ser_1" })`
- **Then** the API responds with `CONFLICT`

---

### REQ-series-012: Durable pause and resume across worker restarts

- **v3 sources**: `docs/architecture-design.md` (Domain agent durable checkpointer)
- **Description**: The `series-plan` LangGraph compiles with `PostgresSaver` (`langgraph` schema) using `thread_id: runId`. A series plan paused at `approval_gate` (`awaiting_approval`) survives a full worker shutdown and restart, and resumes cleanly to materialize episodes when `series.approvePlan` is called after restart.

#### Scenario: Paused series plan resumes and materializes episodes after worker restart

- **Given** a `series-plan` job paused at `awaiting_approval` with its checkpoint stored in Postgres (`langgraph` schema)
- **And** the worker instance shuts down and a new worker instance starts
- **When** the owner calls `series.approvePlan({ seriesId: "ser_1" })`
- **Then** the new worker resumes `thread_id: runId` from Postgres, runs `series.plan.materialize`, marks `ser_1.planStatus` as `"approved"`, and creates the ordered `planned` episodes
