# Capability: Assistant Modes (Propose, YOLO, Apply, Discard, Undo)

Terms in _italics_ are defined in `design.md → Definitions`.

## Requirements

### REQ-ai-support-005: Propose mode holds all actions in one proposal with virtual reads and single approval

- **v3 sources**: `[REQ-assistant-modes]`, `[DES-modes]`, `[DES-propose]`, `[REQ-proposed-approved]`
- **Description**: In `propose` mode, the assistant performs the full request without asking for mid-turn confirmation. Every catalogue mutation is validated against the current domain record overlaid with earlier held actions in the same proposal, captures `baseSnapshot`, allocates deterministic IDs for newly proposed items, computes field-by-field `diff` (`before → after`) for quick-writes, and saves a `held` row under the turn's single `open` proposal. Nothing takes effect in the domain tables until the owner clicks Apply; Discard marks the proposal and all held actions `discarded` with zero domain writes.
- **MUST**:
  - M1. In `propose` mode, every catalogue mutation saves a `held` `assistant_proposal_actions` row under the turn's single `open` proposal with `baseSnapshot` and field-by-field `diff` (`before → after` for quick-writes, empty for workflows), leaving domain tables untouched.
  - M2. Later tool reads and validations within the same `propose` turn see the virtual state overlaid by earlier `held` quick-writes (including newly proposed item IDs).
  - M3. `discardProposal` locks the `open` proposal and marks it and all its `held` actions `discarded` with zero domain writes; discarding an already-`discarded` proposal returns `CONFLICT`.
- **MUST NOT**:
  - N1. No domain entity is created, updated, or deleted, and no downstream workflow job is enqueued while a proposal is `open` or after it is `discarded`.
  - N2. A `propose` turn never asks for per-tool mid-turn approval or opens more than one proposal per turn.

#### Scenario REQ-ai-support-005.S1: Propose turn holds multiple actions in one open proposal with zero domain writes

Proves: M1, N1, N2
Layers: ut, api-e2e, web-e2e

- **Given** channel `ch_1` with `description: "Old desc"` and no series
- **When** a `propose` turn calls `channel.update` (`description: "New desc"`) and `series.create` (`title: "Liquidity"`)
- **Then** one `open` proposal is saved with 2 `held` actions in order, the first carrying `diff: [{ field: 'description', before: 'Old desc', after: 'New desc' }]` and `baseSnapshot`
- **And** `ch_1.description` remains `"Old desc"`, zero series exist in Postgres, and zero workflow jobs were enqueued

#### Scenario REQ-ai-support-005.S2: Later reads in the same Propose turn see overlaid virtual state

Proves: M2, N1
Layers: ut

- **Given** a `propose` turn that held `channel.create` (allocated `ch_new_1`) followed by `channel.setFieldValues` on `ch_new_1`
- **When** the second tool validates and reads `ch_new_1` within the same turn
- **Then** the virtual overlay returns `ch_new_1` so the second action validates and is held cleanly, while Postgres still has zero `ch_new_1` row

#### Scenario REQ-ai-support-005.S3: Discard marks an open proposal discarded with zero domain writes

Proves: M3, N1
Layers: ut, api-e2e, web-e2e

- **Given** an `open` proposal `prop_1` with 2 `held` actions
- **When** the owner calls `discardProposal({ proposalId: 'prop_1' })`
- **Then** `prop_1.status` becomes `'discarded'`, all child actions become `'discarded'`, zero domain services were invoked
- **And** a second `discardProposal({ proposalId: 'prop_1' })` returns `CONFLICT`

---

### REQ-ai-support-006: Apply executes held actions in order through application services; owner edits always win

- **v3 sources**: `[REQ-assistant-modes]`, `[DES-propose]`, `[REQ-no-lost-work]`, `[REQ-proposed-approved]`
- **Description**: `applyProposal` locks the `open` proposal (`SELECT … FOR UPDATE`) and executes each `held` action in `order` through its domain application service. Before each action, it verifies the target item has not changed since `baseSnapshot`. If an owner edit, approval, rework, cancel, or deletion committed meanwhile — or the service refuses the action — that action is marked `refused` (`"Changed since proposed"` or the service refusal reason), all subsequent actions are marked `skipped`, and the proposal ends `stale` (if 0 actions applied) or `partially_applied` (if ≥1 earlier action applied). When all succeed, the proposal becomes `applied`.
- **MUST**:
  - M1. `applyProposal` executes all `held` actions in `order` through `ActionCatalogueService` → domain application services; quick-writes become `applied` (with `beforeSnapshot` and `afterSnapshot`), workflows become `running` (with `runId`), and the proposal becomes `applied`.
  - M2. If the target item changed since `baseSnapshot` (owner UI edit, status transition, or delete) before Apply runs, the action is marked `refused` with `"Changed since proposed"`, zero overwrite occurs, remaining actions become `skipped`, and the proposal becomes `stale`.
  - M3. If action `k > 1` is refused while actions `1..k-1` succeeded, actions `1..k-1` stay `applied`/`running`, action `k` becomes `refused`, actions `k+1..n` become `skipped` (`"Stopped after refused action"`), and the proposal becomes `partially_applied`.
  - M4. Calling `applyProposal` on a non-`open` proposal (`applied`, `partially_applied`, `stale`, `discarded`) returns `CONFLICT`.
