# Capability: Series UI (Studio desk)

Owner decisions: [Phase 2 answers](/home/lam/orca/briefs/anon-yt-v4-r8/phase2-decisions.md), [round 8](/home/lam/orca/briefs/anon-yt-v4-r8/decisions.md), and [round 7](/home/lam/orca/briefs/anon-yt-v4-r7/decisions.md). D13 and D15 override older shell and tooltip wording; D10 overrides fade in resting attribute cells. See [guideline additions](../../guideline-additions.md) for the proposed dialog rule and API gate changes.

## Core Stage 2 Requirements

### REQ-series-013: Series list and create with action toasts

- **Description**: The list is its own page at `/channels/$channelId/series`; channel detail has no Series section.
- **MUST**:
  - M1. List the selected channel's series with status and detail links.
  - M2. Create once, close on success, show `Series created` on the page, and navigate to or focus the created series.
- **MUST NOT**:
  - N1. A refused create must not add a series; preserve the draft and show a specific error.

#### Scenario REQ-series-013.S1: Create a series from the list

Proves: M1, M2
Layers: ut, web-e2e, ui, visual

- **Given** the Series list for a selected channel
- **When** the owner creates a valid series
- **Then** the dialog closes, the page shows `Series created`, and the created series is navigated to or focused

#### Scenario REQ-series-013.S2: A refused create adds nothing

Proves: N1
Layers: ut, ui

- **Given** a server refusal
- **When** the owner submits New series
- **Then** the draft remains, a specific error is shown, and no series is added

### REQ-series-014: Series detail page with plan, scoped checklist, custom fields and planned episodes

