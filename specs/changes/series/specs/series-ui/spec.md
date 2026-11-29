# Capability: Series UI

## Requirements

### REQ-series-013: Series list on channel detail and create/delete with action toasts

- **v3 sources**: `[DEF-series]`, `[REQ-action-feedback]`, `[RULE-action-toast]`, `[REQ-clean-layers]`
- **Description**: The `/channels/$channelId` route renders a **Series** section (`ChannelSeriesSection` in `features/series-list`, composed in the route file so features never import each other) listing all series on that channel with title link to `/channels/$channelId/series/$seriesId`, plan status badge (`None` / `Drafting` / `Proposed` / `Approved` / `Failed`), planned episode count, and a "New series" form (`title`, `topic`, `episodeCount`). Every async series mutation uses Stage 1's `useActionToast` so the user gets an immediate pending toast that settles to success or error.

#### Scenario: Create a new series from the channel page with toast feedback

- **Given** the owner is on `/channels/ch_1`
- **When** the owner fills the "New series" form with title `"SEC Deep Dives"`, topic `"Annual 10-K red flags"`, episode count `5`, and submits
- **Then** a pending toast appears immediately, settles to a success toast when `series.create` resolves, and `"SEC Deep Dives"` appears in the channel's Series list with status badge `"None"` and a link to `/channels/ch_1/series/<id>`

---

### REQ-series-014: Series detail page with plan, scoped checklist, custom fields, and planned episodes

- **v3 sources**: `[DEF-series-plan]`, `[RULE-checklist-gate]`, `[REQ-custom-fields]`, `[REQ-clean-layers]`
- **Description**: Route `/channels/$channelId/series/$seriesId` renders `SeriesDetailPage` (`features/series-detail`) with layered cards:
  1. **Header**: series title, link back to `/channels/$channelId`, plan status badge, Edit/Delete actions.
  2. **Series Plan Card**: displays `premise` and `promise`, a **Generate Plan** button (disabled with the channel's `planValidation.refusal` message when the channel output plan is invalid), an **Approve Plan** button (shown only when `planStatus === "proposed"` and `reviewRun.passed === true`), and a **Rework** form (owner notes).
  3. **Checklist Card**: displays **only** this series' own `series-plan` checklist criteria with pass/fail ticks and reviewer notes from the latest review round — never any other item's checklist (`[RULE-checklist-gate]`).
  4. **Planned Episodes Card**: displays the ordered list of planned episodes (`#1..N`, title, question, pitch, `Planned` badge; no production triggers).
  5. **Series Custom Fields Card**: displays active `series`-level custom field definitions and lets the owner save values via `channels.setFieldValues` with toast feedback.

#### Scenario: Series detail shows proposed plan, only its own checklist, and Approve/Rework controls

- **Given** series `ser_1` has `planStatus: "proposed"`, `reviewRun.passed: true` with 4 ticked checklist items, and 3 proposed episode ideas
- **When** the owner opens `/channels/ch_1/series/ser_1`
- **Then** the page renders the series `premise`, `promise`, and the 4 checklist items scoped only to `ser_1` (all ticked)
- **And** both **Approve Plan** and **Rework** controls are available
- **When** the owner clicks **Approve Plan**
- **Then** a pending toast appears, `series.approvePlan` is called, and once approved the Planned Episodes card displays the 3 ordered episodes with `"Planned"` badges

#### Scenario: Unapproved checklist disables Approve Plan

- **Given** series `ser_1` has `planStatus: "failed"` and `reviewRun.passed: false` with 1 unticked checklist item
- **When** the owner opens `/channels/ch_1/series/ser_1`
- **Then** the Checklist Card shows the unticked item with its reviewer note
- **And** no **Approve Plan** button is offered

---

### REQ-series-015: Live SSE job progress, failure task naming, and targeted Retry in UI

- **v3 sources**: `[RULE-steps-shown]`, `[REQ-action-feedback]`
- **Description**: While `ser_1.planStatus === "drafting"`, `SeriesDetailPage` subscribes to `series.planEvents({ seriesId })` over SSE and renders live step progress (current task name and recent step events) directly on the series item, refreshing series state when the run pauses or terminates. When `planStatus === "failed"`, the page displays the exact `failedTask` name and `failedError` alongside a **Retry** button that calls `series.retryPlanTask({ seriesId })` (disabled only while the retry call itself is in flight).

#### Scenario: Live SSE steps render while drafting and update when awaiting approval

- **Given** series `ser_1` is in `planStatus: "drafting"`
- **When** `series.planEvents` streams `step` (`series.plan.draft`), `step` (`series.plan.review`), and `awaiting_approval`
- **Then** the UI displays the live task names as they arrive and transitions to showing the proposed plan and **Approve Plan** button upon `awaiting_approval`

#### Scenario: Failed series shows exact failedTask name and targeted Retry button

- **Given** series `ser_1` is in `planStatus: "failed"` with `failedTask: "series.plan.review"` and `failedError: "Model timeout"`
- **When** the owner opens `/channels/ch_1/series/ser_1`
- **Then** the failure banner displays `"series.plan.review"` and `"Model timeout"` with a **Retry** button
- **When** the owner clicks **Retry**
- **Then** `series.retryPlanTask({ seriesId: "ser_1" })` is called with toast feedback
