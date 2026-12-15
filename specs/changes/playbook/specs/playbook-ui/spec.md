# Capability: Playbook UI (Studio desk)

Core Stage 3 behaviour remains binding: [library](../playbook-library/spec.md), [scene need and move build](../scene-need-and-move-build/spec.md), [UI and preview](../playbook-ui-and-preview/spec.md) (`REQ-playbook-013`–`015`), [job execution](../playbook-job-execution/spec.md), and [concurrency](../playbook-concurrency/spec.md).

Owner and coordinator UI decisions: [round 7](/home/lam/orca/briefs/anon-yt-v4-r7/decisions.md) (D1–D12), [round 8](/home/lam/orca/briefs/anon-yt-v4-r8/decisions.md) (D13–D18), [Phase 2 answers](/home/lam/orca/briefs/anon-yt-v4-r8/phase2-decisions.md), and [Phase 2 rulings](/home/lam/orca/briefs/anon-yt-v4-p2/decisions.md) (P2-R1–R10). D17/D18 supersede D13 gate placement and passive-submit behaviour; D15 defines the header channel switcher; D16 places desktop page toasts bottom-right. See [guideline additions](../../guideline-additions.md) for the Playbook dialog classifications and [open questions](../../ui-open-questions.md) for product decisions with recommendations.

## Studio desk Playbook UI requirements

### REQ-playbook-ui-001: Global shell navigation and Playbook library list

- **v3 sources**: `[DES-playbook-page]`, `[DES-playbook-shared]`, `[REQ-clean-layers]`, `[REQ-easy-ui]`, `[RULE-shell-pages]`, `[RULE-one-view]`, `[RULE-token-forms]`, `[RULE-concise-copy]`
- **Checklist**: `A1`, `A2`, `A3`, `A4`, `A6`, `B1`, `B2`, `B4`, `B5`, `C1`, `D1`, `D2`, `D3`, `D4`, `D5`, `D6`, `E1`, `F4`, `H1`, `H3`, `H7` — passes `docs/ui-checklist.md` on `/playbook` and `/playbook/$moveId`
- **Example map**:
  - **Rules**: M1–M6, N1–N4 below.
  - **Examples**:
    - Fresh browser with no selected channel: sidebar shows `Channels`, `Series` (disabled), `Playbook` (enabled), `Jobs`; `/playbook` opens with `<h1>` `Playbook`, primary button `Test scene need`, and empty state `No moves yet` + `Test scene need`.
    - Populated library with 1, 3, 4, and 12 active moves: each move renders as a flat `ClickableCard` (whole card links to `/playbook/$moveId`, no nested cards, no `Inspect` button, no slot/beat counts) showing `name`, mono `Code` `key`, tabular `v<n>`, dot-form `EntityStatusBadge` (`Approved` / `Proposed`), `intent`, and `CategoryText` (`evidenceTypes`, `carries`, `family`). Lists exceeding the viewport bound show `FadeClamp` + `Show more` / `Show less` without counts.
    - Header holds the D15 searchable `Channel` `Select` (`UI.channelSwitcher`) on `/playbook` and `/playbook/$moveId`; selecting a channel does not filter the global library and navigates to `/channels/$channelId` (same as Channels list and Jobs).
    - Opening `/playbook/$moveId` keeps sidebar `Playbook` active (`aria-current="page"`) linking back to `/playbook`, with no `Breadcrumbs` and no `← Back to Playbook` button.
    - Loading renders a layout-preserving `Skeleton`; load failure renders `Alert color="red"` stating what failed and the server reason.
  - **Questions**: See `ui-open-questions.md` Q1 (D15 channel switcher destination from Playbook routes).
- **Description**: The Playbook is a global, channel-independent library (`REQ-playbook-001`, `REQ-playbook-013`). Sidebar navigation includes `Playbook` as an always-enabled page row linking to `/playbook` and remaining active on `/playbook/$moveId` without breadcrumbs. `/playbook` renders `PlaybookListPage` on the Studio desk shell with one visible `<h1>` (`Playbook`), one primary `Test scene need` button, and scannable active move cards free of inline explainer paragraphs, pill soup, or unrequested counts.
- **MUST**:
  - M1. The sidebar contains `Channels`, `Series`, `Playbook`, and `Jobs`; `Playbook` is always enabled regardless of whether a channel is selected in `UI.channelSwitcher`, links to `/playbook`, and stays active (`aria-current="page"`) on both `/playbook` and `/playbook/$moveId` with no `Breadcrumbs` or `← Back to Playbook` button.
  - M2. The header renders `UI.channelSwitcher` on `/playbook` and `/playbook/$moveId` without an `<h1>`; picking a channel in `UI.channelSwitcher` while on a Playbook route navigates to `/channels/$channelId` and never filters the Playbook library.
  - M3. `/playbook` owns one visible `<h1>` (`Playbook`), sets document title `Playbook — All-in-One Studio`, and shows one primary (`variant="filled"`) `Test scene need` button in the page header.
  - M4. Active moves render as flat `ClickableCard` items leading with `name` and showing mono `Code` `key`, tabular `v<n>`, dot-form `EntityStatusBadge` (`Approved` / `Proposed`), `intent`, and `CategoryText` (`evidenceTypes`, `carries`, `family`), linking the card to `/playbook/$moveId`.
  - M5. Loading (`Skeleton`), load error (`Alert color="red"` naming what failed and the server reason), and empty (`No moves yet` with `Test scene need`) states are distinct.
  - M6. Long move lists are bounded with shared `FadeClamp` and `Show more` / `Show less` without counts.
- **MUST NOT**:
  - N1. `/playbook` and `/playbook/$moveId` never require a selected channel and never disable the `Playbook` sidebar row.
  - N2. `/playbook` never renders inline explainer paragraphs, an inline "Test Scene Need" form in the page flow, nested cards, grey pill soup for `v<n>`/`carries`/`family`/`evidenceTypes`, or unrequested slot/beat/item counts.
  - N3. `/playbook/$moveId` never renders `Breadcrumbs` or a duplicate back button when the active sidebar `Playbook` row leads back to `/playbook`.
  - N4. Rejected-only moves never appear in the library list (`REQ-playbook-001` N2).

#### Scenario REQ-playbook-ui-001.S1: Playbook sidebar row stays enabled without a channel

Proves: M1, N1
Layers: ut, web-e2e, ui, visual

- **Given** a fresh session with no channel selected in `UI.channelSwitcher`
- **When** the owner opens the shell and activates the sidebar `Playbook` link
- **Then** `Playbook` is enabled while `Series` remains disabled, and `/playbook` loads without requiring any channel

#### Scenario REQ-playbook-ui-001.S2: Header channel switcher works on Playbook without filtering it

Proves: M2, N1
Layers: ut, web-e2e, ui

- **Given** the owner is on `/playbook` with two active moves and two channels exist
- **When** the owner views `/playbook` with a channel previously selected, and then picks another channel in `UI.channelSwitcher`
- **Then** `/playbook` shows all global active moves unfiltered while on `/playbook`, and picking a channel navigates to `/channels/$channelId`

#### Scenario REQ-playbook-ui-001.S3: Library loading, error, and empty states are distinct

Proves: M3, M5, N2
Layers: ut, web-e2e, ui, visual

- **Given** `playbook.listMoves` is loading, then fails with `"Database unreachable"`, then returns `[]`
- **When** `/playbook` renders each state
- **Then** loading shows a layout-preserving `Skeleton`, error shows a specific `Alert` containing `"Database unreachable"`, and empty shows `No moves yet` with the single primary `Test scene need` button and zero explainer paragraphs

#### Scenario REQ-playbook-ui-001.S4: Populated move cards use Studio desk token forms without counts

Proves: M3, M4, N2, N4
Layers: ut, web-e2e, ui, visual

- **Given** the playbook has an `approved` move `"Number Lands"` (`v1`), a `proposed` move `"Mechanism Flow"` (`v2`), and a `rejected`-only move `"Old Card"`
- **When** the owner views `/playbook`
- **Then** `"Number Lands"` and `"Mechanism Flow"` render as flat `ClickableCard`s with `name`, mono `Code` `key`, tabular `v<n>`, dot-form `EntityStatusBadge`, `intent`, and `CategoryText` (`evidenceTypes`, `carries`, `family`), `"Old Card"` is omitted, no slot/beat counts appear, and activating `"Number Lands"` navigates to `/playbook/$moveId`

#### Scenario REQ-playbook-ui-001.S5: Long move list bounds with Show more and Show less

Proves: M6, N2
Layers: ut, web-e2e, ui, visual

- **Given** the playbook contains 12 active moves
- **When** the owner opens `/playbook` and activates `Show more`, then `Show less`
- **Then** the collapsed list fits the viewport with a fade edge and `Show more` (no count), expanding reveals all 12 moves with `Show less`, and no inner scrollbar appears

