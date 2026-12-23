# Capability: Output Plan & Review Map

Terms in _italics_ are defined in `design.md` → Definitions.

## Requirements

### REQ-channel-004: Five fixed episode steps and built-in output kinds

- **v3 sources**: `[REQ-steps]`, `[DEF-step]`, `[DEF-output-kind]`
- **Description**: Every channel output plan is organized into the five fixed episode steps in order: `topic` (1), `investigation` (2), `script` (3), `material` (4), and `assembly` (5). Production defines the built-in output kinds, each with its allowed step (`StepId` or `'any'`), parts model, prerequisite kinds (`needs`), and optional maximum cardinality (`max`).

**MUST**

- M1. `channels.listPresets` returns the `finance` and `custom` niches, the five steps in order, and the 14 built-in output kinds with their `step`, `needs` and `max`.
- M2. `channels.updateOutputPlan` rejects an output type whose kind is fixed to another step, with `Output kind "<kind>" belongs to step "<step>", not "<given step>"` (e.g. `video` → `assembly`).

**MUST NOT**

- N1. A rejected plan MUST NOT change the stored channel (output types, salvage, field definitions and `updatedAt` unchanged).

#### Scenario REQ-channel-004.S1: List presets and output kinds metadata

- **Proves**: M1
- **Layers**: ut, api-e2e
- **Given** the API is running
- **When** a client calls `channels.listPresets`
- **Then** the response includes the `finance` and `custom` niches and the ordered five steps (`topic`, `investigation`, `script`, `material`, `assembly`) with the built-in output kinds (`series-plan`, `fact-sheet`, `clippings`, `script`, `voice-over`, `shot-list`, `moves`, `cut-renders`, `video`, `package`, `thumbnail`, `shorts`, `document`, `fields`) and their prerequisite kinds and step constraints

#### Scenario REQ-channel-004.S2: Reject an output type placed in an incompatible step

- **Proves**: M2
- **Layers**: ut, api-e2e
- **Given** an existing channel `ch_1`
- **When** the owner calls `channels.updateOutputPlan` placing a `video` output type in step `topic`
- **Then** the request is rejected with a validation error stating that kind `video` belongs to step `assembly`

#### Scenario REQ-channel-004.S3: A rejected plan leaves the channel unchanged

- **Proves**: N1
- **Layers**: ut, api-e2e
- **Given** a finance channel `ch_1`
- **When** the owner calls `channels.updateOutputPlan` with the Finance plan minus `Shorts`, plus a `video` output in step `topic`, and `salvage: "manual"`
- **Then** the call is rejected
- **And** `channels.get` returns the original 14 output types, `salvage: "ai"` and the original `updatedAt`

---

### REQ-channel-005: Finance niche preset contents

- **v3 sources**: `[REQ-niche-presets]`, `[DEF-preset]`, `[DES-niche-start]`, `[DES-core-lists]`
- **Description**: The `finance` niche preset seeds a complete, valid 14-output-type plan covering all five steps, including default briefs, checklists (including Voice-over and Video core checklists), and default approvers:
  - Step 1 (`topic`): `Series plan` (`series-plan`, `owner`)
  - Step 2 (`investigation`): `Research` (`fact-sheet`, `owner`), `Clippings` (`clippings`, `agent`)
  - Step 3 (`script`): `Script` (`script`, `owner`), `Disclaimer` (`document`, `agent`), `Voice-over` (`voice-over`, `agent`), `Shot list` (`shot-list`, `agent`)
  - Step 4 (`material`): `Moves` (`moves`, `owner`), `Cut renders` (`cut-renders`, `agent`)
  - Step 5 (`assembly`): `Video` (`video`, `owner`), `Package` (`package`, `agent`), `Thumbnail A` (`thumbnail`, `agent`), `Thumbnail B` (`thumbnail`, `agent`), `Shorts` (`shorts`, `agent`)

**MUST**

