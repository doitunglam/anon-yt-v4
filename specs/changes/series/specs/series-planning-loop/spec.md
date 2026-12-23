# Capability: Series Planning Loop

Terms in _italics_ are defined in `design.md → Definitions`.

## Requirements

### REQ-series-005: Series plan data model and proposed/approved lifecycle

- **v3 sources**: `[DEF-series-plan]`, `[REQ-proposed-approved]`, `[REQ-output-approver]`, `[RULE-checklist-gate]`
- **Description**: A drafted `SeriesPlan` holds `premise`, `promise` and an ordered `episodes` slate of `PlanEpisodeIdea` (`order`, `title`, `question`, `pitch`, `demand`, `surprise`, `cost`). After its checklist passes, a plan is `proposed` (paused at LangGraph `interrupt()`) when the channel's `series-plan` output type has `approver: "owner"`, and is approved and materialized at once when `approver: "agent"`.
- **MUST**:
  - M1. With `approver: "owner"`, a run whose checklist passes stores `planStatus: "proposed"` with `plan` and `reviewRun` (`passed: true`) and pauses at `approval_gate`, emitting `awaiting_approval`.
  - M2. With `approver: "agent"`, a run whose checklist passes skips `approval_gate`, stores `planStatus: "approved"` and materializes the slate as `planned` episodes.
  - M3. The contract schemas (`SeriesPlanSchema`, `PlanReviewRunSchema`, `PlannedEpisodeSchema`, `SeriesSummarySchema`, `SeriesDetailSchema`) accept the data model and reject malformed values.
- **MUST NOT**:
  - N1. No `episodes` row exists for a plan that is `proposed` and not yet approved.
  - N2. The agent approver never skips the checklist review: a plan is never approved before a review round with every item ticked.

#### Scenario REQ-series-005.S1: Owner-approved channel pauses with a proposed series plan

Proves: M1, N1
Layers: ut, web-e2e

- **Given** a finance channel `ch_1` whose `series-plan` output type has `approver: "owner"` and series `ser_1` with `episodeCount: 3`
- **When** the plan run's checklist review passes
- **Then** the graph pauses at `approval_gate` (`awaiting_approval`)
- **And** `ser_1` is `proposed` with a non-empty `premise` and `promise` and 3 ordered ideas in `plan.episodes`
- **And** no `episodes` row exists yet

#### Scenario REQ-series-005.S2: Agent-approved channel auto-approves after the checklist passes

Proves: M2, N2
Layers: ut, web-e2e

- **Given** channel `ch_1` whose `series-plan` output type has `approver: "agent"` and series `ser_1` with `episodeCount: 3`
- **When** the plan run's checklist review passes
- **Then** the graph skips `approval_gate`, `ser_1` is `approved` and 3 ordered `planned` episodes exist
- **And** a review round with every item ticked was recorded before materialize ran

#### Scenario REQ-series-005.S3: Contract schemas validate the plan data model

Proves: M3
Layers: ut

- **Given** the contract package
- **When** plan, review run, planned episode, summary and detail values are parsed
- **Then** well-formed values pass and malformed values (missing fields, bad status) fail

#### Scenario REQ-series-005.S4: Series plan runs are decided only on the Series page (P2-R9)

Proves: M1, N1
Layers: it, api-e2e, web-e2e

- **Given** a Series plan run (active, superseded, finished, or belonging to a deleted series)
- **When** a caller sends `jobs.approve` or `jobs.cancel`, or a generic worker `start`/`resume` job runs for that runId, or the owner opens `/jobs/$runId`
- **Then** `jobs.approve` and `jobs.cancel` answer `CONFLICT` naming the series page before publishing a control or queueing anything
- **And** a generic worker `start`/`resume` writes no run or event rows and leaves the Series plan untouched
- **And** `/jobs/$runId` renders no Approve, Reject, or Cancel controls, shows an `Open series` link when the series exists (and hides it after deletion), and approving the plan on the Series page afterwards still materializes the planned episodes

---

### REQ-series-006: LangGraph drafter → checklist reviewer → revise loop with fake model

