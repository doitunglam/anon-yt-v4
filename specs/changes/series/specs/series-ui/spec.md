# Capability: Series UI

Terms in _italics_ are defined in `design.md → Definitions`.

## Requirements

### REQ-series-013: Series list on channel detail and create with action toasts

- **v3 sources**: `[DEF-series]`, `[REQ-action-feedback]`, `[RULE-action-toast]`, `[REQ-clean-layers]`, `[REQ-easy-ui]`
- **Description**: `/channels/$channelId` renders a **Series** section (`ChannelSeriesSection`, composed in the route file) listing the channel's series with a title link to `/channels/$channelId/series/$seriesId`, a plan status badge (`None` / `Drafting` / `Proposed` / `Approved` / `Failed`), the planned episode count and a "New series" form.
- **MUST**:
  - M1. The section lists every series of the channel with its link, status badge and planned episode count.
  - M2. Submitting the form shows a pending toast at once, then a success toast, and the new series appears from the server's list.
- **MUST NOT**:
  - N1. A refused create shows an error toast that stays, and no series is added to the list.

#### Scenario REQ-series-013.S1: Create a new series from the channel page with toast feedback

Proves: M1, M2

- **Given** the owner is on `/channels/ch_1`
- **When** the owner submits the "New series" form with title `"SEC Deep Dives"`, topic `"Annual 10-K red flags"` and 5 episodes
- **Then** a pending toast appears at once and settles to success, and `"SEC Deep Dives"` appears with badge `"None"` and a link to `/channels/ch_1/series/<id>`

#### Scenario REQ-series-013.S2: A refused create adds nothing

Proves: N1

- **Given** the owner is on `/channels/ch_1` and the server refuses the create with `BAD_REQUEST`
- **When** the owner submits the form
- **Then** an error toast with the server's message stays on screen and the list still has no new series

---

### REQ-series-014: Series detail page with plan, scoped checklist, custom fields and planned episodes

- **v3 sources**: `[DEF-series-plan]`, `[RULE-checklist-gate]`, `[REQ-custom-fields]`, `[REQ-clean-layers]`, `[REQ-easy-ui]`, `[REQ-action-feedback]`
- **Description**: `/channels/$channelId/series/$seriesId` renders `SeriesDetailPage` with header, plan card, checklist card, planned episodes card and series custom fields card.
- **MUST**:
  - M1. The page shows the series' `premise`, `promise`, its own checklist items with ticks and notes from the latest round, its ordered planned episodes (`#1..N`, `Planned` badge) and its active `series`-level fields.
  - M2. **Approve Plan** is shown only when `planStatus === "proposed"` and `reviewRun.passed === true`.
  - M3. After an approve is confirmed the page shows the server's state: `Drafting` with the live progress card and no **Approve Plan**, then the episodes once the server reports them.
  - M4. **Generate Plan** is offered only in `none` and `failed`; it is disabled with the channel's `planValidation.refusal` when the channel plan is invalid.
- **MUST NOT**:
  - N1. No **Approve Plan** is offered for a failed or unpassed plan.
  - N2. The page never shows `Approved` or episodes before the server reports them (no optimistic approve).
  - N3. The checklist card never shows another item's checklist.

#### Scenario REQ-series-014.S1: Series detail shows the proposed plan and only its own checklist

Proves: M1, N3

- **Given** `ser_1` is `proposed` with `reviewRun.passed: true` (4 ticked items) and 3 ideas
- **When** the owner opens `/channels/ch_1/series/ser_1`
- **Then** the page shows the `premise`, `promise`, the 4 items of `ser_1` (all ticked), the custom fields and the **Approve Plan** and **Rework** controls

#### Scenario REQ-series-014.S2: Unapproved checklist disables Approve Plan

Proves: M2, N1

- **Given** `ser_1` is `failed` with `reviewRun.passed: false` and 1 unticked item
- **When** the owner opens the page
- **Then** the checklist card shows the unticked item with its note and no **Approve Plan** is offered

#### Scenario REQ-series-014.S3: Approve shows the approving state, then the episodes the server materialized

Proves: M3, N2

- **Given** `ser_1` is `proposed` and the server answers approve by moving it to `drafting` (no episodes yet)
- **When** the owner clicks **Approve Plan**
- **Then** the page shows `Drafting`, no **Approve Plan** and no episodes
- **When** the stream delivers `completed` and the server then reports `approved` with 3 episodes
- **Then** the page shows `Approved` and the 3 episodes, with **Rework** and without **Approve Plan**, **Generate Plan** or **Retry**

#### Scenario REQ-series-014.S4: A series with no plan offers Generate Plan only

Proves: M4, N1