#### Scenario REQ-playbook-ui-001.S6: Sidebar Playbook stays active on detail with no breadcrumbs

Proves: M1, N3
Layers: ut, web-e2e

- **Given** the owner navigated from `/playbook` to `/playbook/move_1`
- **When** the owner inspects navigation on `/playbook/move_1` and activates the sidebar `Playbook` link
- **Then** the page renders no `Breadcrumbs` and no `← Back to Playbook` button, the sidebar `Playbook` link has `aria-current="page"`, and activating it returns to `/playbook`

---

### REQ-playbook-ui-002: Test scene need dialog and pull-or-create outcome

- **v3 sources**: `[DEF-scene-need]`, `[DES-pull-or-create]`, `[REQ-action-feedback]`, `[RULE-one-view]`, `[RULE-edit-in-modal]`, `[RULE-dialog-save]`
- **Checklist**: `A3`, `A6`, `B4`, `B6`, `B7`, `C1`, `C4`, `C5`, `D3`, `D4`, `D5`, `E1`, `E3`, `F7`, `G5` — passes `docs/ui-checklist.md` on `/playbook`
- **Example map**:
  - **Rules**: M1–M6, N1–N4 below.
  - **Examples**:
    - Clicking `Test scene need` opens `EditorModal` (`Test scene need`, `fullScreen` below `sm`, `@mantine/form` `useForm`) with `Intent` (`TextInput`), `Feel` (`TextInput`, default `"impact"`), `Evidence` (`Select`, default `"magnitude"`), and `Material kinds` (`Checkbox.Group`, default `["figure"]`), plus primary submit `Find or create move`.
    - Pulled match (`outcome: "pulled"`): dialog closes, page toast reads `Move matched`, and a compact result region on `/playbook` shows the matched move (`name`, `v<n>`, `suggestedVariant` in `Code`) and an `Open move` link/button focused for keyboard continuity.
    - Created move (`outcome: "created"`): dialog closes, page toast reads `Move created`, and the app navigates to `/playbook/$moveId` (the newly created move building its `v1`).
    - Validation: blank `Intent`, blank `Feel`, or zero `Material kinds` checked shows inline field errors and sends no request.
    - Pending: submit button shows pending state and disables all dialog controls; double-click sends only one `playbook.resolveSceneNeed` request.
    - Refusal / dirty close: server error keeps the dialog open with the user's draft intact and shows a persistent specific error in `ToastSlot`; closing with unsaved changes confirms in place (`Discard changes` / `Keep editing`).
  - **Questions**: See `ui-open-questions.md` Q2 (post-submit behaviour for `pulled` vs `created`).
- **Description**: `Test scene need` moves out of the page flow into an `EditorModal` overlay (`RULE-one-view`, `RULE-dialog-save` trigger/creation class). It preserves all `playbook.resolveSceneNeed` inputs and outcomes (`REQ-playbook-013` M3, `REQ-playbook-005`, `REQ-playbook-006`) with `@mantine/form` validation, pending double-submit guard, dirty-close confirmation, and `ToastSlot` error preservation.
- **MUST**:
  - M1. `Test scene need` opens in an `EditorModal` (`fullScreen` below `sm`, `@mantine/form` `useForm`) containing `Intent`, `Feel`, `Evidence` (`Select`), `Material kinds` (`Checkbox.Group`), and `Find or create move`.
  - M2. Client validation rejects blank `Intent`, blank `Feel`, or empty `Material kinds` with inline field errors before calling the API.
  - M3. While `playbook.resolveSceneNeed` is pending, inputs are read-only, `Find or create move` is disabled, an immediate pending toast is shown, and repeated activations send at most one request.
  - M4. When `resolveSceneNeed` returns `outcome: "pulled"`, the modal closes, the page shows concise toast `Move matched`, and `/playbook` displays and focuses a compact match banner naming `matchedMove.name`, `v<n>`, `suggestedVariant` in `Code`, and an `Open move` action.
  - M5. When `resolveSceneNeed` returns `outcome: "created"`, the modal closes, the page shows concise toast `Move created`, the library query invalidates, and the app navigates to `/playbook/$moveId` for the created move.
  - M6. On server refusal, the modal stays open with the draft preserved and shows a persistent specific error in its `ToastSlot`; requesting close while dirty confirms in place (`Discard changes` / `Keep editing`).
- **MUST NOT**:
  - N1. No inline "Test Scene Need" form is rendered in the `/playbook` page flow.
  - N2. Double-clicking `Find or create move` never sends a second `playbook.resolveSceneNeed` request.
  - N3. A server refusal or dirty close cancel (`Keep editing`) never loses the user's typed `Intent`, `Feel`, `Evidence`, or `Material kinds`.
  - N4. Resolution errors are never swallowed silently without persistent toast feedback (`REQ-playbook-013` N2).

#### Scenario REQ-playbook-ui-002.S1: Pulled scene need closes modal, toasts, and shows matched move

Proves: M1, M4, N1
Layers: ut, web-e2e, ui, visual

- **Given** `/playbook` has approved move `"Number Lands"` (`v1`, variant `"default"`)
- **When** the owner opens `Test scene need`, enters a matching need, and submits `Find or create move`
- **Then** the modal closes, the page shows `Move matched`, and a focused match banner displays `"Number Lands"`, `v1`, `default` in `Code`, and an `Open move` control that navigates to `/playbook/$moveId`

#### Scenario REQ-playbook-ui-002.S2: Unmatched scene need closes modal, toasts, and navigates to created move

Proves: M1, M5
Layers: ut, web-e2e, ui, visual

- **Given** no active move matches `evidence: "mechanism"` with `materialKinds: ["series", "phrase"]`
- **When** the owner submits that scene need in `Test scene need`
- **Then** the modal closes, the page shows `Move created`, and the app navigates to `/playbook/$moveId` for the newly created building move

#### Scenario REQ-playbook-ui-002.S3: Validation blocks empty intent, feel, or material kinds

Proves: M2
Layers: ut, ui

- **Given** `Test scene need` is open
- **When** the owner submits with whitespace-only `Intent`, blank `Feel`, or all `Material kinds` unchecked
- **Then** inline field errors appear for each invalid field and zero `playbook.resolveSceneNeed` requests are sent

#### Scenario REQ-playbook-ui-002.S4: Pending submission locks dialog and blocks double-submit

Proves: M3, N2
Layers: ut, ui, visual

- **Given** `Test scene need` has a valid draft and `playbook.resolveSceneNeed` is pending
- **When** the owner clicks `Find or create move` a second time
- **Then** inputs are read-only, the submit button is disabled, a pending toast is visible, and exactly one request is sent

#### Scenario REQ-playbook-ui-002.S5: Refusal and dirty close preserve the scene-need draft

Proves: M6, N3, N4
Layers: ut, web-e2e, ui, visual

- **Given** the owner typed a scene need in `Test scene need`
- **When** the owner presses `Escape` and chooses `Keep editing`, then submits and the server refuses with `"Service unavailable"`
- **Then** the modal remains open with every typed value intact and its `ToastSlot` displays a persistent error containing `"Service unavailable"`

---

### REQ-playbook-ui-003: Move detail profile header, version switcher, status grammar, and in-place reject

- **v3 sources**: `[DES-playbook-page]`, `[DES-move-approval]`, `[RULE-entity-header]`, `[RULE-entity-profile]`, `[RULE-token-forms]`, `[RULE-row-actions]`
- **Checklist**: `A1`, `A2`, `A3`, `A4`, `B4`, `C1`, `C2`, `C3`, `D5`, `D6`, `E1`, `E3`, `E4`, `G1`, `H1`, `H2`, `H3`, `H5` — passes `docs/ui-checklist.md` on `/playbook/$moveId`
- **Example map**:
  - **Rules**: M1–M6, N1–N4 below.
  - **Examples**:
    - `EntityHeader` displays avatar tile (`entityInitials(move.name)`), visible `<h1>` `{move.name}`, mono `Code` `{move.key}`, tabular `v<n>`, `CategoryText` (`carries`, `family`, `evidenceTypes`), dot-form `EntityStatusBadge` for version `status` (`Proposed` / `Approved` / `Rejected`) + build state (`Idle` / `Building` / `Ready` / `Failed` when `proposed`), `FadeClamp` `intent`, and at most one primary (`variant="filled"`) action button.
    - Version switcher (`Select` named `Version`, newest first: `v3 (Proposed)`, `v2 (Rejected)`, `v1 (Approved)`) switches the displayed spec, checklist, preview, and move uses, and clears any live SSE events from the previously selected version (`REQ-playbook-014` M5).
    - `Reject` on a `proposed` version is a destructive action that confirms **in place** (`Confirm reject` + `Cancel`, C3/D12), never in a confirmation `Modal`; cancelling sends nothing, confirming calls `playbook.rejectVersion`.
    - `approved` versions are read-only for lifecycle mutations (show only `Revise move`; no `Approve`, `Reject`, or `Build version`); `rejected` versions show no `Approve`, `Reject`, or `Build version`.
    - Tablet widths (`768px` and `800px`) with a 120-character move name and long intent stay readable and aligned with zero clipping or horizontal overflow.
  - **Questions**: See `ui-open-questions.md` Q3 (combined vs paired status pills for `status` + `buildStatus`) and Q4 (in-place `Reject` confirmation without note modal).