- **v3 sources**: `[RULE-checklist-gate]`, `[DES-core-lists]`, `ai/harness/loop`
- **Description**: `packages/domain-agent` implements the versioned `series-plan` `StateGraph` (`SERIES_PLAN_GRAPH_VERSION = "1.0.0"`) with a deterministic fake model (`SeriesPlannerModelPort`).
- **MUST**:
  - M1. The graph runs `draft` → `measure` → `review` and, while an item is unticked and `round < maxRounds` (the owner's `seriesPlanReviewRounds`, default 3), `revise` → `measure` → `review`.
  - M2. The checklist is the channel's `series-plan` checklist, or `SERIES_PLAN_DEFAULT_CHECKLIST` when that is empty.
  - M3. Every round is recorded in `reviewRun.rounds`, in order, with `{ criterion, passed, note }` per item.
- **MUST NOT**:
  - N1. `draft` never runs a second time within one plan thread's revise loop.

#### Scenario REQ-series-006.S1: Reviewer catches a gap on round 1 and revise fixes it on round 2

Proves: M1, M2, M3, N1
Layers: ut

- **Given** a `series-plan` graph with `FakeSeriesPlannerModel` failing one item on round 1 and passing all on round 2, and an empty channel checklist
- **When** the graph runs for `ser_1` with `episodeCount: 4`
- **Then** `draft` runs once, round 1 records `allPassed: false`, `revise` updates the draft, and round 2 records `allPassed: true` against the default checklist
- **And** `reviewRun` holds both rounds in order with `passed: true`

---

### REQ-series-007: Checklist gate blocks approval, episodes and Retry when unapproved

- **v3 sources**: `[RULE-checklist-gate]`, `[RULE-steps-shown]`, `[REQ-easy-ui]`
- **Description**: If the loop exhausts `maxRounds` with an item unticked, the run ends without `approval_gate` and without `materialize`. This is a _checklist-exhausted failure_; the way out is Rework, not Retry.
- **MUST**:
  - M1. A checklist-exhausted run stores `planStatus: "failed"`, `reviewRun.passed: false` and `failedTask: "series.plan.review"`, and emits `failed` with that `failedTask`.
  - M2. `approvePlan` on that series answers `CONFLICT`.
  - M3. `retryPlanTask` on a checklist-exhausted failure answers `CONFLICT` naming Rework.
- **MUST NOT**:
  - N1. A checklist-exhausted run emits no `awaiting_approval` and creates no episode.
  - N2. The checklist-exhausted decision never reads `failedError` text, and never a `reviewRun` stored by an earlier run (every new run starts with `reviewRun: null`).

#### Scenario REQ-series-007.S1: Exhausting review rounds stops unapproved

Proves: M1, N1
Layers: ut

- **Given** a graph whose fake reviewer leaves one item unticked on all 3 rounds
- **When** the worker runs the job for `ser_1`
- **Then** `ser_1` is `failed` with `reviewRun.passed === false` and `failedTask === "series.plan.review"`, and the `failed` event names that task
- **And** no `awaiting_approval` event is emitted and no `episodes` row exists

#### Scenario REQ-series-007.S2: Approve is refused on an unapproved plan

Proves: M2
Layers: ut, api-e2e

- **Given** `ser_1` failed with `reviewRun.passed: false`
- **When** the owner calls `series.approvePlan({ seriesId: "ser_1" })`
- **Then** the API answers `CONFLICT` and no resume job is enqueued

#### Scenario REQ-series-007.S3: Retry is refused on a checklist-exhausted failure

Proves: M3
Layers: ut, api-e2e

- **Given** `ser_1` failed with `failedTask: "series.plan.review"` and a failing `reviewRun`
- **When** the owner calls `series.retryPlanTask({ seriesId: "ser_1" })`
- **Then** the API answers `CONFLICT` naming Rework and no retry job or run is created

#### Scenario REQ-series-007.S4: A stale reviewRun from an earlier run never blocks Retry of a task failure

Proves: N2
Layers: ut

- **Given** run 1 of `ser_1` ended checklist-exhausted, and the owner reworked (run 2)
- **When** run 2 fails on a task error in `series.plan.draft` and the owner calls `retryPlanTask`
- **Then** Retry is accepted, and the page offers Retry for that failure
- **And** run 1's failing checklist is not shown while run 2 drafts

#### Scenario REQ-series-007.S5: The decision ignores the failedError text

Proves: N2
Layers: ut

- **Given** `ser_a` failed with `failedTask: "series.plan.review"`, `reviewRun: null` and `failedError: "Checklist did not pass: upstream timeout"` (a task failure)
- **And** `ser_b` failed checklist-exhausted with `failedError: "Review stopped"` (wording changed)
- **When** the owner calls `retryPlanTask` on both
- **Then** `ser_a`'s Retry is accepted and `ser_b`'s answers `CONFLICT`

---

### REQ-series-008: Owner approve moves the series into approving, then materializes ordered planned episodes

- **v3 sources**: `[REQ-proposed-approved]`, `[REQ-output-approver]`, `[DEF-episode]`, `[REQ-action-feedback]`, `[REQ-easy-ui]`, `[REQ-no-lost-work]`
- **Description**: Approve is valid only on a `proposed` series whose checklist passed and whose active run is paused (`awaiting_approval`). It moves the series into the _approving_ state (`planStatus: "drafting"`, same run) at once and enqueues one resume job; the worker then materializes the slate.
- **MUST**:
  - M1. `approvePlan` on a `proposed` series with `reviewRun.passed` and an `awaiting_approval` active run stores `planStatus: "drafting"` (approving) before it answers `{ ok: true, runId }`.
  - M2. It enqueues exactly one `series-plan:resume` job for that run, with `approved: true`, the note, the _plan thread_ and job id `<runId>-series-plan-resume`.
  - M3. The resume job materializes: `planStatus: "approved"` and one `planned` episode per slate entry with that entry's fields (order per `REQ-series-009` M5).
  - M4. The approve decision is taken under the series row lock: status, `reviewRun.passed` and the run's status are read from the _locked_ row.
  - M5. In any state other than `proposed` with a passed review (`none`, `drafting`, approving, `approved`, `failed`) approve answers `CONFLICT`.
- **MUST NOT**:
  - N1. Approve enqueues no episode production job.
  - N2. A second approve (sequential or racing) answers `CONFLICT` and enqueues no second resume job.
  - N3. After an approve is confirmed, the series never reads back as `proposed` for that run.
  - N4. Approve never resumes a run that is not `awaiting_approval` (for example one a rework cancelled).

#### Scenario REQ-series-008.S1: Approving a proposed plan moves it to approving and enqueues one resume

Proves: M1, M2, N3
Layers: ut, api-e2e

- **Given** `ser_1` is `proposed` with `reviewRun.passed: true` and active run `run_1` in `awaiting_approval`
- **When** the owner calls `series.approvePlan({ seriesId: "ser_1", note: "Looks sharp" })`
- **Then** it answers `{ ok: true, runId: "run_1" }` and `ser_1.planStatus` is already `"drafting"`
- **And** exactly one resume job for `run_1` was enqueued with `approved: true`, `note: "Looks sharp"` and job id `run_1-series-plan-resume`

#### Scenario REQ-series-008.S2: The resume job materializes ordered planned episodes

Proves: M3, N1
Layers: ut, web-e2e

- **Given** `ser_1` is paused at `awaiting_approval` with 4 ideas and the owner approved
- **When** the worker processes the resume job
- **Then** `ser_1.planStatus` is `"approved"` and its episodes are ordered `1..4`, each `planned` with the idea's `title`, `question`, `pitch`, `demand`, `surprise` and `cost`
- **And** no other job is enqueued

#### Scenario REQ-series-008.S3: A second approve is refused

Proves: N2
Layers: ut, api-e2e

- **Given** the owner approved `ser_1` once (it is approving)
- **When** the owner calls `approvePlan` again
- **Then** the API answers `CONFLICT` and the queue still holds one resume job

#### Scenario REQ-series-008.S4: Two racing approves resume the run once (Postgres)

Proves: M4, N2
Layers: it

- **Given** `ser_1` is `proposed` with an `awaiting_approval` run
- **When** approve A is _held at its lock_ while approve B commits
- **Then** B answers `{ ok: true }` and A answers `CONFLICT`
- **And** exactly one resume job was enqueued and `ser_1` is approving

#### Scenario REQ-series-008.S5: Approve of a cancelled run is refused

Proves: N4
Layers: ut

- **Given** `ser_1` reads `proposed` with `reviewRun.passed: true`, but its active run `run_1` is `cancelled`
- **When** the owner calls `approvePlan`
- **Then** the API answers `CONFLICT`, no resume job is enqueued and `ser_1` is unchanged

#### Scenario REQ-series-008.S6: Approve is refused outside proposed

Proves: M5, N2
Layers: ut, api-e2e

- **Given** series in `none`, `drafting`, `approved` and `failed`
- **When** the owner calls `approvePlan` on each
- **Then** each answers `CONFLICT`, no resume job is enqueued and each series keeps its status

---

### REQ-series-009: Rework with owner notes supersedes the active run and preserves started episodes

- **v3 sources**: `[REQ-review-anytime]`, `[DES-one-chain]`, `[PRM-series-revise]`, `[REQ-no-lost-work]`, `[REQ-no-dead-items]`
- **Description**: Rework is the owner's "no, do it again like this" on a series that has a plan or a running plan run (it is also how a proposed plan is rejected). It supersedes the active run, whatever its state, and starts a new rework run.
- **MUST**:
  - M1. `reworkPlan` is allowed when the _locked_ series is `proposed`, `approved`, `failed` or `drafting` (also approving); in `none` it answers `CONFLICT` ("Generate a plan first").
  - M2. In one transaction it creates a new run (row + `queued` event), stores `planStatus: "drafting"`, the new `activeRunId` and _plan thread_, `reviewRun: null`, `failedTask: null`, `failedError: null`; after commit it enqueues `series-plan:start` with `mode: "rework"`, the trimmed `ownerNotes`, `previousPlan` and `lockedEpisodes` (the episodes whose status is not `planned`), all read from the locked row.
  - M3. In the same transaction a previous active run that is not terminal (queued, running or `awaiting_approval`) becomes `cancelled` with a terminal `cancelled` event; after commit the API publishes that event and a `cancel` control message for it.
  - M4. When the reworked plan is materialized, only `planned` episodes are replaced; every other episode is kept unchanged.
  - M5. Materialize keeps the `order` of every kept episode and numbers the new slate `max(kept order, 0) + 1, + 2, …` in slate order.
  - M6. Empty notes (after trimming) answer `BAD_REQUEST`.
- **MUST NOT**:
  - N1. Rework never leaves the previous run `running`, `queued` or `awaiting_approval`, and a resume job for it never materializes.
  - N2. Rework never deletes or changes an episode whose status is not `planned`.
  - N3. No two episodes of a series ever share an `order`.
  - N4. A refused rework writes nothing: no run, no job, no cancel.

#### Scenario REQ-series-009.S1: Reworking an approved plan enqueues a rework run with notes, previous plan and locked episodes

Proves: M2
Layers: ut, api-e2e, web-e2e

- **Given** `ser_1` is `approved` with a plan, an episode `ep_started` (`status: "scripting"`) and a `planned` episode
- **When** the owner calls `series.reworkPlan({ seriesId: "ser_1", notes: "Focus more on 2024 SEC filings" })`
- **Then** `ser_1` is `drafting` with a new active run, and one `series-plan:start` job has `mode: "rework"`, those notes, `previousPlan` and `lockedEpisodes` holding only `ep_started`

#### Scenario REQ-series-009.S2: Rework of a proposed plan closes the paused run

Proves: M3, N1
Layers: ut, api-e2e

- **Given** `ser_1` is `proposed`, paused on `run_1` (`awaiting_approval`)
- **When** the owner reworks it
- **Then** `run_1` is `cancelled` with a last event `cancelled`, the cancelled event and a cancel control for `run_1` were published, and `ser_1`'s active run is the new run
- **And** a resume job for `run_1` delivered afterwards materializes nothing and appends no event

#### Scenario REQ-series-009.S3: Rework while a plan run is drafting supersedes it

Proves: M1, M3, N1
Layers: ut, api-e2e, web-e2e

- **Given** `ser_1` is `drafting` on `run_1` (`running`)
- **When** the owner reworks it
- **Then** the call succeeds, `run_1` is `cancelled` with a terminal `cancelled` event, and `ser_1` is `drafting` on a new run with `mode: "rework"`

#### Scenario REQ-series-009.S4: Rework is refused on a series with no plan

Proves: M1, N4
Layers: ut, api-e2e

- **Given** `ser_1` is in `none`
- **When** the owner calls `reworkPlan` with notes
- **Then** the API answers `CONFLICT` and no run, job or cancel exists

#### Scenario REQ-series-009.S5: Materializing a reworked plan preserves started episodes (Postgres)

Proves: M4, N2
Layers: it

- **Given** `ser_1` has `ep_started` (`status: "scripting"`, `order: 1`) and two `planned` episodes, and a rework run is approving
- **When** the worker materializes the reworked slate of 2 ideas
- **Then** `ep_started` is unchanged (same id, fields, status, order) and the old `planned` episodes are gone

#### Scenario REQ-series-009.S6: New episodes never reuse a kept episode's order (Postgres)

Proves: M5, N3
Layers: it

- **Given** `ser_1` keeps `ep_started` with `order: 2`
- **When** a reworked slate of 3 ideas is materialized
- **Then** the new episodes have orders `3, 4, 5` in slate order and every order of `ser_1` is distinct

#### Scenario REQ-series-009.S7: Empty rework notes are refused

Proves: M6, N4
Layers: ut, api-e2e

- **Given** `ser_1` is `approved`
- **When** the owner calls `reworkPlan` with notes `"   "`
- **Then** the API answers `BAD_REQUEST`, and `ser_1`, its runs and the queue are unchanged
