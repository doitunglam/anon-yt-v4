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
  - **Rules**: M1–M4, N1–N3 below.
  - **Examples**:
    - Proposed series with passing 4-item checklist shows profile header (title, `Proposed` dot pill, topic, active series-level fields), `ActivityZone` (`Review plan` → `#series-plan`), `Series plan` card (`Premise`, `Viewer promise`, `Proposed slate`, `Approve plan`, `Rework plan`), `Checklist` card (only this series' 4 ticked checks), and empty `Planned episodes` card (`No planned episodes yet`).
    - Failed checklist-exhausted series shows unticked check(s) with notes and offers no `Approve plan` and no `Retry`.
    - Approving moves UI to `Drafting` with live `ActivityZone` and no `Approve plan` / no episodes until the server reports `approved` with episodes.
    - Series in `none` on valid channel offers `Generate plan`, `Edit series`, and inline `Delete series…`; on invalid channel (`"No outputs"`), `Generate plan` is disabled and shows `"Channel output plan is not ready: No outputs"`.
  - **Questions**: None.
- **Description**: `/channels/$channelId/series/$seriesId` renders `SeriesDetailPage` on the Studio desk entity template: `Breadcrumbs`, profile `EntityHeader` (with read-only series-level custom fields at the top), conditional `SeriesActivityZone`, `Series plan` card, scoped `Checklist` card, and `Planned episodes` card, with `Edit series` and `Rework plan` opening in `EditorModal` overlays.
- **MUST**:
  - M1. The page shows the series' `premise`, `promise`, and proposed slate in `Series plan`, its own checklist items with ticks and notes from the latest round in `Checklist`, its ordered planned episodes (`#1..N`, `Planned` dot pill) in `Planned episodes`, and its active `series`-level fields in the profile `EntityHeader` (editable via `Edit series` `Modal`).
  - M2. **Approve plan** is shown only when `planStatus === "proposed"` and `reviewRun.passed === true`.
  - M3. After an approve is confirmed the page shows the server's state: `Drafting` with the live `ActivityZone` and no **Approve plan**, then the episodes once the server reports them.
  - M4. **Generate plan** is offered only in `none` and `failed`; it is disabled with the channel's `planValidation.refusal` when the channel plan is invalid.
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
- **Then** `ser_1` offers **Generate plan**, **Edit series**, and **Delete series…** (`Delete series…`) and no **Approve plan**, **Rework plan**, or **Retry**, and opens no stream; clicking **Generate plan** calls `series.startPlan`
- **And** `ser_2`'s **Generate plan** is disabled and the page shows `"Channel output plan is not ready: No outputs"` with a link to `/channels/<id>#production-plan`

---

### REQ-series-015: Live progress, failure task naming, Retry, Rework and pending actions in the UI

- **v3 sources**: `[RULE-steps-shown]`, `[REQ-action-feedback]`, `[REQ-easy-ui]`, `[REQ-review-anytime]`, `[REQ-no-dead-items]`, `[RULE-activity-zone]`, `[RULE-pipeline-steps]`
- **Checklist**: `C4`, `C5`, `D3`, `G2`, `G3`, `H2`, `H4` — passes `docs/ui-checklist.md` on `/channels/$channelId/series/$seriesId`
- **Example map**:
  - **Rules**: M1–M13, N1–N8 below.
  - **Examples**:
    - Live `drafting` run renders `Timeline` steps with canonical `Code` task names (`series.plan.draft`, `series.plan.review`, `series.plan.materialize`) inside `SeriesActivityZone`, reconnects with exponential backoff (`250ms`→`5s`) showing `"Reconnecting to live updates…"`, drops duplicate/foreign-run events, and re-reads on `awaiting_approval` and terminal events.
    - Task failure shows `failedTask` in `Code` + `failedError` + `Retry` button; checklist-exhausted failure (`failedTask === 'series.plan.review' && reviewRun !== null && !reviewRun.passed`, never reading `failedError` text) hides `Retry` and offers `Rework plan` + `#series-checklist` link.
    - Pending action disables every series action control (`Edit series`, `Delete series…`, `Confirm delete`, `Save changes`, `Generate plan`, `Approve plan`, `Rework plan`, `Start rework`, `Retry`) and makes open edit-modal inputs read-only.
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
- **And** in case D, the page reports that the refresh failed along with `"Network down"`

---

## Studio desk Series UI requirements

### REQ-series-ui-001: Series navigation and creation

- **Description**: The sidebar contains Channels, Series and Jobs. Series is disabled without a current header channel and exposes the focus-reachable Tooltip `Select a channel first`. Its link goes to `/channels/$channelId/series`; detail is `/channels/$channelId/series/$seriesId`. The header searchable Channel Select is on every route, follows the route channel or persisted valid selection, and switching channels preserves page kind. Channel detail has no Series section. List states include loading, error, empty `No series yet`, and flat rows; New series validates, guards pending submissions and dirty close.
- **MUST**:
  - M1. The sidebar contains Channels, Series and Jobs. Series is disabled without a current header channel and exposes the focus-reachable Tooltip `Select a channel first`. Its link goes to `/channels/$channelId/series`; detail is `/channels/$channelId/series/$seriesId`. The header searchable Channel Select is on every route, follows the route channel or persisted valid selection, and switching channels preserves page kind. Channel detail has no Series section. List states include loading, error, empty `No series yet`, and flat rows; New series validates, guards pending submissions and dirty close.

- **MUST NOT**:
  - N1. Do not render a Series section on channel detail or enable Series without a selected channel.

#### Scenario REQ-series-ui-001.S1: Series navigation and creation

Proves: M1, N1
Layers: ut, web-e2e, ui, visual

- **Given** the relevant Series state
- **When** the owner uses the Series interface
- **Then** Without a channel the focused Series item exposes its tooltip; after selecting one it links to that channel list, switching channel on a Series page opens the other channel list, and channel detail has no Series section.

### REQ-series-ui-002: Series profile and delete

- **Description**: The detail owns one h1, profile identity, status, topic and active series-level field values. `Not set · Add value` opens Edit series focused on the field. One delete action is an inline Phosphor trash icon with in-place confirmation.
- **MUST**:
  - M1. The detail owns one h1, profile identity, status, topic and active series-level field values. `Not set · Add value` opens Edit series focused on the field. One delete action is an inline Phosphor trash icon with in-place confirmation.

- **MUST NOT**:
  - N1. Do not delete without in-place confirmation.

#### Scenario REQ-series-ui-002.S1: Series profile and delete

Proves: M1, N1
Layers: ut, web-e2e, ui, visual

- **Given** the relevant Series state
- **When** the owner uses the Series interface
- **Then** Open a series with populated and unset fields; verify the focused editor and in-place delete confirmation.

### REQ-series-ui-003: Status and actors

- **Description**: Use dot status pills including `No plan` for none. Actor markers are icon-only Phosphor RobotIcon and UserIcon, accessible as Agent and You; explanations are in one click-open legend.
- **MUST**:
  - M1. Use dot status pills including `No plan` for none. Actor markers are icon-only Phosphor RobotIcon and UserIcon, accessible as Agent and You; explanations are in one click-open legend.

- **MUST NOT**:
  - N1. Do not display actor text pills or label none as None.

#### Scenario REQ-series-ui-003.S1: Status and actors

Proves: M1, N1
Layers: ut, web-e2e, ui, visual

- **Given** the relevant Series state
- **When** the owner uses the Series interface
- **Then** Each status and both accessible icon-only actors render consistently on list and detail.

### REQ-series-ui-004: Edit series and field ownership

- **Description**: Edit series is a multi-section EditorModal, full-screen below sm, with Basics and series fields. Owner can edit both ai and owner fields; ai values remain until the agent rewrites them, owner values reject agent writes at the API. Save stays open clean with `No changes` and `Series saved` in its ToastSlot; dirty close confirms, failures preserve unsaved work and reconcile partial saves. Episode-level values wait for Stage 4.
- **MUST**:
  - M1. Edit series is a multi-section EditorModal, full-screen below sm, with Basics and series fields. Owner can edit both ai and owner fields; ai values remain until the agent rewrites them, owner values reject agent writes at the API. Save stays open clean with `No changes` and `Series saved` in its ToastSlot; dirty close confirms, failures preserve unsaved work and reconcile partial saves. Episode-level values wait for Stage 4.

- **MUST NOT**:
  - N1. Do not allow agent writes to owner fields or close the editor after a successful save.

#### Scenario REQ-series-ui-004.S1: Edit series and field ownership

Proves: M1, N1
Layers: ut, web-e2e, ui, visual

- **Given** the relevant Series state
- **When** the owner uses the Series interface
- **Then** Edit both field types and save; the dialog remains clean with its toast, while a failed or partial save retains unsaved changes.

### REQ-series-ui-005: Activity and live updates

- **Description**: Show activity only for active, waiting or failed work; show exact failed task and recovery, use server state, reconnect with backoff, and keep anchors working. Live planning progress is not a configurable production pipeline.
- **MUST**:
  - M1. Show activity only for active, waiting or failed work; show exact failed task and recovery, use server state, reconnect with backoff, and keep anchors working. Live planning progress is not a configurable production pipeline.

- **MUST NOT**:
  - N1. Do not display an idle activity zone.

#### Scenario REQ-series-ui-005.S1: Activity and live updates

Proves: M1, N1
Layers: ut, web-e2e, ui, visual

- **Given** the relevant Series state
- **When** the owner uses the Series interface
- **Then** Drafting displays live progress; failure offers the appropriate recovery and idle has no activity zone.

### REQ-series-ui-006: Series plan and proposed slate

- **Description**: Show premise, promise and a collapsible Proposed slate before approval; Planned episodes remains empty until the server materializes approved episodes. Approve requires a passing checklist. Rework plan requires notes, guards pending and dirty close; on success close, page toast and focus the resulting work.
- **MUST**:
  - M1. Show premise, promise and a collapsible Proposed slate before approval; Planned episodes remains empty until the server materializes approved episodes. Approve requires a passing checklist. Rework plan requires notes, guards pending and dirty close; on success close, page toast and focus the resulting work.

- **MUST NOT**:
  - N1. Do not show materialized episodes before the server reports them.

#### Scenario REQ-series-ui-006.S1: Series plan and proposed slate

Proves: M1, N1
Layers: ut, web-e2e, ui, visual

- **Given** the relevant Series state
- **When** the owner uses the Series interface
- **Then** A proposed plan shows the slate while Planned episodes is empty; approval only exposes server-materialized episodes.

### REQ-series-ui-007: Checklist and planned episodes

- **Description**: Show only this series checklist and ordered flat episode rows. Bound long lists with fade and Show more/Show less, never counts; long text expands by click or Enter.
- **MUST**:
  - M1. Show only this series checklist and ordered flat episode rows. Bound long lists with fade and Show more/Show less, never counts; long text expands by click or Enter.

- **MUST NOT**:
  - N1. Do not show another series checklist or unrequested counts.

#### Scenario REQ-series-ui-007.S1: Checklist and planned episodes

Proves: M1, N1
Layers: ut, web-e2e, ui, visual

- **Given** the relevant Series state
- **When** the owner uses the Series interface
- **Then** Long checks and episode rows expand and collapse without counts or nested scrolling.

### REQ-series-ui-008: Row rhythm and responsive layout

- **Description**: Use Phosphor icons, shared theme tokens, equal row heights at rest within 1px and one centered line box across siblings, token spacing and sm line-height. At widths 320px and above, truncate names before actions wrap and hide optional trailing text below sm. Attribute cells rest on one ellipsized line without fade; click or focus expands editing, top-aligned.
- **MUST**:
  - M1. Use Phosphor icons, shared theme tokens, equal row heights at rest within 1px and one centered line box across siblings, token spacing and sm line-height. At widths 320px and above, truncate names before actions wrap and hide optional trailing text below sm. Attribute cells rest on one ellipsized line without fade; click or focus expands editing, top-aligned.

- **MUST NOT**:
  - N1. Do not wrap actions or fade resting attribute-table cells.

#### Scenario REQ-series-ui-008.S1: Row rhythm and responsive layout

Proves: M1, N1
Layers: ut, web-e2e, ui, visual

- **Given** the relevant Series state
- **When** the owner uses the Series interface
- **Then** At 320, 375, 768 and 1440 in light and dark, rest, editing, dragging, pending and 0/1/many rows preserve rhythm and fit.

### REQ-series-ui-009: Explanations and concise copy

- **Description**: Use click/tap/Enter (i) Popover for short explanations and Drawer for longer ones, one explanation per concept, no casual-hover layers. Only D13 review switches and the disabled Series navigation tooltip have their explicitly specified hover/focus behavior. Use concise success toasts and no unrequested counts; hover changes colour only.
- **MUST**:
  - M1. Use click/tap/Enter (i) Popover for short explanations and Drawer for longer ones, one explanation per concept, no casual-hover layers. Only D13 review switches and the disabled Series navigation tooltip have their explicitly specified hover/focus behavior. Use concise success toasts and no unrequested counts; hover changes colour only.

- **MUST NOT**:
  - N1. Do not open ordinary explanations on hover or duplicate them.

#### Scenario REQ-series-ui-009.S1: Explanations and concise copy

Proves: M1, N1
Layers: ut, web-e2e, ui, visual

- **Given** the relevant Series state
- **When** the owner uses the Series interface
- **Then** Click an info control to open its explanation, close with Escape and return focus; ordinary hover opens no explanation.

### REQ-series-ui-010: Actions, reorder, overlays and review controls

- **Description**: One or two row actions are inline icons; three or more use Menu, grip excluded. Reorder only with grip drag or Space/arrows, never move buttons. If production pipeline steps are displayed, each step has exactly one right-aligned Pause for review Switch on its 32px title line, with D13 accessible name, consequence Tooltip, CAS pending disable and rollback. Respect responsive modal, touch target, focus and no-inner-scroll rules.
- **MUST**:
  - M1. One or two row actions are inline icons; three or more use Menu, grip excluded. Reorder only with grip drag or Space/arrows, never move buttons. If production pipeline steps are displayed, each step has exactly one right-aligned Pause for review Switch on its 32px title line, with D13 accessible name, consequence Tooltip, CAS pending disable and rollback. Respect responsive modal, touch target, focus and no-inner-scroll rules.

- **MUST NOT**:
  - N1. Do not offer move buttons or more than one review switch per pipeline step.

#### Scenario REQ-series-ui-010.S1: Actions, reorder, overlays and review controls

Proves: M1, N1
Layers: ut, web-e2e, ui, visual

- **Given** the relevant Series state
- **When** the owner uses the Series interface
- **Then** Keyboard reorder uses the grip; a one-action row has an inline icon and a three-action row uses Menu; any displayed pipeline step has one correctly named review switch.
