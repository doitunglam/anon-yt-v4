# Capability: Playbook Library & Move Uses

Terms in _italics_ are defined in `design.md → Definitions`.

## Requirements

### REQ-playbook-001: Shared global playbook library and Move / MoveVersion CRUD

- **v3 sources**: `[REQ-playbook]`, `[DEF-playbook]`, `[DEF-move]`, `[DEF-move-version]`, `[DES-playbook-shared]`
- **Description**: The Playbook is one shared global library used by every channel — neither `playbook_moves` nor `playbook_move_versions` carries a `channelId`. Each move has a unique kebab-case `key`, a general Title Case `name`, and 1-based monotonic versions (`versionNumber: 1, 2, ...`).
- **MUST**:
  - M1. `playbook_moves`, `playbook_move_versions`, `MoveCard`, and `MoveDetail` carry no `channelId` and are shared globally across all channels.
  - M2. `playbook.createMove` persists a move with `v1` (`versionNumber: 1`, `status: "proposed"`, `buildStatus: "idle"`); when `startBuild: true`, it transitions `v1` to `buildStatus: "building"`, creates a `runs` row with its `queued` event, and enqueues `playbook-move:start`.
  - M3. `playbook.listMoves` returns one active `MoveCard` per move key — highest `versionNumber` with `status === "approved"`, else highest `versionNumber` with `status === "proposed"`, excluding moves with only `rejected` versions — sorted alphabetically by `name`.
  - M4. `playbook.getMove` returns the move with all its versions ordered newest first (`versionNumber` descending), and responds with `NOT_FOUND` for an unknown `moveId` (and unknown `versionId` on version procedures).
  - M5. `playbook.createMove` with a `key` that already exists (including under concurrent requests) responds with `CONFLICT`.
- **MUST NOT**:
  - N1. Move and version schemas, DB rows, and API responses never carry a `channelId`.
  - N2. A move whose only versions are `rejected` never appears in `playbook.listMoves()`.
  - N3. A duplicate `key` never creates a second move row and never escapes as an unhandled database error.

#### Scenario REQ-playbook-001.S1: Creating a move registers it in the shared global library without a channel

Proves: M1, M2, M3, M4, N1
Layers: ut, api-e2e

- **Given** an empty shared playbook library
- **When** the owner calls `playbook.createMove` with `key: "number-lands"`, `name: "Number Lands"`, valid `intent`, `evidenceTypes: ["magnitude"]`, `slots`, `variants: ["default", "compact"]`, and `beats`
- **Then** the move is persisted with `v1` (`versionNumber: 1`, `status: "proposed"`, `buildStatus: "idle"`) and no `channelId`
- **And** `playbook.listMoves()` returns one card for `"number-lands"` at `v1`
- **And** `playbook.getMove({ moveId })` returns the move with `v1` and no `channelId`

#### Scenario REQ-playbook-001.S2: Active move cards prefer highest approved version and exclude rejected-only moves

Proves: M3, M4, N2
Layers: ut, api-e2e

- **Given** move `"number-lands"` has `v1` (`approved`), `v2` (`proposed`), and `v3` (`rejected`)
- **And** move `"headline-stack"` has only `v1` (`rejected`)
- **When** a caller invokes `playbook.listMoves()`
- **Then** `"number-lands"` is represented by `v1` (`approved`)
- **And** `"headline-stack"` is omitted from active move cards
- **And** `playbook.getMove({ moveId })` for `"number-lands"` returns all three versions ordered `v3`, `v2`, `v1`

#### Scenario REQ-playbook-001.S3: Duplicate move key fails with CONFLICT

Proves: M5, N3
Layers: ut, api-e2e

- **Given** a move with `key: "number-lands"` already exists
- **When** a caller invokes `playbook.createMove` with `key: "number-lands"`
- **Then** the API responds with `CONFLICT` and no second move row is created

#### Scenario REQ-playbook-001.S4: Unknown moveId or versionId responds with NOT_FOUND

Proves: M4
Layers: ut, it, api-e2e

- **Given** no move `"move_missing"` and no version `"mv_missing"` exist
- **When** a caller invokes `playbook.getMove({ moveId: "move_missing" })` or a version procedure on `"mv_missing"`
- **Then** the API responds with `NOT_FOUND`

---

