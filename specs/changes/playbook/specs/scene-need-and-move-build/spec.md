# Capability: Scene Need Resolution & Move-Build Loop

Terms in _italics_ are defined in `design.md → Definitions`.

## Requirements

### REQ-playbook-005: Scene need resolution pulls matching existing moves first

- **v3 sources**: `[REQ-playbook]`, `[DEF-scene-need]`, `[DES-scene-need]`, `[DES-pull-or-create]`
- **Description**: Given a `SceneNeed`, `playbook.resolveSceneNeed` searches active playbook cards (`approved` preferred over `proposed`; `rejected` excluded) for moves whose `evidenceTypes` include `need.evidence` and whose `required` slots are all satisfiable by `need.materialKinds`. When one or more moves match, it returns `{ outcome: "pulled", matchedMove, matchedVersionId, suggestedVariant, candidates }` without creating a new move or enqueueing any worker job.
- **MUST**:
  - M1. Active move cards (`approved` preferred over `proposed`, `rejected` excluded) are filtered by `card.evidenceTypes.includes(need.evidence)` and all required slots' `material` present in `need.materialKinds` (when `need.materialKinds` is non-empty).
  - M2. Matching cards are ranked deterministically: `status === "approved"` before `"proposed"`, then higher token overlap between `need.intent` and `card.name + card.intent + card.useWhen`, then alphabetically by `card.name`.
  - M3. When at least one card matches, `resolveSceneNeed` returns `{ outcome: "pulled", matchedMove, matchedVersionId, suggestedVariant: matchedMove.variants[0], candidates }`.
- **MUST NOT**:
  - N1. When an active card matches, `resolveSceneNeed` never creates a new move or enqueues any BullMQ job.
  - N2. A `rejected` move version is never pulled or included in `candidates`.

#### Scenario REQ-playbook-005.S1: Matching approved move is pulled over proposed without creating a move or enqueueing jobs

Proves: M1, M2, M3, N1, N2
Layers: ut, api-e2e, web-e2e

- **Given** the shared playbook contains a `proposed` move, an `approved` move matching `evidence: "magnitude"` and `material: "figure"`, and a `rejected`-only move
- **When** a caller invokes `playbook.resolveSceneNeed` with `evidence: "magnitude"` and `materialKinds: ["figure", "phrase"]`
- **Then** the response has `outcome: "pulled"`, `matchedMove` is the `approved` move, `suggestedVariant` is its first variant, and the rejected move is absent from `candidates`
- **And** no new move is created and no BullMQ job is enqueued

#### Scenario REQ-playbook-005.S2: Domain matchMoveCards filters by evidence and required materials and ranks deterministically

Proves: M1, M2, N2
Layers: ut

- **Given** a set of active `MoveCard`s with varying statuses, evidence types, required slot materials, and intent wording
- **When** `matchMoveCards(cards, need)` runs
- **Then** only cards matching `need.evidence` and all required slot materials are returned, ranked approved-first, then by token overlap, then by name

---

### REQ-playbook-006: Unmatched scene need creates a general proposed move and enqueues build

- **v3 sources**: `[REQ-playbook]`, `[DEF-scene-need]`, `[DES-pull-or-create]`, `[DES-move-build]`
- **Description**: When no active move card matches the `SceneNeed`, `playbook.resolveSceneNeed` derives a general kebab-case `key` and Title Case `name` with no digits, creates a new move + `v1` (`proposed`, `building`), creates a `runs` row with `queued` event, and enqueues `playbook-move:start`.
- **MUST**:
  - M1. `deriveGeneralMoveIdentity` strips digits/punctuation, produces a general kebab-case `key` and Title Case `name` with no digits, and resolves collisions against existing keys using deterministic suffixes.
  - M2. When no active card matches, `resolveSceneNeed` persists the new move + `v1` (`versionNumber: 1`, `status: "proposed"`, `buildStatus: "building"`) and a `runs` row with `queued` event, enqueues `playbook-move:start` with deterministic `jobId: "${runId}-playbook-move-start"`, and returns `{ outcome: "created", runId, move, version }`.
- **MUST NOT**:
  - N1. Derived move `name` and `key` never contain digits.
  - N2. Derived move `key` never collides with an existing move key.

#### Scenario REQ-playbook-006.S1: Unmatched scene need creates a general proposed move and starts its build job

Proves: M1, M2, N1
Layers: ut, api-e2e, web-e2e

- **Given** an empty shared playbook (or no move matching `evidence: "mechanism"` and `materialKinds: ["series", "phrase"]`)
- **When** a caller invokes `playbook.resolveSceneNeed` with `intent: "Show how cash flows through subsidiaries in 2024 for Acme Corp"`, `feel: "clarity"`, `evidence: "mechanism"`, and `materialKinds: ["series", "phrase"]`
- **Then** the response has `outcome: "created"`, non-empty `runId`, `move.name` contains no digits, and `version` has `versionNumber: 1`, `status: "proposed"`, `buildStatus: "building"`
- **And** a `playbook-move:start` job is enqueued

