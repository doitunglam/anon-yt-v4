# Capability: Playbook Library & Move Uses

## Requirements

### REQ-playbook-001: Shared global playbook library and Move / MoveVersion CRUD

- **v3 sources**: `[REQ-playbook]`, `[DEF-playbook]`, `[DEF-move]`, `[DEF-move-version]`, `[DES-playbook-shared]`
- **Description**: The Playbook is one shared global library used by every channel — neither `playbook_moves` nor `playbook_move_versions` carries a `channelId`. Each move has a unique kebab-case `key`, a general Title Case `name`, and 1-based monotonic versions (`versionNumber: 1, 2, ...`). `playbook.createMove` creates a move with `v1` in `status: "proposed"`; `playbook.listMoves` returns one active `MoveCard` per move key (choosing the highest-version `approved` version, else the highest-version `proposed` version, never `rejected`), sorted alphabetically by `name`; `playbook.getMove` returns the move with all its versions ordered newest first.

#### Scenario: Creating a move registers it in the shared global library without a channel

- **Given** an empty shared playbook library
- **When** the owner calls `playbook.createMove` with `key: "number-lands"`, `name: "Number Lands"`, valid `intent`, `evidenceTypes: ["magnitude"]`, `slots`, `variants: ["default", "compact"]`, and `beats`
- **Then** the move is persisted with `v1` (`versionNumber: 1`, `status: "proposed"`, `buildStatus: "idle"`) and no `channelId`
- **And** `playbook.listMoves()` returns one card for `"number-lands"` at `v1`
- **And** `playbook.createMove` with duplicate `key: "number-lands"` fails with `CONFLICT`

#### Scenario: Active move cards prefer highest approved version and exclude rejected versions

- **Given** move `"number-lands"` has `v1` (`approved`), `v2` (`proposed`), and `v3` (`rejected`)
- **And** move `"headline-stack"` has only `v1` (`rejected`)
- **When** a caller invokes `playbook.listMoves()`
- **Then** `"number-lands"` is represented by `v1` (`approved`)
- **And** `"headline-stack"` is omitted from active move cards
- **And** `playbook.getMove({ moveId })` for `"number-lands"` returns all three versions ordered `v3`, `v2`, `v1`

---

### REQ-playbook-002: Move version slots, variants, and token-timed beats schema

- **v3 sources**: `[DEF-slot]`, `[DEF-beat]`, `[DEF-evidence-type]`, `[DES-move-shape]`, `[DES-timing-tokens]`
- **Description**: Every `MoveVersion` stores `intent` (non-empty), `evidenceTypes` (non-empty array of `source-proof` | `mechanism` | `magnitude` | `consequence` | `context`), `useWhen`, `avoidWhen`, `carries` (`graphic` | `text`), `family` (`document` | `illustration`), typed `slots` (`name`, `material` in `filing-excerpt` | `figure` | `series` | `headline` | `phrase`, `maxChars` positive int or `null`, `required` boolean), non-empty `variants` (`string[]`), and non-empty `beats` (`name`, `anchor` in `subject-word` | `number-spoken` | `clause-start` | `none`, `timing` token in `fast` | `moderate` | `slow`, `holdSec` positive number). Invalid timing tokens, duplicate slot or beat names, empty `variants`/`beats`/`evidenceTypes`, or digits in move `name` are rejected with `BAD_REQUEST`.

#### Scenario: Reject move version with invalid timing token or duplicate slot names

- **Given** a `playbook.createMove` request where a beat specifies `timing: "0.5s"` instead of a timing token (`fast` | `moderate` | `slow`)
- **When** the request is validated against `packages/contract` schemas
- **Then** validation fails with `BAD_REQUEST`
- **When** a request specifies two slots both named `"headline"` or a move `name` containing digits (`"Q4 Revenue 2024"`)
- **Then** validation fails with `BAD_REQUEST`

---

### REQ-playbook-003: Proposed / approved / rejected lifecycle and approved-version immutability

