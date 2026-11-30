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
Layers: ut, web-e2e, ui, visual

- **Given** the owner is on `/channels/ch_1`
- **When** the owner submits the "New series" form with title `"SEC Deep Dives"`, topic `"Annual 10-K red flags"` and 5 episodes
- **Then** a pending toast appears at once and settles to success, and `"SEC Deep Dives"` appears with badge `"None"` and a link to `/channels/ch_1/series/<id>`

#### Scenario REQ-series-013.S2: A refused create adds nothing

Proves: N1
Layers: ut, ui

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
Layers: ut, web-e2e, ui, visual

- **Given** `ser_1` is `proposed` with `reviewRun.passed: true` (4 ticked items) and 3 ideas
- **When** the owner opens `/channels/ch_1/series/ser_1`
- **Then** the page shows the `premise`, `promise`, the 4 items of `ser_1` (all ticked), the custom fields and the **Approve Plan** and **Rework** controls

#### Scenario REQ-series-014.S2: Unapproved checklist disables Approve Plan

Proves: M2, N1
Layers: ut, ui, visual

- **Given** `ser_1` is `failed` with `reviewRun.passed: false` and 1 unticked item
- **When** the owner opens the page
- **Then** the checklist card shows the unticked item with its note and no **Approve Plan** is offered

#### Scenario REQ-series-014.S3: Approve shows the approving state, then the episodes the server materialized

Proves: M3, N2
Layers: ut, web-e2e, ui, visual

- **Given** `ser_1` is `proposed` and the server answers approve by moving it to `drafting` (no episodes yet)
- **When** the owner clicks **Approve Plan**
- **Then** the page shows `Drafting`, no **Approve Plan** and no episodes
- **When** the stream delivers `completed` and the server then reports `approved` with 3 episodes
- **Then** the page shows `Approved` and the 3 episodes, with **Rework** and without **Approve Plan**, **Generate Plan** or **Retry**

#### Scenario REQ-series-014.S4: A series with no plan offers Generate Plan only