- **Description**: `/playbook/$moveId` renders `PlaybookDetailPage` on the Studio desk entity template: `EntityHeader` at the top with version switcher, dot-form status badges, `CategoryText` metadata, `FadeClamp` intent, single primary action per state, and in-place destructive confirmation for `Reject`.
- **MUST**:
  - M1. `PlaybookDetailPage` owns one visible `<h1>` (`{move.name}`) inside `EntityHeader`, sets document title `{move.name} — Playbook — All-in-One Studio`, and shows avatar tile, mono `Code` `{move.key}`, tabular `v<n>`, `CategoryText` (`carries`, `family`, `evidenceTypes`), and `FadeClamp` `intent`.
  - M2. Status displays use dot-form `EntityStatusBadge` (`Proposed`, `Approved`, `Rejected`; and build state `Idle`, `Building`, `Ready`, `Failed` on `proposed` versions) with click-open `(i)` status info (`About move status`) when `failed` or needing explanation.
  - M3. The `Version` `Select` lists all versions of the move newest first (`versionNumber` descending), defaults to `activeVersionId` (else newest), updates Specification, Move checklist, Preview, and Move uses on change, and clears stale live SSE events belonging to another version. After a version selection it retains focus while the selected version data refreshes (UIC-E2).
  - M4. Header actions enforce `C1` (at most one `variant="filled"` primary button) and core lifecycle guards: `Build version` only on `proposed + idle` (or `proposed + failed` when not checklist-exhausted if offered; primary on `proposed + idle`), `Approve` only on `proposed + ready + reviewRun.passed === true` (primary), `Revise move` on any version when no version is building (primary on `approved`), and `Reject` only on `proposed` versions.
  - M5. Activating `Reject` reveals `Confirm reject` and `Cancel` in place (never a confirmation `Modal`); `Cancel` restores `Reject` without calling the API; `Confirm reject` calls `playbook.rejectVersion` with concise toast `Version rejected`.
  - M6. The profile header fits `768px` and `800px` tablet widths (and `320px`/`375px`/`1440px`) without horizontal overflow even for 120-character move names and long unbroken tokens. The move heading is clamped to two lines and retains the full name in its DOM text and `title` attribute (P3-R11).
- **MUST NOT**:
  - N1. Never render more than one `variant="filled"` primary button in the view.
  - N2. Never reject a version without in-place confirmation, and never open a confirmation `Modal` for `Reject`.
  - N3. Never show `Approve`, `Reject`, or `Build version` on an `approved` or `rejected` version.
  - N4. Never leave live SSE events from a previously selected version visible after switching versions.

#### Scenario REQ-playbook-ui-003.S1: Profile header displays move identity, metadata, and dot status pills

Proves: M1, M2, N1
Layers: ut, web-e2e, ui, visual

- **Given** move `"Number Lands"` (`number-lands`) with `v1` `approved` + `ready`, and a second move in `proposed` + `idle`
- **When** the owner opens each `/playbook/$moveId`
- **Then** each page renders one `<h1>` `{move.name}` in `EntityHeader`, avatar tile, mono `Code` key, tabular `v<n>`, `CategoryText` (`carries`, `family`, `evidenceTypes`), dot-form `EntityStatusBadge`, and at most one primary button

#### Scenario REQ-playbook-ui-003.S2: Version switcher updates all sections and clears stale live events

Proves: M3, N4
Layers: ut, web-e2e, ui, visual

- **Given** move `"Number Lands"` has `v1` (`approved`, with checklist A and MoveUse `"cut_01"`) and `v2` (`proposed`, `building`, showing live SSE steps)
- **When** the owner switches `Version` from `v2` to `v1`
- **Then** Specification, Move checklist, Preview, and Move uses switch to `v1`, and `v2`'s live SSE events are cleared immediately

#### Scenario REQ-playbook-ui-003.S3: Reject confirms in place and Cancel sends nothing

Proves: M4, M5, N2
Layers: ut, web-e2e, ui, visual

- **Given** move `"Number Lands"` `v1` is `proposed` + `ready`
- **When** the owner clicks `Reject`, clicks `Cancel`, then clicks `Reject` again and clicks `Confirm reject`
- **Then** no confirmation `Modal` opens, `Cancel` sends zero requests, and `Confirm reject` calls `playbook.rejectVersion` once with toast `Version rejected`

#### Scenario REQ-playbook-ui-003.S4: Approved and rejected versions hide disallowed lifecycle actions

Proves: M4, N3
Layers: ut, ui, visual

- **Given** a move with `v1` `approved` and `v2` `rejected`
- **When** the owner selects `v1` and then `v2`
- **Then** neither version shows `Approve`, `Reject`, or `Build version`, and `Revise move` remains available when no version is building

#### Scenario REQ-playbook-ui-003.S5: Profile header fits tablet and mobile widths under stress data

Proves: M6
Layers: ut, web-e2e, ui, visual

- **Given** a move with a 120-character name and a 400-character intent
- **When** the owner views `/playbook/$moveId` at `320px`, `768px`, and `800px`
- **Then** the profile header stays readable and aligned with zero horizontal overflow, and the heading shows at most two lines while retaining its full name in the DOM and `title`

#### Scenario REQ-playbook-ui-003.S6: Version selection retains focus through refresh

Proves: M3
Layers: ui

- **Given** a move with multiple versions and the selected version's uses response held pending
- **When** the owner selects another version and its uses response finishes
- **Then** focus remains on the Version select after selection and after the refreshed uses render

---

### REQ-playbook-ui-004: Build activity zone, live SSE stream, failure recovery, and pending lock

- **v3 sources**: `[RULE-steps-shown]`, `[RULE-activity-zone]`, `[RULE-checklist-gate]`, `[DES-move-approval]`, `[REQ-action-feedback]`, `[REQ-easy-ui]`, `[REQ-no-dead-items]`
- **Checklist**: `C4`, `C5`, `D3`, `E1`, `G2`, `H2`, `H4` — passes `docs/ui-checklist.md` on `/playbook/$moveId`
- **Example map**:
  - **Rules**: M1–M9, N1–N6 below.
  - **Examples**:
    - Idle (`proposed + idle`, `approved`, `rejected`): `Build activity` (`ActivityZone`) is NOT rendered at all (`G2`).
    - Building (`proposed + building`): `Build activity` renders directly under `EntityHeader` with vertical Mantine `Timeline` showing canonical `Code` task names (`playbook.move.draft`, `playbook.move.measure`, `playbook.move.review`, `playbook.move.revise`, `playbook.move.finalize`).
    - Waiting for owner (`proposed + ready + reviewRun.passed === true`): `Build activity` renders a waiting-for-you band with a `Review checklist` anchor to `#move-checklist`.
    - Transient failure (`buildStatus === 'failed'`, `!isChecklistExhaustedFailure`): `Build activity` shows `failedTask` in `Code`, `failedError`, and `Retry` (`playbook.retryMoveBuild`).
    - Checklist-exhausted failure (`failedTask === 'playbook.move.review' && reviewRun !== null && !reviewRun.passed && reviewRun.rounds.length > 0`, never checking `failedError` text): `Build activity` hides `Retry` and offers `Revise move` + `View failed checks` anchor (`#move-checklist`).
    - SSE reliability (`REQ-playbook-014` M6): tracks highest `seq` per `runId` across `building` → `ready` → `approving`, reconnects with exponential backoff (`250ms` → `5s`, reset only when a stream delivers an event) showing `Reconnecting to live updates…`, drops duplicate `seq <= highestSeq`, ignores foreign `runId` events and re-reads `playbook.getMove`, and keeps streaming if `awaiting_approval` re-read still reports `building`.
    - Pending lock + error re-read (`REQ-playbook-014` M2, M4): while any move mutation is in flight, every action button (`Build version`, `Approve`, `Reject`, `Confirm reject`, `Revise move`, `Retry`, `Add move use`) is disabled and open modal inputs are read-only; any action error re-reads `playbook.getMove` (and reports refresh failure if that re-read also fails); a confirmed action whose follow-up re-read fails keeps its success toast and shows a separate `Refresh failed: <reason>` error.
  - **Questions**: None.