### REQ-playbook-002: Move version slots, variants, and token-timed beats schema

- **v3 sources**: `[DEF-slot]`, `[DEF-beat]`, `[DEF-evidence-type]`, `[DES-move-shape]`, `[DES-timing-tokens]`
- **Description**: Every `MoveVersion` stores `intent`, `evidenceTypes`, `useWhen`, `avoidWhen`, `carries`, `family`, typed `slots`, non-empty `variants`, and non-empty token-timed `beats`. Contract schemas enforce all structural invariants before any write.
- **MUST**:
  - M1. `packages/contract` validates `MoveCard`, `MoveVersionDetail`, `MoveDetail`, and `CreateMoveInput` with all enums (`EvidenceType`, `MoveCarries`, `MoveFamily`, `MaterialKind`, `BeatAnchorKind`, `TimingToken`) and publishes OpenAPI paths under `/playbook/*`.
  - M2. Every beat declares a valid `timing` token (`fast` | `moderate` | `slow`) and positive `holdSec` (`<= 30`).
  - M3. `slots` and `beats` have unique names within a version, and `evidenceTypes`, `variants`, and `beats` are non-empty.
  - M4. Move `name` is a general Title Case name (1–120 chars) containing no digits.
- **MUST NOT**:
  - N1. Raw numeric timing strings (e.g. `"0.5s"`) are never accepted.
  - N2. Duplicate slot names, duplicate beat names, or empty `evidenceTypes` / `variants` / `beats` are never accepted.
  - N3. Move `name` containing digits (e.g. `"Q4 Revenue 2024"`) is never accepted.

#### Scenario REQ-playbook-002.S1: Contract validates global playbook schemas and generates OpenAPI paths

Proves: M1, M2, M3, M4
Layers: ut

- **Given** valid `MoveCard`, `MoveVersionDetail`, and `MoveDetail` payloads with timing tokens and general names
- **When** validated against `packages/contract` schemas and OpenAPI generation runs
- **Then** all schemas parse without error and OpenAPI includes the `/playbook/*` endpoints

#### Scenario REQ-playbook-002.S2: Reject move version with invalid timing token, duplicate names, empty arrays, or digits in name

Proves: M2, M3, M4, N1, N2, N3
Layers: ut, api-e2e

- **Given** `playbook.createMove` requests with `timing: "0.5s"`, duplicate slot names `"headline"`, duplicate beat names, empty `variants`/`beats`/`evidenceTypes`, or `name: "Q4 Revenue 2024"`
- **When** each request is validated against `packages/contract` schemas
- **Then** validation fails with `BAD_REQUEST` in every case

---

### REQ-playbook-003: Proposed / approved / rejected lifecycle and approved-version immutability

- **v3 sources**: `[DES-move-approval]`, `[REQ-proposed-approved]`, `[RULE-checklist-gate]`, `[REQ-no-dead-items]`
- **Description**: Every new `MoveVersion` starts `proposed`. Once `approved`, a version is permanently immutable. Revising a move creates a clean `v(n+1)` `proposed` version. Rejecting a `proposed` version marks it `rejected` and closes any non-terminal active run in the same transaction.
- **MUST**:
  - M1. Every new `MoveVersion` starts in `status: "proposed"`.
  - M2. `playbook.approveVersion` requires `status === "proposed"`, `buildStatus === "ready"`, and `reviewRun.passed === true`; otherwise it fails with `CONFLICT`.
  - M3. Once `status === "approved"`, a version is permanently immutable: `approveVersion`, `rejectVersion`, `buildVersion`, and `retryMoveBuild` on it all fail with `CONFLICT`.
  - M4. `playbook.reviseMove({ moveId, notes })` validates non-blank `notes` (`BAD_REQUEST` if blank), refuses with `CONFLICT` when any version of the move is `building`, creates a new `v(n+1)` `proposed` version copying only the spec (`intent`, `evidenceTypes`, `useWhen`, `avoidWhen`, `carries`, `family`, `slots`, `variants`, `beats`) and clearing `sample`, `reviewRun`, `failedTask`, `failedError`, sets `buildStatus: "building"`, creates a `runs` row with `queued` event, and enqueues `playbook-move:start`.
  - M5. `playbook.rejectVersion({ versionId, note? })` is allowed on any `proposed` version (`idle`, `building`, `ready`, `failed`), sets `status: "rejected"`, `buildStatus: "idle"`, clears `failedTask`/`failedError`, leaves all other versions untouched, and cancels any non-terminal active run (`queued`, `running`, `awaiting_approval`) in the same DB transaction (`runs.status = "cancelled"` + terminal `cancelled` event). Calling `rejectVersion` on an `approved` or already `rejected` version fails with `CONFLICT`.
  - M6. `playbook.buildVersion({ versionId, notes? })` is allowed only on a `proposed` version with `buildStatus` in `"idle" | "failed"`; it sets `buildStatus: "building"`, clears `reviewRun`/`failedTask`/`failedError`, creates a new run + `queued` event, and enqueues `playbook-move:start`. Calling `buildVersion` on `ready`, `building`, `approved`, or `rejected` fails with `CONFLICT`.
