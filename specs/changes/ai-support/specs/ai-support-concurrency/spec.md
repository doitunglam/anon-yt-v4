# Capability: AI Support Concurrency, Reliability & Required Ports (owner always wins)

Terms in _italics_ are defined in `design.md → Definitions`. The full list of write pairs is in `design.md → Concurrency → Concurrency matrix`.

## Requirements

### REQ-ai-support-011: Assistant worker writes are compare-and-set; owner action always wins

- **v3 sources**: `[REQ-no-lost-work]`, `[REQ-proposed-approved]`, `[REQ-easy-ui]`
- **Description**: Every worker DB write through `AssistantTurnStore` (`markTurnRunning`, `appendMessage`, `recordProposalAction`, `markTurnCompleted`, `markTurnFailed`) is compare-and-set on `assistant_turns.run_id = $runId` and expected status (`queued | running`, and for proposal action writes `assistant_proposals.status = 'open'`). If 0 rows are updated or an event append is refused because the run is terminal, the job is _superseded_: it stops quietly without writing anything more or appending any event after the terminal event, and resolves without error. An owner cancel during an in-flight model/tool call aborts via Redis control channel cleanly. Any owner UI edit racing with YOLO tool execution or Propose Apply wins via the target domain service's row lock and base-version check.
- **MUST**:
  - M1. Every worker write on `AssistantTurnStore` is compare-and-set on `run_id = $runId` and expected status (`queued | running`; proposal writes also require `proposal.status = 'open'`).
  - M2. On 0 rows updated or terminal-run event refusal, the worker treats the job as _superseded_, stops immediately without further writes or events (including in `catch`/abort paths), and resolves its BullMQ job without error.
  - M3. Owner `cancelTurn` during an in-flight model or tool call aborts the job's `AbortSignal` via Redis control channel and leaves `cancelled` as the run's sole terminal event.
  - M4. An owner UI edit committing while an assistant YOLO tool or Propose Apply runs always wins via the domain service's row lock / base-version check.
- **MUST NOT**:
  - N1. A worker write never overwrites an owner's `cancelTurn`, `discardProposal`, or UI edit on any Channel, Series, Playbook, or Episode.
  - N2. No event is ever appended to a run after its terminal event (`completed`, `failed`, `cancelled`).
  - N3. A superseded worker job never marks the turn `failed` and never rejects its BullMQ job.

#### Scenario REQ-ai-support-011.S1: Owner cancelTurn commits while worker markTurnCompleted is held (Postgres)

Proves: M1, M2, N1, N2, N3
Layers: it

- **Given** turn `turn_1` is `running` on `run_1` and the worker's `markTurnCompleted` is _held at its lock_
- **When** the owner's `cancelTurn` commits (`turn_1` `cancelled`, `run_1` `cancelled` with terminal `cancelled` event) and `markTurnCompleted` goes on
- **Then** 0 rows are updated, `turn_1.status` stays `'cancelled'`, `run_1` has `cancelled` as its last event (no `completed` or `failed` event), and the job resolves without error

#### Scenario REQ-ai-support-011.S2: Owner cancelTurn during in-flight model call aborts cleanly (Postgres)

Proves: M2, M3, N2, N3
Layers: it

- **Given** turn `turn_1` is `running` on `run_1` mid-`AssistantModelPort.generate`
- **When** `cancelTurn` commits (`run_1` `cancelled`), Redis cancel control aborts the job's signal, and the model throws `AbortError`
- **Then** the job resolves without error, `turn_1.status` stays `'cancelled'`, and `run_1` ends with the owner's single `cancelled` event

#### Scenario REQ-ai-support-011.S3: Owner discardProposal commits while worker recordProposalAction is held (Postgres)

Proves: M1, M2, N1, N3
Layers: it

- **Given** an `open` proposal `prop_1` on `run_1` and the worker's `recordProposalAction` is _held at its lock_
- **When** the owner's `discardProposal` commits (`prop_1` `discarded`) and `recordProposalAction` goes on
- **Then** 0 rows are inserted/updated, `prop_1.status` stays `'discarded'`, and the worker stops quietly without error

#### Scenario REQ-ai-support-011.S4: Owner UI edit commits while Propose Apply or YOLO tool is held (Postgres)

Proves: M4, N1
Layers: it

- **Given** channel `ch_1` at `updatedAt: T1` and an `applyProposal` (or YOLO `channel.update`) _held at its lock_
- **When** the owner's UI `channels.update` commits (`description: "Owner UI wins"`, `updatedAt: T2`) and the assistant write goes on
- **Then** the assistant action is refused (`stale` / `"Changed since proposed"` for Apply; `CONFLICT` for YOLO) and `ch_1.description` stays `"Owner UI wins"`

