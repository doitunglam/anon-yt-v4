# Capability: Playbook UI & Remotion Preview

Terms in _italics_ are defined in `design.md → Definitions`.

## Requirements

### REQ-playbook-013: Playbook browse page and top-level navigation

- **v3 sources**: `[DES-playbook-page]`, `[DES-playbook-shared]`, `[REQ-clean-layers]`, `[REQ-action-feedback]`, `[REQ-easy-ui]`
- **Description**: Primary navigation in `apps/web/src/routes/__root.tsx` includes an account-wide **Playbook** link to `/playbook` (visible without selecting a channel). `/playbook` renders `PlaybookListPage` showing move cards, version/status badges, and a "Test Scene Need (Pull or Create)" form with `useActionToast` feedback.
- **MUST**:
  - M1. Primary navigation links to `/playbook` without requiring any channel context.
  - M2. `PlaybookListPage` displays move cards (`name`, `key`, `v<n>`, state badge, `intent`, `evidenceTypes`, `carries`, `family`, link to `/playbook/$moveId`) or `"No moves yet"` when empty.
  - M3. The "Test Scene Need (Pull or Create)" form calls `playbook.resolveSceneNeed` wrapped in `useActionToast` and displays either the pulled move match or the newly created move link.
- **MUST NOT**:
  - N1. `/playbook` never requires a selected channel.
  - N2. Scene-need resolution errors are never swallowed silently without toast feedback.

#### Scenario REQ-playbook-013.S1: Browse shared playbook cards and resolve a scene need from /playbook

Proves: M1, M2, M3, N1, N2
Layers: ut, web-e2e, ui, visual

- **Given** the shared playbook contains approved move `"Number Lands"` (`v1`)
- **When** the user opens `/playbook` and submits a scene need in the "Test Scene Need" form
- **Then** `"Number Lands"` is rendered with `v1`, `Approved`, and `magnitude` badges without any channel selected
- **And** `playbook.resolveSceneNeed` is called with immediate toast feedback and displays the pulled match (or error toast on failure)

#### Scenario REQ-playbook-013.S2: Empty playbook shows empty state

Proves: M2
Layers: ut, web-e2e, ui, visual

- **Given** the playbook has no active moves
- **When** the user visits `/playbook`
- **Then** `"No moves yet"` is displayed

---

### REQ-playbook-014: Move detail page with versions, scoped checklist, live SSE, Approve/Reject/Revise, Retry, and Move Uses

- **v3 sources**: `[DES-playbook-page]`, `[DES-move-approval]`, `[RULE-checklist-gate]`, `[RULE-steps-shown]`, `[DEF-move-use]`, `[REQ-action-feedback]`, `[REQ-easy-ui]`
- **Description**: `/playbook/$moveId` renders `PlaybookDetailPage` with version switcher, live SSE progress while `building`, exact-task failure + Retry banner (hidden on checklist exhaustion), Approve / Reject / Revise controls, spec, scoped Move Checklist card, and Move Uses panel.
- **MUST**:
  - M1. Displays version history switcher, spec (slots/variants/beats), scoped Move Checklist for the selected version only, and Move Uses list + creation form (or `"No cut uses it yet"`).
  - M2. Approve transitions through `building` (_approving_) and live SSE completion without claiming `Approved` before the server confirms; while any mutation is pending, all action buttons are disabled (no double-submit).
  - M3. Failure banner displays the exact `failedTask` and `failedError`, showing **Retry** only for transient failures and hiding **Retry** (guiding to **Revise**) for _checklist-exhausted failures_.
  - M4. When any action mutation returns an error (e.g. `CONFLICT`), the page re-reads `playbook.getMove` so the UI reflects true server state.
  - M5. Switching versions in the version switcher clears stale live SSE events belonging to a different version.
  - M6. While `buildStatus === "building"`, live SSE reconnects with `afterSeq` = last `seq` shown whenever a stream closes before a terminal or `awaiting_approval` event, and ignores events whose `runId` does not match the selected version's `activeRunId` (re-reading `playbook.getMove` instead).
- **MUST NOT**:
  - N1. The page never displays `Approved` before the server confirms `status === "approved"`.
  - N2. The **Retry** button is never shown on a checklist-exhausted failure.
  - N3. Double-clicking an action button while a mutation is in flight never sends a second request.
  - N4. A failed action (e.g. `CONFLICT`) or version switch never leaves stale status or stale live events on screen.
  - N5. A dropped non-terminal stream never stops reconnecting, and an event from another `runId` is never appended to the active run's live steps.

#### Scenario REQ-playbook-014.S1: Owner approves a ready proposed version asynchronously via building and SSE completion

Proves: M1, M2, N1
Layers: ut, web-e2e, ui, visual

- **Given** move `"Number Lands"` has `v1` in `proposed` + `ready` with `reviewRun.passed: true`
- **When** the user clicks **Approve**
- **Then** `playbook.approveVersion` is called, the version enters `building` (Approve button disappears, `Approved` is NOT shown yet), SSE streams `resumed` → `completed`, and only after server refresh does `Approved` appear

