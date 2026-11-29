# Capability: Scene Need Resolution & Move-Build Loop

## Requirements

### REQ-playbook-005: Scene need resolution pulls matching existing moves first

- **v3 sources**: `[REQ-playbook]`, `[DEF-scene-need]`, `[DES-scene-need]`, `[DES-pull-or-create]`
- **Description**: Given a `SceneNeed` (`intent`, `feel`, `evidence`, `materialKinds`, optional `anchors`, optional `cutRef`), `playbook.resolveSceneNeed` searches active playbook cards (`approved` preferred over `proposed`; `rejected` excluded) for moves whose `evidenceTypes` include `need.evidence` and whose `required` slots are all satisfiable by `need.materialKinds`. When one or more moves match, it returns `{ outcome: "pulled", matchedMove, matchedVersionId, suggestedVariant, candidates }` without creating a new move or enqueueing any worker job.

#### Scenario: Matching approved move is pulled without creating a new move

- **Given** the shared playbook contains `"number-lands"` `v1` (`approved`, `evidenceTypes: ["magnitude"]`, required slot `"value"` of `material: "figure"`, variants `["default", "compact"]`)
- **When** a caller invokes `playbook.resolveSceneNeed` with `intent: "Land the quarterly revenue figure on screen"`, `feel: "impact"`, `evidence: "magnitude"`, and `materialKinds: ["figure", "phrase"]`
- **Then** the response has `outcome: "pulled"`, `matchedVersionId: v1.id`, and `suggestedVariant: "default"`
- **And** no new move is created and no BullMQ job is enqueued

#### Scenario: Approved move is preferred over proposed move for the same scene need

- **Given** two matching moves for `evidence: "magnitude"` and `material: "figure"` — one `proposed` and one `approved`
- **When** `playbook.resolveSceneNeed` runs
- **Then** `outcome` is `"pulled"` and `matchedMove` is the `approved` move

---

### REQ-playbook-006: Unmatched scene need creates a general proposed move and enqueues build

- **v3 sources**: `[REQ-playbook]`, `[DEF-scene-need]`, `[DES-pull-or-create]`, `[DES-move-build]`
- **Description**: When no active move card in the shared playbook matches the `SceneNeed`, `playbook.resolveSceneNeed` creates a new move with a general kebab-case `key` and Title Case `name` (containing no episode, company, or numeric specifics) and a `v1` `MoveVersion` with `status: "proposed"` and `buildStatus: "building"` persisted before returning, creates a `runs` row, and enqueues a `playbook-move:start` job on `AGENT_JOBS_QUEUE` with deterministic `jobId: "${runId}-playbook-move-start"`. It returns `{ outcome: "created", runId, move, version }`.

#### Scenario: Unmatched scene need creates a general proposed move and starts its build job

- **Given** an empty shared playbook (or a playbook with no move matching `evidence: "mechanism"` and `materialKinds: ["series", "phrase"]`)
- **When** a caller invokes `playbook.resolveSceneNeed` with `intent: "Show how cash flows through subsidiaries in 2024 for Acme Corp"`, `feel: "clarity"`, `evidence: "mechanism"`, and `materialKinds: ["series", "phrase"]`
- **Then** the response has `outcome: "created"` with a non-empty `runId`, a new `move` whose `name` contains no digits, and `version` with `versionNumber: 1`, `status: "proposed"`, and `buildStatus: "building"`
- **And** a `playbook-move:start` job is enqueued with `jobId: "${runId}-playbook-move-start"`

---

### REQ-playbook-007: LangGraph move-build drafter → measure → checklist reviewer → revise loop with fake model

- **v3 sources**: `[DES-move-build]`, `[RULE-checklist-gate]`, `[MDL-build-move]`
- **Description**: `packages/domain-agent` implements a versioned LangGraph `StateGraph` (`PLAYBOOK_MOVE_GRAPH_VERSION = "1.0.0"`) backed by a deterministic/fake chat model (`MoveBuilderModelPort`, never a paid LLM). Graph nodes `draft` (`playbook.move.draft`) → `measure` (`playbook.move.measure`) → `review` (`playbook.move.review`) → conditional `revise` (`playbook.move.revise`) → `measure` loop against `MOVE_DEFAULT_CHECKLIST` until all items are ticked or `maxRounds` (default 3) is exhausted. `measure` deterministically checks general naming (no digits), non-empty `evidenceTypes`/`variants`/`beats`, valid timing tokens, required slot fills within `maxChars`, and valid word indices in `sample.narrationText`. Every round is recorded on `reviewRun.rounds`.