#### Scenario REQ-ai-support-011.S5: Owner cancelTurn commits while worker markTurnFailed or failAbandonedTurn is held (Postgres)

Proves: M1, M2, N1, N2, N3
Layers: it

- **Given** turn `turn_1` is `running` on `run_1` and the worker's `markTurnFailed` (or `failAbandonedTurn`) is _held at its lock_
- **When** the owner's `cancelTurn` commits (`turn_1` `cancelled`, `run_1` `cancelled` with terminal `cancelled` event) and the worker write resumes
- **Then** 0 rows are updated, `turn_1.status` stays `'cancelled'`, `run_1` has `cancelled` as its sole terminal event (no `failed` event), and `handleAssistantTurnJob` resolves without error

---

### REQ-ai-support-012: Owner assistant actions decide under row locks, once, and close failed enqueues

- **v3 sources**: `[REQ-no-lost-work]`, `[REQ-action-feedback]`, `[REQ-no-dead-items]`
- **Description**: Every owner assistant mutation (`sendMessage`, `cancelTurn`, `applyProposal`, `discardProposal`, `undoAction`) locks its target row (`SELECT … FOR UPDATE`) inside one DB transaction before deciding and writing. `cancelTurn` closes the turn and its run (`cancelled` + terminal event) in ONE transaction and publishes after commit. If BullMQ enqueue fails after `sendMessage` commits, `failQueuedTurn` closes the turn and run as `failed` and publishes `failed` so the thread is never stuck busy.
- **MUST**:
  - M1. `sendMessage`, `cancelTurn`, `applyProposal`, `discardProposal`, and `undoAction` each lock their target row `FOR UPDATE` in one transaction before validating and writing.
  - M2. `cancelTurn` marks both `assistant_turns.status = 'cancelled'` and `runs.status = 'cancelled'` + terminal `cancelled` event in ONE transaction and publishes after commit.
  - M3. When BullMQ enqueue fails after `sendMessage` commits, `failQueuedTurn` CAS-marks the turn and run `failed` (`"Could not queue the turn: <reason>"`) and publishes `failed`.
  - M4. If BullMQ enqueue fails AND the first `failQueuedTurn` call also throws transiently, the cleanup retry still records `"Could not queue the turn: <reason>"` (preserving the original enqueue error, never `"unknown error"`) and publishes the committed `failed` event to `eventBus`.
- **MUST NOT**:
  - N1. Concurrent `sendMessage` on the same thread, concurrent `applyProposal`, `applyProposal` vs `discardProposal`, concurrent `cancelTurn`, `steerTurn` vs `cancelTurn`, or concurrent `undoAction` never double-executes — the loser gets `CONFLICT`.
  - N2. A failed enqueue never leaves a thread permanently blocked by a `queued` turn.
  - N3. A cleanup retry after a double failure never drops the original enqueue reason or discards the committed `failed` event without publishing it.

#### Scenario REQ-ai-support-012.S1: Concurrent sendMessage on the same thread returns CONFLICT to the loser (Postgres)

Proves: M1, N1
Layers: it

- **Given** idle thread `thr_1` in Postgres
- **When** `sendMessage` A is _held at its lock_ while `sendMessage` B commits
- **Then** B succeeds (`queued` turn + 1 job enqueued), A returns `CONFLICT`, and exactly one active turn exists on `thr_1`

#### Scenario REQ-ai-support-012.S2: Concurrent applyProposal on the same open proposal returns CONFLICT to the loser (Postgres)

Proves: M1, N1
Layers: it

- **Given** an `open` proposal `prop_1` in Postgres
- **When** `applyProposal` A is _held at its lock_ while `applyProposal` B commits
- **Then** B applies `prop_1` once (`status: 'applied'`), A returns `CONFLICT`, and each action ran exactly once

#### Scenario REQ-ai-support-012.S3: applyProposal racing with discardProposal settles cleanly in both orders (Postgres)

Proves: M1, N1
Layers: it

- **Given** an `open` proposal `prop_1` in Postgres
- **When** `applyProposal` A is _held at its lock_ while `discardProposal` B commits (and the reverse order on `prop_2`)
- **Then** the winner's transition commits cleanly, the loser returns `CONFLICT`, and zero double-execution occurs

#### Scenario REQ-ai-support-012.S4: Concurrent undoAction returns CONFLICT to loser and failed sendMessage enqueue closes turn (Postgres)

Proves: M1, M2, M3, N1, N2
Layers: it

