# Capability: Output Plan & Review Map

## Requirements

### REQ-channel-004: Five fixed episode steps and built-in output kinds

- **v3 sources**: `[REQ-steps]`, `[DEF-step]`, `[DEF-output-kind]`
- **Description**: Every channel output plan is organized into the five fixed episode steps in order: `topic` (1), `investigation` (2), `script` (3), `material` (4), and `assembly` (5). Production defines the built-in output kinds, each with its allowed step (`StepId` or `'any'`), parts model, prerequisite kinds (`needs`), and optional maximum cardinality (`max`).

#### Scenario: List presets and output kinds metadata

- **Given** the API is running
- **When** a client calls `channels.listPresets`
- **Then** the response includes the `finance` and `custom` niches and the ordered five steps (`topic`, `investigation`, `script`, `material`, `assembly`) with the built-in output kinds (`series-plan`, `fact-sheet`, `clippings`, `script`, `voice-over`, `shot-list`, `moves`, `cut-renders`, `video`, `package`, `thumbnail`, `shorts`, `document`, `fields`) and their prerequisite kinds and step constraints

#### Scenario: Reject an output type placed in an incompatible step

- **Given** an existing channel `ch_1`
- **When** the owner calls `channels.updateOutputPlan` placing a `video` output type in step `topic`
- **Then** the request is rejected with a validation error stating that kind `video` belongs to step `assembly`

---

### REQ-channel-005: Finance niche preset contents

- **v3 sources**: `[REQ-niche-presets]`, `[DEF-preset]`, `[DES-niche-start]`, `[DES-core-lists]`
- **Description**: The `finance` niche preset seeds a complete, valid 14-output-type plan covering all five steps, including default briefs, checklists (including Voice-over and Video core checklists), and default approvers:
  - Step 1 (`topic`): `Series plan` (`series-plan`, `owner`)
  - Step 2 (`investigation`): `Research` (`fact-sheet`, `owner`), `Clippings` (`clippings`, `agent`)
  - Step 3 (`script`): `Script` (`script`, `owner`), `Disclaimer` (`document`, `agent`), `Voice-over` (`voice-over`, `agent`), `Shot list` (`shot-list`, `agent`)
  - Step 4 (`material`): `Moves` (`moves`, `owner`), `Cut renders` (`cut-renders`, `agent`)
  - Step 5 (`assembly`): `Video` (`video`, `owner`), `Package` (`package`, `agent`), `Thumbnail A` (`thumbnail`, `agent`), `Thumbnail B` (`thumbnail`, `agent`), `Shorts` (`shorts`, `agent`)

#### Scenario: Finance preset produces valid plan with expected defaults

- **Given** the owner creates a channel with `niche: "finance"`
- **When** `channels.get` is called on the new channel
- **Then** `outputPlan.types` contains all 14 preset output types in step order with their specified kinds and approvers
- **And** the `Voice-over` and `Video` output types carry non-empty default checklists from the core checklists specification
- **And** `planValidation.valid` is `true`

---

### REQ-channel-006: Manage output types and per-output approvers

- **v3 sources**: `[DES-output-plan]`, `[DEF-output-plan]`, `[DEF-output-type]`, `[DEF-approver]`, `[REQ-output-approver]`
- **Description**: The owner can replace/update a channel's output plan: adding, editing, reordering, or removing output types (including `document` outputs at any step), toggling each output type's `approver` (`agent` | `owner`), editing its `brief`, `checklist`, `partChecklist`, and `settings`, and choosing `salvage` (`ai` | `manual`).

#### Scenario: Add a custom document output and change an approver

- **Given** a finance channel `ch_1`
- **When** the owner calls `channels.updateOutputPlan` adding a `document` output named `"Sponsor Read"` at step `script` with `approver: "owner"`, changing `Script` to `approver: "agent"`, and setting `salvage: "manual"`
- **Then** `channels.get` returns the updated `outputPlan` with `"Sponsor Read"` in step `script`, `Script` approved by `"agent"`, and `salvage: "manual"`

#### Scenario: Remove an output type from the plan