#### Scenario: Reviewer catches a checklist gap on round 1 and revise fixes it on round 2

- **Given** a `playbook-move` graph configured with `FakeMoveBuilderModel` (simulating one unticked checklist item on round 1 and fixing it on round 2)
- **When** the graph runs for move version `v1` against `MOVE_DEFAULT_CHECKLIST`
- **Then** `draft` runs once, `measure` validates the draft and `sample`, `review` records round 1 with `allPassed: false`, `revise` updates the draft, and round 2 `review` records `allPassed: true` with every checklist item ticked
- **And** `reviewRun` contains both rounds in order with `passed: true`

---

### REQ-playbook-008: Checklist gate blocks approval when unapproved and always pauses for owner approval when passed

- **v3 sources**: `[RULE-checklist-gate]`, `[DES-move-approval]`
- **Description**: If `playbook-move` exhausts `maxRounds` with one or more unticked checklist items, the graph ends without entering `approval_gate`, persisting `buildStatus: "failed"`, `failedTask: "playbook.move.review"`, `reviewRun.passed: false`, and `status: "proposed"`; `playbook.approveVersion` fails with `CONFLICT`. When all checklist items pass, the graph persists `buildStatus: "ready"`, `status: "proposed"`, `sample`, and `reviewRun` (`passed: true`), and ALWAYS pauses at `approval_gate` (`interrupt()`, emitting `awaiting_approval`) — move versions are never auto-approved.

#### Scenario: Exhausting review rounds stops failed and blocks approval

- **Given** a `playbook-move` graph whose fake reviewer leaves at least one checklist item unticked across all 3 rounds (`maxRounds: 3`)
- **When** the worker executes the `playbook-move:start` job for version `v1`
- **Then** `v1.buildStatus` becomes `"failed"`, `v1.status` remains `"proposed"`, `v1.reviewRun.passed` is `false`, and `v1.failedTask` is `"playbook.move.review"`
- **And** no `awaiting_approval` event is emitted
- **And** calling `playbook.approveVersion({ versionId: v1.id })` fails with `CONFLICT`

#### Scenario: Passing checklist pauses at awaiting_approval and never auto-approves

- **Given** a `playbook-move` job whose checklist review passes all items on round 2
- **When** the worker completes the review loop
- **Then** the graph pauses at `approval_gate` (`awaiting_approval`)
- **And** `v1` is persisted with `status: "proposed"`, `buildStatus: "ready"`, `reviewRun.passed: true`, and a non-null `sample`

---

### REQ-playbook-009: Owner approve resumes paused move-build run and locks version

- **v3 sources**: `[DES-move-approval]`, `[REQ-proposed-approved]`
- **Description**: When a `MoveVersion` has `status === "proposed"`, `buildStatus === "ready"`, and `reviewRun.passed === true`, calling `playbook.approveVersion({ versionId, note? })` on a version with a paused `activeRunId` transitions `buildStatus` to `"building"` at enqueue time and enqueues `playbook-move:resume` with deterministic `jobId: "${runId}-playbook-move-resume"`. The worker resumes `Command({ resume: { approved: true, note } })`, executes `playbook.move.finalize`, sets `status: "approved"` and `buildStatus: "ready"`, and emits `completed`.

#### Scenario: Approving a ready proposed version resumes the graph and locks it as approved

- **Given** move version `v1` is paused at `awaiting_approval` with `status: "proposed"`, `buildStatus: "ready"`, and `reviewRun.passed: true`
- **When** the owner calls `playbook.approveVersion({ versionId: v1.id, note: "Clean beats" })`
- **Then** `v1.buildStatus` transitions to `"building"` at enqueue time and `playbook-move:resume` is enqueued with `jobId: "${runId}-playbook-move-resume"`
- **When** the worker processes the resume job
- **Then** `playbook.move.finalize` runs, `v1.status` becomes `"approved"`, `v1.buildStatus` becomes `"ready"`, and `completed` is emitted