- **MUST NOT**:
  - N1. An `approved` version is never mutated, rebuilt, or rejected.
  - N2. Rejecting a `proposed` version never modifies an earlier `approved` version and never leaves a paused (`awaiting_approval`) or active (`queued`/`running`) run open.
  - N3. `reviseMove` never mutates any existing version and never runs while another version of the move is `building`.

#### Scenario REQ-playbook-003.S1: Approved version is immutable and Revise creates a clean next version

Proves: M1, M3, M4, N1, N3
Layers: ut, api-e2e, web-e2e

- **Given** move `"number-lands"` has `v1` in `status: "approved"` with `reviewRun.passed: true` and a `sample`
- **When** the owner calls `playbook.rejectVersion({ versionId: v1.id })`, `playbook.buildVersion({ versionId: v1.id })`, or `playbook.approveVersion({ versionId: v1.id })`
- **Then** each call responds with `CONFLICT` and `v1` remains `approved` untouched
- **When** the owner calls `playbook.reviseMove({ moveId: move.id, notes: "Add a compact variant" })`
- **Then** `v1` is untouched (`status: "approved"`)
- **And** `v2` is created with `versionNumber: 2`, `status: "proposed"`, `buildStatus: "building"`, `notes: "Add a compact variant"`, `sample: null`, `reviewRun: null`
- **And** a `playbook-move:start` job is enqueued for `v2`

#### Scenario REQ-playbook-003.S2: Rejecting a paused proposed version marks it rejected, closes its paused run, and keeps earlier approved versions

Proves: M5, N2
Layers: it, api-e2e

- **Given** move `"number-lands"` has `v1` (`approved`) and `v2` (`proposed`, `buildStatus: "ready"`, `activeRunId: run_paused`) whose `runs` row is `awaiting_approval`
- **When** the owner calls `playbook.rejectVersion({ versionId: v2.id, note: "Too busy" })`
- **Then** `v2.status` becomes `"rejected"`, `v2.buildStatus` becomes `"idle"`, and `v1.status` remains `"approved"`
- **And** `run_paused` is updated to `status: "cancelled"` with a terminal `cancelled` event appended in `run_events` (never left `awaiting_approval`)

#### Scenario REQ-playbook-003.S3: Disallowed lifecycle transitions return CONFLICT and blank revise notes return BAD_REQUEST

Proves: M2, M3, M4, M5, M6, N1, N3
Layers: ut, api-e2e

- **Given** versions in `rejected`, `proposed + ready`, and `proposed + building`
- **When** the caller invokes `rejectVersion` on an already `rejected` version, `buildVersion` on `ready` / `building` / `rejected`, `reviseMove` while a version is `building`, or `reviseMove` with whitespace-only notes
- **Then** lifecycle violations respond with `CONFLICT`, blank notes respond with `BAD_REQUEST`, and no new version or job is created

#### Scenario REQ-playbook-003.S4: Domain lifecycle guards and contract lifecycle schemas enforce all transition rules

Proves: M1, M2, M3, M5, M6
Layers: ut

- **Given** pure domain lifecycle guards (`assertCanApproveVersion`, `assertCanRejectVersion`, `assertCanBuildVersion`, `assertCanReviseMove`) and contract schemas
- **When** evaluated across `proposed`, `approved`, and `rejected` states and `idle`, `building`, `ready`, and `failed` build states
- **Then** every allowed transition succeeds and every forbidden transition throws `PlaybookConflictError` (mapped to `CONFLICT`)

