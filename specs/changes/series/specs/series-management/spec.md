# Capability: Series Management

Terms in _italics_ are defined in `design.md → Definitions`.

## Requirements

### REQ-series-001: Series CRUD under a channel

- **v3 sources**: `[DEF-series]`, `[DEF-channel]`, `[REQ-no-lost-work]`, `[REQ-easy-ui]`
- **Description**: A series belongs to one channel and holds a `title` (trimmed, 1–160 characters), an optional `topic` / seed prompt (trimmed, ≤ 2000 characters) and a target `episodeCount` (integer 1–20, default `5`). Owners create (`series.create`), list per channel (`series.list`), get (`series.get`), update (`series.update`) and delete (`series.delete`) series. Deleting a series cascades its episodes and its `custom_field_values` rows (for the series and for its episodes); deleting a channel cascades its series. What delete does to a running or paused plan run is `REQ-series-018`.
- **MUST**:
  - M1. `series.create` under an existing channel stores the series with `planStatus: "none"`, `plan: null`, `reviewRun: null`, `activeRunId: null`, no episodes, and `episodeCount` defaulting to `5`, and answers that stored series.
  - M2. `series.list({ channelId })` includes every series of the channel; `series.get` answers the stored series with its episodes, its active `series`-level field definitions and its saved values.
  - M3. `series.update` writes exactly the _metadata_ fields the input names (`title`, `topic`, `episodeCount`) plus `updatedAt`, and answers the series as stored after the write.
  - M4. `series.delete` removes the series, all its episodes, its `series`-level value row and the `episode`-level value rows of its episodes, in one transaction, and answers `{ ok: true }`.
  - M5. A title, topic or episode count outside its limits is refused with `BAD_REQUEST` (`InvalidSeriesInputError`), naming the limit.
  - M6. The contract exposes every `series.*` procedure in `openapi.json` with its method and path (design → oRPC procedures).
- **MUST NOT**:
  - N1. `series.create` under a channel that does not exist stores nothing (answers `NOT_FOUND`).
  - N2. `series.update` never writes `planStatus`, `plan`, `reviewRun`, `activeRunId`, `failedTask`, `failedError` or the _plan thread_, even when the series changed since the caller read it.
  - N3. After a delete, no episode row and no value row of the series or of its episodes is left, and `series.get` answers `NOT_FOUND`.
  - N4. A refused create or update writes nothing.

#### Scenario REQ-series-001.S1: Create, list, update and fetch a series under an existing channel

Proves: M1, M2, M3
Layers: ut, api-e2e, web-e2e

- **Given** an existing channel `ch_1`
- **When** the owner calls `series.create` with `{ channelId: "ch_1", title: "Hidden Balance Sheets", topic: "How off-balance-sheet leases distort leverage ratios", episodeCount: 4 }`
- **Then** the series is stored with `channelId: "ch_1"`, `planStatus: "none"`, `plan: null`, no episodes and `episodeCount: 4`
- **And** `series.list({ channelId: "ch_1" })` includes it
- **And** `series.update({ seriesId, title: "Balance Sheet Traps", episodeCount: 6 })` stores those fields, advances `updatedAt` and answers the stored series

#### Scenario REQ-series-001.S2: Creating a series under a nonexistent channel returns Not Found

Proves: N1
Layers: ut, api-e2e

- **Given** no channel `ch_missing` exists
- **When** the owner calls `series.create({ channelId: "ch_missing", title: "Orphan Series" })`
- **Then** the API answers `NOT_FOUND`
- **And** no series row exists for `ch_missing`

#### Scenario REQ-series-001.S3: Deleting a series cascades its episodes and custom field values (Postgres)

Proves: M4, N3
Layers: it, api-e2e, web-e2e

- **Given** series `ser_1` on channel `ch_1` with 3 episodes, a saved `series`-level value row and an `episode`-level value row for one of its episodes
- **When** the owner calls `series.delete({ seriesId: "ser_1" })`
- **Then** the answer is `{ ok: true }` and `series.get({ seriesId: "ser_1" })` answers `NOT_FOUND`
- **And** no `episodes` row and no `custom_field_values` row of `ser_1` or its episodes is left

#### Scenario REQ-series-001.S4: Invalid input is refused and writes nothing

Proves: M5, N4
Layers: ut, api-e2e

- **Given** channel `ch_1` and series `ser_1` titled `"Kept"`
- **When** the owner creates a series with an empty title, or updates `ser_1` with `episodeCount: 21`
- **Then** each call answers `BAD_REQUEST` naming the limit
- **And** no series was created and `ser_1` is unchanged