- **Given** `ser_1` is in `none` on a channel whose plan is valid, and `ser_2` is in `none` on a channel whose plan is refused with `"No outputs"`
- **When** the owner opens each page
- **Then** `ser_1` offers **Generate Plan**, **Edit** and **Delete series** and no **Approve Plan**, **Rework** or **Retry**, and opens no stream; clicking **Generate Plan** calls `series.startPlan`
- **And** `ser_2`'s **Generate Plan** is disabled and shows `"No outputs"`

---

### REQ-series-015: Live progress, failure task naming, Retry, Rework and pending actions in the UI

- **v3 sources**: `[RULE-steps-shown]`, `[REQ-action-feedback]`, `[REQ-easy-ui]`, `[REQ-review-anytime]`, `[REQ-no-dead-items]`
- **Description**: While a series is `drafting` the page streams its active run and shows live steps. A failure shows the exact task and error with a targeted **Retry** (task failures) or a pointer to **Rework** (checklist failures).
- **MUST**:
  - M1. While `drafting`, the page subscribes to `series.planEvents` for the active run, shows each task name as it arrives, and re-reads the series on `awaiting_approval` and on the terminal event.
  - M2. When `failed`, the page shows `failedTask` and `failedError`; a task failure offers **Retry**, which calls `series.retryPlanTask` with toast feedback.
  - M3. When `activeRunId` changes (retry, rework), the page drops the previous run's live events and subscribes to the new run without `afterSeq`.
  - M4. When the stream closes before a terminal event, the page reconnects for the same run with `afterSeq` = the last seq it showed.
  - M5. **Rework** (notes + submit) is offered while the plan is `drafting`, `proposed`, `approved` or `failed`.
  - M6. While any series action is pending, every series action control is disabled; a second click sends nothing.
  - M7. After a confirmed action, if re-reading the series fails, the toast says `<success>, but refresh failed: <reason>` and is not an error toast.
- **MUST NOT**:
  - N1. **Retry** is not offered for a _checklist-exhausted failure_; the page points to **Rework** instead.
  - N2. No event of a previous run is shown as the current run's progress.
  - N3. No event is shown twice.
  - N4. A confirmed action is never reported as failed.

#### Scenario REQ-series-015.S1: Live steps render while drafting and the page updates on awaiting approval

Proves: M1

- **Given** `ser_1` is `drafting`
- **When** the stream delivers `step` (`series.plan.draft`), `step` (`series.plan.review`) and `awaiting_approval`
- **Then** the page shows the task names as they arrive and then the proposed plan with **Approve Plan**

#### Scenario REQ-series-015.S2: A failed series shows the exact failedTask and a targeted Retry

Proves: M2

- **Given** `ser_1` is `failed` with `failedTask: "series.plan.review"` and `failedError: "Model timeout"`
- **When** the owner opens the page and clicks **Retry**
- **Then** the banner shows `"series.plan.review"` and `"Model timeout"`, and `series.retryPlanTask({ seriesId: "ser_1" })` is called with toast feedback

#### Scenario REQ-series-015.S3: A checklist-exhausted failure points to Rework, not Retry

Proves: N1

- **Given** `ser_1` failed checklist-exhausted
- **When** the owner opens the page
- **Then** no **Retry** button is shown and the banner names **Rework Plan**

#### Scenario REQ-series-015.S4: After Retry the page follows the new run only

Proves: M3, N2

- **Given** the page showed run `run_1`'s steps and its `failed` event
- **When** the owner clicks **Retry** and the server reports `drafting` on `run_2`
- **Then** the page subscribes for `run_2` without `afterSeq`, and shows only `run_2`'s steps

#### Scenario REQ-series-015.S5: A dropped stream reconnects after the last seen event

Proves: M4, N3

- **Given** `ser_1` is `drafting` and the stream delivered seq `1..3`, then closed without a terminal event
- **When** the page reconnects
- **Then** it calls `series.planEvents({ seriesId: "ser_1", afterSeq: 3 })` and shows seq `4` once, with no step shown twice

#### Scenario REQ-series-015.S6: Rework is offered while a plan run is drafting

Proves: M5

- **Given** `ser_1` is `drafting`
- **When** the owner opens the page, enters notes and submits **Rework Plan**
- **Then** `series.reworkPlan` is called with those notes and the page then follows the new run

#### Scenario REQ-series-015.S7: A second click while an action is pending sends nothing

Proves: M6

- **Given** `ser_1` is `proposed` and the approve call is pending
- **When** the owner clicks **Approve Plan** again and tries **Delete series**
- **Then** the controls are disabled and exactly one call (the approve) reached the server

#### Scenario REQ-series-015.S8: A failed re-read after a confirmed action is not shown as a failed action

Proves: M7, N4

- **Given** `ser_1` is `proposed`, approve succeeds on the server and the following `series.get` fails with `"Network down"`
- **When** the owner clicks **Approve Plan**
- **Then** the toast reads `Plan approved, but refresh failed: Network down` and no error toast is shown