- **MUST NOT**:
  - N1. Apply never overwrites an item that the owner modified, approved, reworked, cancelled, or deleted after the proposal was created.
  - N2. Apply never executes actions after a refused action, and never applies the same proposal twice.

#### Scenario REQ-ai-support-006.S1: Apply executes all held actions in order and transitions proposal to applied

Proves: M1
Layers: ut, api-e2e, web-e2e

- **Given** an `open` proposal `prop_1` holding `channel.update` (quick-write) and `series.startPlan` (workflow) whose targets are unchanged since `baseSnapshot`
- **When** the owner calls `applyProposal({ proposalId: 'prop_1' })`
- **Then** both actions execute through `ChannelsService` and `SeriesService` in order, action 1 becomes `applied` (with `beforeSnapshot` and `afterSnapshot`), action 2 becomes `running` (with `runId`), and `prop_1.status === 'applied'`

#### Scenario REQ-ai-support-006.S2: Owner UI edit before Apply makes proposal stale without overwriting owner changes

Proves: M2, N1, N2
Layers: ut, api-e2e, web-e2e

- **Given** an `open` proposal `prop_1` proposing `channel.update` on `ch_1` (captured at `updatedAt: T1`)
- **When** the owner edits `ch_1` directly in the UI (`description: "Owner edit"`, `updatedAt: T2`) and then clicks `applyProposal({ proposalId: 'prop_1' })`
- **Then** action 1 is marked `refused` with `"Changed since proposed"`, `prop_1.status` becomes `'stale'`, and `ch_1.description` remains `"Owner edit"`

#### Scenario REQ-ai-support-006.S3: Mid-list refusal stops remaining actions as skipped and marks proposal partially_applied

Proves: M3, N2
Layers: ut, api-e2e

- **Given** an `open` proposal `prop_1` with 3 held actions where action 2's target changed since proposed
- **When** the owner calls `applyProposal({ proposalId: 'prop_1' })`
- **Then** action 1 is `applied`, action 2 is `refused` (`"Changed since proposed"`), action 3 is `skipped` (`"Stopped after refused action"`), and `prop_1.status === 'partially_applied'`

#### Scenario REQ-ai-support-006.S4: Applying a non-open proposal returns CONFLICT without re-executing actions

Proves: M4, N2
Layers: ut, api-e2e

- **Given** proposals in `applied`, `partially_applied`, `stale`, and `discarded` states
- **When** `applyProposal` is called on each
- **Then** every call returns `CONFLICT` and zero domain services are invoked

---

### REQ-ai-support-007: YOLO mode executes immediately through application services and supports Undo for quick-writes

- **v3 sources**: `[REQ-assistant-modes]`, `[DES-modes]`, `[DES-undo]`, `[DES-proposal-card]`
- **Description**: In `yolo` mode, each catalogue action executes immediately through its domain application service during the turn, recording an `applied` proposal card with each action's outcome (`applied`, `running`, or `refused`). `undoAction` on an `applied` quick-write verifies the target item still matches `afterSnapshot`, restores `beforeSnapshot` through the application service, and marks the action `undone`. If the owner edited the item since, Undo refuses with `CONFLICT` (`"Changed since"`). Workflow actions and non-`applied` actions cannot be undone.
- **MUST**:
  - M1. In `yolo` mode, each tool call runs immediately through `ActionCatalogueService` → domain application service and records an `applied` proposal card containing each action's outcome (`applied` with `beforeSnapshot`/`afterSnapshot`, `running` with `runId`, or `refused` with reason).
  - M2. `undoAction` on an `applied` quick-write whose target still matches `afterSnapshot` restores `beforeSnapshot` through the application service and marks the action `undone`.
  - M3. `undoAction` refuses with `CONFLICT` (`"Changed since"`) if the target item changed after the action applied, and refuses with `CONFLICT` for `workflow` actions, `held`/`undone`/`refused`/`skipped`/`discarded` actions.
- **MUST NOT**:
  - N1. Undo never overwrites an owner edit made after the assistant action applied.
  - N2. Undo never rolls back a workflow action or succeeds twice on the same action.

