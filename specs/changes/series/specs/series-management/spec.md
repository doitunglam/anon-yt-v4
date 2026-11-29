# Capability: Series Management

## Requirements

### REQ-series-001: Series CRUD under a channel

- **v3 sources**: `[DEF-series]`, `[DEF-channel]`
- **Description**: A series belongs to one channel and holds a `title` (trimmed, 1–160 chars), an optional `topic` / seed prompt (trimmed, ≤ 2000 chars), and a target `episodeCount` (integer 1–20, default `5`). Owners can create (`series.create`), list per channel (`series.list`), get (`series.get`), update (`series.update`), and delete (`series.delete`) series. Deleting a series cascades its planned episodes and its `custom_field_values` rows (for the series and its episodes). Deleting a channel cascades its series.

#### Scenario: Create, list, update, and fetch a series under an existing channel

- **Given** an existing channel `ch_1`
- **When** the owner calls `series.create` with `{ channelId: "ch_1", title: "Hidden Balance Sheets", topic: "How off-balance-sheet leases distort leverage ratios", episodeCount: 4 }`
- **Then** the series is persisted with `channelId: "ch_1"`, `planStatus: "none"`, `plan: null`, `episodes: []`, and `episodeCount: 4`
- **And** `series.list({ channelId: "ch_1" })` includes the new series summary
- **And** calling `series.update` with `{ seriesId, title: "Balance Sheet Traps", episodeCount: 6 }` updates those fields and advances `updatedAt`

#### Scenario: Creating a series under a nonexistent channel returns Not Found

- **Given** no channel `ch_missing` exists
- **When** the owner calls `series.create` with `{ channelId: "ch_missing", title: "Orphan Series" }`
- **Then** the API responds with a `NOT_FOUND` oRPC error

#### Scenario: Deleting a series cascades its planned episodes and custom field values

- **Given** a series `ser_1` on channel `ch_1` with planned episodes and saved `series`-level custom field values
- **When** the owner calls `series.delete({ seriesId: "ser_1" })`
- **Then** the response is `{ ok: true }`
- **And** `series.get({ seriesId: "ser_1" })` returns `NOT_FOUND`
- **And** all `episodes` rows for `ser_1` and `custom_field_values` rows for `ser_1` are deleted

---

### REQ-series-002: Series custom fields integration and prompt scoping

- **v3 sources**: `[REQ-custom-fields]`, `[DES-given-fields]`, `[REQ-lean-description]`
- **Description**: Series reuse Stage 1's `custom_field_values` table (`entity_level: "series"`, `entity_id: series.id`) and channel `fieldDefinitions`. `series.get` returns the channel's active (non-removed) `series`-level `fieldDefinitions` alongside the series' saved `fieldValues`. When a series plan job is enqueued, the API builds the planner context using Stage 1's `formatChannelBrief(channel)` and `projectGivenCustomFields(channel.fieldDefinitions, 'series', fieldValues, [seriesPlanOutputType.id])` so only `series`-level custom fields explicitly `givenTo` the channel's `series-plan` output type are passed to the model.

#### Scenario: Series detail exposes active series-level custom field definitions and values

- **Given** channel `ch_1` defines an active `series` field `target_audience` (`givenTo: [seriesPlanTypeId]`) and a soft-removed `series` field `old_note`
- **And** the owner saved `{ target_audience: "Retail investors" }` via `channels.setFieldValues` for `level: "series"`, `entityId: "ser_1"`
- **When** `series.get({ seriesId: "ser_1" })` is called
- **Then** `fieldDefinitions` contains `target_audience` and excludes `old_note`
- **And** `fieldValues` equals `{ target_audience: "Retail investors" }`

#### Scenario: Starting a series plan passes only lean channel brief and givenTo-scoped series fields

- **Given** channel `ch_1` has two `series` fields: `target_audience` (`givenTo: [seriesPlanTypeId]`) and `internal_memo` (`givenTo: []`)
- **And** series `ser_1` has values saved for both fields
- **When** the owner calls `series.startPlan({ seriesId: "ser_1" })`
- **Then** the enqueued `series-plan:start` job payload carries the lean `channelBrief` and includes `target_audience` in `customFields`
- **And** `internal_memo` is excluded from the job payload

---

### REQ-series-003: Channel output plan readiness gate before planning

- **v3 sources**: `[REQ-output-driven]`, `[DES-plan-valid]`
- **Description**: A series cannot start AI planning unless its owning channel's output plan passes Stage 1's `validateOutputPlan(channel.outputPlan, channel.fieldDefinitions)`. If invalid (for example, an empty `custom` channel plan or a plan missing `series-plan`), `series.startPlan` refuses with a `BAD_REQUEST` error carrying `planValidation.refusal` and enqueues no job.

#### Scenario: Refuse starting a series plan when channel has no outputs

- **Given** a custom channel `ch_custom` with an empty output plan (`planValidation.refusal === "No outputs"`)
- **And** a series `ser_custom` under `ch_custom`
- **When** the owner calls `series.startPlan({ seriesId: "ser_custom" })`
- **Then** the API responds with `BAD_REQUEST` whose message includes `"No outputs"`
- **And** no BullMQ job is enqueued and `ser_custom.planStatus` remains `"none"`

#### Scenario: Refuse starting a series plan while another plan job is already drafting

- **Given** a series `ser_1` whose `planStatus` is `"drafting"`
- **When** the owner calls `series.startPlan({ seriesId: "ser_1" })`
- **Then** the API responds with `CONFLICT` and does not enqueue a duplicate job

---

### REQ-series-004: Channel activity reflects active series planning and pending approvals

- **v3 sources**: `[REQ-channel-activity]`
- **Description**: `channels.list` and `channels.get` populate `ChannelActivitySummary` from the channel's series: `producing` is `true` when at least one series on the channel has `planStatus === "drafting"`; `waitingCount` equals the number of series with `planStatus === "proposed"`; and `activeItemsCount` equals the number of series with `planStatus` in `["drafting", "proposed"]`.

#### Scenario: Channel activity reports producing and waiting counts from its series

- **Given** channel `ch_1` has one series in `planStatus: "drafting"`, two series in `planStatus: "proposed"`, and one series in `planStatus: "approved"`
- **When** `channels.get({ channelId: "ch_1" })` and `channels.list()` are called
- **Then** `activity` for `ch_1` reports `{ producing: true, waitingCount: 2, activeItemsCount: 3 }`