- **Description**: `MoveActivityZone` sits directly under `EntityHeader`, is omitted when idle, streams live `Timeline` steps while `building`, guides review when `ready`, and surfaces exact `failedTask` + `failedError` with structural `Retry` vs `Revise move` recovery. All `REQ-playbook-014` SSE, concurrency, and pending-lock invariants are preserved.
- **MUST**:
  - M1. `MoveActivityZone` is rendered directly under `EntityHeader` only when the selected version is `building`, `proposed + ready` (waiting for approval), or `failed`; it is omitted when `idle`, `approved`, or `rejected`.
  - M2. While `building`, `MoveActivityZone` subscribes to `playbook.moveEvents` for `selectedVersion.id`, renders each step in a vertical Mantine `Timeline` (32px Phosphor bullet sharing the step title's line box) with canonical `Code` task names, and re-reads `playbook.getMove` on `awaiting_approval` and terminal events (`completed`, `failed`, `cancelled`).
  - M3. While `proposed + ready` with `reviewRun.passed === true`, `MoveActivityZone` shows a waiting state with a `Review checklist` anchor link to `#move-checklist` that scrolls clear of the sticky header.
  - M4. When `failed`, `MoveActivityZone` shows `failedTask` in mono `Code` and `failedError`; transient failures offer `Retry` (`playbook.retryMoveBuild`); checklist-exhausted failures (`failedTask === 'playbook.move.review' && reviewRun !== null && !reviewRun.passed && reviewRun.rounds.length > 0`, never reading `failedError` text) hide `Retry` and offer `Revise move` + `View failed checks` (`#move-checklist`).
  - M5. On stream close or error before a terminal event (including first-subscribe error and empty-close loops), the client re-reads `playbook.getMove`, shows `Reconnecting to live updates…`, and reconnects with `afterSeq` = highest `seq` seen for that `runId` using exponential backoff (`250ms` → `5s`, reset only after a stream delivers an event).
  - M6. Duplicate events (`seq <= highestSeq`) are dropped; events whose `runId !== selectedVersion.activeRunId` are ignored and trigger `playbook.getMove`; an `awaiting_approval` re-read that still reports `building` on the same run keeps streaming.
  - M7. After `Approve` on a paused version, the page shows `Building` (never `Approved`) until the server confirms `status === 'approved'`, resuming SSE with `afterSeq` = highest seen `seq` for that run.
  - M8. While any move mutation (`build`, `approve`, `reject`, `revise`, `retry`, `use`) is pending, every move action control is disabled and open modal inputs are read-only; clicks send nothing.
  - M9. After any action error (e.g. `CONFLICT`), the page re-reads `playbook.getMove` to display true server state (or reports `Refresh failed: <reason>` if re-read fails); after a confirmed action whose follow-up re-read fails, the success toast remains successful and a separate specific refresh error is shown.
- **MUST NOT**:
  - N1. Never render `MoveActivityZone` (or an idle placeholder) when the selected version is `idle`, `approved`, or `rejected`.
  - N2. Never show `Retry` on a checklist-exhausted failure, and never decide checklist exhaustion from `failedError` text.
  - N3. Never display `Approved` before the server confirms `status === 'approved'` (no optimistic approve).
  - N4. Never show a duplicate step, a foreign `runId`'s event, or silently stop reconnecting while `building` on a non-terminal run.
  - N5. Never allow a second request while any action is pending.
  - N6. Never report a confirmed action as failed when only the follow-up refresh failed, and never hide a failed re-read after an action error.

#### Scenario REQ-playbook-ui-004.S1: Activity zone is omitted when idle and renders live Timeline while building

Proves: M1, M2, N1
Layers: ut, web-e2e, ui, visual

- **Given** a move version in `proposed + idle`, then `proposed + building` delivering `playbook.move.draft`, `playbook.move.measure`, `playbook.move.review`, and `awaiting_approval`
- **When** the owner views each state
- **Then** idle renders no `MoveActivityZone`, building renders each canonical `Code` task name in the `Timeline`, and `awaiting_approval` re-reads to `proposed + ready`

#### Scenario REQ-playbook-ui-004.S2: Waiting and failure anchors scroll clear of the sticky header

Proves: M3, M4
Layers: ut, web-e2e, ui, visual

- **Given** a `proposed + ready` version (passing review) and a checklist-exhausted `failed` version
- **When** the owner activates `Review checklist` or `View failed checks`
- **Then** the `#move-checklist` region scrolls into view clear of the sticky AppShell header

#### Scenario REQ-playbook-ui-004.S3: Transient failure offers Retry; checklist exhaustion offers Revise only

Proves: M4, N2
Layers: ut, ui, visual

- **Given** case A: transient failure (`failedTask: "playbook.move.review"`, `reviewRun: null`, `failedError: "Model timeout"`); case B: checklist-exhausted failure (`failedTask: "playbook.move.review"`, `reviewRun.passed: false`, `rounds.length: 3`, misleading `failedError: "Model timeout"`)
- **When** `PlaybookDetailPage` renders each case
- **Then** case A shows `"playbook.move.review"` in `Code`, `"Model timeout"`, and clickable `Retry`; case B hides `Retry` regardless of `failedError` wording and offers `Revise move` and `View failed checks`

#### Scenario REQ-playbook-ui-004.S4: Dropped stream reconnects with backoff, drops duplicates, and ignores foreign runId

Proves: M5, M6, N4
Layers: ut, web-e2e, ui, visual

- **Given** `v1` is `building` on `run_pb_1`, delivered `seq` 1–2, then closed without a terminal event
- **When** reconnect throws once, then succeeds delivering duplicate `seq: 2`, a foreign `runId: "run_other"` event, and `seq: 3`
- **Then** `Reconnecting to live updates…` shows while disconnected and clears on open, reconnect passes `afterSeq: 2` with backoff, `seq: 2` is not duplicated, `run_other` is never shown and triggers `playbook.getMove`, and `seq: 3` renders once

#### Scenario REQ-playbook-ui-004.S5: Async Approve waits for server confirmation and survives replayed awaiting_approval

Proves: M6, M7, N3
Layers: ut, web-e2e, ui, visual

- **Given** `v1` is `proposed + ready` on paused `run_pb_1` (whether opened fresh or watched from `drafting`)
- **When** the owner clicks `Approve`, the server moves `v1` to `building`, replays `awaiting_approval`, then emits `resumed`, `playbook.move.finalize`, and `completed`
- **Then** `Approved` never appears before server confirmation, replayed `awaiting_approval` does not freeze live updates, and `Approved` appears (omitting `MoveActivityZone`) once the server confirms

#### Scenario REQ-playbook-ui-004.S6: Global pending lock disables every action control

Proves: M8, N5
Layers: ut, ui, visual

- **Given** `v1` is `proposed + ready` (and in a second case `proposed + failed` transient)
- **When** any action mutation is pending and the owner attempts to click other actions
- **Then** every move action control is disabled, open modal inputs are read-only, and zero duplicate or competing requests reach the server

#### Scenario REQ-playbook-ui-004.S7: Action error re-reads server state; confirmed action separates refresh failure

Proves: M9, N6
Layers: ut, web-e2e, ui, visual

- **Given** case A: `Approve` fails with `CONFLICT` because another tab rejected `v1`; case B: `Approve` succeeds on the server but follow-up `playbook.getMove` fails with `"Network down"`; case C: `Approve` fails with `CONFLICT` and follow-up `playbook.getMove` also fails with `"Network down"`
- **When** the owner clicks `Approve` in each case
- **Then** case A re-reads and shows `Rejected` + error toast; case B keeps success toast `Approval submitted` and shows a separate `Refresh failed: Network down` error; case C reports both the action error and `"Network down"`

---

### REQ-playbook-ui-005: Remotion preview player

- **v3 sources**: `[REQ-video-frameworks]`, `[DES-remotion-player]`, `[DES-scene-compose]`, `[DES-timing-tokens]`
- **Checklist**: `A3`, `A6`, `B4`, `C6`, `D4`, `D5`, `E1`, `E3`, `F1`, `F3`, `H4` — passes `docs/ui-checklist.md` on `/playbook/$moveId`
- **Example map**:
  - **Rules**: M1–M5, N1–N2 below.
  - **Examples**:
    - Preview card renders heading `Move preview`, click-activated `(i)` `About move preview`, Mantine `Select` controls for `Variant` and `Preview source` (`Version sample` plus each recorded `MoveUse` as `cutRef (variant)`), and `@remotion/player` `<Player>` rendering fixed `MovePreviewComposition` at 30 fps with `data-beat="<name>"` per beat.
    - Selecting a `MoveUse` in `Preview source` updates both `fills` and `variant` to that use's values; switching back to `Version sample` restores the version's sample fills and default variant; switching the page's `Version` resets `Preview source` to `Version sample`.
    - A version with `sample: null` still renders deterministically using placeholder slot labels without crashing or showing a blank box.
    - The 16:9 preview frame scales cleanly from `320px` to `1440px` in both `light` and `dark` with zero horizontal overflow.
  - **Questions**: None.
- **Description**: `MovePreviewPlayer` renders the fixed, data-driven `MovePreviewComposition` inside `@remotion/player` `<Player>` at deterministic 30 fps (`REQ-playbook-015`), upgraded to Studio desk Mantine `Select` controls, click-only `(i)` info (removing the inline `Data-driven composition at 30 fps (N frames)` explainer line), and responsive light/dark framing.
- **MUST**:
  - M1. `MovePreviewPlayer` renders fixed `MovePreviewComposition` inside `<Player>` at `PLAYBOOK_DEFAULTS.fps` (30 fps) with deterministic `durationInFrames` and `data-beat="<name>"` per beat.
  - M2. `Variant` and `Preview source` use Mantine `Select` controls (no raw `<select>`); changing `Variant` updates composition `variant`, and changing `Preview source` to a `MoveUse` updates composition `variant` and `fills`.
  - M3. Switching the selected `MoveVersion` resets `Preview source` to `Version sample` and `Variant` to the new version's default variant.
  - M4. When `version.sample` is `null`, the preview renders deterministic placeholder slots without error.
  - M5. The preview container preserves 16:9 proportions across `320px`–`1440px` in both `light` and `dark` with zero horizontal overflow; preview technical context lives in click-activated `(i)` `About move preview`, not an inline subtitle paragraph.
- **MUST NOT**:
  - N1. No agent-written TSX or dynamic code is ever evaluated in the browser (`REQ-playbook-015` N1).
  - N2. No inline explainer paragraph or frame-count subtitle sits in the preview header flow (`RULE-no-explainer`, `D6`).

#### Scenario REQ-playbook-ui-005.S1: Preview renders fixed composition at 30 fps with data-beat markers

Proves: M1, N1, N2
Layers: ut, web-e2e, ui, visual

- **Given** `v1` with beats `land` (`fast`, `holdSec: 1.5`) and `settle` (`moderate`, `holdSec: 1`) and sample fill `"$4.2B"`
- **When** `MovePreviewPlayer` renders
- **Then** `<Player>` renders `MovePreviewComposition` at 30 fps with `[data-beat="land"]` and `[data-beat="settle"]`, evaluates no dynamic TSX, and shows no inline explainer paragraph

#### Scenario REQ-playbook-ui-005.S2: Variant and Preview source selects update composition and reset on version switch

Proves: M2, M3
Layers: ut, web-e2e, ui, visual

- **Given** `v1` with variants `["default", "compact"]`, sample fill `"$4.2B"`, and MoveUse `"cut_09"` (`variant: "compact"`, fill `"$9.1M"`)
- **When** the owner changes `Variant` to `"compact"`, then selects `"cut_09"` in `Preview source`, then switches the page `Version` to `v2`
- **Then** switching `Variant` updates composition props to `"compact"`, selecting `"cut_09"` switches props to `"cut_09"`'s variant and `"$9.1M"` fill, and switching to `v2` resets `Preview source` to `Version sample`

#### Scenario REQ-playbook-ui-005.S3: Version without sample renders placeholder slots cleanly

Proves: M4
Layers: ut, ui, visual

- **Given** a `proposed + idle` version with `sample: null` and two declared slots
- **When** `MovePreviewPlayer` renders
- **Then** the player renders placeholder slot previews deterministically without runtime error or a blank container

#### Scenario REQ-playbook-ui-005.S4: Preview fits 320px to 1440px in light and dark without overflow

Proves: M5
Layers: web-e2e, ui, visual

- **Given** `MovePreviewPlayer` rendered on `/playbook/$moveId`
- **When** viewed at `320px`, `375px`, `768px`, and `1440px` in both `light` and `dark`
- **Then** the preview stays within the viewport with zero horizontal scroll and readable controls

---

### REQ-playbook-ui-006: Move specification, scoped checklist, and Move Uses

- **v3 sources**: `[DEF-slot]`, `[DEF-beat]`, `[DEF-move-use]`, `[RULE-checklist-gate]`, `[RULE-fade-clamp]`, `[RULE-row-rhythm]`, `[RULE-concise-copy]`
- **Checklist**: `A3`, `A4`, `A6`, `B1`, `B2`, `B3`, `B4`, `D1`, `D5`, `D6`, `E1`, `E3`, `H2`, `H3`, `H7` — passes `docs/ui-checklist.md` on `/playbook/$moveId`
- **Example map**:
  - **Rules**: M1–M6, N1–N4 below.
  - **Examples**:
    - `Specification` card shows `Use when` and `Avoid when` (using `FadeClamp` for long text), plus flat shared-grid lists for `Slots` (`name` in `Code`, `material`, `maxChars`, `Required`/`Optional`) and `Beats` (`name` in `Code`, `anchor`, `timing`, `holdSec`).
    - `Move checklist` (`#move-checklist`) shows only `selectedVersion.reviewRun`: empty state `No review run yet`; populated shows each round's checks as flat expandable rows (Phosphor `CheckCircleIcon` `Passed` / `XCircleIcon` `Failed`, truncated `criterion`, decorative `CaretDownIcon` at row end per P2-R8; click/Enter expands full `criterion` and `note` with `xs` block gap).
    - `Move uses` (`#move-uses`) shows `No cut uses it yet` when empty, or flat rows (`cutRef`, `variant` in `Code`, fill summary, expandable for full fills) — NO nested `Card`/`panel` inside `Card`! Header offers `Add move use` button (opening `Add move use` `EditorModal`) whenever `selectedVersion.status !== 'rejected'`.
    - Long `Slots`, `Beats`, `Move checklist`, and `Move uses` lists bound with `FadeClamp` + `Show more` / `Show less` without counts.
  - **Questions**: None.
- **Description**: Specification, Move checklist, and Move uses render as flat, scannable Studio desk cards with shared-grid rows, click/Enter row expansion for long text, bounded `Show more` / `Show less` disclosure without counts, and modal-only creation for Move uses.
- **MUST**:
  - M1. `Specification` displays `Use when` and `Avoid when` (with `FadeClamp` on overflow), and renders `Slots` and `Beats` as flat shared-grid rows (`Code` names, material/maxChars/required for slots, anchor/timing/holdSec for beats) with `Show more` / `Show less` when bounded.
  - M2. `Move checklist` (`id="move-checklist"`) renders only `selectedVersion.reviewRun`: `No review run yet` when absent, or flat expandable check rows with Phosphor `Passed` (`CheckCircleIcon`) / `Failed` (`XCircleIcon`) status icons, a decorative (`aria-hidden`) `CaretDownIcon` in a fixed end column that turns when open (P2-R8), and full `criterion` + `note` revealed on click/Enter with `xs` block padding.
  - M3. `Move uses` (`id="move-uses"`) renders `No cut uses it yet` when empty, or flat rows (never nested cards) showing `cutRef`, `variant` in `Code`, and fill summary expandable on click/Enter, bounded with `Show more` / `Show less`.
  - M4. `Add move use` button is shown in `Move uses` only when `selectedVersion.status !== 'rejected'` and opens the `Add move use` `EditorModal` (never an inline form on the page).
  - M5. Long text in `Use when`, `Avoid when`, checklist notes, and move-use fills expands on click or `Enter` with no hover layer and no inner scrollbar.
  - M6. Every bounded list disclosure uses `Show more` / `Show less` with zero item counts.
- **MUST NOT**:
  - N1. Never render another version's checklist or move uses under the selected version.
  - N2. Never nest a `Card` or bordered `.panel` inside `Move uses` rows (`B1`).
  - N3. Never render an inline `Add move use` form or inline `Revise move` form on the page (`RULE-one-view`).
  - N4. Never include counts in `Show more` / `Show less` or section headings (e.g. never `Move uses (v1)` count badges or `Show 3 more`).

#### Scenario REQ-playbook-ui-006.S1: Specification renders flat Slots and Beats rows with bounded disclosure

Proves: M1, M6, N4
Layers: ut, web-e2e, ui, visual

- **Given** a version with long `useWhen`/`avoidWhen`, 6 slots, and 6 beats
- **When** the owner opens `/playbook/$moveId` and activates `Show more`, then `Show less`
- **Then** `Slots` and `Beats` render on flat shared grids with `Code` names, `Show more`/`Show less` contain no counts, and long guidance expands by click/Enter

#### Scenario REQ-playbook-ui-006.S2: Scoped Move checklist shows only the selected version with expandable rows

Proves: M2, M5, N1
Layers: ut, web-e2e, ui, visual

- **Given** `v1` has 2 review rounds with a long failed check note and `v2` has no review run
- **When** the owner views `v1`, expands the long check row by pressing `Enter`, and then switches to `v2`
- **Then** `v1` shows only its own checks with Phosphor `Passed`/`Failed` icons and a turning decorative caret revealing the full note with no inner scrollbar, and `v2` shows `No review run yet`

#### Scenario REQ-playbook-ui-006.S3: Move uses renders flat rows without nested cards and hides Add move use on rejected versions

Proves: M3, M4, N1, N2, N3
Layers: ut, web-e2e, ui, visual

- **Given** `v1` (`approved`) has 0 uses then 5 uses, and `v2` (`rejected`) is selected
- **When** the owner views `v1` (empty and populated) and `v2`
- **Then** empty `v1` shows `No cut uses it yet` and `Add move use` button (no inline form), populated `v1` shows flat rows with `Show more`/`Show less` and no nested cards, and `v2` hides `Add move use`

#### Scenario REQ-playbook-ui-006.S4: Long checklist note and move-use fills expand by activation without hover layers

Proves: M5
Layers: ut, web-e2e, ui, visual

- **Given** a checklist note and a move-use fill list longer than one line
- **When** the owner hovers over them, then clicks or presses `Enter` on their row toggle
- **Then** hovering opens nothing, activation reveals full text without an inner scrollbar, and pressing `Enter` again collapses the row

---

### REQ-playbook-ui-007: Dialogs, dialog-save classes, and toast feedback

- **v3 sources**: `[REQ-action-feedback]`, `[RULE-edit-in-modal]`, `[RULE-action-toast]`, `[RULE-dialog-save]`, `[D16]`
- **Checklist**: `A6`, `B4`, `B6`, `B7`, `C4`, `C5`, `D3`, `D5`, `D6`, `E1`, `E2`, `F7`, `G5` — passes `docs/ui-checklist.md` on `/playbook` and `/playbook/$moveId`
- **Example map**:
  - **Rules**: M1–M6, N1–N4 below.
  - **Examples**:
    - Every Playbook dialog (`Test scene need`, `Revise move`, `Add move use`) uses `EditorModal` (`fullScreen` below `sm`, `ToastSlot`, `EditorModalFooter`, `@mantine/form` `useForm`).
    - `Revise move` (`Trigger / Creation` class): opened from header `Revise move` button (or checklist-exhausted `ActivityZone`), disabled when any version of the move is `building` (`REQ-playbook-003` M4). Blank notes fail client validation. On success: closes, page toast `Revision started`, switches `Version` to newly created `v(n+1)` and focuses `Build activity`. On failure: stays open with `notes` preserved, shows specific error in `ToastSlot`, and re-reads `playbook.getMove`.
    - `Add move use` (`Creation` class): opened from `Move uses` card `Add move use` button. Fields: `Cut ref` (`TextInput`, required, max 120), `Variant` (`Select` from `selectedVersion.variants`, default first). On success: closes, page toast `Move use created`, refreshes `listMoveUses`, and focuses the newly added use row. On failure: stays open with draft preserved, shows specific error in `ToastSlot`, and re-reads `playbook.getMove`.
    - Dirty close on any of the three modals confirms in place (`Discard changes` / `Keep editing`); `Keep editing` preserves the draft, `Discard changes` closes and returns focus to the trigger.
    - Page toasts dock bottom-right on desktop (`sm+`) and along the bottom on mobile (`<sm`), clear of header, navbar, and focused controls (`D16`); modal errors stay inside `ToastSlot`.
  - **Questions**: See `ui-open-questions.md` Q5 (whether `Add move use` exposes custom per-slot fill inputs or keeps sample-backed defaults in Stage 3).
- **Description**: All three Playbook dialogs (`Test scene need`, `Revise move`, `Add move use`) follow `EditorModal` + `RULE-dialog-save` (trigger/creation class: close on success, concise page toast, focus/navigate to result; stay open with `ToastSlot` error on failure) and `D16` toast placement.
- **MUST**:
  - M1. `Revise move` opens in `EditorModal` (`fullScreen` below `sm`), requires non-blank `Revision notes` (max 2000 chars), disables submission while pending or while any version is `building`, and on success closes, shows page toast `Revision started`, selects the new `v(n+1)`, and focuses `Build activity`.
  - M2. `Add move use` opens in `EditorModal` (`fullScreen` below `sm`), requires non-blank `Cut ref` (max 120 chars) and valid `Variant` (`Select`), and on success closes, shows page toast `Move use created`, refreshes `Move uses`, and focuses the newly created row.
  - M3. Every Playbook modal guards dirty close with in-place `Discard changes` / `Keep editing` and restores focus to its trigger on close (`Escape` or `Close editor`).
  - M4. Failed modal submissions keep the modal open with all user input preserved and display a persistent specific error in `ToastSlot` (and on detail, re-read `playbook.getMove`).
  - M5. Below `sm` (`320px`, `375px`), every Playbook `EditorModal` renders full-screen with its own scrolling root layer under a sticky `EditorModalFooter`, keeping the page behind fixed and every field reachable above the footer.
  - M6. Page-level toasts dock bottom-right from `sm` up and along the bottom below `sm`, never obscuring the header, navbar, dialog controls, or focused page controls (`D16`).
- **MUST NOT**:
  - N1. Never render `Revise move` or `Add move use` inline on `/playbook/$moveId`.
  - N2. Never discard a dirty modal draft on `Escape` or backdrop click without in-place confirmation.
  - N3. Never allow `Revise move` to submit while any version of the move is `building` (`REQ-playbook-003` N3).
  - N4. Never place page toasts top-right on desktop (`D16`) or swallow a modal error silently.

#### Scenario REQ-playbook-ui-007.S1: Revise move modal submits, closes, selects new version, and focuses activity

Proves: M1, M6, N1, N3
Layers: ut, web-e2e, ui, visual

- **Given** move `"Number Lands"` has `v1` (`approved`) and no version is building
- **When** the owner opens `Revise move`, enters `"Add a compact variant"`, and clicks `Start revision`
- **Then** the modal closes, the bottom-right page toast reads `Revision started`, `Version` switches to `v2` (`proposed`, `building`), and `Build activity` receives focus
- **And** while `v2` is building, `Revise move` is disabled

#### Scenario REQ-playbook-ui-007.S2: Add move use modal creates a pinned use, closes, and focuses the new row

Proves: M2, M6, N1
Layers: ut, web-e2e, ui, visual

- **Given** move `"Number Lands"` `v1` (`approved`) has variants `["default", "compact"]`
- **When** the owner opens `Add move use`, enters `cutRef: "cut_09"`, selects `Variant: "compact"`, and clicks `Add move use`
- **Then** the modal closes, the page toast reads `Move use created`, and `"cut_09"` (`compact`) appears and is focused in `Move uses`

#### Scenario REQ-playbook-ui-007.S3: Dirty close and server refusal preserve drafts in Revise move and Add move use

Proves: M3, M4, N2, N4
Layers: ut, web-e2e, ui, visual

- **Given** `Revise move` (and in a second case `Add move use`) has unsaved input
- **When** the owner presses `Escape`, chooses `Keep editing`, then submits and the server refuses with `CONFLICT`
- **Then** the draft survives both dirty close cancel and server refusal, `ToastSlot` shows the persistent specific error, and `playbook.getMove` is re-read

#### Scenario REQ-playbook-ui-007.S4: Playbook modals render full-screen on mobile with sticky footer

Proves: M5
Layers: ut, web-e2e, ui, visual

- **Given** `Test scene need`, `Revise move`, and `Add move use` are opened in turn at `320px` and `375px`
- **When** the owner tabs through every field to the last input
- **Then** each modal is full-screen (`data-full-screen`), the last field is fully visible above the sticky footer, the page behind stays fixed, and zero horizontal overflow occurs

#### Scenario REQ-playbook-ui-007.S5: Page toasts dock bottom-right on desktop and bottom on mobile

Proves: M6, N4
Layers: web-e2e, ui, visual

- **Given** a Playbook action succeeds on `/playbook` and `/playbook/$moveId`
- **When** the page toast appears at `1440px` and `375px`
- **Then** at `1440px` it sits bottom-right clear of header/navbar/focused controls, and at `375px` it sits along the bottom

---

### REQ-playbook-ui-008: Studio desk tokens, Phosphor icons, row rhythm, and colour schemes

- **v3 sources**: `[RULE-taste]`, `[RULE-align]`, `[RULE-icons]`, `[RULE-token-forms]`, `[RULE-row-rhythm]`, `[RULE-color-scheme]`
- **Checklist**: `B4`, `E3`, `E4`, `F1`, `F2`, `F3`, `F5`, `F6`, `F8`, `H1`, `H2`, `H3`, `H7` — passes `docs/ui-checklist.md` on `/playbook` and `/playbook/$moveId`
- **Example map**:
  - **Rules**: M1–M5, N1–N4 below.
  - **Examples**:
    - All icons come from `@phosphor-icons/react` (`Icon`-suffixed, `regular` weight); zero raw HTML elements (`div/span/p/button/input/textarea/select/ul/ol/li/h1-6/a`) or inline `style={{}}` objects in feature components.
    - Repeated rows across Move library, Slots, Beats, Move checklist, and Move uses have equal height at rest (`±1px`), one centred line box, token-based sibling gaps, `--mantine-line-height-sm`, and single-line layout at `≥320px` (names ellipsize before controls wrap; optional trailing metadata hides below `sm`).
    - Where actor markers appear (e.g. `Build activity` or info drawer contrasting agent build vs owner approval), they use shared icon-only `ActorChip` (`RobotIcon` `Agent` / `UserIcon` `You`) with no text pills.
    - Light and dark schemes both pass axe contrast; `Toggle colour scheme` switches instantly and persists across reload; OS dark preference loads dark on first visit; `prefers-reduced-motion` removes motion.
  - **Questions**: None.
- **Description**: Every Playbook surface uses Studio desk Mantine components, theme tokens, Phosphor icons, token grammar, equal-height single-line row rhythm (`RULE-row-rhythm`), and first-class light/dark colour schemes.
- **MUST**:
  - M1. Every icon uses Phosphor (`@phosphor-icons/react`, `Icon`-suffixed, `regular` weight); all colours, typography, spacing, and radii come from `theme.ts` and Mantine CSS variables (zero raw hex/rgb colours, zero raw HTML elements, zero inline `style={{}}` objects).
  - M2. Token forms stay distinct: status = dot pill (`EntityStatusBadge`), metadata (`evidenceTypes`, `carries`, `family`) = `CategoryText`, keys/task names/slot names/beat names/variants = mono `Code`, actor (where shown) = icon-only `ActorChip` (`Agent` / `You`).
  - M3. Repeated rows in Move library, Slots, Beats, Move checklist, and Move uses maintain equal resting height (`±1px`), one centred line box, equal token spacing, and shared `sm` line-height across `320px`, `375px`, `768px`, and `1440px` in light and dark.
  - M4. At widths `≥320px`, row names truncate with ellipsis (`data-truncate="end"`) before actions or pills wrap, and optional trailing metadata hides below `sm`.
  - M5. Both `light` and `dark` colour schemes pass contrast checks across every reachable state; `Toggle colour scheme` persists across reload and OS dark preference is respected on first load.
- **MUST NOT**:
  - N1. Never render raw hex/rgb colours, non-Phosphor icons, or actor text pills.
  - N2. Never let a control grow a sibling row taller at rest or wrap a row's actions onto a second line at `≥320px`.
  - N3. Never render light-on-light or dark-on-dark surfaces in dark mode (including around the Remotion preview frame).
  - N4. Never use font sizes below the `12.5px` floor (`H1`).

#### Scenario REQ-playbook-ui-008.S1: Token forms and Phosphor icons hold across light and dark

Proves: M1, M2, N1, N4
Layers: ut, web-e2e, ui, visual

- **Given** `/playbook` and `/playbook/$moveId` showing statuses, metadata, keys, and activity
- **When** inspected in `light` and `dark`
- **Then** only Phosphor icons are rendered, statuses use dot pills, metadata uses `CategoryText`, keys/tasks use mono `Code`, actor icons (where shown) are icon-only with `Agent`/`You` accessible names, and no text is below `12.5px`

#### Scenario REQ-playbook-ui-008.S2: Row rhythm holds across all repeated Playbook lists and viewports

Proves: M3, M4, N2
Layers: ut, web-e2e, ui, visual

- **Given** lists with 0, 1, and many rows including 120-character names and long unbroken tokens (Move library, Slots, Beats, Move checklist, Move uses)
- **When** measured by `expectRowRhythm` at `320px`, `375px`, `768px`, and `1440px` in `light` and `dark` across rest, expanded, and pending states
- **Then** sibling resting heights differ by at most `1px`, controls centre on one line box, names truncate before actions wrap, and optional trailing text hides below `sm`

#### Scenario REQ-playbook-ui-008.S3: Light/dark scheme switching and OS dark preference hold on Playbook routes

Proves: M5, N3
Layers: web-e2e, ui, visual

- **Given** `/playbook` and `/playbook/$moveId` loaded with no saved preference under OS dark, then toggled via `Toggle colour scheme`
- **When** the owner toggles the scheme and reloads
- **Then** OS dark loads dark without flash, toggling switches immediately and survives reload, and `expectAxeClean` passes in both schemes

---

### REQ-playbook-ui-009: Click-only explanations, colour-only hover, and concise copy

- **v3 sources**: `[RULE-no-explainer]`, `[RULE-explain]`, `[RULE-hover-colour-only]`, `[RULE-concise-copy]`, `[D1]`, `[D2]`, `[D6]`, `[D7]`
- **Checklist**: `A7`, `C6`, `D4`, `D5`, `D6`, `E6`, `H4` — passes `docs/ui-checklist.md` on `/playbook` and `/playbook/$moveId`
- **Example map**:
  - **Rules**: M1–M4, N1–N4 below.
  - **Examples**:
    - `(i)` triggers (`About scene need`, `About move status`, `About move preview`, `About move specification`) open a `Popover` (one short sentence) or `Drawer` (longer explanation) on click, tap, or `Enter`; `Escape` closes and returns focus to the trigger. Casual hover opens nothing.
    - Zero inline explainer paragraphs on `/playbook` or `/playbook/$moveId` (all old muted helper paragraphs from v1 Playbook UI are removed).
    - Every success toast uses concise copy: `Move created`, `Move matched`, `Build started`, `Approval submitted`, `Version rejected`, `Revision started`, `Retry started`, `Move use created`.
    - Hover on clickables and status pills changes colour (foreground/background/border) only — zero transform, scale, translate, transition, or shadow change.
  - **Questions**: None.
- **Description**: Playbook pages follow `RULE-no-explainer`, `RULE-explain`, `RULE-concise-copy`, and `RULE-hover-colour-only`: explanations open only by activating `(i)` triggers, each concept is explained once, copy is concise sentence case with zero unrequested counts, and hover changes colour only.
- **MUST**:
  - M1. Every `(i)` `InfoTip` (`About scene need`, `About move status`, `About move preview`, `About move specification`) opens on click, tap, or `Enter` (short → `Popover`, long → `Drawer`), closes on `Escape`, and returns focus to its trigger; each concept is explained in one place only.
  - M2. All headings, labels, empty states, buttons, and toasts follow sentence case, verb-first button labels, zero explainer paragraphs in the flow, and zero unrequested counts.
  - M3. Every Playbook mutation settles to exact concise success copy (`Move created`, `Move matched`, `Build started`, `Approval submitted`, `Version rejected`, `Revision started`, `Retry started`, `Move use created`) or a persistent specific error naming what failed and the server reason.
  - M4. Hover on every clickable and status pill changes colour only (no `transform`, `transition`, `animation`, or `box-shadow` change).
- **MUST NOT**:
  - N1. Never open a tooltip, popover, or explanation layer on casual hover anywhere on Playbook routes.
  - N2. Never render inline helper/explainer paragraphs in the page flow or duplicate an explanation across two triggers.
  - N3. Never use generic `"Something went wrong"` errors or verbose success toasts (e.g. `"Created revised version and started build"`).
  - N4. Never animate geometry or shadow on hover.

#### Scenario REQ-playbook-ui-009.S1: Explanations open only on activation and return focus on Escape

Proves: M1, N1, N2
Layers: ut, web-e2e, ui, visual

- **Given** `/playbook` and `/playbook/$moveId` with `(i)` triggers
- **When** the owner hovers over each trigger, then clicks or presses `Enter`, then presses `Escape`
- **Then** hovering opens nothing, activation opens the `Popover` or `Drawer` inside the viewport, and `Escape` closes it and returns focus to the trigger

#### Scenario REQ-playbook-ui-009.S2: Copy and toasts are concise sentence case with zero explainer paragraphs

Proves: M2, M3, N2, N3
Layers: ut, web-e2e, ui

- **Given** every Playbook route and mutation
- **When** the owner views empty/populated/error states and completes each mutation
- **Then** zero explainer paragraphs or unrequested counts appear, every button starts with a verb in sentence case, and every success toast uses exact concise copy

#### Scenario REQ-playbook-ui-009.S3: Hover changes colour only across all Playbook clickables and status pills

Proves: M4, N4
Layers: web-e2e, ui

- **Given** move cards, status pills, version switcher, action buttons, row toggles, and `(i)` triggers
- **When** `expectHoverColourOnly` runs in `light` and `dark`
- **Then** only foreground, background, or border colour changes on hover with zero motion or shadow growth

---

### REQ-playbook-ui-010: Responsive accessibility, loading/error focus, and absence of non-applicable pipeline/reorder controls

- **v3 sources**: `[RULE-responsive]`, `[RULE-fade-clamp]`, `[RULE-row-actions]`, `[RULE-reorder]`, `[RULE-pipeline-steps]`, `[RULE-passive-submit]`, `[D11]`, `[D12]`, `[D17]`, `[D18]`
- **Checklist**: `A6`, `B2`, `B4`, `B5`, `B7`, `C2`, `D2`, `D3`, `E1`, `E2`, `E3`, `E5`, `F4`, `G3` — passes `docs/ui-checklist.md` on `/playbook` and `/playbook/$moveId`
- **Example map**:
  - **Rules**: M1–M5, N1–N4 below.
  - **Examples**:
    - At `320px`, `375px`, and `200%` zoom: zero horizontal overflow, mobile `AppShell.Navbar` collapses behind `Burger` and closes on navigation, touch targets `≥44×44px` without overlap, `:focus-visible` ring visible and never obscured by the sticky header.
    - Loading (`Skeleton`), `NOT_FOUND` (`Move not found` + link to `/playbook`), and load error (`Alert color="red"` + server reason) are distinct and keyboard accessible.
    - Stage 3 Playbook has no row-level mutation menus, no reorderable lists, and no editable production pipeline steps (the build `Timeline` reports agent tasks, not configurable review gates). Therefore NO row action `Menu`, NO reorder grip / `Move up` / `Move down`, NO D17/D18 `Pause for review` `Switch`, and NO passive-submit debounced writes appear on Playbook pages. (Conditional rule: if a future stage adds editable order or pipeline gates to Playbook, it must use grip drag + `Space`/arrows only, one bottom-row `Pause for review` `Switch` per step, and 250 ms passive-submit CAS batching.)
    - Zero inner scrollbars anywhere on `/playbook` or `/playbook/$moveId` (`expectNoInnerScrollbars`): only the document scrolling element and an open modal's full-viewport root layer may scroll.
  - **Questions**: None.
- **Description**: Enforces responsive accessibility, loading/missing/error focus handling, no-inner-scrollbar discipline, and explicit verification that Playbook renders no non-applicable row menus, reorder controls, pipeline review switches, or passive-submit writes.
- **MUST**:
  - M1. At `320px`, `375px`, and `200%` zoom, both Playbook routes have zero horizontal overflow, `≥44×44px` touch targets, `Burger`-collapsed mobile nav that closes on route selection, and unobscured `:focus-visible` rings.
  - M2. Detail loading (`Skeleton`), `NOT_FOUND` (`Move not found` with link to `/playbook`), and load error (`Alert color="red"` with server reason) are distinct, preserve layout shape, and keep keyboard focus intact.
  - M3. Only the document scrolling element and an open modal's full-viewport root layer may scroll; no card, list, table, or modal body introduces an inner scrollbar.
  - M4. Stage 3 Playbook renders no row action `Menu`, no reorder grip or `Move up` / `Move down`, no D17/D18 `Pause for review` `Switch`, and no passive-submit debounced writes (observing live progress or switching preview controls sends zero API writes). If a later stage adds row actions (1–2 inline icons, 3+ `Menu`), editable order (grip drag + `Space`/arrows only), or editable pipeline steps (one D17/D18 bottom-row `Switch` + `RULE-passive-submit` 250 ms CAS batching), it adds its corresponding scenarios.
  - M5. Every route sets its `All-in-One Studio` `<title>` and stays free of console errors and 404s across a 10 s idle window.
- **MUST NOT**:
  - N1. Never render an inner scrollbar inside any card, list, or modal body.
  - N2. Never obscure a focused control behind the sticky AppShell header (`WCAG 2.4.11`).
  - N3. Never render `Move up` / `Move down` buttons, a row overflow `Menu`, a pipeline review `Switch`, or send an unsolicited write when observing build progress or toggling preview controls.
  - N4. Never use `<div onClick>` or non-semantic clickables (`E5`).

#### Scenario REQ-playbook-ui-010.S1: Responsive layout, touch targets, mobile nav, and focus clearance hold at 320px, 375px, and 200% zoom

Proves: M1, M5, N2, N4
Layers: ut, web-e2e, ui, visual

- **Given** stress Playbook library and detail data at `320px`, `375px`, and `200%` zoom
- **When** the owner opens mobile nav via `Burger`, navigates to a move, and tabs through all controls
- **Then** zero horizontal overflow occurs, mobile nav closes on route selection, touch targets reach `44×44px`, `:focus-visible` rings clear the sticky header, `<title>` is set, and zero console/404 errors occur

#### Scenario REQ-playbook-ui-010.S2: Loading, missing move, and load error states are distinct and keyboard navigable

Proves: M2
Layers: ut, web-e2e, ui, visual

- **Given** `/playbook/$moveId` is loading, then returns `NOT_FOUND`, then returns `"Service unavailable"`
- **When** the owner navigates by keyboard in each state
- **Then** loading shows `TID.playbookDetailLoading`, missing shows `Move not found` with a link to `/playbook`, error shows a specific `Alert` naming `"Service unavailable"`, and focus remains visible

#### Scenario REQ-playbook-ui-010.S3: Playbook renders no row menus, reorder controls, review switches, or passive writes

Proves: M4, N3
Layers: ut, web-e2e

- **Given** a populated Playbook library and a move detail page with building live steps, slots, beats, checklist checks, and move uses
- **When** the owner views both pages and switches preview `Variant` and `Preview source`
- **Then** no row has an actions `Menu`, reorder grip, or `Move up` / `Move down`, no `Pause for review` `Switch` appears on build steps, and switching preview controls or observing live steps sends zero API write calls

#### Scenario REQ-playbook-ui-010.S4: No inner scrollbars appear on Playbook pages or open modals

Proves: M3, N1
Layers: web-e2e, ui

- **Given** stress Playbook library, stress move detail (many slots, beats, checks, uses), and each open `EditorModal`
- **When** `expectNoInnerScrollbars` and `expectModalFooterVisible` run at `375px` and `1440px`
- **Then** zero inner scrollbars exist in cards, lists, or modal bodies, and desktop modal footers stay visible

---

## Core API & Contract Gaps (Not Implemented Here)

The Stage 3 Playbook UI works on the existing `playbook.*` contract without blocking changes, with **one cross-app consistency gap** (mirroring Phase 2's `P2-R9` for Series runs) and **one documented non-gap**:

1. **Gap — `jobs.approve` / `jobs.cancel` and `JobDetailPage` guard for `playbook-move` runs (mirrors Phase 2 `P2-R9`):**
   - **What the UI needs:** A Playbook move-build run paused at `awaiting_approval` is decided exclusively on `/playbook/$moveId` via `playbook.approveVersion` / `playbook.rejectVersion` (so version status, `buildStatus`, and `activeRunId` stay atomic with the run). Today, `jobs.approve` / `jobs.cancel` guard Series runs (`P2-R9`), but do not yet refuse `playbook-move` runs, and `JobDetailPage` does not yet hide generic Approve/Reject/Cancel controls or render an `Open move` link to `/playbook/$moveId`.
   - **Exact API / contract change (to implement in P3 API/worker track, not this spec branch):**
     - `apps/api`: `jobs.approve` and `jobs.cancel` reject any run whose `kind === 'playbook-move'` (regardless of state) with `CONFLICT` and a message directing the caller to the Playbook move detail page before publishing any control or queueing a job; include `moveId` / `moveVersionId` (or derive from the run record) on `JobDetail` so `JobDetailPage` can render `Open move` → `/playbook/$moveId` when the move still exists and hide Approve/Reject/Cancel controls.
     - `packages/contract`: add optional `moveId: z.string().min(1).nullable().optional()` (or typed `target` union) to `JobDetailSchema` if not already present, and regenerate `openapi.json`.
   - **Tracked in:** `ui-open-questions.md` Q6.

2. **Documented non-gaps (intentionally absent in Stage 3):**
   - No `playbook.updateMove`, `playbook.deleteMove`, slot/beat reorder mutation, or configurable pipeline review-gate mutation exists in `packages/contract`. Per `[DES-move-approval]`, approved versions are immutable and changes go through `playbook.reviseMove`. Therefore Stage 3 has no multi-section `Edit move` editor, no `Delete move` header action, no drag-reorder controls, and no `RULE-passive-submit` debounced writes.
