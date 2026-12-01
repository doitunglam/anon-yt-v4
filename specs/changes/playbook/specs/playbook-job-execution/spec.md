# Capability: Playbook Job Execution & Live Progress

Terms in _italics_ are defined in `design.md → Definitions`.

## Requirements

### REQ-playbook-010: Live resumable SSE progress stream surviving retries and PII-safe OTel spans

- **v3 sources**: `[RULE-steps-shown]`, `docs/architecture-design.md` (Job event protocol, PII rules)
- **Description**: Playbook move-build jobs persist every `AgentEvent` to `run_events` and publish to Redis pub/sub (`run:{runId}:events`). `playbook.moveEvents({ versionId, afterSeq? })` streams the version's active run without duplicates or gaps and survives retries/resumes. OTel spans carry only IDs, task names, round numbers, and graph version — never raw prompts, owner notes, or move text.
- **MUST**:
  - M1. Every `AgentEvent` is persisted to `run_events` and published to Redis `run:{runId}:events`.
  - M2. `playbook.moveEvents({ versionId, afterSeq? })` replays events with `seq > afterSeq` without duplicates or gaps, does not close prematurely on a historical `failed` or `awaiting_approval` event while `version.buildStatus === "building"`, and streams live events until a new terminal or `awaiting_approval` event arrives.
  - M3. Worker OTel spans include `aio.run_id`, `aio.move_id`, `aio.move_version_id`, `aio.task_name`, `aio.round`, and `aio.graph_version`.
- **MUST NOT**:
  - N1. `playbook.moveEvents` never closes prematurely on a historical `failed` or `awaiting_approval` event while `version.buildStatus === "building"`, and never yields duplicate `seq` values.
  - N2. Worker OTel spans never contain raw owner notes, scene-need intent, or move draft/sample text.

#### Scenario REQ-playbook-010.S1: SSE stream resumes from afterSeq and survives a retry or resume while building

Proves: M1, M2, N1
Layers: ut, api-e2e, web-e2e

- **Given** move version `v1` had a historical `failed` event at `seq: 3` on `run_1` and is now `buildStatus: "building"`
- **When** a client connects to `playbook.moveEvents({ versionId: v1.id, afterSeq: 1 })`
- **Then** the client receives `seq: 2` and `seq: 3` without the stream closing prematurely, receives live retry events (`seq: 4`, ..., `awaiting_approval`) without duplicates, and closes on the new `awaiting_approval` event

#### Scenario REQ-playbook-010.S2: Worker OTel spans omit raw prompts, notes, and move text

Proves: M3, N2
Layers: ut

- **Given** a `playbook-move` job runs with owner notes `"Highlight the Q4 margin drop for SecretCorp"` and a drafted move spec
- **When** worker OTel spans are recorded
- **Then** span attributes include `aio.run_id`, `aio.move_id`, `aio.move_version_id`, `aio.task_name`, and `aio.round`
- **And** no span attribute contains raw owner notes, company names, scene-need intent, or move sample text

---

### REQ-playbook-011: Failure names the exact failed task and Retry re-runs only that task from checkpoint

- **v3 sources**: `[RULE-steps-shown]`
- **Description**: Every graph node emits step events carrying its canonical task name (`playbook.move.draft`, `playbook.move.measure`, `playbook.move.review`, `playbook.move.revise`, `playbook.move.finalize`). Runtime node errors record `failedTask` and `failedError`. `playbook.retryMoveBuild` transitions `buildStatus` to `"building"`, increments `retryCount`, and enqueues `playbook-move:retry` so LangGraph resumes from the Postgres checkpoint without re-executing earlier succeeded nodes. Checklist-exhausted failures cannot be blindly retried.
- **MUST**:
  - M1. A runtime node error persists `buildStatus: "failed"`, `failedTask` = canonical task name, `failedError`, and emits `failed` with `failedTask`.
  - M2. `playbook.retryMoveBuild({ versionId })` transitions `buildStatus` to `"building"`, clears `failedTask`/`failedError`, increments `retryCount`, and enqueues `playbook-move:retry` so the worker resumes the LangGraph thread from the checkpoint immediately before `failedTask`.
  - M3. `playbook.retryMoveBuild` refuses non-proposed versions, non-failed versions, and _checklist-exhausted failures_ with `CONFLICT`.
- **MUST NOT**:
  - N1. Retrying a transient node failure never re-executes earlier succeeded nodes (such as `playbook.move.draft`).
  - N2. A checklist-exhausted failure or non-failed version is never retried.

#### Scenario REQ-playbook-011.S1: Transient node failure records failedTask and Retry skips already-succeeded nodes

Proves: M1, M2, N1
Layers: ut

- **Given** a `playbook-move` job where `playbook.move.draft` and `playbook.move.measure` succeed and `playbook.move.review` throws `"Model timeout"` on its first attempt
- **When** the job fails and the worker then processes `playbook-move:retry`
- **Then** the failure records `failedTask: "playbook.move.review"`
- **And** on retry `playbook.move.draft` is NOT executed again (`draftCalls === 1`), `playbook.move.review` succeeds from checkpoint, and the run pauses at `awaiting_approval`