- M1. A new finance channel's `outputPlan.types` are the 14 types above, in that order, with those kinds and approvers.
- M2. `Voice-over` and `Video` carry non-empty default checklists from the core checklists.
- M3. The seeded plan is valid.

**MUST NOT**

- N1. Editing one channel's plan MUST NOT change another channel's plan or the plan the preset seeds next.

#### Scenario REQ-channel-005.S1: Finance preset produces valid plan with expected defaults

- **Proves**: M1, M2, M3
- **Layers**: ut
- **Given** the owner creates a channel with `niche: "finance"`
- **When** `channels.get` is called on the new channel
- **Then** `outputPlan.types` contains all 14 preset output types in step order with their specified kinds and approvers
- **And** the `Voice-over` and `Video` output types carry non-empty default checklists from the core checklists specification
- **And** `planValidation.valid` is `true`

#### Scenario REQ-channel-005.S2: Channels do not share the preset's objects

- **Proves**: N1
- **Layers**: ut
- **Given** two finance channels `ch_a` and `ch_b`
- **When** the owner changes `ch_a`'s `Script` brief to `"Changed"` and its `Voice-over` checklist to `["Only item"]`
- **Then** `ch_b`'s `Script` brief and `Voice-over` checklist are unchanged
- **And** a third finance channel created afterwards gets the default brief and checklist

---

### REQ-channel-006: Manage output types and per-output approvers

- **v3 sources**: `[DES-output-plan]`, `[DEF-output-plan]`, `[DEF-output-type]`, `[DEF-approver]`, `[REQ-output-approver]` (retired in v3 by `[REQ-proposed-approved]`; see design → Cross-cutting)
- **Description**: The owner replaces a channel's output plan: adding, editing, reordering, or removing output types (including `document` outputs at any step), toggling each output type's `approver` (`agent` | `owner`), editing its `brief`, `checklist`, `partChecklist`, and `settings`, and choosing `salvage` (`ai` | `manual`).

**MUST**

- M1. `channels.updateOutputPlan` stores exactly the given output types (added, edited, removed) and the given `salvage`.
- M2. An output type sent without an `id` gets a new server id; an output type sent with an existing `id` keeps it.
- M3. The stored order of output types is the order sent.

**MUST NOT**

- N1. A plan that lists the same output-type `id` twice MUST NOT be stored: it is rejected with `"Output <id> listed twice"` and the channel is unchanged.
- N2. An omitted `salvage` MUST NOT change the stored salvage mode.

#### Scenario REQ-channel-006.S1: Add a custom document output and change an approver

- **Proves**: M1, M2
- **Layers**: ut, api-e2e, web-e2e
- **Given** a finance channel `ch_1`
- **When** the owner calls `channels.updateOutputPlan` adding a `document` output named `"Sponsor Read"` at step `script` with `approver: "owner"`, changing `Script` to `approver: "agent"`, and setting `salvage: "manual"`
- **Then** `channels.get` returns the updated `outputPlan` with `"Sponsor Read"` in step `script` under a new id, `Script` approved by `"agent"` under its old id, and `salvage: "manual"`

#### Scenario REQ-channel-006.S2: Remove an output type from the plan

- **Proves**: M1
- **Layers**: ut, api-e2e
- **Given** a finance channel `ch_1`
- **When** the owner calls `channels.updateOutputPlan` omitting the `Shorts` output type
- **Then** `Shorts` is no longer present in `outputPlan.types` and `planValidation.valid` remains `true`

#### Scenario REQ-channel-006.S3: Reordering is stored as sent

- **Proves**: M3
- **Layers**: ut, api-e2e
- **Given** a finance channel whose step `assembly` lists `Video`, `Package`, `Thumbnail A`, `Thumbnail B`, `Shorts`
- **When** the owner saves the plan with `Thumbnail B` before `Thumbnail A`
- **Then** `channels.get` lists `Thumbnail B` before `Thumbnail A` and every other output type in its old position

#### Scenario REQ-channel-006.S4: Duplicate output-type ids are rejected

