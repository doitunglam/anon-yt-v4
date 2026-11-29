# Capability: Channel Management

Terms in _italics_ are defined in `design.md` → Definitions.

## Requirements

### REQ-channel-001: Create channel with niche preset or custom empty plan

- **v3 sources**: `[REQ-niche-presets]`, `[REQ-output-driven]`, `[DES-niche-start]`, `[DEF-preset]`
- **Description**: Creating a channel requires a `name` and a `niche` (`finance` or `custom`), with optional `description` and `language` (default `'English'`). Selecting `finance` initializes the channel's output plan from the Finance preset; selecting `custom` initializes the channel with an empty output plan (`types: []`, `salvage: 'ai'`).

**MUST**

- M1. `niche: "finance"` persists a channel whose output plan is the 14-type Finance preset, every output type with its own id, and `planValidation` `{ valid: true, refusal: null }`.
- M2. `niche: "custom"` persists a channel with `outputPlan` `{ types: [], salvage: "ai" }` and `planValidation` `{ valid: false, refusal: "No outputs" }`.
- M3. `name` is stored trimmed; `language` defaults to `"English"` when omitted or blank.

**MUST NOT**

- N1. A blank (empty or whitespace-only) `name` MUST NOT create a channel: the call is rejected with `"Channel name is required"` and `channels.list` is unchanged.
- N2. Two channels created from the same preset MUST NOT share any output-type id.

#### Scenario REQ-channel-001.S1: Create a finance channel from preset

- **Proves**: M1, M3
- **Given** no channel named "Anon Analyst" exists
- **When** the owner calls `channels.create` with `{ name: "  Anon Analyst ", niche: "finance", description: "Plain-English breakdowns of public filings and market mechanics." }`
- **Then** the channel is persisted with `name: "Anon Analyst"`, `niche: "finance"`, `language: "English"`, and the Finance output plan whose output-type ids are unique
- **And** `planValidation.valid` is `true` with `planValidation.refusal` equal to `null`

#### Scenario REQ-channel-001.S2: Create a custom channel with an empty output plan

- **Proves**: M2
- **Given** the owner chooses `niche: "custom"`
- **When** the owner calls `channels.create` with `{ name: "Lab Channel", niche: "custom" }`
- **Then** the channel is persisted with `outputPlan.types` empty (`[]`) and `outputPlan.salvage` equal to `"ai"`
- **And** `planValidation.valid` is `false` with `planValidation.refusal` equal to `"No outputs"`

#### Scenario REQ-channel-001.S3: A blank name creates nothing

- **Proves**: N1
- **Given** one channel exists
- **When** the owner calls `channels.create` with `{ name: "   ", niche: "finance" }`
- **Then** the call is rejected with `"Channel name is required"`
- **And** `channels.list` still returns exactly the one channel

#### Scenario REQ-channel-001.S4: Two finance channels never share output-type ids

- **Proves**: N2
- **Given** no channels exist
- **When** the owner creates two `finance` channels
- **Then** the two output plans have no output-type id in common

---

### REQ-channel-002: Lean channel description and metadata CRUD

- **v3 sources**: `[REQ-lean-description]`, `[DEF-channel-description]`, `[REQ-easy-ui]`
- **Description**: Channels can be listed, fetched by ID, and updated (`name`, `description`, `language`). The channel description must remain lean: after trimming, at most 500 _characters_ and at most 3 _sentences_.

**MUST**

- M1. `channels.update` changes exactly the fields it is given (`name`, `description`, `language`), stores them trimmed, and advances `updatedAt`.
- M2. A description is accepted iff, after trimming, it has at most 500 _characters_ and at most 3 _sentences_; otherwise the call is rejected with `"Description must be lean (at most 3 sentences and 500 characters)"`.
- M3. Every channel operation on a channel id that does not exist (`get`, `update`, `delete`, `updateOutputPlan`, `setStepReview`, `setFieldDefinitions`, `getFieldValues`, `setFieldValues`) fails with `NOT_FOUND`.

**MUST NOT**

- N1. A period inside a number (`2.5`, `2,400.50`), in _dotted initials_ (`U.S.`, `e.g.`) or ending a _listed abbreviation_ (`Inc.`, `vs.`) MUST NOT be counted as a sentence end.
- N2. A description of 4 or more _sentences_ MUST NOT be accepted, including sentences ended by `?`, `!`, `…`, `...`, or a terminator followed by a closing quote or bracket.
- N3. `channels.update` MUST NOT change a field it was not given.
- N4. A rejected update MUST NOT change the stored channel (all columns and `updatedAt` unchanged).
- N5. The contract schema (`LeanDescriptionSchema`, used by the web) and the API (`validateLeanDescription`) MUST NOT disagree on any description.

#### Scenario REQ-channel-002.S1: Update channel name, language, and lean description

- **Proves**: M1
- **Given** an existing channel with `id: ch_1`
- **When** the owner calls `channels.update` with `{ channelId: "ch_1", name: "Macro Brief ", language: "English", description: "Weekly macro explainers. Built from primary filings." }`
- **Then** `channels.get({ channelId: "ch_1" })` returns `name: "Macro Brief"`, the given `language` and `description`, and `updatedAt` advances

#### Scenario REQ-channel-002.S2: Decimals and abbreviations are not sentence ends