Proves: M4, N1
Layers: ut, web-e2e, ui, visual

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
  - M4. When the stream closes or throws before the run's terminal event, and also when the first subscribe throws, the page reconnects for the same run with `afterSeq` = the highest seq of that run it has seen (no `afterSeq` when it has seen none), with backoff (first retry within 500 ms, each wait doubling, at most 5 s apart). It keeps reconnecting, including after a failed reconnect and after a stream that opened and then closed with no event (any number of times in a row), for as long as the series it shows is `drafting` on that run and the run has no terminal event; before each reconnect it re-reads the series. The backoff wait goes back to its first value only after a stream delivered an event; a stream that opened and closed empty does not reset it.
  - M5. **Rework** (notes + submit) is offered while the plan is `drafting`, `proposed`, `approved` or `failed`.
  - M6. While ANY series action is pending (update, delete, start, approve, rework, retry, custom-field save), EVERY series action control is disabled: **Edit**, **Save changes**, **Delete series**, **Generate Plan**, **Approve Plan**, **Rework Plan**, **Retry** and **Save custom fields**; a click on any of them sends nothing.
  - M7. After a confirmed action, if re-reading the series fails, the toast says `<success>, but refresh failed: <reason>` and is not an error toast.
  - M8. While a reconnect is pending (between a closed or failed stream and the next open stream), the page shows the status `Reconnecting to live updates…`; it is removed once a stream is open again.
  - M9. The page keeps, per run id, the highest seq it has seen of that run, across state changes of the series (drafting → proposed → approving). After **Approve** (the same run resumes) it subscribes with `afterSeq` = that seq.
  - M10. An event of a run with `seq` at or below the highest seq already seen for that run is dropped: it never changes the shown state, never re-reads the series and never ends live updates.
  - M11. An `awaiting_approval` received while the shown series is `drafting` re-reads the series and ends live updates only when the re-read no longer reports `drafting` on that run; when it still does (an approve already resumed the run), the page keeps following the stream.
  - M12. The page follows exactly one run, the `activeRunId` of the series it shows. It ignores any streamed event whose `runId` is not that run: it does not show it, does not count its `seq` for any run, and does not end or reset live updates for it. Instead it re-reads the series. When the re-read reports another active run, the page follows that run as M3 says (drops the old run's events, subscribes without `afterSeq`).
  - M13. **Re-read after any action error.** After ANY series action returns an error (update, delete, start, approve, rework, retry, custom-field save), the page re-reads the series (`series.get`) and shows the server's current state (for example, `failed` with `failedTask`, `failedError` and **Retry** when a failed enqueue moved the series to `failed` after commit). If that re-read also fails, the page reports that the refresh failed along with the re-read error's reason.
- **MUST NOT**:
  - N1. **Retry** is not offered for a _checklist-exhausted failure_; the page points to **Rework** instead.
  - N2. No event of a previous run is shown as the current run's progress.
  - N3. No event is shown twice.
  - N4. A confirmed action is never reported as failed.
  - N5. After **Approve**, the page never stays on `Drafting` once the stream delivered the run's terminal event and the server reports `approved`.
  - N6. Live updates never stop for good while the shown series is `drafting` on a run that is not terminal (no silent freeze after a network error, and none after a stream that closed with no event).
  - N7. An event of another run never changes what the page shows for the followed run: no step, status, `seq` or terminal state of the other run is shown under it.
  - N8. After a series action returns an error, the page never silently stays on stale pre-action state when the server's state changed, and never hides a failed re-read after an action error.

#### Scenario REQ-series-015.S1: Live steps render while drafting and the page updates on awaiting approval

Proves: M1
Layers: ut, web-e2e, ui, visual

- **Given** `ser_1` is `drafting`
- **When** the stream delivers `step` (`series.plan.draft`), `step` (`series.plan.review`) and `awaiting_approval`
- **Then** the page shows the task names as they arrive and then the proposed plan with **Approve Plan**

#### Scenario REQ-series-015.S2: A failed series shows the exact failedTask and a targeted Retry

Proves: M2
Layers: ut, ui, visual

- **Given** `ser_1` is `failed` with `failedTask: "series.plan.review"` and `failedError: "Model timeout"`
- **When** the owner opens the page and clicks **Retry**
- **Then** the banner shows `"series.plan.review"` and `"Model timeout"`, and `series.retryPlanTask({ seriesId: "ser_1" })` is called with toast feedback

#### Scenario REQ-series-015.S3: A checklist-exhausted failure points to Rework, not Retry

Proves: N1
Layers: ut, ui, visual

- **Given** `ser_1` failed checklist-exhausted
- **When** the owner opens the page
- **Then** no **Retry** button is shown and the banner names **Rework Plan**

#### Scenario REQ-series-015.S4: After Retry the page follows the new run only

Proves: M3, N2
Layers: ut, ui

- **Given** the page showed run `run_1`'s steps and its `failed` event
- **When** the owner clicks **Retry** and the server reports `drafting` on `run_2`
- **Then** the page subscribes for `run_2` without `afterSeq`, and shows only `run_2`'s steps

#### Scenario REQ-series-015.S5: A dropped stream reconnects after the last seen event

Proves: M4, N3
Layers: ut, web-e2e, ui

- **Given** `ser_1` is `drafting` and the stream delivered seq `1..3`, then closed without a terminal event
- **When** the page reconnects
- **Then** it calls `series.planEvents({ seriesId: "ser_1", afterSeq: 3 })` and shows seq `4` once, with no step shown twice

#### Scenario REQ-series-015.S6: Rework is offered while a plan run is drafting

Proves: M5
Layers: ut, web-e2e, ui, visual

- **Given** `ser_1` is `drafting`
- **When** the owner opens the page, enters notes and submits **Rework Plan**
- **Then** `series.reworkPlan` is called with those notes and the page then follows the new run

#### Scenario REQ-series-015.S7: A second click while an action is pending sends nothing

Proves: M6
Layers: ut, ui

- **Given** `ser_1` is `proposed` and the approve call is pending
- **When** the owner clicks **Approve Plan** again and tries **Delete series**
- **Then** the controls are disabled and exactly one call (the approve) reached the server

#### Scenario REQ-series-015.S8: A failed re-read after a confirmed action is not shown as a failed action

Proves: M7, N4
Layers: ut, ui, visual

- **Given** `ser_1` is `proposed`, approve succeeds on the server and the following `series.get` fails with `"Network down"`
- **When** the owner clicks **Approve Plan**
- **Then** the toast reads `Plan approved, but refresh failed: Network down` and no error toast is shown

#### Scenario REQ-series-015.S9: After Approve the page resubscribes after the last seq it saw and reaches Approved

Proves: M9, M10, N5
Layers: ut, web-e2e

- **Given** the owner watches `ser_1` drafting on `run_1`; the server's stream (a real replay: stored events with `seq > afterSeq`, then live ones) delivers `queued` … `step(series.plan.review)` and `awaiting_approval` (seq 5), and the page shows **Approve Plan**
- **When** the owner clicks **Approve Plan** and the server then emits `resumed`, `step(series.plan.materialize)` and `completed` and reports `approved` with 2 episodes
- **Then** the page's subscription after the approve has `afterSeq: 5`, no event with seq ≤ 5 changes what is shown, and the page shows `Approved` with the 2 episodes

#### Scenario REQ-series-015.S10: Opened on a proposed plan, the replayed awaiting_approval does not freeze the page after Approve

Proves: M11, N5
Layers: ut, web-e2e

- **Given** `ser_1` is `proposed` on `run_1` whose stored events end with `awaiting_approval` (seq 5), and the owner opens the page (it has seen no event of `run_1`)
- **When** the owner clicks **Approve Plan**; the page subscribes and the server replays seq 1–5, then emits `resumed`, `step(series.plan.materialize)` and `completed` and reports `approved`
- **Then** the page shows the live `series.plan.materialize` step and then `Approved` with the episodes, without a reload

#### Scenario REQ-series-015.S11: Every action control is disabled while any action is pending

Proves: M6
Layers: ut, ui, visual

- **Given** `ser_1` with a series custom field, in case A `failed` by a task failure (Generate, Rework, Retry, Edit, Delete and both saves shown, the edit form open), in case B `proposed` (Approve, Rework, Edit, Delete and both saves shown)
- **When** each action in turn is pending (A: update, delete, start, rework, retry, custom-field save; B: approve)
- **Then** every other shown action control is disabled, and clicking each sends no call

#### Scenario REQ-series-015.S12: A failed reconnect is retried with backoff and the page shows that it is reconnecting

Proves: M4, M8, N6
Layers: ut, ui, visual

- **Given** `ser_1` is `drafting` on `run_1` and the stream delivered seq 1–3, then closed without a terminal event
- **When** the reconnect throws `"Network down"` and the next reconnect succeeds and delivers seq 4
- **Then** `Reconnecting to live updates…` is shown while no stream is open, the page calls `series.planEvents({ seriesId: "ser_1", afterSeq: 3 })` again after the failure, shows seq 4 once, and removes the reconnecting status

#### Scenario REQ-series-015.S13: A failed first subscribe is retried

Proves: M4, N6
Layers: ut

- **Given** `ser_1` is `drafting` on `run_1` and the first `series.planEvents` call throws `"Network down"`
- **When** the page retries
- **Then** it calls `series.planEvents({ seriesId: "ser_1" })` again, and shows the `step` the new stream delivers

#### Scenario REQ-series-015.S14: A reopened stream that closes with no event keeps reconnecting with backoff

Proves: M4, M8, N6
Layers: ut

- **Given** `ser_1` is `drafting` on `run_1`. The stream delivered seq 1–2 and closed without a terminal event, and the page reconnected with `afterSeq: 2`
- **When** that reconnected stream opens and then closes with no event (an API restart or a proxy idle timeout), and the next one opens and delivers seq 3
- **Then** `Reconnecting to live updates…` is shown while no stream is open, the page calls `series.planEvents({ seriesId: "ser_1", afterSeq: 2 })` again, shows seq 3's step once, and removes the reconnecting status
- **And** in a second case, where every reconnected stream opens and closes empty, the page keeps calling `series.planEvents` with `afterSeq: 2` and backs off between calls: at most 5 calls in the first 2.5 s after the first close, and still more calls after that

#### Scenario REQ-series-015.S15: An event from another run is ignored and the page re-reads the series

Proves: M12, N2, N7
Layers: ut

- **Given** the page shows `ser_1` `drafting` on `run_1`, and its stream delivered `run_1`'s seq 1–3 (the last one `step(series.plan.draft)`)
- **When** the same stream delivers `step(series.plan.revise)` with `runId: "run_2"` and seq 6 (a rework in another tab made `run_2` active between the page's re-read and its subscribe), and the re-read of the series then reports `drafting` on `run_2`
- **Then** `series.plan.revise` is never shown as `run_1`'s progress, and the page re-reads the series after the foreign event
- **And** the page then subscribes for `run_2` without `afterSeq`, and shows only `run_2`'s events from that stream

#### Scenario REQ-series-015.S16: After a series action returns an error, the page re-reads and shows the server state (or reports the failed re-read)

Proves: M13, N8
Layers: ut, web-e2e, ui, visual

- **Given** `ser_1` in four cases:
  - case A (`none`): `series.startPlan` rejects with `"redis down"` after the server moved `ser_1` to `failed` (`failedTask: "series.plan.draft"`, `failedError: "Could not queue the job: redis down"`);
  - case B (`approved`): `series.reworkPlan` rejects with `"redis down"` after the server moved `ser_1` to `failed` (`failedTask: "series.plan.draft"`, `failedError: "Could not queue the job: redis down"`);
  - case C (`failed` on `series.plan.review` with error `"Model timeout"`): `series.retryPlanTask` rejects with `"redis down"` after the server moved `ser_1` to `failed` on a new run (`failedTask: "series.plan.review"`, `failedError: "Could not queue the job: redis down"`);
  - case D (`none`): `series.startPlan` rejects with `"redis down"` and the follow-up `series.get` re-read also rejects with `"Network down"`.
- **When** the owner triggers **Generate Plan** (A, D), submits **Rework Plan** (B), or clicks **Retry** (C)
- **Then** in cases A, B and C, the page re-reads `series.get` after the error, displays the error toast, and shows the server's `Failed` state with `failedTask`, `"Could not queue the job: redis down"`, and the **Retry** button (never staying on the stale pre-action state)
- **And** in case D, the page reports that the refresh failed along with `"Network down"`