#### Scenario REQ-playbook-006.S2: deriveGeneralMoveIdentity strips digits and avoids existing key collisions

Proves: M1, N1, N2
Layers: ut

- **Given** a scene need containing digits (`"2024"`, `"Q4"`) and a set of `existingKeys` already containing the base key
- **When** `deriveGeneralMoveIdentity(need, existingKeys)` runs
- **Then** the returned `name` contains no digits and the returned `key` is not in `existingKeys`

---

### REQ-playbook-007: LangGraph move-build drafter → measure → checklist reviewer → revise loop with fake model

- **v3 sources**: `[DES-move-build]`, `[RULE-checklist-gate]`, `[MDL-build-move]`
- **Description**: `packages/domain-agent` implements a versioned LangGraph `StateGraph` (`PLAYBOOK_MOVE_GRAPH_VERSION = "1.0.0"`) backed by a deterministic/fake chat model (`MoveBuilderModelPort`, never a paid LLM): `draft` → `measure` → `review` → conditional `revise` → `measure` loop against `MOVE_DEFAULT_CHECKLIST` until all items pass or `maxRounds` is reached.
- **MUST**:
  - M1. `buildPlaybookMoveGraph` runs `draft` (`playbook.move.draft`) → `measure` (`playbook.move.measure`) → `review` (`playbook.move.review`) → conditional `revise` (`playbook.move.revise`) → `measure` using `MoveBuilderModelPort` (default `FakeMoveBuilderModel`, never a paid LLM).
  - M2. `measureMoveDraft` deterministically flags digits in move `name`, missing required slot fills, fills exceeding `maxChars`, invalid timing tokens/hold durations, and beat anchors referencing out-of-range word indices in `sample.narrationText`.
  - M3. Every review round is appended in order to `reviewRun.rounds`, and `reviewRun.passed` is `true` only when all checklist items pass with zero measure problems.
- **MUST NOT**:
  - N1. Graph execution never calls a paid LLM provider.
  - N2. Earlier review rounds are never dropped when a revision round runs.

#### Scenario REQ-playbook-007.S1: Reviewer catches a checklist gap on round 1 and revise fixes it on round 2

Proves: M1, M3, N1, N2
Layers: ut

- **Given** a `playbook-move` graph configured with `FakeMoveBuilderModel` failing one checklist item on round 1 and fixing it on round 2
- **When** the graph runs for move version `v1` against `MOVE_DEFAULT_CHECKLIST`
- **Then** `draft` runs once, round 1 `review` records `allPassed: false`, `revise` updates the draft, and round 2 `review` records `allPassed: true`
- **And** `reviewRun.rounds` contains both round 1 and round 2 in order with `reviewRun.passed: true`

#### Scenario REQ-playbook-007.S2: measureMoveDraft flags digits in name, missing required fills, over-limit text, and invalid word indices

Proves: M2
Layers: ut

- **Given** drafts with digits in `name`, missing required slot fills, text exceeding `maxChars`, or beat anchor `wordIndex` beyond `sample.narrationText` word count
- **When** `measureMoveDraft` evaluates each draft
- **Then** every violation is returned in the problems array

---

### REQ-playbook-008: Checklist gate blocks approval when unapproved and always pauses for owner approval when passed

- **v3 sources**: `[RULE-checklist-gate]`, `[DES-move-approval]`
- **Description**: Exhausting `maxRounds` with unticked items stops `failed` and blocks approval. Passing the checklist always pauses at `approval_gate` (`interrupt()`, `awaiting_approval`) — move versions are never auto-approved.
- **MUST**:
  - M1. When `review` exhausts `maxRounds` with unticked items, the graph ends with `outcome: "unapproved"` without entering `approval_gate`, and the worker persists `buildStatus: "failed"`, `failedTask: "playbook.move.review"`, `reviewRun.passed: false`, `status: "proposed"`, and emits `failed` with `failedTask: "playbook.move.review"`.
  - M2. Calling `playbook.approveVersion` when `reviewRun.passed !== true` or `buildStatus !== "ready"` fails with `CONFLICT`.
  - M3. When all checklist items pass, the graph persists `status: "proposed"`, `buildStatus: "ready"`, `sample`, and `reviewRun` (`passed: true`), and ALWAYS pauses at `approval_gate` (`interrupt()`, emitting `awaiting_approval`).
- **MUST NOT**:
  - N1. A move version is never auto-approved without an owner's `approveVersion`.
  - N2. A checklist-exhausted run never emits `awaiting_approval` and can never be approved.

#### Scenario REQ-playbook-008.S1: Exhausting review rounds stops failed and emits no awaiting_approval

Proves: M1, N2
Layers: ut

- **Given** a `playbook-move` job whose fake reviewer leaves at least one checklist item unticked across all `maxRounds`
- **When** the graph / worker executes `playbook-move:start` for `v1`
- **Then** the graph ends `unapproved`, `v1.buildStatus` becomes `"failed"`, `v1.status` remains `"proposed"`, `v1.reviewRun.passed` is `false`, `v1.failedTask` is `"playbook.move.review"`, and no `awaiting_approval` event is emitted