- **Proves**: M2, N1
- **Given** the descriptions `"The S&P 500 fell 2.5% on Friday. Bonds rallied."`, `"Rates rose 0.25 pts. CPI hit 3.1%. Gold at 2,400.50."`, `"U.S. CPI hit 3.1% vs. 2.9% expected. Core PCE was 2.8%. Fed held at 5.25%."` and `"Covers S&P 500, e.g. Apple Inc. filings, in plain English."`
- **When** each is counted and validated
- **Then** they count 2, 3, 3 and 1 _sentences_ and every one is accepted

#### Scenario REQ-channel-002.S3: Four or more sentences are rejected and nothing changes

- **Proves**: M2, N2, N4
- **Given** channel `ch_1` with description `"Short."`
- **When** the owner calls `channels.update` with each of `"CPI hit 3.1%. PCE hit 2.8%. GDP grew 2.1%. Jobs beat."`, `"Up? Down! Flat. Again."`, `They said "buy." We said "sell." Rates fell. Then rose.`, `"Wait… Rates fell. Then rose. Again."` and `"Wait... Rates fell. Then rose. Again."`
- **Then** every call is rejected with the lean-description error
- **And** the stored channel (description, name, language, `updatedAt`) is unchanged after each call

#### Scenario REQ-channel-002.S4: A description over 500 characters is rejected

- **Proves**: M2, N4
- **Given** channel `ch_1`
- **When** the owner calls `channels.update` with a one-sentence description of 501 characters, and then with one of exactly 500 characters
- **Then** the 501-character call is rejected with the lean-description error and leaves the channel unchanged
- **And** the 500-character call is accepted

#### Scenario REQ-channel-002.S5: A partial update leaves other fields alone

- **Proves**: N3
- **Given** channel `ch_1` with `name: "Anon Analyst"`, `description: "Filings explained."`, `language: "English"`
- **When** the owner calls `channels.update({ channelId: "ch_1", language: "German" })`
- **Then** `language` is `"German"` and `name` and `description` are unchanged

#### Scenario REQ-channel-002.S6: Every operation on a nonexistent channel returns Not Found

- **Proves**: M3
- **Given** no channel with `id: ch_missing` exists
- **When** the owner calls each channel operation listed in M3 with `channelId: "ch_missing"`
- **Then** every call fails with `ChannelNotFoundError`, which the API maps to the oRPC `NOT_FOUND` error
- **And** no channel and no `custom_field_values` row is created

#### Scenario REQ-channel-002.S7: Web and API count sentences the same way

- **Proves**: N5
- **Given** the description corpus of `REQ-channel-002.S2` and `REQ-channel-002.S3`
- **When** each description is checked with `LeanDescriptionSchema.safeParse` and with `validateLeanDescription`
- **Then** both accept exactly the same descriptions

---

### REQ-channel-003: Delete channel cascades its plan and custom field values

- **v3 sources**: `[DES-output-plan-shape]`, `[REQ-no-lost-work]`, `[REQ-no-dead-items]`
- **Description**: Deleting a channel removes the channel record, its output plan, its field definitions, and every stored custom field value of that channel at every level (`channel`, `series`, `episode`). Stage 1 has no series, episodes or production runs (see design → Concurrency for the rule that binds Stage 2).

**MUST**

- M1. `channels.delete` of an existing channel returns `{ ok: true }`; afterwards `channels.get` fails with `NOT_FOUND` and `channels.list` no longer lists it.
- M2. In Postgres, deleting the channel deletes every `custom_field_values` row of that channel at all three levels (the FK `ON DELETE CASCADE`).
- M3. `channels.delete` of a channel that does not exist fails with `NOT_FOUND`.

**MUST NOT**

- N1. A deleted channel MUST NOT leave any `custom_field_values` row behind, at any level.
- N2. Deleting one channel MUST NOT change another channel or its values.

#### Scenario REQ-channel-003.S1: Delete an existing channel

- **Proves**: M1
- **Given** an existing channel `ch_1` with output types and saved custom field values
- **When** the owner calls `channels.delete({ channelId: "ch_1" })`
- **Then** the response is `{ ok: true }`
- **And** `channels.get({ channelId: "ch_1" })` returns `NOT_FOUND` and `channels.list` does not include `ch_1`
- **And** `channels.getFieldValues` for `ch_1` and a second `channels.delete({ channelId: "ch_1" })` both fail with `NOT_FOUND`

#### Scenario REQ-channel-003.S2: Postgres cascade removes values at every level and nothing else

- **Proves**: M2, N1, N2
- **Given** in Postgres, channel `ch_1` has values at `channel`, `series` (`se_1`) and `episode` (`ep_1`) level, and channel `ch_2` has a channel-level value
- **When** the owner deletes `ch_1`
- **Then** no `custom_field_values` row with `channel_id = ch_1` remains
- **And** `ch_2` and its value row are unchanged

#### Scenario REQ-channel-003.S3: Deleting a nonexistent channel is Not Found

- **Proves**: M3
- **Given** channel `ch_1` exists and `ch_missing` does not
- **When** the owner calls `channels.delete({ channelId: "ch_missing" })`
- **Then** the call fails with `NOT_FOUND`
- **And** `ch_1` is unchanged