- **Proves**: N1
- **Layers**: ut, api-e2e
- **Given** a finance channel `ch_1`
- **When** the owner calls `channels.updateOutputPlan` with the Finance plan where `Shorts` appears twice with the same `id`
- **Then** the call is rejected with `"Output <shorts id> listed twice"`
- **And** `channels.get` returns the original 14 output types and the original `updatedAt`

#### Scenario REQ-channel-006.S5: Omitted salvage keeps the stored mode

- **Proves**: N2
- **Layers**: ut, api-e2e
- **Given** a finance channel with `salvage: "manual"`
- **When** the owner calls `channels.updateOutputPlan` with the same types and no `salvage`
- **Then** `outputPlan.salvage` is still `"manual"`

---

### REQ-channel-007: Output plan validation and production readiness gate

- **v3 sources**: `[REQ-output-driven]`, `[DES-plan-valid]`, `[DES-plan-valid-fields]`, `[DES-fields-one-per-level]`, `[RULE-checklist-gate]`
- **Description**: A channel produces nothing until its output plan is valid. Validation checks, in this order (the `refusal` is the first problem's message):
  1. Plan is non-empty (`"No outputs"`).
  2. Plan contains a `series-plan` (`"No Series plan"`).
  3. Every output type's prerequisite kinds (`needs`) appear in an earlier step or earlier in the same step (`"{type name} needs {kind label}"`).
  4. No kind exceeds its `max` limit (`"{kind label} allows at most {max}"`, e.g. at most 2 `thumbnail`).
  5. At most one `fields` output type exists per level (`series` = step 1, `episode` = steps 2–5; `"{Level} fields planned twice"`).
  6. If a channel has an active `filledBy: "ai"` custom field definition for `series` or `episode`, a `fields` output type must be planned for that level (`"Series fields are filled by an agent, but no Fields output fills them. Add a Fields output to Topic."` (series) / `"Episode fields are filled by an agent, but no Fields output fills them. Add a Fields output after Topic."` (episode); coordinator decision, round 3 review).

**MUST**

- M1. An empty plan reports `valid: false`, `refusal: "No outputs"`.
- M2. A plan without `series-plan` reports `"No Series plan"`.
- M3. A missing prerequisite reports `"{type name} needs {kind label}"`.
- M4. Exceeding a kind's `max` reports `"{kind label} allows at most {max}"`.
- M5. Two `fields` outputs for one level report `"{Level} fields planned twice"`; an active AI-filled `series`/`episode` field without a `fields` output for that level reports `"Series fields are filled by an agent, but no Fields output fills them. Add a Fields output to Topic."` (series) / `"Episode fields are filled by an agent, but no Fields output fills them. Add a Fields output after Topic."` (episode).
- M6. `refusal` equals the first problem's message, and is `null` iff `problems` is empty.

**MUST NOT**

- N1. A plan with any problem MUST NOT report `valid: true` (on `channels.get` or in `channels.list` as `planValid`).
- N2. An invalid plan MUST NOT be refused on save: it is stored and its problems are reported, so the owner never loses the edit.

#### Scenario REQ-channel-007.S1: Empty plan reports "No outputs" and missing series plan reports "No Series plan"

- **Proves**: M1, M2, M6
- **Layers**: ut
- **Given** a custom channel `ch_custom` with no output types, and a plan with only a `Script`
- **When** each plan is validated
- **Then** the empty plan reports `valid: false`, `refusal: "No outputs"`
- **And** the second plan's problems include `"No Series plan"`

#### Scenario REQ-channel-007.S2: Missing prerequisite kind reports exact dependency problem

- **Proves**: M3, M6, N2
- **Layers**: ut, api-e2e
- **Given** a channel whose plan has `Series plan` (step 1) and `Script` (step 3) but no `fact-sheet` in step 2
- **When** `channels.updateOutputPlan` saves this plan
- **Then** the plan is stored, `planValidation.valid` is `false`
- **And** `planValidation.problems` includes `"Script needs Fact sheet"` and `planValidation.refusal` is `"Script needs Fact sheet"`

#### Scenario REQ-channel-007.S3: Exceeding thumbnail limit reports cardinality problem

- **Proves**: M4
- **Layers**: ut
- **Given** a channel whose plan includes 3 `thumbnail` output types in step 5
- **When** the plan is validated
- **Then** `planValidation.valid` is `false`
- **And** `planValidation.problems` reports that `Thumbnail` allows at most 2 outputs

#### Scenario REQ-channel-007.S4: AI-filled field rules for Fields outputs

- **Proves**: M5
- **Layers**: ut
- **Given** a finance channel `ch_1` with an active `episode` custom field defined with `filledBy: "ai"` and no `fields` output type in steps 2–5, and a plan with two `fields` outputs in steps 2–5
- **When** each is validated
- **Then** the first reports `"Episode fields are filled by an agent, but no Fields output fills them. Add a Fields output after Topic."`
- **And** the second reports `"Episode fields planned twice"`

#### Scenario REQ-channel-007.S5: An invalid plan never shows as ready

- **Proves**: N1
- **Layers**: ut, api-e2e
- **Given** a finance channel whose plan is saved without its `Research` output (so `Script needs Fact sheet`)
- **When** the owner calls `channels.get` and `channels.list`
- **Then** `planValidation.valid` is `false` on `get` and `planValid` is `false` with the same `planRefusal` on `list`

---

### REQ-channel-008: Per-step review map and full-vibe mode

- **v3 sources**: `[REQ-review-map]`, `[REQ-output-approver]`, `[DEF-output-gate]`, `[REQ-proposed-approved]`
- **Description**: Each channel exposes a per-step **Review Map** across all five steps derived from output-type approvers: a step's mode is `owner` if any output type in that step has `approver: "owner"`, and `auto` if every output type in that step has `approver: "agent"` (or the step has no outputs). The owner can toggle any step's review mode via `channels.setStepReview`, which bulk-sets `approver` on all output types in that step (`owner` → `"owner"`, `auto` → `"agent"`). When all five steps are `auto`, `reviewMap.fullVibe` is `true`.

**MUST**

- M1. A step's mode is `owner` iff at least one of its output types has `approver: "owner"`; `ownerApprovedCount` counts them.
- M2. `channels.setStepReview` sets `approver` on every output type of that step (`owner` → `"owner"`, `auto` → `"agent"`).
- M3. `reviewMap.fullVibe` is `true` iff all five steps are `auto`; `channels.list` reports the same `fullVibe` and `ownerGateCount` = number of owner-approved output types.

**MUST NOT**

- N1. `channels.setStepReview` MUST NOT change any output type outside that step, nor any field other than `approver`.
- N2. A step with no output types MUST NOT be reported as `owner`.

#### Scenario REQ-channel-008.S1: Toggle a step to auto review

- **Proves**: M1, M2
- **Layers**: ut, api-e2e
- **Given** a finance channel `ch_1` where step `script` has `Script` (`approver: "owner"`) and `Voice-over` (`approver: "agent"`)
- **When** the owner calls `channels.setStepReview({ channelId: "ch_1", step: "script", mode: "auto" })`
- **Then** every output type in step `script` has `approver: "agent"`
- **And** `reviewMap.steps` reports step `script` with `mode: "auto"` and `ownerApprovedCount: 0`

#### Scenario REQ-channel-008.S2: All steps set to auto activates full-vibe mode

- **Proves**: M3
- **Layers**: ut, api-e2e
- **Given** a finance channel `ch_1`
- **When** the owner sets all five steps (`topic`, `investigation`, `script`, `material`, `assembly`) to `mode: "auto"`
- **Then** every output type in `outputPlan.types` has `approver: "agent"`
- **And** `reviewMap.fullVibe` is `true`
- **And** `channels.list` reports `ownerGateCount: 0` and `fullVibe: true` for `ch_1`

#### Scenario REQ-channel-008.S3: Toggling one step leaves every other output type untouched

- **Proves**: N1, N2
- **Layers**: ut
- **Given** a finance channel `ch_1`, and a custom channel whose plan has only a `Series plan`
- **When** the owner sets step `script` of `ch_1` to `auto`
- **Then** every output type outside step `script` is deep-equal to before, and the `script` types differ only in `approver`
- **And** the custom channel's empty steps (`investigation` … `assembly`) report `mode: "auto"`

---

### REQ-channel-020: Removing output types that custom fields are given to

- **v3 sources**: `[DES-given-fields]`, `[REQ-custom-fields]`, `[REQ-no-lost-work]`, `[REQ-easy-ui]`
- **Description**: A field definition's `givenTo` names the output types its value is given to (`[]` = _given to all_). When the owner removes output types from the plan, the definitions that name them are updated in the same write. The plan save and that pruning are one write: one transaction under the _row lock_, computed from the definitions as they are under that lock (design → Concurrency rule 3). A plan save touches no definition whose `givenTo` names no removed output, and it never writes definitions any other way (round 3, D1/D2).

**MUST**

- M1. Saving a plan removes the ids of removed output types from every definition's `givenTo` (all levels, active and removed definitions).
- M2. After that, saving the definitions of that level with the pruned `givenTo` succeeds.
- M3. An active definition whose `givenTo` becomes empty because every output type it named was removed is soft-removed (`removed: true`, `givenTo: []`); its stored values are kept.
- M4. The plan save and its `givenTo` pruning commit in one transaction under the _row lock_, and the pruning is computed from the field definitions read under that lock (including a definition added, changed, removed or restored after the client read the channel).
- M5. A plan save leaves every definition whose `givenTo` names no removed output type deep-equal to its locked state, on every level, and `fieldDefinitions` holds each `key` exactly once after any number of plan saves.

**MUST NOT**

- N1. Removing output types MUST NOT widen an active definition to _given to all_ (a non-empty `givenTo` MUST NOT become `[]` while the definition stays active).
- N2. Removing output types MUST NOT delete or change any stored field value.
- N3. A plan save MUST NOT be rejected because field definitions name the output types it removes.
- N4. A plan save MUST NOT duplicate a field definition (no `key` listed twice in `fieldDefinitions`, no definition of one level copied into another), however many plan saves run.
- N5. A plan save MUST NOT revert a field-definitions change committed by another write before it took the _row lock_ (a relabel, a `givenTo` change, an added, soft-removed or restored definition, on any level).
- N6. A plan save MUST NOT write field definitions outside its own plan transaction, and there MUST NOT be any definitions write without compare-and-set (no internal unconditional definitions write).

#### Scenario REQ-channel-020.S1: Removed output ids are pruned and the level saves again

- **Proves**: M1, M2, N3
- **Layers**: ut, api-e2e
- **Given** a finance channel with episode field `"Clip Hook"` given to `Shorts` and `Script`
- **When** the owner saves the plan without `Shorts`, then saves the episode definitions with `"Clip Hook"` and a new field `"Key Stat"`
- **Then** the plan save succeeds and `"Clip Hook"` has `givenTo: [<script id>]`
- **And** the definitions save succeeds with two active episode fields

#### Scenario REQ-channel-020.S2: Stale ids already stored do not block a save

- **Proves**: M1, M2
- **Layers**: ut
- **Given** a stored definition whose `givenTo` holds an id no longer in the plan
- **When** the owner re-saves that definition with the same `givenTo`
- **Then** the save succeeds and the stale id is dropped

#### Scenario REQ-channel-020.S3: A field given only to removed outputs is soft-removed, not widened

- **Proves**: M1, M3, N1, N2
- **Layers**: ut
- **Given** a finance channel with episode field `"Shorts Hook"` given only to `Shorts` with stored value `"Ask a question"` on `ep_1`, and a removed episode field `"Old Hook"` given to `Shorts`
- **When** the owner saves the plan without `Shorts`
- **Then** `"Shorts Hook"` has `removed: true` and `givenTo: []`, and `"Old Hook"` has `givenTo: []` and stays removed
- **And** `projectGivenCustomFields` for any remaining output type does not include `"Shorts Hook"`
- **And** `channels.getFieldValues` for `ep_1` still returns `{ "shorts-hook": "Ask a question" }`

#### Scenario REQ-channel-020.S4: Plan saves never duplicate field definitions

- **Proves**: M5, N4
- **Layers**: ut, it
- **Given** a finance channel with channel field `"Tagline"`, series fields `"Arc"` (active) and `"Old Arc"` (removed), and episode field `"Hook"`, none given to a specific output
- **When** the owner saves the plan with `salvage: "manual"` and then with `salvage: "ai"`, each time with `basePlan` = the plan just read (in memory and in Postgres)
- **Then** both saves succeed and `fieldDefinitions` is deep-equal to before the saves: four definitions, keys `tagline`, `arc`, `old-arc`, `hook`, each listed once, `"Old Arc"` still removed
- **And** the episode level lists exactly one `"Hook"`

#### Scenario REQ-channel-020.S5: A plan save in flight does not revert a relabel

- **Proves**: M4, N5
- **Layers**: it
- **Given** in Postgres a finance channel with channel field `"Tagline"`, read as `D0`; write A = `updateOutputPlan({ types: P0.types, salvage: "manual", basePlan: P0 })` stopped before its first write or locking statement; write B = `setFieldDefinitions(channel, [tagline labelled "Motto"], baseDefinitions: D0)`
- **When** B commits and then A goes on
- **Then** A and B both succeed; the stored plan has `salvage: "manual"`
- **And** the channel level is exactly one active definition `tagline` labelled `"Motto"` (not `"Tagline"`, not listed twice)

#### Scenario REQ-channel-020.S6: A plan save in flight does not bring back a field removed meanwhile

- **Proves**: M4, N4, N5
- **Layers**: it
- **Given** in Postgres a finance channel with episode fields `"Hook"` and `"Angle"`, read as `E0`; write A = a plan save with `salvage: "manual"` and `basePlan: P0`, stopped before its first write or locking statement; write B = `setFieldDefinitions(episode, [Hook], baseDefinitions: E0)` (soft-removes `"Angle"`)
- **When** B commits and then A goes on
- **Then** A and B both succeed
- **And** the episode level is `hook` (active) and `angle` (removed), each listed once; no active `angle` exists

#### Scenario REQ-channel-020.S7: Removing the only output a field is given to leaves one removed definition

- **Proves**: M3, N1, N4
- **Layers**: ut, it
- **Given** a finance channel with episode field `"Hook"` given only to its first output type `X`
- **When** the owner saves the plan without `X` (with `basePlan` = the plan read), in memory and in Postgres
- **Then** the episode level is exactly one definition: `hook` with `removed: true` and `givenTo: []`
- **And** there is no active `hook` and no second `hook`

#### Scenario REQ-channel-020.S8: Pruning applies to a field added while the plan save was in flight

- **Proves**: M1, M3, M4, N4
- **Layers**: it
- **Given** in Postgres a finance channel with plan `P0`; write A = `updateOutputPlan` with `P0` minus `Shorts` and `basePlan: P0`, stopped before its first write or locking statement; write B = `setFieldDefinitions(episode, ["Clip Hook" given to Shorts], baseDefinitions: [])`
- **When** B commits and then A goes on
- **Then** A and B both succeed and `Shorts` is no longer in the plan
- **And** the episode level is exactly one definition `clip-hook` with `removed: true` and `givenTo: []` (pruned from the definitions as locked, not as A read them)

#### Scenario REQ-channel-020.S9: A plan save makes no definitions write of its own

- **Proves**: N6
- **Layers**: ut
- **Given** a finance channel with an episode field `"Hook"` in the in-memory repository, whose write methods are observed
- **When** the owner saves the plan with `salvage: "manual"` and `basePlan` = the plan read
- **Then** the repository's `updateOutputPlan` was called once with that `basePlan`
- **And** neither `updateFieldDefinitions` nor `update` was called during the save