#### Scenario REQ-playbook-014.S2: Transient failure shows failedTask and Retry; checklist-exhausted failure hides Retry

Proves: M3, N2
Layers: ut, ui, visual

- **Given** a version with transient `failedTask: "playbook.move.review"` (`reviewRun: null`), and a version with checklist-exhausted failure (`reviewRun.passed: false`, `rounds.length === 3`)
- **When** `PlaybookDetailPage` renders each version
- **Then** the transient failure displays `"playbook.move.review"` and a clickable **Retry** button that calls `playbook.retryMoveBuild`
- **And** the checklist-exhausted failure hides **Retry** and instructs the user to **Revise**

#### Scenario REQ-playbook-014.S3: Move detail page lists Move Uses and submits a new MoveUse

Proves: M1
Layers: ut, web-e2e, ui, visual

- **Given** move `"Number Lands"` `v1` has no recorded uses
- **When** the user views the page and submits a new `MoveUse` for `"cut_09"`
- **Then** `"No cut uses it yet"` is initially shown, `playbook.createMoveUse` is called, and `"cut_09"` appears in the list

#### Scenario REQ-playbook-014.S4: Pending action prevents double-submit, action error refreshes server state, and version switch clears stale live events

Proves: M2, M4, M5, N3, N4
Layers: ut, web-e2e, ui, visual

- **Given** move `"Number Lands"` has `v1` (`proposed`, `ready`) and `v2` (`proposed`, `building` with live SSE events)
- **When** an action (`Approve`) is in flight and clicked twice
- **Then** the button is disabled during the request and `playbook.approveVersion` is called only once
- **When** an action fails with `CONFLICT` (because the server state already changed to `rejected`)
- **Then** the page re-reads `playbook.getMove` and displays the server's `Rejected` state
- **When** the user switches from a building version with live events to an idle/approved version
- **Then** stale live events from the previous version are cleared

#### Scenario REQ-playbook-014.S5: Dropped SSE stream reconnects from afterSeq and ignores events from another runId

Proves: M6, N5
Layers: ut, web-e2e, ui, visual

- **Given** move `"Number Lands"` `v1` is `proposed` + `building` on `activeRunId: "run_pb_1"`
- **When** the SSE stream delivers `seq: 2` (`playbook.move.draft`) and closes without a terminal event
- **Then** the page reconnects `playbook.moveEvents` with `afterSeq: 2`
- **When** an event with `runId: "run_other"` arrives on the stream
- **Then** that event is NOT shown in live steps and `playbook.getMove` is re-read

---

### REQ-playbook-015: Remotion `@remotion/player` preview rendered from move-version data

- **v3 sources**: `[REQ-video-frameworks]`, `[DES-remotion-player]`, `[DES-scene-compose]`, `[DES-timing-tokens]`
- **Description**: `MovePreviewPlayer` renders the fixed, data-driven `MovePreviewComposition` inside `@remotion/player` `<Player>` at 30 fps directly from `MoveVersion` (or a selected `MoveUse`) data, never evaluating agent-written TSX.
- **MUST**:
  - M1. Beat start frames and total `durationInFrames` are computed deterministically at 30 fps from `PLAYBOOK_DEFAULTS.timing` (`fast: 0.3s`, `moderate: 0.6s`, `slow: 1.2s`) and each beat's `holdSec`.
  - M2. `MovePreviewPlayer` renders `MovePreviewComposition` inside `<Player>` with `data-beat="<name>"` per beat, variant selector switching composition `variant`, and `MoveUse` source selector switching `variant` and `fills`.
- **MUST NOT**:
  - N1. No agent-written TSX or dynamic code is ever evaluated in the browser.

#### Scenario REQ-playbook-015.S1: Deterministic 30fps beat frame calculation from timing tokens and holdSec

Proves: M1
Layers: ut

- **Given** beats with timing tokens (`fast`, `moderate`, `slow`) and `holdSec` durations
- **When** frame timings are computed at 30 fps
- **Then** start frames and total `durationInFrames` match `PLAYBOOK_DEFAULTS.timing` and `holdSec` deterministically

#### Scenario REQ-playbook-015.S2: Preview renders MoveVersion in Remotion Player with data-beat, variant switcher, and MoveUse source switcher

Proves: M2, N1
Layers: ut, web-e2e, ui, visual

- **Given** move version `v1` with variants `["default", "compact"]`, filled sample slot `"$4.2B"`, beat `"land"`, and a recorded `MoveUse`
- **When** `MovePreviewPlayer` renders and the user switches variant and `MoveUse` source
- **Then** `<Player>` renders fixed `MovePreviewComposition` at 30 fps with `data-beat="land"`, variant switch updates props to `"compact"`, and selecting the `MoveUse` updates props to its `variant` and `fills`