- **v3 sources**: `[DEF-series-plan]`, `[RULE-checklist-gate]`, `[REQ-custom-fields]`, `[REQ-clean-layers]`, `[REQ-easy-ui]`, `[REQ-action-feedback]`, `[RULE-entity-profile]`, `[RULE-edit-in-modal]`
- **Checklist**: `A1`, `A2`, `A3`, `A6`, `B1`, `B2`, `C1`, `C4`, `D1`, `D2`, `D3`, `G1`, `G5`, `H2`, `H3`, `H5` — passes `docs/ui-checklist.md` on `/channels/$channelId/series/$seriesId`
- **Example map**:
  - **Rules**: M1–M5, N1–N3 below.
  - **Examples**:
    - Proposed series with passing 4-item checklist shows profile header (title, `Proposed` dot pill, topic, active series-level fields), `ActivityZone` (`Review plan` → `#series-plan`), `Series plan` card (`Premise`, `Viewer promise`, `Proposed slate`, `Approve plan`, `Rework plan`), `Checklist` card (only this series' 4 ticked checks), and empty `Planned episodes` card (`No planned episodes yet`).
    - Failed checklist-exhausted series shows unticked check(s) with notes and offers no `Approve plan` and no `Retry`.
    - Approving moves UI to `Drafting` with live `ActivityZone` and no `Approve plan` / no episodes until the server reports `approved` with episodes.
    - Series in `none` on valid channel offers `Generate plan`, `Edit series`, and the inline trash icon named `Delete series…`; on invalid channel (`"No outputs"`), `Generate plan` is disabled and shows `"Channel output plan is not ready: No outputs"`.
  - **Questions**: None.
- **Description**: `/channels/$channelId/series/$seriesId` renders `SeriesDetailPage` on the Studio desk entity template (no `Breadcrumbs`: the sidebar `Series` row stays active on series detail and is the way back to the list): profile `EntityHeader` (with read-only series-level custom fields at the top), conditional `SeriesActivityZone`, `Series plan` card, scoped `Checklist` card, and `Planned episodes` card, with `Edit series` and `Rework plan` opening in `EditorModal` overlays.
- **MUST**:
  - M1. The page shows the series' `premise`, `promise`, and proposed slate in `Series plan`, its own checklist items with ticks and notes from the latest round in `Checklist`, its ordered planned episodes (`#1..N`, `Planned` dot pill) in `Planned episodes`, and its active `series`-level fields in the profile `EntityHeader` (editable via `Edit series` `Modal`).
  - M2. **Approve plan** is shown only when `planStatus === "proposed"` and `reviewRun.passed === true`.
  - M3. After an approve is confirmed the page shows the server's state: `Drafting` with the live `ActivityZone` and no **Approve plan**, then the episodes once the server reports them.
  - M4. **Generate plan** is offered only in `none` and `failed`; it is disabled with the channel's `planValidation.refusal` when the channel plan is invalid.
  - M5. The page renders no `Breadcrumbs`. The sidebar `Series` row is the active page (`aria-current="page"`) on series detail and links back to `/channels/$channelId/series`; the header channel dropdown already shows the channel (D15).
- **MUST NOT**:
  - N1. No **Approve plan** is offered for a failed or unpassed plan.
  - N2. The page never shows `Approved` or materialized episodes before the server reports them (no optimistic approve).
  - N3. The checklist card never shows another item's checklist.

#### Scenario REQ-series-014.S1: Series detail shows the proposed plan and only its own checklist

Proves: M1, N3
Layers: ut, web-e2e, ui, visual

- **Given** `ser_1` is `proposed` with `reviewRun.passed: true` (4 ticked items), 3 episode ideas in `plan.episodes`, and 2 active series-level custom fields
- **When** the owner opens `/channels/ch_1/series/ser_1`
- **Then** the page shows the series-level fields in the profile `EntityHeader`, the `premise`, `promise`, and 3 proposed ideas in `Series plan`, the 4 ticked items of `ser_1` (and no neighbour checklist) in `Checklist`, `No planned episodes yet` in `Planned episodes`, and the **Approve plan** and **Rework plan** controls

#### Scenario REQ-series-014.S2: Unapproved checklist disables Approve plan

Proves: M2, N1
Layers: ut, ui, visual

- **Given** `ser_1` is `failed` with `reviewRun.passed: false` and 1 unticked item
- **When** the owner opens the page
- **Then** the `Checklist` card shows the unticked item with its note and no **Approve plan** button is offered

#### Scenario REQ-series-014.S3: Approve shows the approving state, then the episodes the server materialized

Proves: M3, N2
Layers: ut, web-e2e, ui, visual

- **Given** `ser_1` is `proposed` and the server answers approve by moving it to `drafting` (no episodes yet)
- **When** the owner clicks **Approve plan**
- **Then** the page shows `Drafting` with the live `ActivityZone`, no **Approve plan**, and no materialized episodes
- **When** the stream delivers `completed` and the server then reports `approved` with 3 episodes
- **Then** the page shows `Approved` (with `ActivityZone` omitted), the 3 episodes in `Planned episodes`, **Rework plan**, and no **Approve plan**, **Generate plan**, or **Retry**

#### Scenario REQ-series-014.S4: A series with no plan offers Generate plan only

Proves: M4, N1
Layers: ut, web-e2e, ui, visual

- **Given** `ser_1` is in `none` on a channel whose plan is valid, and `ser_2` is in `none` on a channel whose plan is refused with `"No outputs"`
- **When** the owner opens each page
- **Then** `ser_1` offers **Generate plan**, **Edit series**, and the inline trash icon named `Delete series…` and no **Approve plan**, **Rework plan**, or **Retry**, and opens no stream; clicking **Generate plan** calls `series.startPlan`
- **And** `ser_2`'s **Generate plan** is disabled and the page shows `"Channel output plan is not ready: No outputs"` with a link to `/channels/<id>#production-plan`

#### Scenario REQ-series-014.S5: The sidebar Series row is active on series detail and leads back to the list

Proves: M5
Layers: web-e2e

- **Given** `ser_1` on `ch_1`, opened from the Series list
- **When** the owner is on `/channels/ch_1/series/ser_1`
- **Then** the page has no `Breadcrumbs` navigation, the sidebar `Series` link is the current page (`aria-current="page"`) and links to `/channels/ch_1/series`, and following it shows the Series list

---

### REQ-series-015: Live progress, failure task naming, Retry, Rework and pending actions in the UI

- **v3 sources**: `[RULE-steps-shown]`, `[REQ-action-feedback]`, `[REQ-easy-ui]`, `[REQ-review-anytime]`, `[REQ-no-dead-items]`, `[RULE-activity-zone]`, `[RULE-pipeline-steps]`
- **Checklist**: `C4`, `C5`, `D3`, `G2`, `G3`, `H2`, `H4` — passes `docs/ui-checklist.md` on `/channels/$channelId/series/$seriesId`
- **Example map**:
  - **Rules**: M1–M13, N1–N8 below.
  - **Examples**:
    - Live `drafting` run renders `Timeline` steps with canonical `Code` task names (`series.plan.draft`, `series.plan.review`, `series.plan.materialize`) inside `SeriesActivityZone`, reconnects with exponential backoff (`250ms`→`5s`) showing `"Reconnecting to live updates…"`, drops duplicate/foreign-run events, and re-reads on `awaiting_approval` and terminal events.
    - Task failure shows `failedTask` in `Code` + `failedError` + `Retry` button; checklist-exhausted failure (`failedTask === 'series.plan.review' && reviewRun !== null && !reviewRun.passed`, never reading `failedError` text) hides `Retry` and offers `Rework plan` + `#series-checklist` link.
    - Pending action disables every series action control (`Edit series`, the inline trash icon named `Delete series…`, `Confirm delete`, `Save changes`, `Generate plan`, `Approve plan`, `Rework plan`, `Start rework`, `Retry`) and makes open edit-modal inputs read-only.
    - Action errors trigger `series.get` re-read so the UI immediately reflects server transitions (e.g., enqueue failure → `Failed` with `Retry`).
  - **Questions**: None.
- **Description**: While a series is `drafting`, `SeriesActivityZone` streams its active run and shows live `Timeline` steps. A failure shows the exact `failedTask` and `failedError` with a targeted **Retry** (task failures) or **Rework plan** + `#series-checklist` anchor (checklist-exhausted failures). All Stage 2 live-stream, concurrency-refresh, and pending-lock invariants remain binding.
- **MUST**:
  - M1. While `drafting`, the page subscribes to `series.planEvents` for the active run, shows each task name as it arrives inside the `ActivityZone` `Timeline`, and re-reads the series on `awaiting_approval` and on the terminal event.
  - M2. When `failed`, `ActivityZone` shows `failedTask` (in mono `Code`) and `failedError`; a task failure offers **Retry**, which calls `series.retryPlanTask` with consequence toast feedback.
  - M3. When `activeRunId` changes (retry, rework), the page drops the previous run's live events and subscribes to the new run without `afterSeq`.
  - M4. When the stream closes or throws before the run's terminal event, and also when the first subscribe throws, the page reconnects for the same run with `afterSeq` = the highest seq of that run it has seen (no `afterSeq` when it has seen none), with backoff (first retry within 500 ms, each wait doubling, at most 5 s apart). It keeps reconnecting, including after a failed reconnect and after a stream that opened and then closed with no event (any number of times in a row), for as long as the series it shows is `drafting` on that run and the run has no terminal event; before each reconnect it re-reads the series. The backoff wait goes back to its first value only after a stream delivered an event; a stream that opened and closed empty does not reset it.
  - M5. **Rework plan** (opening `Rework plan` `Modal` with notes + submit) is offered while the plan is `drafting`, `proposed`, `approved`, or `failed`.
  - M6. While ANY series action is pending (update/field save, delete, start, approve, rework, retry), EVERY series action control is disabled (`Edit series`, `Delete series…`, `Confirm delete`, `Save changes`, `Generate plan`, `Approve plan`, `Rework plan`, `Start rework`, `Retry`) and open edit-modal inputs are read-only; a click on any of them sends nothing.
  - M7. After a confirmed action, if re-reading the series fails, a concise success toast remains successful and a separate specific refresh error is shown.
  - M8. While a reconnect is pending (between a closed or failed stream and the next open stream), `ActivityZone` shows the status `Reconnecting to live updates…`; it is removed once a stream is open again.
  - M9. The page keeps, per run id, the highest seq it has seen of that run, across state changes of the series (drafting → proposed → approving). After **Approve plan** (the same run resumes) it subscribes with `afterSeq` = that seq.
  - M10. An event of a run with `seq` at or below the highest seq already seen for that run is dropped: it never changes the shown state, never re-reads the series, and never ends live updates.
  - M11. An `awaiting_approval` received while the shown series is `drafting` re-reads the series and ends live updates only when the re-read no longer reports `drafting` on that run; when it still does (an approve already resumed the run), the page keeps following the stream.
  - M12. The page follows exactly one run, the `activeRunId` of the series it shows. It ignores any streamed event whose `runId` is not that run: it does not show it, does not count its `seq` for any run, and does not end or reset live updates for it. Instead it re-reads the series. When the re-read reports another active run, the page follows that run as M3 says (drops the old run's events, subscribes without `afterSeq`).
  - M13. **Re-read after any action error.** After ANY series action returns an error (update, delete, start, approve, rework, retry, field save), the page re-reads the series (`series.get`) and shows the server's current state (for example, `Failed` with `failedTask`, `failedError`, and **Retry** when a failed enqueue moved the series to `failed` after commit). If that re-read also fails, the page reports that the refresh failed along with the re-read error's reason.
- **MUST NOT**:
  - N1. **Retry** is not offered for a _checklist-exhausted failure_ (`planStatus === 'failed' && failedTask === 'series.plan.review' && reviewRun !== null && !reviewRun.passed`, never checking `failedError` text per `REQ-series-007` N2); `ActivityZone` offers **Rework plan** and a `#series-checklist` link instead.
  - N2. No event of a previous run is shown as the current run's progress.
  - N3. No event is shown twice.
  - N4. A confirmed action is never reported as failed.
  - N5. After **Approve plan**, the page never stays on `Drafting` once the stream delivered the run's terminal event and the server reports `approved`.
  - N6. Live updates never stop for good while the shown series is `drafting` on a run that is not terminal (no silent freeze after a network error, and none after a stream that closed with no event).
  - N7. An event of another run never changes what the page shows for the followed run: no step, status, `seq`, or terminal state of the other run is shown under it.
  - N8. After a series action returns an error, the page never silently stays on stale pre-action state when the server's state changed, and never hides a failed re-read after an action error.

#### Scenario REQ-series-015.S1: Live steps render while drafting and the page updates on awaiting approval

Proves: M1
Layers: ut, web-e2e, ui, visual

- **Given** `ser_1` is `drafting`
- **When** the stream delivers `step` (`series.plan.draft`), `step` (`series.plan.review`), and `awaiting_approval`
- **Then** `ActivityZone` renders each step in its vertical `Timeline` with its canonical `Code` task name as it arrives, and then updates to the proposed plan with **Approve plan**

#### Scenario REQ-series-015.S2: A failed series shows the exact failedTask and a targeted Retry

Proves: M2
Layers: ut, ui, visual

- **Given** `ser_1` is `failed` with `failedTask: "series.plan.review"`, `failedError: "Model timeout"`, and `reviewRun: null`
- **When** the owner opens the page and clicks **Retry**
- **Then** `ActivityZone` shows `"series.plan.review"` in `Code` and `"Model timeout"`, and `series.retryPlanTask({ seriesId: "ser_1" })` is called with consequence toast feedback

#### Scenario REQ-series-015.S3: A checklist-exhausted failure points to Rework, not Retry

Proves: N1
Layers: ut, ui, visual

- **Given** `ser_1` failed checklist-exhausted (`failedTask: "series.plan.review"`, `reviewRun.passed: false`, regardless of `failedError` wording)
- **When** the owner opens the page
- **Then** no **Retry** button is shown, and `ActivityZone` offers **Rework plan** and a `View failed checks` link to `#series-checklist`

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
- **When** the owner opens the page, clicks **Rework plan**, enters notes in `Rework plan` `Modal`, and clicks **Start rework**
- **Then** `series.reworkPlan` is called with those notes, the modal closes, and the page follows the new run

#### Scenario REQ-series-015.S7: A second click while an action is pending sends nothing

Proves: M6
Layers: ut, ui

- **Given** `ser_1` is `proposed` and the approve call is pending
- **When** the owner clicks **Approve plan** again and tries **Delete series…** / **Edit series**
- **Then** the controls are disabled and exactly one call (the approve) reached the server

#### Scenario REQ-series-015.S8: A failed re-read after a confirmed action is not shown as a failed action

Proves: M7, N4
Layers: ut, ui, visual

- **Given** `ser_1` is `proposed`, approve succeeds on the server, and the following `series.get` fails with `"Network down"`
- **When** the owner clicks **Approve plan**
- **Then** the success toast reads `Plan approved` and a separate error reports `Refresh failed: Network down`

#### Scenario REQ-series-015.S9: After Approve the page resubscribes after the last seq it saw and reaches Approved

Proves: M9, M10, N5
Layers: ut, web-e2e

- **Given** the owner watches `ser_1` drafting on `run_1`; the server's stream delivers `queued` … `step(series.plan.review)` and `awaiting_approval` (seq 5), and the page shows **Approve plan**
- **When** the owner clicks **Approve plan** and the server then emits `resumed`, `step(series.plan.materialize)`, and `completed` and reports `approved` with 2 episodes
- **Then** the page's subscription after approve has `afterSeq: 5`, no event with seq ≤ 5 changes what is shown, and the page shows `Approved` with the 2 episodes

#### Scenario REQ-series-015.S10: Opened on a proposed plan, the replayed awaiting_approval does not freeze the page after Approve

Proves: M11, N5
Layers: ut, web-e2e

- **Given** `ser_1` is `proposed` on `run_1` whose stored events end with `awaiting_approval` (seq 5), and the owner opens the page (it has seen no event of `run_1`)
- **When** the owner clicks **Approve plan**; the page subscribes and the server replays seq 1–5, then emits `resumed`, `step(series.plan.materialize)`, and `completed` and reports `approved`
- **Then** the page shows the live `series.plan.materialize` step and then `Approved` with the episodes, without a reload

#### Scenario REQ-series-015.S11: Every action control is disabled while any action is pending

Proves: M6
Layers: ut, ui, visual

- **Given** `ser_1` with a series custom field, in case A `failed` by a task failure (`Generate plan`, `Rework plan`, `Retry`, `Edit series`, `Delete series…`, and open `Edit series` `Save changes` shown), in case B `proposed` (`Approve plan`, `Rework plan`, `Edit series`, `Delete series…` shown)
- **When** each action in turn is pending (A: update/field save, delete, start, rework, retry; B: approve)
- **Then** every other shown action control is disabled (and open modal inputs are read-only), and clicking each sends no call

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
- **When** that reconnected stream opens and then closes with no event, and the next one opens and delivers seq 3
- **Then** `Reconnecting to live updates…` is shown while no stream is open, the page calls `series.planEvents({ seriesId: "ser_1", afterSeq: 2 })` again, shows seq 3's step once, and removes the reconnecting status
- **And** in a second case, where every reconnected stream opens and closes empty, the page keeps calling `series.planEvents` with `afterSeq: 2` and backs off between calls: at most 5 calls in the first 2.5 s after the first close, and still more calls after that

#### Scenario REQ-series-015.S15: An event from another run is ignored and the page re-reads the series

Proves: M12, N2, N7
Layers: ut

- **Given** the page shows `ser_1` `drafting` on `run_1`, and its stream delivered `run_1`'s seq 1–3 (the last one `step(series.plan.draft)`)
- **When** the same stream delivers `step(series.plan.revise)` with `runId: "run_2"` and seq 6, and the re-read of the series then reports `drafting` on `run_2`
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
- **When** the owner triggers **Generate plan** (A, D), submits **Rework plan** (B), or clicks **Retry** (C)
- **Then** in cases A, B, and C, the page re-reads `series.get` after the error, displays the error toast, and shows the server's `Failed` state with `failedTask`, `"Could not queue the job: redis down"`, and the **Retry** button (never staying on the stale pre-action state)
- **And** in case D, the page reports that the refresh failed along with `"Network down"`, and keeps showing the state it last read instead of inventing a failure
- **And** cases B and C are proved at the unit layer only (`ut`); the browser layer proves cases A and D, by refusing the action's own HTTP request and answering the follow-up `series.get` at the HTTP boundary (P2-R8)

---

## Studio desk Series UI requirements

### REQ-series-ui-001: Series navigation and creation

- **Description**: The sidebar contains Channels, Series and Jobs. Series is disabled without a current header channel and exposes the focus-reachable Tooltip `Select a channel first`. Its link goes to `/channels/$channelId/series`; detail is `/channels/$channelId/series/$seriesId`. The header searchable Channel Select is on every route, follows the route channel or persisted valid selection, and switching channels preserves page kind. Channel detail has no Series section. List states include loading, error, empty `No series yet`, and the same card grid as Channels ending in a dashed `New series` card (`RULE-entity-list`, owner 2026-12-22); New series validates, guards pending submissions and dirty close.
- **MUST**:
  - M1. The sidebar contains Channels, Series and Jobs. Series is disabled without a current header channel and exposes the focus-reachable Tooltip `Select a channel first`. Its link goes to `/channels/$channelId/series`; detail is `/channels/$channelId/series/$seriesId`. The header searchable Channel Select is on every route, follows the route channel or persisted valid selection, and switching channels preserves page kind. Channel detail has no Series section. List states include loading, error, empty `No series yet`, and the same card grid as Channels ending in a dashed `New series` card (`RULE-entity-list`, owner 2026-12-22); New series validates, guards pending submissions and dirty close.

- **MUST NOT**:
  - N1. Do not render a Series section on channel detail or enable Series without a selected channel.

#### Scenario REQ-series-ui-001.S1: List states and disclosure

Proves: M1
Layers: ut, web-e2e, ui, visual

- **Given** a selected channel with zero, three, and four series and loading or error responses
- **When** the owner opens its Series list
- **Then** loading and error are distinct, empty reads `No series yet` with a `New series` action, every series is a card that links to its detail, and the grid ends with a dashed `New series` card

#### Scenario REQ-series-ui-001.S2: New series validates and creates

Proves: M1
Layers: ut, web-e2e, ui, visual

- **Given** the New series dialog is open with a valid draft
- **When** the owner submits while the request is pending then the server succeeds
- **Then** only one request is sent, the dialog closes, the page shows `Series created`, and the created series is navigated to or focused

#### Scenario REQ-series-ui-001.S3: Series navigation disabled without a channel

Proves: M1, N1
Layers: ut, web-e2e, ui, visual

- **Given** no current channel is selected
- **When** the owner focuses the Series sidebar row
- **Then** it is disabled and its focus-reachable tooltip reads `Select a channel first`

#### Scenario REQ-series-ui-001.S4: Series navigation follows selected channel

Proves: M1
Layers: ut, web-e2e, ui, visual

- **Given** no channel is selected
- **When** the owner selects a channel in `UI.channelSwitcher`
- **Then** Series becomes enabled and links to `/channels/$channelId/series` for that channel

#### Scenario REQ-series-ui-001.S5: Channel switching and channel detail

Proves: M1
Layers: ut, web-e2e, ui, visual

- **Given** the owner is on a Series page for one channel
- **When** the owner chooses another channel and opens its channel detail
- **Then** the switch goes to that channel’s Series page and channel detail has no Series section

#### Scenario REQ-series-ui-001.S6: Create draft survives refusal and dirty close

Proves: M1
Layers: ut, web-e2e, ui, visual

- **Given** New series has an unsaved draft
- **When** the owner requests close and chooses Keep editing, then a create request fails
- **Then** the draft survives, the error is specific and persistent, and no series is created

### REQ-series-ui-002: Series profile and delete

- **Description**: The detail owns one h1, profile identity, status, topic and active series-level field values. `Not set · Add value` opens Edit series focused on the field. One delete action is an inline Phosphor trash icon with in-place confirmation.
- **MUST**:
  - M1. The detail owns one h1, profile identity, status, topic and active series-level field values. `Not set · Add value` opens Edit series focused on the field. One delete action is an inline Phosphor trash icon with in-place confirmation.
  - M2. Long profile text values use the shared FadeClamp with an expansion affordance.
  - M3. At every width the title occupies at most two lines while retaining its full accessible name and native title; URL values occupy one ellipsized line while retaining the full href and accessible name and providing a full-value tooltip on hover and focus (P2-R10).

- **MUST NOT**:
  - N1. Do not delete without in-place confirmation.

#### Scenario REQ-series-ui-002.S1: Profile shows identity and fields

Proves: M1
Layers: ut, web-e2e, ui, visual

- **Given** a series has a title, topic, status and active series fields
- **When** the owner opens its detail
- **Then** one h1 and profile display the series identity and active field values

#### Scenario REQ-series-ui-002.S2: Unset field focuses editor

Proves: M1
Layers: ut, web-e2e, ui, visual

- **Given** an active series field has no value
- **When** the owner activates its Add value control
- **Then** Edit series opens with that field focused and its info control opens its description on click

#### Scenario REQ-series-ui-002.S3: Delete confirms in place

Proves: M1, N1
Layers: ut, web-e2e, ui, visual

- **Given** a series is visible on its detail page
- **When** the owner activates the inline Delete series icon
- **Then** Confirm delete and Cancel appear in place and no delete request occurs until confirmation

#### Scenario REQ-series-ui-002.S4: Profile fits tablet widths

Proves: M1
Layers: ut, web-e2e, ui, visual

- **Given** a series has a long title and active fields
- **When** the owner opens detail at 768 and 800 pixels
- **Then** the profile stays readable and aligned without clipping or horizontal overflow

#### Scenario REQ-series-ui-002.S5: Bounded profile text (P2-R10)

Proves: M2
Layers: web-e2e, ui, visual

- **Given** a Series profile has a 2000-character text field
- **When** the owner views it at 320, 375 and 1440 pixels in light and dark
- **Then** the text field uses shared FadeClamp with an expansion affordance that exposes the complete value, without horizontal overflow

#### Scenario REQ-series-ui-002.S6: Bounded title and URL (P2-R10)

Proves: M3
Layers: web-e2e, ui, visual

- **Given** a Series profile has a long title and a long URL field
- **When** the owner views it at 320, 375 and 1440 pixels in light and dark
- **Then** the title occupies at most two lines while retaining the full accessible name and native title; the URL occupies one ellipsized line with full href and accessible name and a full-value tooltip on hover and focus, without horizontal overflow

### REQ-series-ui-003: Status and actors

- **Description**: Use dot status pills including `No plan` for none. Actor markers are icon-only Phosphor RobotIcon and UserIcon, accessible as Agent and You; explanations are in one click-open legend.
- **MUST**:
  - M1. Use dot status pills including `No plan` for none. Actor markers are icon-only Phosphor RobotIcon and UserIcon, accessible as Agent and You; explanations are in one click-open legend.

- **MUST NOT**:
  - N1. Do not display actor text pills or label none as None.

#### Scenario REQ-series-ui-003.S1: Series status labels

Proves: M1, N1
Layers: ut, web-e2e, ui, visual

- **Given** series in none, drafting, proposed, approved and failed states
- **When** the owner views list and detail
- **Then** each has its matching dot status and none reads `No plan`

#### Scenario REQ-series-ui-003.S2: Failure detail by click

Proves: M1
Layers: ut, web-e2e, ui, visual

- **Given** a failed series has a failure explanation
- **When** the owner clicks its info control
- **Then** the failure explanation opens without a hover-triggered layer and Escape returns focus

#### Scenario REQ-series-ui-003.S3: Actor markers are icon-only

Proves: M1
Layers: ut, web-e2e, ui, visual

- **Given** fields have owner and ai filledBy values
- **When** the owner inspects the field markers and their legend
- **Then** Phosphor UserIcon and RobotIcon have accessible names `You` and `Agent`, with no text pills

### REQ-series-ui-004: Edit series and field ownership

- **Description**: Edit series is a multi-section EditorModal, bottom sheet below sm, with Basics and series fields. Owner can edit both ai and owner fields; ai values remain until the agent rewrites them, owner values reject agent writes at the API. Successful save closes the drawer and shows `Series saved` on the page; dirty close confirms, failures preserve unsaved work and reconcile partial saves. On any new server state — a live refresh or a failed save's re-read — a basic or field draft the owner changed stays exactly as typed, while an untouched one follows the server. Episode-level values wait for Stage 4.
- **MUST**:
  - M1. Edit series is a multi-section EditorModal, bottom sheet below sm, with Basics and series fields. Owner can edit both ai and owner fields; ai values remain until the agent rewrites them, owner values reject agent writes at the API. Successful save closes the drawer and shows `Series saved` on the page; dirty close confirms, failures preserve unsaved work and reconcile partial saves. On any new server state — a live refresh or a failed save's re-read — a basic or field draft the owner changed stays exactly as typed, while an untouched one follows the server. Episode-level values wait for Stage 4.
  - M2. An agent write that targets an owner-filled field is rejected whole, including clears, and saves nothing; the owner's own write to that field stays allowed (`Proves` owner-only at the API, proved by the `REQ-series-002.S3` domain tests).
  - M3. Save changes remains focusable and focused throughout a pending EditorModal save.

- **MUST NOT**:
  - N1. Do not allow agent writes to owner fields or close the editor after a successful save.

#### Scenario REQ-series-ui-004.S1: Edit basics and fields

Proves: M1
Layers: ut, web-e2e, ui, visual

- **Given** a series has editable basics and active series fields
- **When** the owner edits both and saves successfully
- **Then** the server values are updated, the drawer closes, focus returns to its opener, and `Series saved` appears on the page
- **And** a title the owner saved with surrounding spaces settles into `No changes` against the server's trimmed value
- **And** a live re-read of the series while the editor is open leaves every basic the owner changed exactly as typed, while the ones left untouched follow the server

#### Scenario REQ-series-ui-004.S2: Dirty close and partial save

Proves: M1
Layers: ut, web-e2e, ui, visual

- **Given** Edit series contains changes to basics and fields
- **When** the owner requests close and keeps editing, then the fields write fails after basics succeed
- **Then** the draft is retained for failed fields, server state is reconciled, and a specific error is shown
- **And** a refused basics save keeps those basics exactly as typed with its reason shown and Save still working, while an untouched basic follows the re-read

#### Scenario REQ-series-ui-004.S3: Field editor stacks on mobile

Proves: M1
Layers: ut, web-e2e, ui, visual

- **Given** Edit series contains long field names and values
- **When** the owner edits at 320 pixels
- **Then** the drawer is a bottom sheet with a visible page gap, fields fit and no horizontal scrolling occurs
- **And** a series with more fields than a phone shows at once scrolls its own body between the visible header and footer, so the last field can be focused by keyboard and stays fully visible above that footer at 320 and 375, with the page behind fixed (P2-R9)

#### Scenario REQ-series-ui-004.S4: Owner can edit ai field

Proves: M1
Layers: ut, web-e2e, ui, visual

- **Given** a series field is filledBy ai with an existing value
- **When** the owner edits and saves its value
- **Then** the Agent icon remains visible, the value is editable and retained until a later agent rewrite

#### Scenario REQ-series-ui-004.S5: Agent cannot write owner field

Proves: M2, N1
Layers: ut, it

- **Given** a trusted agent submits a patch containing an owner-filled series field
- **When** the API validates and writes the patch
- **Then** it rejects the whole patch including clears and saves nothing; owner writes remain allowed

#### Scenario REQ-series-ui-004.S6: Episode values are deferred

Proves: M1
Layers: ut, web-e2e, ui, visual

- **Given** a channel defines episode-level fields
- **When** the owner opens Edit series
- **Then** only series-level field values are editable; episode values await Stage 4

#### Scenario REQ-series-ui-004.S7: Focus survives a pending series save

Proves: M3
Layers: web-e2e

- **Given** Edit series contains an edited value
- **When** the owner saves and the request is pending
- **Then** Save changes remains focusable and focused throughout loading; focus never falls to the document body

### REQ-series-ui-005: Activity and live updates

- **Description**: Show activity only for active, waiting or failed work; show exact failed task and recovery, use server state, reconnect with backoff, and keep anchors working. Live planning progress is not a configurable production pipeline.
- **MUST**:
  - M1. Show activity only for active, waiting or failed work; show exact failed task and recovery, use server state, reconnect with backoff, and keep anchors working. Live planning progress is not a configurable production pipeline.

- **MUST NOT**:
  - N1. Do not display an idle activity zone.

#### Scenario REQ-series-ui-005.S1: Activity is conditional

Proves: M1, N1
Layers: ut, web-e2e, ui, visual

- **Given** a series is idle and then drafting
- **When** the owner views each state
- **Then** idle shows no activity zone and drafting shows live progress

#### Scenario REQ-series-ui-005.S2: Waiting and failure anchors

Proves: M1
Layers: ut, web-e2e, ui, visual

- **Given** a proposed series awaits approval and another failed a checklist
- **When** the owner activates Review plan or View failed checks
- **Then** the correct in-page section is visible below the header and failure recovery follows structured state

#### Scenario REQ-series-ui-005.S3: Reconnect and stale events

Proves: M1
Layers: ut, web-e2e, ui, visual

- **Given** a live stream disconnects and later emits an event from another run
- **When** the client reconnects
- **Then** it uses backoff and the last sequence, ignores the foreign event, and re-reads server state

### REQ-series-ui-006: Series plan and proposed slate

- **Description**: Show premise, promise and a collapsible Proposed slate before approval; Planned episodes remains empty until the server materializes approved episodes. Approve requires a passing checklist. Rework plan requires notes, guards pending and dirty close; on success close, page toast and focus the resulting work.
- **MUST**:
  - M1. Show premise, promise and a collapsible Proposed slate before approval; Planned episodes remains empty until the server materializes approved episodes. Approve requires a passing checklist. Rework plan requires notes, guards pending and dirty close; on success close, page toast and focus the resulting work.

- **MUST NOT**:
  - N1. Do not show materialized episodes before the server reports them.

#### Scenario REQ-series-ui-006.S1: Proposed slate before approval

Proves: M1
Layers: ut, web-e2e, ui, visual

- **Given** a proposed series plan contains episode ideas
- **When** the owner opens Series plan before approval
- **Then** the collapsible Proposed slate shows those ideas and Planned episodes stays empty

#### Scenario REQ-series-ui-006.S2: Rework dialog submits and closes

Proves: M1
Layers: ut, web-e2e, ui, visual

- **Given** a reworkable series has a dirty Rework plan dialog
- **When** the owner submits valid notes and the trigger succeeds
- **Then** the dialog closes, a concise page toast appears, and resulting work is focused or navigated to

#### Scenario REQ-series-ui-006.S3: Approval materializes episodes

Proves: M1, N1
Layers: ut, web-e2e, ui, visual

- **Given** a proposed series has a passing checklist and a proposed slate
- **When** the owner approves and the server later reports approved materialized episodes
- **Then** the page follows server state and displays ordered episodes only after that report

#### Scenario REQ-series-ui-006.S4: Unpassed plan cannot be approved

Proves: M1
Layers: ut, web-e2e, ui, visual

- **Given** the latest checklist has failed
- **When** the owner views the plan
- **Then** Approve plan is unavailable and no episode is materialized by the UI

### REQ-series-ui-007: Checklist and planned episodes

- **Description**: Show only this series checklist and ordered flat episode rows. Bound long lists with fade and Show more/Show less, never counts; long episode text expands by click or Enter, and a check always shows its whole criterion and note (`RULE-checklist`, owner 2026-12-22).
- **MUST**:
  - M1. Show only this series checklist and ordered flat episode rows. Bound long lists with fade and Show more/Show less, never counts; long episode text expands by click or Enter, and a check always shows its whole criterion and note (`RULE-checklist`, owner 2026-12-22).

- **MUST NOT**:
  - N1. Do not show another series checklist or unrequested counts.

#### Scenario REQ-series-ui-007.S1: Scoped checklist disclosures

Proves: M1, N1
Layers: ut, web-e2e, ui, visual

- **Given** a series has multiple checklist rounds with many checks
- **When** the owner expands and collapses the checklist
- **Then** only this series checks are shown and `Show more` and `Show less` contain no counts

#### Scenario REQ-series-ui-007.S2: Planned episode rows

Proves: M1
Layers: ut, web-e2e, ui, visual

- **Given** the server returns four ordered planned episodes
- **When** the owner opens and expands Planned episodes
- **Then** the rows are flat and ordered, with no nested cards, and details open by click

#### Scenario REQ-series-ui-007.S3: Long text expands by activation

Proves: M1
Layers: ut, web-e2e, ui, visual

- **Given** a long checklist note and a truncated episode detail
- **When** the owner reads the checklist, then clicks or presses Enter on the episode's expansion affordance
- **Then** the check already shows its full criterion and note with no control, and the episode reveals its full text without an inner scrollbar or hover layer
- **And** every repeated proposed-idea and planned-episode row ends in a fixed column holding one decorative (`aria-hidden`) disclosure caret that turns when the row opens, while the row stays its one button (P4-R3: a planned-episode row carries its title link, pill, `Produce` and caret as siblings, so its one disclosure button is the caret toggle, and opening it shows the full pitch with no second clamp control), and an opened row keeps an `xs` block gap above and below its text at every width (P2-R8)

### REQ-series-ui-008: Row rhythm and responsive layout

- **Description**: Use Phosphor icons, shared theme tokens, equal row heights at rest within 1px and one centered line box across siblings, token spacing and sm line-height. At widths 320px and above, truncate names before actions wrap and hide optional trailing text below sm. Attribute cells rest on one ellipsized line without fade; click or focus expands editing, top-aligned.
- **MUST**:
  - M1. Use Phosphor icons, shared theme tokens, equal row heights at rest within 1px and one centered line box across siblings, token spacing and sm line-height. At widths 320px and above, truncate names before actions wrap and hide optional trailing text below sm. Attribute cells rest on one ellipsized line without fade; click or focus expands editing, top-aligned.

- **MUST NOT**:
  - N1. Do not wrap actions or fade resting attribute-table cells.

#### Scenario REQ-series-ui-008.S1: Token forms and icons

Proves: M1
Layers: ut, web-e2e, ui, visual

- **Given** a Series page shows statuses, actor markers and actions
- **When** the owner views it in light and dark
- **Then** icons use Phosphor, actors are icon-only and statuses use dot pills

#### Scenario REQ-series-ui-008.S2: Row rhythm and alignment

Proves: M1
Layers: ut, web-e2e, ui, visual

- **Given** a list has zero, one and many rows including long names
- **When** the owner views rest, edit, drag and pending states at 320, 375, 768 and 1440 in light and dark
- **Then** sibling resting heights differ by at most one pixel, controls align, names truncate before actions wrap, and optional trailing text hides below sm (P4-R3: below md a planned-episode row is two lines, the number and title on line 1 and the pill, `Produce` and caret toggle on line 2; its question and pitch open in the detail under the row, so one-line and equal-height rhythm apply from md up)

#### Scenario REQ-series-ui-008.S3: Attribute cell rest and editing

Proves: M1, N1
Layers: ut, web-e2e, ui, visual

- **Given** an attribute row contains long content
- **When** the owner clicks or focuses a cell
- **Then** rest uses one ellipsized line without fade; editing wraps fully with top-aligned cells

### REQ-series-ui-009: Explanations and concise copy

- **Description**: Use click/tap/Enter (i) Popover for short explanations and Drawer for longer ones, one explanation per concept, no casual-hover layers. Only D13 review switches and the disabled Series navigation tooltip have their explicitly specified hover/focus behavior. Use concise success toasts and no unrequested counts; hover changes colour only.
- **MUST**:
  - M1. Use click/tap/Enter (i) Popover for short explanations and Drawer for longer ones, one explanation per concept, no casual-hover layers. Only D13 review switches and the disabled Series navigation tooltip have their explicitly specified hover/focus behavior. Use concise success toasts and no unrequested counts; hover changes colour only.
  - M2. The disabled Series navigation tooltip remains entirely within the viewport.

- **MUST NOT**:
  - N1. Do not open ordinary explanations on hover or duplicate them.

#### Scenario REQ-series-ui-009.S1: Explanations open by activation

Proves: M1, N1
Layers: ut, web-e2e, ui, visual

- **Given** a Series section has an information trigger
- **When** the owner clicks or presses Enter then presses Escape
- **Then** a short explanation opens in a Popover or a long one in a Drawer, closes and returns focus; ordinary hover opens nothing

#### Scenario REQ-series-ui-009.S2: Success toast copy

Proves: M1
Layers: ut, web-e2e, ui, visual

- **Given** a Series mutation succeeds
- **When** the pending toast settles
- **Then** the success uses concise `<Thing> saved`, `created`, `deleted` or `updated` copy without unrequested counts

#### Scenario REQ-series-ui-009.S3: Explicit tooltip exceptions

Proves: M1
Layers: ut, web-e2e, ui, visual

- **Given** the Series navigation row is disabled or a D13 review switch is rendered
- **When** the owner focuses its control
- **Then** the specified navigation or switch consequence Tooltip appears without enabling general hover explanations

#### Scenario REQ-series-ui-009.S4: Disabled navigation tooltip stays in viewport

Proves: M2
Layers: web-e2e, ui, visual

- **Given** no channel is selected at phone width
- **When** the owner focuses the disabled Series navigation row
- **Then** its explanation tooltip is entirely within the viewport

### REQ-series-ui-010: Actions, reorder, overlays and review controls

- **Description**: If a row has actions, one or two are inline icons and three or more use a Menu (the grip is excluded). If a list can be reordered, it reorders only by grip drag or `Space`/arrows, never move buttons. If production pipeline steps are displayed, each step has exactly one right-aligned Pause for review Switch on its 32px title line, with the D13 accessible name, consequence Tooltip, CAS pending disable and rollback. Stage 2 Series shows none of these: its list rows have no actions, no list on the page can be reordered, and the page shows no production pipeline steps, so a stage that adds one adds its scenario. Respect responsive drawer, touch target, focus and body-only scroll rules.
- **MUST**:
  - M1. If a row has actions, one or two are inline icons and three or more use a Menu (the grip is excluded). If a list can be reordered, it reorders only by grip drag or `Space`/arrows, never move buttons. If production pipeline steps are displayed, each step has exactly one right-aligned Pause for review Switch on its 32px title line, with the D13 accessible name, consequence Tooltip, CAS pending disable and rollback. Respect responsive drawer, touch target, focus and body-only scroll rules. Stage 2 Series shows none of these controls; a stage that adds one adds its scenario.

- **MUST NOT**:
  - N1. Do not offer move buttons, and never more than one review switch per pipeline step. Series shows no pipeline review switch, row actions menu or reorder grip.

#### Scenario REQ-series-ui-010.S1: Responsive and touch accessibility

Proves: M1
Layers: ut, web-e2e, ui, visual

- **Given** a stress Series view has long data and an open editor
- **When** the owner uses it at 320 and 375 pixels and 200% zoom
- **Then** there is no horizontal overflow, touch targets reach 44px, and the editor is bottom sheet below sm

#### Scenario REQ-series-ui-010.S2: Loading errors and focus

Proves: M1
Layers: ut, web-e2e, ui, visual

- **Given** a Series detail is loading, missing or fails to load
- **When** the owner navigates by keyboard
- **Then** loading and specific errors are distinct, focus is visible and Escape restores focus

#### Scenario REQ-series-ui-010.S3: No row menus, reorder or review controls on Series

Proves: M1, N1
Layers: ut, web-e2e

- **Given** a channel with several series and an approved series with several planned episodes
- **When** the owner views the list and the detail page
- **Then** no row has an actions menu, a reorder grip, or Move up / Move down, and there is no review switch

#### Scenario REQ-series-ui-010.S6: Dialog save classes

Proves: M1
Layers: ut, web-e2e, ui, visual

- **Given** New series, Rework plan, a small single-purpose edit and Edit series are open in turn
- **When** each successful action finishes
- **Then** creation and trigger dialogs close with page toast and result focus or navigation, small edits close with page toast, and Edit series closes with a page toast and focus restored