- **Given** an `applied` quick-write action `act_1` (and an idle thread `thr_q` whose queue rejects enqueue)
- **When** two `undoAction` calls race via `interleave`, and `sendMessage` runs on `thr_q` when enqueue throws `"Redis down"`
- **Then** exactly one `undoAction` succeeds while the other returns `CONFLICT`, and `thr_q`'s turn is closed `failed` (`"Could not queue the turn: Redis down"`) with a published `failed` event so a subsequent `sendMessage` succeeds

#### Scenario REQ-ai-support-012.S5: Failed enqueue followed by transient failQueuedTurn error preserves reason and publishes failed event (Postgres)

Proves: M3, M4, N2, N3
Layers: it

- **Given** idle thread `thr_dbl` in Postgres whose queue rejects enqueue with `"Redis down"` and whose first `failQueuedTurn` DB statement fails once via `WriteGate.failNext`
- **When** `sendMessage` runs on `thr_dbl`
- **Then** the cleanup retry commits `turn.status = 'failed'` with `failed_error = "Could not queue the turn: Redis down"` (never `"unknown error"`), `eventBus.publishEvent` receives the committed `failed` event, and a subsequent `sendMessage` succeeds

#### Scenario REQ-ai-support-012.S6: undoAction racing owner UI edit refuses Changed since, and concurrent cancelTurn / steerTurn returns CONFLICT (Postgres)

Proves: M1, M2, N1
Layers: it

- **Given** (a) an `applied` quick-write `act_1` on `ch_1` whose `undoAction` is _held at its lock_, and (b) a `running` turn `turn_1` whose `cancelTurn` / `steerTurn` is _held at its lock_
- **When** (a) an owner UI edit commits on `ch_1` while `undoAction` is held, and (b) a second `cancelTurn` commits while `cancelTurn` (and `steerTurn`) is held
- **Then** `undoAction` returns `CONFLICT` (`"Changed since"`) leaving the owner's edit intact, and the losing `cancelTurn` / `steerTurn` returns `CONFLICT` with zero double-cancel

---

### REQ-ai-support-013: Atomic turn+run transitions, redelivery idempotency, and stall recovery

- **v3 sources**: `[REQ-no-dead-items]`, `[REQ-no-lost-work]`, `[REQ-easy-ui]`
- **Description**: `markTurnCompleted`, `markTurnFailed`, `failAbandonedTurn`, and `cancelTurn` each commit `assistant_turns.status` and `runs.status` + terminal `run_events` row in ONE DB transaction and publish the terminal event. Redelivered `assistant:turn` jobs on an already-terminal turn are no-ops. Stalled `assistant:turn` jobs (`maxStalledCount: 0`) invoke `failAbandonedTurn` (CAS on `running`), marking turn + run `failed` (`"Worker stalled"`) and unblocking the thread.
- **MUST**:
  - M1. `markTurnCompleted`, `markTurnFailed`, and `failAbandonedTurn` commit `assistant_turns.status`, `runs.status`, and the terminal `run_events` row in ONE transaction and publish the terminal event.
  - M2. Redelivered `assistant:turn` jobs for a turn already in `completed`, `failed`, `cancelled`, or `running` (already claimed) do nothing — zero duplicate messages, zero duplicate tool executions, zero extra events.
  - M3. Stalled or claim-failed `assistant:turn` jobs (`maxStalledCount: 0`) invoke `failAbandonedTurn`, CAS-marking `queued` or `running` turns and their run `failed` (`"Worker stalled"`), publishing `failed`, and unblocking the thread for new turns; on an already-terminal turn (`completed`, `failed`, `cancelled`), `failAbandonedTurn` is a no-op with 0 events published.
  - M4. Transient DB/checkpointer read errors during worker turn claim or execution are never swallowed into a fake default: the job fails cleanly (`markTurnFailed` or rejects to `failAbandonedTurn`) without leaving a live `queued`/`running` turn with no worker.
- **MUST NOT**:
  - N1. `assistant_turns.status` and `runs.status` never disagree after any committed transition.
  - N2. A redelivered job never duplicates messages/actions/events, and a stalled or claim-failed job never leaves a thread stuck in `queued` or `running`.
  - N3. A read error in the worker is never silently turned into an empty/default state that resolves the job while leaving the turn active or bypassing CAS checks.

#### Scenario REQ-ai-support-013.S1: Turn completion and failure commit turn+run atomically in one transaction and publish terminal event (Postgres)

Proves: M1, N1
Layers: it

- **Given** a `running` turn `turn_1` on `run_1` (and a second `turn_2` whose DB fails mid-transaction via `WriteGate.failNext`)
- **When** `markTurnCompleted` commits on `turn_1` and `markTurnFailed` fails mid-transaction on `turn_2`
- **Then** `turn_1` and `run_1` both become `completed` with one published `completed` event, while `turn_2` rolls back completely so `assistant_turns.status` and `runs.status` never disagree

