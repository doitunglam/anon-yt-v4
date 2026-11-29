# Capability: Channel Management

## Requirements

### REQ-channel-001: Create channel with niche preset or custom empty plan

- **v3 sources**: `[REQ-niche-presets]`, `[REQ-output-driven]`, `[DES-niche-start]`, `[DEF-preset]`
- **Description**: Creating a channel requires a `name` and a `niche` (`finance` or `custom`), with optional `description` and `language` (default `'English'`). Selecting `finance` initializes the channel's output plan from the Finance preset; selecting `custom` initializes the channel with an empty output plan (`types: []`, `salvage: 'ai'`).

#### Scenario: Create a finance channel from preset

- **Given** no channel named "Anon Analyst" exists
- **When** the owner calls `channels.create` with `{ name: "Anon Analyst", niche: "finance", description: "Plain-English breakdowns of public filings and market mechanics." }`
- **Then** the channel is persisted with `niche: "finance"`, `language: "English"`, and a populated Finance output plan containing unique output-type IDs across all five steps
- **And** `planValidation.valid` is `true` with `planValidation.refusal` equal to `null`

#### Scenario: Create a custom channel with an empty output plan

- **Given** the owner chooses `niche: "custom"`
- **When** the owner calls `channels.create` with `{ name: "Lab Channel", niche: "custom" }`
- **Then** the channel is persisted with `outputPlan.types` empty (`[]`) and `outputPlan.salvage` equal to `"ai"`
- **And** `planValidation.valid` is `false` with `planValidation.refusal` equal to `"No outputs"`

---

### REQ-channel-002: Lean channel description and metadata CRUD

- **v3 sources**: `[REQ-lean-description]`, `[DEF-channel-description]`
- **Description**: Channels can be listed, fetched by ID, and updated (`name`, `description`, `language`). The channel description must remain lean: trimmed, at most 500 characters, and at most 3 sentences.

#### Scenario: Update channel name, language, and lean description

- **Given** an existing channel with `id: ch_1`
- **When** the owner calls `channels.update` with `{ channelId: "ch_1", name: "Macro Brief", language: "English", description: "Weekly macro explainers. Built from primary filings." }`
- **Then** `channels.get({ channelId: "ch_1" })` returns the updated `name`, `language`, and `description`, and `updatedAt` advances

#### Scenario: Reject an overly long or verbose channel description

- **Given** an existing channel with `id: ch_1`
- **When** the owner calls `channels.update` with a `description` containing 4 sentences (or exceeding 500 characters)
- **Then** the request is rejected with a validation error explaining that the description must be lean (at most 3 sentences and 500 characters)

#### Scenario: Requesting a nonexistent channel returns Not Found

- **Given** no channel with `id: ch_missing` exists
- **When** the owner calls `channels.get({ channelId: "ch_missing" })`
- **Then** the API responds with a `NOT_FOUND` oRPC error

---

### REQ-channel-003: Delete channel cascades its plan and custom field values

- **v3 sources**: `[REQ-lean-description]`, `[DES-output-plan-shape]`
- **Description**: Deleting a channel removes the channel record, its output plan, its field definitions, and all stored custom field values associated with that channel.

#### Scenario: Delete an existing channel

- **Given** an existing channel `ch_1` with output types and saved custom field values
- **When** the owner calls `channels.delete({ channelId: "ch_1" })`
- **Then** the response is `{ ok: true }`
- **And** `channels.get({ channelId: "ch_1" })` returns `NOT_FOUND`
- **And** all `custom_field_values` rows for `ch_1` are deleted