- **v3 sources**: `[DES-move-approval]`, `[REQ-proposed-approved]`, `[RULE-checklist-gate]`
- **Description**: Every new `MoveVersion` starts in `status: "proposed"`. Approving a version requires `status === "proposed"`, `buildStatus === "ready"`, and `reviewRun.passed === true`; otherwise `playbook.approveVersion` fails with `CONFLICT`. Once `approved`, a version is permanently immutable: `playbook.approveVersion`, `playbook.rejectVersion`, and `playbook.buildVersion` on an `approved` version all fail with `CONFLICT`. Calling `playbook.reviseMove({ moveId, notes })` never mutates any existing version — it creates a new `proposed` version `v(n+1)` copying only the move spec (`intent`, `evidenceTypes`, `useWhen`, `avoidWhen`, `carries`, `family`, `slots`, `variants`, `beats`) and clearing `sample`, `reviewRun`, `failedTask`, and `failedError`, then transitions `buildStatus` to `"building"` and enqueues `playbook-move:start`.

#### Scenario: Approved version is immutable and Revise creates a clean next version

- **Given** move `"number-lands"` has `v1` in `status: "approved"` with `reviewRun.passed: true` and a `sample`
- **When** the owner calls `playbook.rejectVersion({ versionId: v1.id })`
- **Then** the API responds with `CONFLICT` and `v1` remains `approved`
- **When** the owner calls `playbook.reviseMove({ moveId: move.id, notes: "Add a compact variant" })`
- **Then** `v1` is untouched (`status: "approved"`)
- **And** `v2` is created with `versionNumber: 2`, `status: "proposed"`, `buildStatus: "building"`, `notes: "Add a compact variant"`, `sample: null`, `reviewRun: null`
- **And** a `playbook-move:start` job is enqueued for `v2`

#### Scenario: Rejecting a proposed version marks it rejected without affecting earlier approved versions

- **Given** move `"number-lands"` has `v1` (`approved`) and `v2` (`proposed`, `buildStatus: "ready"`)
- **When** the owner calls `playbook.rejectVersion({ versionId: v2.id, note: "Too busy" })`
- **Then** `v2.status` becomes `"rejected"` and `v1.status` remains `"approved"`

---

### REQ-playbook-004: Move use as validated data pinned to a move version

- **v3 sources**: `[DEF-move-use]`, `[DES-scene-compose]`, `[DES-move-measures]`, `[DES-move-approval]`
- **Description**: `playbook.createMoveUse` persists a cut's use of a pinned `moveVersionId` (`cutRef`, optional `episodeId`, `variant`, `fills`, `anchors`) in `playbook_move_uses` as pure data. Validation enforces: the target version exists and is not `rejected`; `variant` is in `version.variants`; every `required` slot is filled; every fill's `kind` matches its slot's `material`; every fill's `text.length` is within `slot.maxChars` when non-null; every anchor names a beat in `version.beats`; and every beat with `anchor !== "none"` has an anchor. `playbook.listMoveUses({ versionId })` returns all uses pinned to that version. Creating a newer version `v2` of the move never modifies `MoveUse` records pinned to `v1`.

#### Scenario: Valid move use is persisted pinned to v1 and survives later move revisions

- **Given** move `"number-lands"` has `v1` (`approved`) with variant `"default"`, required slot `"value"` (`material: "figure"`, `maxChars: 24`), and beat `"land"` (`anchor: "number-spoken"`)
- **When** a caller invokes `playbook.createMoveUse` with `moveVersionId: v1.id`, `cutRef: "cut_01"`, `variant: "default"`, `fills: [{ slot: "value", kind: "figure", text: "$4.2B", refs: ["F1"] }]`, and `anchors: [{ beat: "land", wordIndex: 4 }]`
- **Then** the `MoveUse` is persisted and returned by `playbook.listMoveUses({ versionId: v1.id })`
- **When** the move is later revised to `v2`
- **Then** the `MoveUse` remains pinned to `v1.id` unchanged

#### Scenario: Invalid variant, missing required slot, or over-limit text is rejected

- **Given** move version `v1` with required slot `"value"` (`material: "figure"`, `maxChars: 10`) and variants `["default"]`
- **When** a caller invokes `playbook.createMoveUse` with `variant: "unknown"` OR with `fills: []` OR with `text` of length 25 OR against a `rejected` version
- **Then** the API rejects the request with `BAD_REQUEST` (or `CONFLICT` for a `rejected` version) and persists no row