#### Scenario REQ-playbook-003.S5: Building an idle or failed proposed version transitions to building and enqueues start

Proves: M6
Layers: ut, api-e2e

- **Given** a `proposed` version `v1` with `buildStatus: "idle"` (and in a second case `buildStatus: "failed"`)
- **When** the owner calls `playbook.buildVersion({ versionId: v1.id, notes: "Focus on clean layout" })`
- **Then** `v1.buildStatus` becomes `"building"`, `v1.reviewRun`, `v1.failedTask`, and `v1.failedError` are cleared, a new run + `queued` event are created, and `playbook-move:start` is enqueued

---

### REQ-playbook-004: Move use as validated data pinned to a move version

- **v3 sources**: `[DEF-move-use]`, `[DES-scene-compose]`, `[DES-move-measures]`, `[DES-move-approval]`
- **Description**: `playbook.createMoveUse` persists a cut's use of a pinned `moveVersionId` in `playbook_move_uses` as pure data, validated strictly against the pinned version's `status`, `variants`, `slots`, and `beats`.
- **MUST**:
  - M1. `playbook.createMoveUse` persists a `MoveUse` (`moveVersionId`, `cutRef`, optional `episodeId`, `variant`, `fills`, `anchors`) pinned to `moveVersionId`.
  - M2. Validation enforces: target version exists (`NOT_FOUND` otherwise) and is not `rejected` (`CONFLICT`); `variant` is in `version.variants`; every `required` slot is filled with non-blank text; every fill names a known slot, matches `slot.material`, and has `text.length <= slot.maxChars` when non-null; every anchor names a known beat with non-negative integer `wordIndex`; and every beat with `anchor !== "none"` has an anchor.
  - M3. `playbook.listMoveUses({ versionId })` returns all uses pinned to that version (`NOT_FOUND` if version does not exist).
  - M4. Creating a newer version `v2` via `reviseMove` never modifies or repoints `MoveUse` rows pinned to `v1`.
- **MUST NOT**:
  - N1. An invalid variant, unknown/missing required slot, wrong material kind, over-limit text, or missing beat anchor never persists a row (`BAD_REQUEST`).
  - N2. A `rejected` version never accepts a new `MoveUse` (`CONFLICT`, no row persisted).
  - N3. Revising a move to `v2` never alters or deletes `MoveUse` rows pinned to `v1`.

#### Scenario REQ-playbook-004.S1: Valid move use is persisted pinned to v1 and survives later move revisions

Proves: M1, M3, M4, N3
Layers: ut, api-e2e, web-e2e

- **Given** move `"number-lands"` has `v1` (`approved`) with variant `"default"`, required slot `"value"` (`material: "figure"`, `maxChars: 24`), and beat `"land"` (`anchor: "number-spoken"`)
- **When** a caller invokes `playbook.createMoveUse` with valid `cutRef: "cut_01"`, `variant: "default"`, `fills`, and `anchors`
- **Then** the `MoveUse` is persisted and returned by `playbook.listMoveUses({ versionId: v1.id })`
- **When** the move is later revised to `v2`
- **Then** the `MoveUse` remains pinned to `v1.id` unchanged

#### Scenario REQ-playbook-004.S2: Invalid variant, missing required slot, wrong material, over-limit text, missing anchor, or rejected version is rejected

Proves: M2, N1, N2
Layers: ut, it, api-e2e

- **Given** move version `v1` with required slot `"value"` (`material: "figure"`, `maxChars: 10`), beat `"land"` (`anchor: "number-spoken"`), and variants `["default"]`
- **When** a caller invokes `playbook.createMoveUse` with `variant: "unknown"`, missing required slot, wrong material kind, text longer than 10 chars, missing beat anchor, or against a `rejected` version
- **Then** invalid inputs fail with `BAD_REQUEST`, rejected version fails with `CONFLICT`, and no row is persisted

#### Scenario REQ-playbook-004.S3: Contract schemas validate MoveUse and SceneNeed inputs and outputs

Proves: M1, M2
Layers: ut, api-e2e

- **Given** `CreateMoveUseInputSchema`, `MoveUseSchema`, `SceneNeedInputSchema`, and `ResolveSceneNeedOutputSchema`
- **When** valid and invalid payloads are parsed
- **Then** valid payloads parse and invalid payloads fail validation