#### Scenario REQ-series-001.S5: Update writes only the metadata it names

Proves: M3, N2
Layers: ut, api-e2e

- **Given** series `ser_1` in `planStatus: "drafting"` with active run `run_1`, a draft `plan` and `failedTask: null`
- **When** the owner calls `series.update({ seriesId: "ser_1", title: "Renamed" })` with a stale copy that still says `planStatus: "none"`
- **Then** the stored title is `"Renamed"`
- **And** `planStatus`, `plan`, `reviewRun`, `activeRunId`, `failedTask`, `failedError`, `topic` and `episodeCount` are unchanged

#### Scenario REQ-series-001.S6: The contract exposes every series procedure

Proves: M5, M6
Layers: ut

- **Given** the contract package
- **When** its schemas validate series inputs and `openapi.json` is generated
- **Then** out-of-limit titles, topics and episode counts fail validation
- **And** every `series.*` procedure of design → oRPC procedures has its path and method

#### Scenario REQ-series-001.S7: Field writes race with Series deletion

Proves: M4, N3
Layers: it

- **Given** a Series and a planned Episode with valid custom-field definitions
- **When** a series or episode field save and Series deletion race, or a stale save addresses a deleted or different-channel Series or Episode
- **Then** a save after deletion or against the wrong channel is refused as not found, and a save before deletion is removed by the deletion
- **And** no custom-field values remain for the deleted Series or its Episodes

---

### REQ-series-002: Series custom fields integration and prompt scoping

- **v3 sources**: `[REQ-custom-fields]`, `[DES-given-fields]`, `[REQ-lean-description]`, `[REQ-call-economy]`
- **Description**: Series reuse Stage 1's `custom_field_values` (`entity_level: "series"`, `entity_id: series.id`) and the channel's `fieldDefinitions`. `series.get` returns the channel's active `series`-level definitions with the series' saved values. A plan job is given the lean channel brief and only the fields _given to_ the channel's `series-plan` output type.
- **MUST**:
  - M1. `series.get` answers the channel's active (not removed) `series`-level `fieldDefinitions` and the series' saved `fieldValues`.
  - M3. The server chooses the actor: HTTP writes are owner writes; internal writes carry an owner or agent actor. An owner can set or clear either kind, and an agent can set or clear `ai` fields.
  - M4. Under the definition lock an agent patch addressing any owner field is rejected in full with `FieldOwnerOnlyError`, code `FIELD_OWNER_ONLY`, and the offending keys. The owner's ai value remains until an agent rewrites it.
  - M2. The job payload of `startPlan` / `reworkPlan` carries `channelBrief` built by `formatChannelBrief(channel)` and `customFields` holding exactly the non-empty values of active `series`- and `channel`-level fields whose `givenTo` includes the `series-plan` output type id.
- **MUST NOT**:
  - N1. A soft-removed definition is never returned by `series.get`.
  - N2. A field whose `givenTo` does not include the `series-plan` output type never appears in a job payload.

#### Scenario REQ-series-002.S1: Series detail exposes active series-level custom field definitions and values

Proves: M1, N1
Layers: ut, api-e2e, web-e2e

- **Given** channel `ch_1` defines an active `series` field `target_audience` (`givenTo: [seriesPlanTypeId]`) and a soft-removed `series` field `old_note`
- **And** the owner saved `{ target_audience: "Retail investors" }` for `level: "series"`, `entityId: "ser_1"`
- **When** `series.get({ seriesId: "ser_1" })` is called
- **Then** `fieldDefinitions` contains `target_audience` and not `old_note`
- **And** `fieldValues` equals `{ target_audience: "Retail investors" }`

#### Scenario REQ-series-002.S2: Starting a series plan passes only the lean brief and givenTo-scoped fields

Proves: M2, N2
Layers: ut

- **Given** channel `ch_1` has `series` fields `target_audience` (`givenTo: [seriesPlanTypeId]`) and `internal_memo` (`givenTo: []`), both with saved values on `ser_1`
- **When** the owner calls `series.startPlan({ seriesId: "ser_1" })`
- **Then** the enqueued `series-plan:start` payload carries the lean `channelBrief` and `target_audience` in `customFields`
- **And** `internal_memo` is not in the payload

#### Scenario REQ-series-002.S3: Trusted actor gates series field writes

Proves: M3, M4
Layers: ut, it

- **Given** active series fields `ai-note` filled by ai and `owner-note` filled by owner
- **When** the owner sets either field and the agent later sets or clears `ai-note`
- **Then** the writes succeed and each stored value remains until replaced or cleared
- **When** the agent sets or clears `owner-note` alone or in a mixed patch
- **Then** the entire patch fails with `FieldOwnerOnlyError`, code `FIELD_OWNER_ONLY`, identifying `owner-note`, and stored values are unchanged

