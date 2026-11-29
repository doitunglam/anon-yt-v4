# Capability: Series Planning Loop

## Requirements

### REQ-series-005: Series plan data model and proposed/approved lifecycle

- **v3 sources**: `[DEF-series-plan]`, `[REQ-proposed-approved]`, `[REQ-output-approver]`
- **Description**: A drafted `SeriesPlan` contains `premise` (string), `promise` (string), and an ordered `episodes` array of `PlanEpisodeIdea` items (`order`, `title`, `question`, `pitch`, `demand`, `surprise`, `cost`). Every drafted plan starts as `proposed` when the channel's `series-plan` output type has `approver: "owner"` (pausing at LangGraph `interrupt()`), and auto-approves to `approved` (immediately materializing episodes) only after passing its checklist when `series-plan` has `approver: "agent"`.

#### Scenario: Owner-approved channel pauses with a proposed series plan

- **Given** a finance channel `ch_1` where the `series-plan` output type has `approver: "owner"`
- **And** series `ser_1` with `episodeCount: 3`
- **When** the `series-plan` worker job completes its checklist review loop with all items ticked
- **Then** the graph pauses at `approval_gate` (`awaiting_approval`)
- **And** `ser_1` is persisted with `planStatus: "proposed"`, a non-empty `premise` and `promise`, and 3 ordered episode ideas in `plan.episodes`
- **And** no `episodes` table rows are created yet

#### Scenario: Agent-approved channel auto-approves after checklist passes

- **Given** channel `ch_1` where the `series-plan` output type has `approver: "agent"`
- **And** series `ser_1` with `episodeCount: 3`
- **When** the `series-plan` worker job completes its checklist review loop with all items ticked
- **Then** the graph skips `approval_gate`, marks `ser_1.planStatus` as `"approved"`, and materializes 3 ordered `episodes` rows with `status: "planned"`

---

### REQ-series-006: LangGraph drafter → checklist reviewer → revise loop with fake model

- **v3 sources**: `[RULE-checklist-gate]`, `[DES-core-lists]`, `ai/harness/loop`
- **Description**: `packages/domain-agent` implements a versioned LangGraph `StateGraph` (`SERIES_PLAN_GRAPH_VERSION = "1.0.0"`) backed by a deterministic/fake chat model (`SeriesPlannerModelPort`, never a paid LLM). Graph nodes (`draft` → `measure` → `review` → conditional `revise` → `measure`) loop until every checklist item is ticked or `maxRounds` (default 3) is exhausted. The checklist comes from the channel's `series-plan` output type, falling back to `SERIES_PLAN_DEFAULT_CHECKLIST` when empty. Every round is recorded on `reviewRun.rounds` with per-criterion `{ criterion, passed, note }`.

#### Scenario: Reviewer catches a checklist gap on round 1 and revise fixes it on round 2

- **Given** a `series-plan` graph configured with `FakeSeriesPlannerModel` (simulating one failed checklist item on round 1 and passing all items on round 2)
- **When** the graph runs for series `ser_1` with `episodeCount: 4` and a 4-item checklist
- **Then** `draft` runs once, `measure` verifies 4 episodes, `review` records round 1 with `allPassed: false`, `revise` updates the draft, and round 2 `review` records `allPassed: true` with every checklist item ticked
- **And** `reviewRun` contains both rounds in order with `passed: true`

---

### REQ-series-007: Checklist gate blocks approval and episode creation when unapproved

- **v3 sources**: `[RULE-checklist-gate]`
- **Description**: If the review loop exhausts `maxRounds` with one or more checklist items still unticked, the graph ends without entering `approval_gate` and without running `materialize`. The series is persisted with `planStatus: "failed"`, `reviewRun.passed: false`, `failedTask: "series.plan.review"`, and the failing checklist items visible. `series.approvePlan` refuses to approve an unapproved plan, and no planned episodes are created.

#### Scenario: Exhausting review rounds stops unapproved and blocks owner approval

- **Given** a `series-plan` graph whose fake reviewer leaves at least one checklist item unticked on all 3 rounds (`maxRounds: 3`)
- **When** the worker runs the job for series `ser_1`
- **Then** `ser_1.planStatus` becomes `"failed"` with `reviewRun.passed === false` and `failedTask === "series.plan.review"`
- **And** no `awaiting_approval` event is emitted and zero `episodes` rows are created
- **And** calling `series.approvePlan({ seriesId: "ser_1" })` fails with `CONFLICT`

---

### REQ-series-008: Owner approve materializes ordered planned episodes

- **v3 sources**: `[REQ-proposed-approved]`, `[REQ-output-approver]`, `[DEF-episode]`
- **Description**: When a series has `planStatus === "proposed"` and `reviewRun.passed === true`, calling `series.approvePlan({ seriesId, note? })` enqueues a `series-plan:resume` job that resumes the paused LangGraph run (`Command({ resume: { approved: true, note } })`), runs `series.plan.materialize`, sets `planStatus = "approved"`, and inserts one `episodes` row per slate entry in order (`order: 1..N`, `status: "planned"`). No episode production jobs are enqueued.

#### Scenario: Approving a proposed plan creates ordered planned episodes

- **Given** series `ser_1` is paused at `awaiting_approval` with `planStatus: "proposed"`, `reviewRun.passed: true`, and 4 episode ideas in `plan.episodes`
- **When** the owner calls `series.approvePlan({ seriesId: "ser_1", note: "Looks sharp" })` and the worker processes the resume job
- **Then** `ser_1.planStatus` becomes `"approved"`
- **And** `series.get({ seriesId: "ser_1" }).episodes` contains 4 episodes ordered `1..4`, each with `status: "planned"` and matching `title`, `question`, `pitch`, `demand`, `surprise`, and `cost`
- **And** no episode production jobs are enqueued

---

### REQ-series-009: Rework plan with owner notes preserves started episodes

- **v3 sources**: `[REQ-review-anytime]`, `[DES-one-chain]`, `[PRM-series-revise]`
- **Description**: Calling `series.reworkPlan({ seriesId, notes })` on a series in `proposed`, `approved`, or `failed` state cancels any paused run, sets `planStatus = "drafting"`, and enqueues a new `series-plan:start` job in `mode: "rework"` carrying the current draft, owner `notes`, and any episodes whose `status !== "planned"` as locked episodes not to repeat. When the reworked plan is approved, only unstarted (`status === "planned"`) episodes are replaced by the new slate; any non-`planned` episodes remain intact.

#### Scenario: Reworking a proposed plan incorporates owner notes and replaces planned episodes upon approval

- **Given** series `ser_1` has an approved plan with 3 `planned` episodes (`ep_1`, `ep_2`, `ep_3`)
- **When** the owner calls `series.reworkPlan({ seriesId: "ser_1", notes: "Focus more on 2024 SEC filings" })`
- **Then** a new `series-plan:start` job is enqueued with `mode: "rework"`, `ownerNotes: "Focus more on 2024 SEC filings"`, and `previousPlan`
- **And** once the reworked plan is approved, the old `planned` episodes are replaced with the new slate's ordered `planned` episodes

#### Scenario: Reworking preserves any episode already beyond planned status

- **Given** series `ser_1` has episode `ep_started` with `status !== "planned"` and two `planned` episodes
- **When** a reworked plan is approved and materialized
- **Then** `ep_started` is preserved unchanged and only the `planned` episodes are replaced
