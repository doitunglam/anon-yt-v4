# Capability: Playbook Job Execution & Live Progress

## Requirements

### REQ-playbook-010: Live resumable SSE progress stream surviving retries and PII-safe OTel spans

- **v3 sources**: `[RULE-steps-shown]`, `docs/architecture-design.md` (Job event protocol, PII rules)
- **Description**: Playbook move-build jobs persist every `AgentEvent` (`queued`, `running`, `step`, `awaiting_approval`, `resumed`, `completed`, `failed`, `cancelled`) to `run_events` and publish to Redis pub/sub (`run:{runId}:events`). Clients subscribe via `playbook.moveEvents({ versionId, afterSeq? })` (oRPC `eventIterator(AgentEventSchema)`), resuming from `afterSeq` without duplicates or gaps. When a failed run is retried on the same `runId` (`version.buildStatus === "building"`), SSE replay does NOT terminate on a historical `failed` event and continues streaming live retry events until a new terminal or `awaiting_approval` event arrives. OTel spans carry only IDs, task names, and round numbers — never raw prompts, owner notes, or move text.

#### Scenario: SSE stream resumes from afterSeq and survives a retry on the same runId

- **Given** move version `v1` failed at `seq: 3` (`type: "failed"`, `failedTask: "playbook.move.review"`) on `run_1`
- **And** the owner retries the failed task so `v1.buildStatus` is `"building"` on `run_1`
- **When** a client connects to `playbook.moveEvents({ versionId: v1.id, afterSeq: 1 })`
- **Then** the client receives historical events `seq: 2` and `seq: 3` without the stream closing prematurely
- **And** the client continues receiving live retry events (`seq: 4`, ..., `awaiting_approval`) as the worker completes the retried task

#### Scenario: Worker OTel spans omit raw prompts, notes, and move text

- **Given** a `playbook-move` job runs with owner notes `"Highlight the Q4 margin drop"` and a drafted move spec
- **When** worker OTel spans are recorded
- **Then** span attributes include `aio.run_id`, `aio.move_id`, `aio.move_version_id`, `aio.task_name`, and `aio.round`
- **And** no span attribute contains raw owner notes, scene-need intent, or move sample text

---

### REQ-playbook-011: Failure names the exact failed task and Retry re-runs only that task from checkpoint

- **v3 sources**: `[RULE-steps-shown]`
- **Description**: Every graph node emits step events carrying its canonical task name (`playbook.move.draft`, `playbook.move.measure`, `playbook.move.review`, `playbook.move.revise`, `playbook.move.finalize`). When a node throws a runtime error, the worker emits `failed` with `failedTask` set to that task name and persists `buildStatus: "failed"`, `failedTask`, and `failedError`. Calling `playbook.retryMoveBuild({ versionId })` transitions `buildStatus` to `"building"` at enqueue time (clearing `failedTask`/`failedError` and incrementing `retryCount`) and enqueues `playbook-move:retry` on the same `runId` (`thread_id`) so LangGraph resumes from the checkpoint immediately before `failedTask` without re-executing earlier succeeded nodes. Calling `retryMoveBuild` when `buildStatus !== "failed"` or when the failure was a checklist-exhausted stop (`failedTask === "playbook.move.review"` with `reviewRun.passed === false` and exhausted rounds) fails with `CONFLICT`.

#### Scenario: Transient node failure records failedTask and Retry skips already-succeeded nodes

- **Given** a `playbook-move` job where `playbook.move.draft` and `playbook.move.measure` succeed, and `playbook.move.review` throws a transient error on its first attempt
- **When** the job fails
- **Then** `v1.buildStatus` is `"failed"`, `v1.failedTask` is `"playbook.move.review"`, and `v1.failedError` is non-empty
- **When** the owner calls `playbook.retryMoveBuild({ versionId: v1.id })` and the worker processes `playbook-move:retry`
- **Then** `playbook.move.draft` is NOT executed again
- **And** `playbook.move.review` runs from the Postgres checkpoint, succeeds, and pauses at `awaiting_approval` (`buildStatus: "ready"`)

#### Scenario: Checklist-exhausted failure refuses blind retry

- **Given** move version `v1` has `buildStatus: "failed"`, `failedTask: "playbook.move.review"`, and `reviewRun.passed: false` after exhausting `maxRounds`
- **When** the owner calls `playbook.retryMoveBuild({ versionId: v1.id })`
- **Then** the API responds with `CONFLICT`

---

### REQ-playbook-012: Durable pause and resume across worker restarts and deterministic job deduplication

- **v3 sources**: `docs/architecture-design.md` (Domain agent durable checkpointer), Series review lessons
- **Description**: The `playbook-move` LangGraph compiles with `PostgresSaver` (`langgraph` schema) using `thread_id: runId`. A move version paused at `approval_gate` (`awaiting_approval`) survives a full worker shutdown and restart, and resumes cleanly to `status: "approved"` when `playbook.approveVersion` is called after restart. All BullMQ enqueue operations (`playbook-move:start`, `playbook-move:resume`, `playbook-move:retry`) pass deterministic `jobId`s (`${runId}-playbook-move-start`, `${runId}-playbook-move-resume`, `${runId}-playbook-move-retry-${retryCount}`) so duplicate submissions never produce duplicate jobs.

#### Scenario: Paused move version resumes and locks as approved after worker restart

- **Given** a `playbook-move` job paused at `awaiting_approval` with its checkpoint persisted in Postgres (`langgraph` schema)
- **And** the worker shuts down and a fresh worker instance starts
- **When** the owner calls `playbook.approveVersion({ versionId: v1.id })`
- **Then** the new worker resumes `thread_id: runId` from Postgres, runs `playbook.move.finalize`, and sets `v1.status` to `"approved"`

#### Scenario: BullMQ enqueues use deterministic jobIds for start, resume, and retry

- **Given** `BullMqJobQueue` enqueues `playbook-move:start`, `playbook-move:resume`, and `playbook-move:retry` for `run_1`
- **When** the same enqueue call is invoked twice for the same run/attempt
- **Then** BullMQ receives identical deterministic `jobId`s (`"run_1-playbook-move-start"`, `"run_1-playbook-move-resume"`, `"run_1-playbook-move-retry-1"`)