- **Given** a finance channel `ch_1`
- **When** the owner calls `channels.updateOutputPlan` omitting the `Shorts` output type
- **Then** `Shorts` is no longer present in `outputPlan.types` and `planValidation.valid` remains `true`

---

### REQ-channel-007: Output plan validation and production readiness gate

- **v3 sources**: `[REQ-output-driven]`, `[DES-plan-valid]`, `[DES-plan-valid-fields]`, `[DES-fields-one-per-level]`
- **Description**: A channel produces nothing until its output plan is valid. Validation checks:
  1. Plan is non-empty (`refusal: "No outputs"`).
  2. Plan contains a `series-plan` (`refusal: "No Series plan"`).
  3. Every output type's prerequisite kinds (`needs`) appear in an earlier step or earlier in the same step (`"{type name} needs {kind label}"`).
  4. No kind exceeds its `max` limit (e.g., at most 2 `thumbnail` outputs).
  5. At most one `fields` output type exists per level (`series` = step 1, `episode` = steps 2–5; `"{Level} fields planned twice"`).
  6. If a channel has an active `filledBy: "ai"` custom field definition for `series` or `episode`, a `fields` output type must be planned for that level (`"{Level} fields need Fields"`).

#### Scenario: Empty plan reports "No outputs"

- **Given** a custom channel `ch_custom` with no output types
- **When** `channels.get` is called
- **Then** `planValidation.valid` is `false` and `planValidation.refusal` is `"No outputs"`

#### Scenario: Missing prerequisite kind reports exact dependency problem

- **Given** a channel whose plan has `Series plan` (step 1) and `Script` (step 3) but no `fact-sheet` in step 2
- **When** `channels.updateOutputPlan` saves this plan
- **Then** `planValidation.valid` is `false`
- **And** `planValidation.problems` includes a problem with message `"Script needs Fact sheet"`
- **And** `planValidation.refusal` is `"Script needs Fact sheet"`

#### Scenario: Exceeding thumbnail limit reports cardinality problem

- **Given** a channel whose plan includes 3 `thumbnail` output types in step 5
- **When** `channels.updateOutputPlan` saves this plan
- **Then** `planValidation.valid` is `false`
- **And** `planValidation.problems` reports that `Thumbnail` allows at most 2 outputs

#### Scenario: AI-filled episode custom field without a Fields output reports problem

- **Given** a finance channel `ch_1` with an active `episode` custom field defined with `filledBy: "ai"` and no `fields` output type in steps 2–5
- **When** `channels.get` is called
- **Then** `planValidation.valid` is `false`
- **And** `planValidation.problems` includes `"Episode fields need Fields"`

---

### REQ-channel-008: Per-step review map and full-vibe mode

- **v3 sources**: `[REQ-review-map]`, `[REQ-output-approver]`, `[DEF-output-gate]`
- **Description**: Each channel exposes a per-step **Review Map** across all five steps derived from output-type approvers: a step's mode is `owner` if any output type in that step has `approver: "owner"`, and `auto` if every output type in that step has `approver: "agent"` (or the step has no outputs). The owner can toggle any step's review mode via `channels.setStepReview`, which bulk-sets `approver` on all output types in that step (`owner` → `"owner"`, `auto` → `"agent"`). When all five steps are `auto`, `reviewMap.fullVibe` is `true`.

#### Scenario: Toggle a step to auto review

- **Given** a finance channel `ch_1` where step `script` has `Script` (`approver: "owner"`) and `Voice-over` (`approver: "agent"`)
- **When** the owner calls `channels.setStepReview({ channelId: "ch_1", step: "script", mode: "auto" })`
- **Then** every output type in step `script` has `approver: "agent"`
- **And** `reviewMap.steps` reports step `script` with `mode: "auto"` and `ownerApprovedCount: 0`

#### Scenario: All steps set to auto activates full-vibe mode

- **Given** a finance channel `ch_1`
- **When** the owner sets all five steps (`topic`, `investigation`, `script`, `material`, `assembly`) to `mode: "auto"`
- **Then** every output type in `outputPlan.types` has `approver: "agent"`
- **And** `reviewMap.fullVibe` is `true`
- **And** `channels.list` reports `ownerGateCount: 0` and `fullVibe: true` for `ch_1`