#### Scenario REQ-playbook-008.S2: Approving a version whose checklist did not pass fails with CONFLICT

Proves: M2, N2
Layers: ut, api-e2e

- **Given** version `v1` has `buildStatus: "failed"`, `failedTask: "playbook.move.review"`, and `reviewRun.passed: false`
- **When** the owner calls `playbook.approveVersion({ versionId: v1.id })`
- **Then** the API responds with `CONFLICT` and `v1.status` remains `"proposed"`

#### Scenario REQ-playbook-008.S3: Passing checklist pauses at awaiting_approval and never auto-approves

Proves: M3, N1
Layers: ut, web-e2e

- **Given** a `playbook-move` job whose checklist review passes all items
- **When** the graph / worker completes the review loop
- **Then** it pauses at `approval_gate` (`awaiting_approval`), `v1` is persisted with `status: "proposed"`, `buildStatus: "ready"`, `reviewRun.passed: true`, and `v1` is not marked `approved`

---

### REQ-playbook-009: Owner approve resumes paused move-build run and locks version

- **v3 sources**: `[DES-move-approval]`, `[REQ-proposed-approved]`, `[RULE-steps-shown]`
- **Description**: Approving a `proposed` + `ready` + checklist-passed version with a paused `activeRunId` enters the _approving_ intermediate state (`status: "proposed"`, `buildStatus: "building"`) at enqueue time and enqueues `playbook-move:resume`. The worker runs `playbook.move.finalize`, locks `status: "approved"`, and emits `completed`. Any failure of a resume job names `playbook.move.finalize`.
- **MUST**:
  - M1. `playbook.approveVersion` on a paused version (`activeRunId !== null`) transitions `buildStatus` to `"building"` (_approving_) under the version row lock before returning and enqueues `playbook-move:resume` with deterministic `jobId: "${runId}-playbook-move-resume"`.
  - M2. The worker resumes `Command({ resume: { approved: true, note } })`, runs `playbook.move.finalize`, persists `status: "approved"`, `buildStatus: "ready"`, and emits `completed` in one transaction.
  - M3. For a seeded `proposed` + `ready` + `reviewRun.passed === true` version with `activeRunId === null`, `approveVersion` transitions directly to `status: "approved"`, `buildStatus: "ready"` with `runId: null`.
  - M4. If a `playbook-move:resume` job fails at any point — including before `playbook.move.finalize` starts (e.g. checkpointer read error) — the recorded `failedTask` on both the version row and the `failed` event is `"playbook.move.finalize"`.
- **MUST NOT**:
  - N1. `approveVersion` on a paused version never marks `status: "approved"` before `playbook.move.finalize` completes.
  - N2. A failed `playbook-move:resume` job never misattributes `failedTask` to `"playbook.move.draft"`.

#### Scenario REQ-playbook-009.S1: Approving a ready paused version enters approving state and enqueues resume

Proves: M1, N1
Layers: ut, api-e2e

- **Given** move version `v1` is paused at `awaiting_approval` with `status: "proposed"`, `buildStatus: "ready"`, `activeRunId: "run_paused_1"`, and `reviewRun.passed: true`
- **When** the owner calls `playbook.approveVersion({ versionId: v1.id, note: "Clean beats" })`
- **Then** `v1.status` remains `"proposed"`, `v1.buildStatus` becomes `"building"` at enqueue time, and `playbook-move:resume` is enqueued with `runId: "run_paused_1"` and `approved: true`

#### Scenario REQ-playbook-009.S2: Worker processes playbook-move:resume, runs finalize, and locks version as approved

Proves: M2
Layers: ut, web-e2e

- **Given** a `playbook-move` run paused at `approval_gate`
- **When** the worker processes `playbook-move:resume` with `approved: true`
- **Then** `playbook.move.finalize` runs, `v1` is marked `status: "approved"`, `buildStatus: "ready"`, and `completed` is emitted

#### Scenario REQ-playbook-009.S3: Resume job failure before finalize starts records failedTask as playbook.move.finalize

Proves: M4, N2
Layers: it

- **Given** a `playbook-move:resume` job where the checkpointer throws an error before `playbook.move.finalize` starts
- **When** the worker executes the resume job
- **Then** the failure persisted on `v1` and emitted on the `failed` event has `failedTask: "playbook.move.finalize"` and never `"playbook.move.draft"`

#### Scenario REQ-playbook-009.S4: Seeded ready version without an active run approves directly

Proves: M3
Layers: ut, api-e2e

- **Given** a `proposed` + `ready` version with `reviewRun.passed: true` and `activeRunId: null`
- **When** the owner calls `playbook.approveVersion({ versionId: v1.id })`
- **Then** `v1.status` immediately becomes `"approved"`, `runId` is `null`, and no resume job is enqueued