#### Scenario REQ-ai-support-007.S1: YOLO turn executes immediately through services and records an applied card

Proves: M1
Layers: ut, api-e2e, web-e2e

- **Given** channel `ch_1` with `description: "Before"`
- **When** a `yolo` turn executes `channel.update` (`description: "After"`)
- **Then** `ch_1.description` immediately becomes `"After"` via `ChannelsService.update`, and the turn's proposal card starts in `status: 'applied'` with action 1 `applied` (`beforeSnapshot`, `afterSnapshot`)

#### Scenario REQ-ai-support-007.S2: Undo restores beforeSnapshot on an unchanged quick-write and marks it undone

Proves: M2
Layers: ut, api-e2e, web-e2e

- **Given** an `applied` quick-write action `act_1` that changed `ch_1.description` from `"Before"` to `"After"` and `ch_1` has not changed since
- **When** the owner calls `undoAction({ actionId: 'act_1' })`
- **Then** `ch_1.description` is restored to `"Before"` via `ChannelsService.update` and `act_1.status` becomes `'undone'`

#### Scenario REQ-ai-support-007.S3: Undo refuses Changed since, workflow actions, and non-applied actions

Proves: M3, N1, N2
Layers: ut, api-e2e

- **Given** (a) an `applied` quick-write `act_changed` whose target `ch_1` was subsequently edited by the owner, (b) a `running` workflow action `act_wf`, and (c) an already-`undone` action `act_undone` (plus `held`/`refused`/`skipped`/`discarded` actions)
- **When** `undoAction` is called on each
- **Then** `act_changed` returns `CONFLICT` matching `/Changed since/i` leaving the owner's edit intact, and all other calls return `CONFLICT` with zero domain writes

---

### REQ-ai-support-008: Proposal card UI renders open, applied, partially applied, stale, and discarded states truthfully

- **v3 sources**: `[DES-proposal-card]`, `[REQ-easy-ui]`, `[REQ-action-feedback]`
- **Description**: One `ProposalCard` component renders both Propose and YOLO cards. An `open` card shows `"{n} changes"`, one row per action (label, item title, collapsible `before → after` diff or `"Starts {step} on {item}"`), and footer `Apply ({n})` (the sole primary button in the panel while open) + `Discard` (ghost). Applied / partially applied / stale cards show per-row server outcomes (`Applied` + `Undo` for quick-writes, `Running` link for workflows, `Undone`, `Skipped`, or refusal reason). Discarded cards show `"Discarded"`. Apply, Discard, and Undo trigger action toasts.
- **MUST**:
  - M1. Open `ProposalCard` renders `"{n} changes"`, each action's label, item title, collapsible `before → after` diff (or workflow description), primary `Apply ({n})` (only primary button in the panel while open), and ghost `Discard`, with action toasts on Apply/Discard.
  - M2. Applied / partially applied / stale cards show each row's exact outcome (`Applied` + `Undo` on undoable quick-writes only, `Running` link on workflows, `Undone`, `Skipped`, or refusal reason); Discarded renders `"Discarded"`; Undo triggers action toasts.
- **MUST NOT**:
  - N1. `ProposalCard` never shows an `Undo` button on a workflow, `held`, `undone`, `refused`, `skipped`, or `discarded` action, and never renders optimistic applied state on error.

#### Scenario REQ-ai-support-008.S1: Open proposal card renders diffs, sole primary Apply button, Discard button, and toasts

Proves: M1, N1
Layers: ut, web-e2e, ui, visual

- **Given** an `open` proposal with 2 held actions (1 quick-write with `before → after` diff, 1 workflow)
- **When** `ProposalCard` renders in `AssistantPanel` and the owner clicks `Apply (2)`
- **Then** `"2 changes"`, collapsible diff rows, sole primary `Apply (2)`, and ghost `Discard` are shown (with zero `Undo` buttons), and clicking `Apply (2)` fires `Applying` → `Applied` toasts

#### Scenario REQ-ai-support-008.S2: Applied, partially applied, stale, and discarded cards render exact server outcomes

Proves: M2, N1
Layers: ut, web-e2e, ui, visual

- **Given** proposals in `applied` (1 quick-write + 1 workflow), `partially_applied` (1 applied + 1 refused + 1 skipped), `stale` (1 refused `"Changed since proposed"`), and `discarded` states
- **When** `ProposalCard` renders each
- **Then** `Undo` appears ONLY on the `applied` quick-write rows (clicking it fires `Undoing` → `Undone` toast and updates to `Undone`), workflow rows show `Running`, refused rows show their reason, skipped rows show `Skipped`, and discarded shows `"Discarded"`