#### Scenario REQ-playbook-011.S2: retryMoveBuild transitions to building, increments retryCount, enqueues retry, and blocks checklist-exhausted retries

Proves: M2, M3, N2
Layers: ut, it, api-e2e

- **Given** a `proposed` version `v1` in `buildStatus: "failed"` from a transient `playbook.move.review` error, and a second version `v2` in `buildStatus: "failed"` from a checklist-exhausted stop (`reviewRun.passed: false`, `rounds.length > 0`)
- **When** the owner calls `playbook.retryMoveBuild` on `v1` and on `v2`
- **Then** `v1` transitions to `buildStatus: "building"`, `retryCount` increments, and `playbook-move:retry` is enqueued
- **And** `v2` responds with `CONFLICT` and enqueues no job

#### Scenario REQ-playbook-011.S3: Domain retry guard permits transient failures and blocks checklist-exhausted and non-failed versions

Proves: M3, N2
Layers: ut

- **Given** `assertCanRetryMoveBuild` evaluated against transient-failed, checklist-exhausted, ready, building, approved, and rejected versions
- **When** the guard runs
- **Then** only a `proposed` transient-failed version with an `activeRunId` and `failedTask` is allowed; all others throw `PlaybookConflictError`

---

### REQ-playbook-012: Durable pause and resume across worker restarts and deterministic job deduplication

- **v3 sources**: `docs/architecture-design.md` (Domain agent durable checkpointer), `[REQ-no-lost-work]`
- **Description**: `playbook-move` compiles with `PostgresSaver` (`langgraph` schema) so paused versions survive full worker shutdown and restart. All BullMQ enqueues use deterministic `jobId`s, and redelivered jobs on paused/terminal runs are no-ops.
- **MUST**:
  - M1. `playbook-move` persists checkpoints in Postgres via `PostgresSaver` (`langgraph` schema); after closing the first worker/pool and opening a fresh `PostgresSaver` instance on a new pool, `playbook-move:resume` resumes `thread_id` and locks `status: "approved"`.
  - M2. BullMQ enqueues pass deterministic `jobId`s: `${runId}-playbook-move-start`, `${runId}-playbook-move-resume`, and `${runId}-playbook-move-retry-${retryCount}`.
  - M3. `packages/agent-events` validates `playbook-move:start`, `playbook-move:resume`, and `playbook-move:retry` job payloads.
  - M4. A redelivered `playbook-move:resume` (or `start`) job for an already-`completed` run does nothing and leaves the version and run untouched.
- **MUST NOT**:
  - N1. Restarting the worker never loses a paused version's checkpoint (tests must prove durability against `PostgresSaver`, not `MemorySaver`).
  - N2. Duplicate enqueue calls never produce a different `jobId`.
  - N3. A redelivered job never appends an event after `completed` or overwrites an `approved` version.

#### Scenario REQ-playbook-012.S1: Paused move version resumes and locks as approved after worker restart against PostgresSaver (Postgres)

Proves: M1, N1
Layers: it

- **Given** a `playbook-move:start` job executed against a real `PostgresSaver` (`langgraph` schema) that pauses at `awaiting_approval`
- **And** the first `PostgresSaver` and DB pool are closed and replaced by a brand-new `PostgresSaver` instance on a fresh pool
- **When** the new worker executes `playbook-move:resume` with `approved: true` for that version
- **Then** the checkpoint is loaded from Postgres, `playbook.move.finalize` runs, `v1.status` becomes `"approved"`, `v1.buildStatus` becomes `"ready"`, and `completed` is emitted

#### Scenario REQ-playbook-012.S2: BullMQ enqueues use deterministic jobIds for start, resume, and retry

Proves: M2, N2
Layers: ut

- **Given** `BullMqJobQueue` enqueues `playbook-move:start`, `playbook-move:resume`, and `playbook-move:retry` for `run_1`
- **When** each enqueue is called
- **Then** BullMQ receives deterministic `jobId`s `"run_1-playbook-move-start"`, `"run_1-playbook-move-resume"`, and `"run_1-playbook-move-retry-1"`

#### Scenario REQ-playbook-012.S3: Agent-events schemas validate playbook-move job payloads

Proves: M3
Layers: ut

- **Given** `playbook-move:start`, `playbook-move:resume`, and `playbook-move:retry` payloads
- **When** parsed with `@aio/agent-events` schemas
- **Then** valid payloads parse and invalid payloads are rejected

#### Scenario REQ-playbook-012.S4: Redelivered resume job on an already-completed run is a no-op (Postgres)

Proves: M4, N3
Layers: it

- **Given** `v1` is `approved` with its `activeRunId` in `status: "completed"` (last event `completed`)
- **When** `playbook-move:resume` is delivered a second time for that run
- **Then** the job resolves without error, `v1` stays `approved`, and `run_events` has no event after `completed`
