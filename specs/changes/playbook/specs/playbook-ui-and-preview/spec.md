# Capability: Playbook UI & Remotion Preview

## Requirements

### REQ-playbook-013: Playbook browse page and top-level navigation

- **v3 sources**: `[DES-playbook-page]`, `[DES-playbook-shared]`, `[REQ-clean-layers]`, `[REQ-action-feedback]`
- **Description**: Primary navigation in `apps/web/src/routes/__root.tsx` includes an account-wide **Playbook** link to `/playbook` (visible without selecting a channel). `/playbook` renders `PlaybookListPage`: a responsive grid of move cards showing each move's `name`, `key`, version badge (`v<n>`), state badge (`Approved`, `Waiting for approval`, `Building`, `Failed`, `Proposed`), `intent`, `evidenceTypes` badges, `carries` & `family`, slot/beat counts, and link to `/playbook/$moveId` (or empty state `"No moves yet"`). It also includes a "Test Scene Need (Pull or Create)" form calling `playbook.resolveSceneNeed` with `useActionToast` feedback, displaying either the pulled move link or a link to the newly created move.

#### Scenario: Browse shared playbook cards and resolve a scene need from /playbook

- **Given** the playbook contains approved move `"Number Lands"` (`v1`)
- **When** the user navigates to `/playbook`
- **Then** the page renders the `"Number Lands"` card with `v1`, `Approved` badge, `magnitude` evidence badge, and link to `/playbook/$moveId`
- **When** the user submits a scene need in the "Test Scene Need" form
- **Then** `playbook.resolveSceneNeed` is called, an immediate action toast is shown, and the pulled match (or newly created move) is displayed

#### Scenario: Empty playbook shows empty state

- **Given** the playbook has no active moves
- **When** the user visits `/playbook`
- **Then** `"No moves yet"` is displayed

---

### REQ-playbook-014: Move detail page with versions, scoped checklist, live SSE, Approve/Reject/Revise, Retry, and Move Uses

- **v3 sources**: `[DES-playbook-page]`, `[DES-move-approval]`, `[RULE-checklist-gate]`, `[RULE-steps-shown]`, `[DEF-move-use]`
- **Description**: `/playbook/$moveId` renders `PlaybookDetailPage` displaying: (1) move header with breadcrumb to `/playbook`, version selector (`v1`, `v2`, ... with status badges), and active status; (2) live SSE progress banner while `buildStatus === "building"` (subscribing to `playbook.moveEvents` and invalidating `playbook.getMove` on `awaiting_approval`, `completed`, `failed`, or `cancelled`) and failure banner naming the exact `failedTask` + `failedError` with a targeted **Retry** button on transient failure (hidden on checklist-exhausted failure); (3) **Approve** and **Reject** controls when `status === "proposed"`, `buildStatus === "ready"`, and `reviewRun.passed === true`, plus a **Revise** form (`notes` → `playbook.reviseMove`); (4) slots, variants, and token-timed beats specification; (5) scoped **Move Checklist** card showing only the selected version's `reviewRun`; and (6) **Move Uses** panel listing `MoveUse` records for the selected version (or `"No cut uses it yet"`) with a form to create a `MoveUse`. All mutations use `useActionToast`.

#### Scenario: Owner reviews checklist, approves a ready version, and sees live SSE / Retry on failure

- **Given** move `"Number Lands"` has `v1` with `status: "proposed"`, `buildStatus: "ready"`, and `reviewRun.passed: true`
- **When** the user opens `/playbook/$moveId` and clicks **Approve**
- **Then** `playbook.approveVersion` is invoked with `useActionToast` feedback
- **When** a version is in `buildStatus: "failed"` with transient `failedTask: "playbook.move.review"` (not checklist-exhausted)
- **Then** the failure banner displays `"playbook.move.review"` and a clickable **Retry** button that calls `playbook.retryMoveBuild`
- **When** a version failed due to checklist exhaustion (`reviewRun.passed === false` across all rounds)
- **Then** the Retry button is hidden and the user is guided to **Revise** with notes

---

### REQ-playbook-015: Remotion `@remotion/player` preview rendered from move-version data

- **v3 sources**: `[REQ-video-frameworks]`, `[DES-remotion-player]`, `[DES-scene-compose]`, `[DES-timing-tokens]`
- **Description**: `PlaybookDetailPage` embeds `MovePreviewPlayer` using `@remotion/player` (`<Player>`) to render the fixed, data-driven `MovePreviewComposition` (`remotion`) directly from the selected `MoveVersion` data (its `slots`, `variants`, `beats`, and `sample` fills/anchors, or any selected `MoveUse`'s `variant` and `fills`). Beat start frames and total composition duration are computed deterministically at 30 fps from `PLAYBOOK_DEFAULTS.timing` (`fast: 0.3s`, `moderate: 0.6s`, `slow: 1.2s`) and each beat's `holdSec`. Each beat renders an element with `data-beat="<name>"`. Users can switch among the version's `variants` (and among recorded `MoveUse`s) in the preview controls. No agent-written TSX is ever evaluated in the browser.

#### Scenario: Preview renders move version data in Remotion Player with variant switching

- **Given** move version `v1` has variants `["default", "compact"]`, slot `"value"` filled with `"$4.2B"` in `sample`, and beat `"land"` (`timing: "moderate"`, `holdSec: 1.5`)
- **When** `PlaybookDetailPage` renders `MovePreviewPlayer` for `v1`
- **Then** an `@remotion/player` `<Player>` renders `MovePreviewComposition` at 30 fps with total `durationInFrames` computed from the version's beat timing tokens and hold durations
- **And** switching the preview variant selector to `"compact"` updates the composition input props to `variant: "compact"`
- **And** selecting a recorded `MoveUse` updates the preview input props to that `MoveUse`'s `variant` and `fills`