#### Scenario REQ-ai-support-013.S2: Redelivered assistant:turn job on terminal turn is a no-op (Postgres)

Proves: M2, N2
Layers: it

- **Given** a `completed` turn `turn_1` (and a `cancelled` turn `turn_2`) in Postgres
- **When** `handleAssistantTurnJob` is redelivered for `turn_1` and `turn_2`
- **Then** zero model calls, zero tool calls, zero new messages/actions, and zero new events are produced

#### Scenario REQ-ai-support-013.S3: Stalled assistant:turn job invokes failAbandonedTurn and unblocks the thread (Postgres)

Proves: M1, M3, N2
Layers: it

- **Given** a `running` turn `turn_stall` on `thr_stall` whose worker stalls (`maxStalledCount: 0`)
- **When** `failAbandonedTurn` runs for `turn_stall`
- **Then** `turn_stall` and its run atomically become `failed` (`"Worker stalled"`), a terminal `failed` event is published, and `sendMessage` on `thr_stall` succeeds afterward

#### Scenario REQ-ai-support-013.S4: failAbandonedTurn closes a queued turn and is a no-op on already-terminal turns (Postgres)

Proves: M1, M3, N1, N2
Layers: it

- **Given** a `queued` turn `turn_q` (e.g., claim failed before `running`) and an already-`cancelled` turn `turn_c` (plus a `completed` turn `turn_d`) in Postgres
- **When** `failAbandonedTurn` runs for each
- **Then** `turn_q` and its run atomically become `failed` with a `failed` `run_events` row and published event, while `turn_c` and `turn_d` remain unchanged with zero new events published

#### Scenario REQ-ai-support-013.S5: Worker read error during turn claim or execution propagates cleanly without swallowing into a default (Postgres)

Proves: M4, N3
Layers: it

- **Given** a `queued` turn `turn_err` on `thr_err` whose claim statement fails once via `WriteGate.failNext`
- **When** `handleAssistantTurnJob` runs for `turn_err`
- **Then** `handleAssistantTurnJob` rejects with the DB error (never resolving `{ ok: true }` or swallowing into a default), and `failAbandonedTurn` then closes `turn_err` cleanly so the thread is not stuck

---

### REQ-ai-support-014: Required intent-only repository ports with identical semantics on Drizzle and in-memory doubles

- **v3 sources**: `[REQ-no-lost-work]`, `docs/spec-standard.md`
- **Description**: Every method on `AssistantRepository` and `WorkContextRepository` is required (no optional methods, no pre-lock full-row overwrites). `DrizzleAssistantRepository` and `InMemoryAssistantRepository` implement identical semantics and error types (`AssistantNotFoundError`, `AssistantConflictError`, `AssistantValidationError`). Missing IDs return `AssistantNotFoundError` (`NOT_FOUND`).
- **MUST**:
  - M1. Every method listed in `design.md → Repository ports` is required on `AssistantRepository` and `WorkContextRepository`, and `InMemoryAssistantRepository` matches `DrizzleAssistantRepository` semantics.
  - M2. Operations targeting a missing `threadId`, `turnId`, `proposalId`, or `actionId` throw `AssistantNotFoundError` (`NOT_FOUND`).
- **MUST NOT**:
  - N1. `AssistantService` never calls optional repository methods or passes pre-lock reads back to overwrite a row.

#### Scenario REQ-ai-support-014.S1: Required AssistantRepository and WorkContextRepository ports have identical semantics on in-memory and Drizzle

Proves: M1, N1
Layers: ut

- **Given** `InMemoryAssistantRepository` and `DrizzleAssistantRepository`
- **When** the full required port surface (`getThread`, `getTurn`, `beginTurn`, `cancelTurn`, `failQueuedTurn`, `listProposals`, `listOpenProposals`, `recordHeldProposalAction`, `recordYoloProposalAction`, `applyLockedProposal`, `discardProposal`, `undoLockedAction`, `getWorkContext`, `upsertWorkContext`) is inspected and exercised
- **Then** every port method is present (non-optional) and produces identical state transitions and error classes on both implementations

#### Scenario REQ-ai-support-014.S2: Missing thread, turn, proposal, or action returns NOT_FOUND

Proves: M2
Layers: ut, api-e2e

- **Given** an empty assistant store
- **When** `getThread`, `cancelTurn`, `steerTurn`, `applyProposal`, `discardProposal`, and `undoAction` are called with unknown IDs
- **Then** every call throws `AssistantNotFoundError` (`NOT_FOUND`)