#### Scenario REQ-series-002.S4: Definition change races an agent write

Proves: M3, M4
Layers: it

- **Given** `ai-note` is filled by ai
- **When** its definition changes to owner concurrently with an agent patch
- **Then** the write either commits fully before the definition change or is wholly rejected after it, under the same lock

---

### REQ-series-003: Channel output plan readiness gate and allowed start states

- **v3 sources**: `[REQ-output-driven]`, `[DES-plan-valid]`, `[RULE-checklist-gate]`
- **Description**: A series cannot start AI planning unless its channel's output plan passes Stage 1's `validateOutputPlan`. A fresh plan is started only from `none` or `failed`; a series that already has a proposed or approved plan is changed with Rework (`REQ-series-009`), and a drafting series already has a run.
- **MUST**:
  - M1. `startPlan` and `reworkPlan` on a series whose channel plan is invalid answer `BAD_REQUEST` carrying `planValidation.refusal` (for example `"No outputs"`).
  - M2. `startPlan` is allowed only when the _locked_ series is in `none` or `failed`; in `drafting`, `proposed` or `approved` it answers `CONFLICT`.
- **MUST NOT**:
  - N1. A refused `startPlan` enqueues no job, creates no run row and no event, and leaves `planStatus` unchanged.

#### Scenario REQ-series-003.S1: Refuse starting a series plan when the channel has no outputs

Proves: M1, N1
Layers: ut, api-e2e

- **Given** a custom channel `ch_custom` with an empty output plan (`planValidation.refusal === "No outputs"`) and a series `ser_custom` under it
- **When** the owner calls `series.startPlan({ seriesId: "ser_custom" })`
- **Then** the API answers `BAD_REQUEST` whose message includes `"No outputs"`
- **And** no job is enqueued, no run exists and `ser_custom.planStatus` is still `"none"`

#### Scenario REQ-series-003.S2: Refuse starting a series plan while it is already drafting

Proves: M2, N1
Layers: ut, api-e2e

- **Given** series `ser_1` whose plan run was started (`planStatus: "drafting"`)
- **When** the owner calls `series.startPlan({ seriesId: "ser_1" })` again
- **Then** the API answers `CONFLICT`
- **And** exactly one start job and one run exist

#### Scenario REQ-series-003.S3: Refuse a fresh start on a proposed or approved plan

Proves: M2, N1
Layers: ut, api-e2e

- **Given** series `ser_p` in `proposed` (paused run `run_p`) and series `ser_a` in `approved`
- **When** the owner calls `series.startPlan` on each
- **Then** each answers `CONFLICT` with a message naming Rework
- **And** no job is enqueued, no run is created, `run_p` is still `awaiting_approval` and both series keep their status

#### Scenario REQ-series-003.S4: A fresh start is allowed after a failure

Proves: M2
Layers: ut, api-e2e

- **Given** `ser_t` failed by a task failure and `ser_c` failed checklist-exhausted
- **When** the owner calls `series.startPlan` on each
- **Then** each is `drafting` on a new run with `mode: "initial"`, `reviewRun: null` and no failure columns

---

### REQ-series-004: Channel activity reflects active series planning and pending approvals

- **v3 sources**: `[REQ-channel-activity]`, `[REQ-no-dead-items]`
- **Description**: `channels.list` and `channels.get` fill `ChannelActivitySummary` from the channel's series.
- **MUST**:
  - M1. `producing` is `true` when at least one series of the channel is `drafting`; `waitingCount` is the number of `proposed` series; `activeItemsCount` is the number of series in `drafting` or `proposed`.
- **MUST NOT**:
  - N1. A deleted series is never counted.

#### Scenario REQ-series-004.S1: Channel activity reports producing and waiting counts from its series

Proves: M1
Layers: ut, api-e2e

- **Given** channel `ch_1` has one series in `drafting`, two in `proposed` and one in `approved`
- **When** `channels.get({ channelId: "ch_1" })` and `channels.list()` are called
- **Then** `activity` for `ch_1` is `{ producing: true, waitingCount: 2, activeItemsCount: 3 }`

#### Scenario REQ-series-004.S2: A deleted series no longer counts as activity

Proves: N1
Layers: ut, api-e2e

- **Given** channel `ch_1` whose only series is `drafting`
- **When** the owner deletes that series
- **Then** `channels.get({ channelId: "ch_1" }).activity` is `{ producing: false, waitingCount: 0, activeItemsCount: 0 }`
