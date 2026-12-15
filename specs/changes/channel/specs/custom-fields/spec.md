# Capability: Custom Fields

Terms in _italics_ are defined in `design.md` → Definitions.

## Requirements

### REQ-channel-009: Define and edit custom fields per level (`channel`, `series`, `episode`)

- **v3 sources**: `[REQ-custom-fields]`, `[DEF-custom-field]`, `[DES-field-shape]`, `[DES-channel-fields]`
- **Description**: A channel holds custom field definitions scoped to three levels: `channel`, `series`, and `episode`. Each definition has an immutable slug `key` generated from its initial `label` (lower-kebab ASCII, `'field'` fallback, `-2`/`-3` deduplicated across all keys on the channel including removed ones), `label`, `level`, `kind` (`text` | `lines`), `filledBy` (`owner` | `ai`), `instruction`, `givenTo` (array of `outputTypeId`s; empty means _given to all_), and `removed` (boolean). Channel-level fields must have `filledBy: "owner"`, and every newly named `givenTo` ID must reference an output type in the channel's plan.

**MUST**

- M1. A new definition (no `key`, or a `key` not on the channel) gets the slug of its label, deduplicated against every key on the channel at every level, including removed definitions.
- M2. A `channel`-level definition with `filledBy: "ai"` is rejected with `"Channel fields are filled by you"`.
- M3. A `givenTo` id that is not an output type of the plan (and was not already stored on that definition) is rejected with `"No output <id>"`.

**MUST NOT**

- N1. One payload that lists the same `key` twice MUST NOT be stored: it is rejected with `"Field <key> listed twice"`.
- N2. A rejected `channels.setFieldDefinitions` MUST NOT change any stored definition or `updatedAt`.
- N3. A new definition MUST NOT reuse the key of an existing definition, removed ones included.

#### Scenario REQ-channel-009.S1: Add channel and series custom field definitions with auto-slugged keys

- **Proves**: M1, N3
- **Layers**: ut, api-e2e
- **Given** a finance channel `ch_1`
- **When** the owner calls `channels.setFieldDefinitions` for `level: "channel"` with `[{ label: "Target Audience", kind: "text", filledBy: "owner", instruction: "Who watches", givenTo: [] }]`
- **Then** the saved definition gets `key: "target-audience"`, `removed: false`
- **And** adding a second field with label `"Target Audience"` on `level: "series"` generates `key: "target-audience-2"`

#### Scenario REQ-channel-009.S2: Reject AI-filled definition at the channel level

- **Proves**: M2, N2
- **Layers**: ut, api-e2e
- **Given** an existing channel `ch_1` with one channel-level field
- **When** the owner calls `channels.setFieldDefinitions` for `level: "channel"` with `filledBy: "ai"`
- **Then** the request is rejected with error `"Channel fields are filled by you"`
- **And** the stored definitions and `updatedAt` are unchanged

#### Scenario REQ-channel-009.S3: Reject unknown outputTypeId in givenTo

- **Proves**: M3, N2
- **Layers**: ut, api-e2e
- **Given** an existing channel `ch_1`
- **When** the owner calls `channels.setFieldDefinitions` with `givenTo: ["nonexistent-output-id"]`
- **Then** the request is rejected with error `"No output nonexistent-output-id"`
- **And** the stored definitions are unchanged

#### Scenario REQ-channel-009.S4: A payload listing one key twice is rejected

- **Proves**: N1, N2
- **Layers**: ut, api-e2e
- **Given** channel `ch_1` with active episode field `key: "hook"` and removed episode field `key: "old-hook"`
- **When** the owner calls `channels.setFieldDefinitions` for `level: "episode"` with two definitions both carrying `key: "hook"` (labels `"Hook"` and `"Hook copy"`), then with `key: "old-hook"` twice, then with a new `key: "fresh"` twice
- **Then** each call is rejected with `"Field <key> listed twice"` (`hook`, `old-hook`, `fresh`)
- **And** after each call the stored definitions and `updatedAt` are unchanged

---

### REQ-channel-010: Soft-remove and restore custom field definitions without losing values

- **v3 sources**: `[REQ-custom-fields]`, `[DES-field-shape]`, `[DES-fields-untouched]`, `[REQ-no-lost-work]`
- **Description**: Omitting a previously saved field definition when calling `channels.setFieldDefinitions` marks it `removed: true` rather than deleting it, leaving all existing entity values untouched in storage. Re-supplying that `key` restores the definition (`removed: false`) and makes the preserved values visible again. Renaming a definition's `label` preserves its `key` and existing values.

**MUST**

- M1. A definition of the saved level that the payload omits gets `removed: true` and stays removed on later saves that also omit it.
- M2. Re-supplying a removed definition's `key` restores it (`removed: false`) with the supplied label, kind, filledBy, instruction and givenTo.
- M3. Renaming (same `key`, new `label`) keeps the `key`.

**MUST NOT**

- N1. Removing, restoring or renaming a definition MUST NOT delete or change any stored value.
- N2. Saving one level MUST NOT change the definitions of another level.

#### Scenario REQ-channel-010.S1: Removing a field hides it but preserves stored values; restoring brings them back

- **Proves**: M1, M2, N1
- **Layers**: ut, api-e2e, web-e2e
- **Given** channel `ch_1` has an active channel-level field `key: "tagline"` with stored value `"Follow the money"`
- **When** the owner calls `channels.setFieldDefinitions` for `level: "channel"` with `definitions: []`, twice
- **Then** the `"tagline"` definition is marked `removed: true` after both calls
- **And** the stored value `"Follow the money"` remains in `custom_field_values`
- **When** the owner later calls `channels.setFieldDefinitions` for `level: "channel"` including `{ key: "tagline", label: "Channel Tagline", kind: "text", filledBy: "owner", instruction: "", givenTo: [] }`
- **Then** `"tagline"` is restored with `removed: false`, updated label `"Channel Tagline"`, and `channels.getFieldValues` still returns `{ tagline: "Follow the money" }`

#### Scenario REQ-channel-010.S2: Renaming keeps the key and the value

- **Proves**: M3, N1
- **Layers**: ut
- **Given** episode field `key: "key-tickers"`, label `"Key Tickers"`, with value `["NVDA"]` on `ep_1`
- **When** the owner saves it with label `"Tickers"`
- **Then** the definition keeps `key: "key-tickers"` and `ep_1` still has `{ "key-tickers": ["NVDA"] }`

#### Scenario REQ-channel-010.S3: Saving one level leaves other levels alone

- **Proves**: N2
- **Layers**: ut
- **Given** channel `ch_1` with one active field at each of `channel`, `series` and `episode`, and one removed `series` field
- **When** the owner saves the `episode` level with `definitions: []`
- **Then** only the episode field becomes removed; the channel and both series definitions (active and removed) are deep-equal to before

---

### REQ-channel-011: Fill and clear custom field values by owner

- **v3 sources**: `[REQ-custom-fields]`, `[DES-field-values]`, `[DES-fields-actions]`, `[REQ-no-lost-work]`
- **Description**: The owner can read and update custom field values for any entity level (`channel`, `series`, `episode`) via `channels.getFieldValues` and `channels.setFieldValues`. Updates merge into existing values; setting a key to `null` clears that key. Round 3 (D3/D4): the merge happens on the values as stored when the write commits (read under the _row lock_), it touches only the keys the patch names, `null` deletes the key from storage on every backend, and the response is the stored map after the write. The API rejects keys that do not match an active (non-removed) definition for that level (`"No field <key>"`) and rejects values whose type mismatches the field's `kind` (`"<label> takes text"` or `"<label> takes lines"`).

**MUST**

- M1. `setFieldValues` merges only the keys named in the patch into the values of that entity as stored when it commits (read under the _row lock_, design → Concurrency rule 9); `getFieldValues` returns the merged map.
- M2. A `null` in the patch deletes that key from storage, on every backend (Postgres and in memory); a later `getFieldValues` does not return it.
- M3. A key without an active definition of that level is rejected with `"No field <key>"`.
- M4. A value of the wrong kind is rejected with `"<label> takes text"` / `"<label> takes lines"`.
- M6. HTTP value writes are owner writes; no client-supplied actor controls the server actor. Internal agent writes addressing owner-filled fields are rejected atomically with `FieldOwnerOnlyError` (code `FIELD_OWNER_ONLY`) naming the offending keys.
- M5. The response `values` of `setFieldValues` is the entity's stored map right after the write (what a `getFieldValues` would return then).

**MUST NOT**

- N1. A patch with any invalid key or value MUST NOT store any of its keys (the whole patch is rejected).
- N2. A value for a removed definition MUST NOT be accepted.
- N3. A patch MUST NOT change keys it does not name.
- N4. The response MUST NOT show values that are not stored (for example `{}` while a cleared key is still stored, or a key's value from before another write committed).

#### Scenario REQ-channel-011.S1: Fill and clear values on channel and episode entities

- **Proves**: M1, M2, N3
- **Layers**: ut, api-e2e
- **Given** channel `ch_1` defines channel field `key: "voice-tone"` (`kind: "text"`) and episode fields `key: "key-tickers"` (`kind: "lines"`, `label: "Key Tickers"`) and `key: "angle"` (`kind: "text"`)
- **When** the owner calls `channels.setFieldValues` for `level: "channel", entityId: "ch_1"` with `{ "voice-tone": "Dry, analytical" }`
- **And** calls `channels.setFieldValues` for `level: "episode", entityId: "ep_1"` with `{ "key-tickers": ["NVDA", "MSFT"], "angle": "Margins" }`
- **Then** `channels.getFieldValues` returns `{ "voice-tone": "Dry, analytical" }` for `ch_1` and both episode values for `ep_1`
- **When** the owner calls `channels.setFieldValues` for `ep_1` with `{ "key-tickers": null }`
- **Then** `"key-tickers"` is removed from `ep_1`'s stored values and `"angle"` is still `"Margins"`

#### Scenario REQ-channel-011.S2: Reject wrong value kind or unknown key

- **Proves**: M3, M4
- **Layers**: ut, api-e2e
- **Given** channel `ch_1` defines episode field `key: "key-tickers"` (`kind: "lines"`, `label: "Key Tickers"`)
- **When** the owner calls `channels.setFieldValues` for `ep_1` with `{ "key-tickers": "NVDA" }` (a string instead of string array)
- **Then** the request is rejected with error `"Key Tickers takes lines"`
- **When** the owner calls `channels.setFieldValues` for `ep_1` with `{ "unknown-key": "x" }`
- **Then** the request is rejected with error `"No field unknown-key"`

#### Scenario REQ-channel-011.S3: A patch with one bad key stores nothing

- **Proves**: N1
- **Layers**: ut, api-e2e
- **Given** `ep_1` has `{ "angle": "Margins" }`
- **When** the owner calls `channels.setFieldValues` for `ep_1` with `{ "angle": "Costs", "key-tickers": "NVDA" }`
- **Then** the call is rejected with `"Key Tickers takes lines"`
- **And** `ep_1` still has exactly `{ "angle": "Margins" }`

#### Scenario REQ-channel-011.S4: A removed field takes no value

- **Proves**: M3, N2
- **Layers**: ut, api-e2e
- **Given** episode field `key: "angle"` has been soft-removed
- **When** the owner calls `channels.setFieldValues` for `ep_1` with `{ "angle": "Costs" }`
- **Then** the call is rejected with `"No field angle"` and `ep_1`'s stored values are unchanged

#### Scenario REQ-channel-011.S5: Clearing a value removes it from storage and the response is what is stored

- **Proves**: M1, M2, M5, N3, N4
- **Layers**: ut, it
- **Given** channel fields `"Tagline"` and `"Sign-off"`, and the channel entity storing `{ tagline: "x", "sign-off": "y" }` (in memory and in Postgres)
- **When** the owner calls `setFieldValues(channel, { tagline: null })`
- **Then** the response `values` is `{ "sign-off": "y" }`
- **And** `getFieldValues` returns exactly `{ "sign-off": "y" }`, and so does `channels.get` as `channelFieldValues`

#### Scenario REQ-channel-011.S6: Channel owner fields reject an agent patch

- **Proves**: M6, N1
- **Layers**: ut, it
- **Given** a channel has an owner-filled field and stored value
- **When** an internal agent sets or clears it
- **Then** the write fails with `FieldOwnerOnlyError`, code `FIELD_OWNER_ONLY`, identifying that key, and the value remains unchanged

#### Scenario REQ-channel-011.S7: Client cannot choose the actor

- **Proves**: M6
- **Layers**: ut
- **Given** the public value-write input includes an `actor` key
- **When** the contract parses it
- **Then** the key is rejected or stripped and cannot influence the server actor

---

### REQ-channel-012: Project lean channel brief and scoped custom field values for prompts

- **v3 sources**: `[REQ-lean-description]`, `[REQ-custom-fields]`, `[DES-given-fields]`, `[DES-field-blocks]`
- **Description**: Domain helpers produce (1) the lean channel brief (`name`, `niche`, `language`, `description`, omitting empty fields) and (2) the labelled map of custom field values (`{ [label]: value }`) for a given level and target output type IDs, including only active (non-removed), non-empty values whose `givenTo` is empty (all) or intersects the target output type IDs. Returns `undefined` when no custom fields apply so prompts without custom fields stay untouched.

**MUST**

- M1. `formatChannelBrief` returns `name`, `niche`, `language`, `description`, trimmed, omitting empty ones.
- M2. `projectGivenCustomFields` returns `{ [label]: value }` for active definitions of the level whose `givenTo` is empty or intersects the target ids.
- M3. It returns `undefined` when no value applies.

**MUST NOT**

- N1. The projection MUST NOT include a removed definition, a definition of another level, or one given only to other outputs; it MUST NOT expose keys, instructions or other definition data.
- N2. The projection MUST NOT include a whitespace-only text value or a `lines` value whose lines are all blank.

#### Scenario REQ-channel-012.S1: Project only active, non-empty, output-scoped custom fields

- **Proves**: M1, M2, M3, N1
- **Layers**: ut
- **Given** channel `ch_1` has definitions:
  - `key: "audience"`, `label: "Audience"`, `givenTo: []`, `removed: false`, value `"Retail investors"`
  - `key: "hook-rule"`, `label: "Hook Rule"`, `givenTo: ["out_script"]`, `removed: false`, value `"Open with a number"`
  - `key: "old-note"`, `label: "Old Note"`, `givenTo: []`, `removed: true`, value `"Legacy"`
- **When** `projectGivenCustomFields` is called for `outputTypeIds: ["out_script"]`
- **Then** it returns `{ Audience: "Retail investors", "Hook Rule": "Open with a number" }`
- **When** `projectGivenCustomFields` is called for `outputTypeIds: ["out_thumb"]`
- **Then** it returns `{ Audience: "Retail investors" }`
- **When** a channel has no active non-empty fields for the target output type
- **Then** `projectGivenCustomFields` returns `undefined`

#### Scenario REQ-channel-012.S2: Blank values are left out

- **Proves**: N2, M3
- **Layers**: ut
- **Given** active fields `"Audience"` (text, value `"   "`) and `"Tickers"` (lines, value `["", "  "]`)
- **When** `projectGivenCustomFields` is called
- **Then** it returns `undefined`

---

### REQ-channel-031: Custom-field presets per niche

- **v3 sources**: `[RULE-type-presets]`, `[RULE-attribute-table]`
- **Description**: Each niche (`finance`, `custom`) defines a custom-field preset (`channel`, `series`, and `episode` definitions, all `filledBy: "owner"` on seed so new channels remain plan-valid without requiring a `fields` output type). `channels.listPresets` returns each niche's `fields` preset alongside its output plan metadata. `channels.create` seeds the new channel's `fieldDefinitions` from its niche's preset using standard key slugging (`slugFieldKey`). Existing channels are not migrated. Inside each attribute-table editor (`Channel fields` in `Edit channel` `Modal`, and `Series and episode fields` in `Edit fields` `Modal`), one-click preset suggestion chips (`Suggested for Finance channels: + House tone`, etc., `UI.presetSuggestionChip`) list every preset definition for the niche whose `key` is not currently active on that table; clicking a chip adds or restores that preset definition by `key` without duplicating existing keys, and saving persists via `channels.setFieldDefinitions` with `baseDefinitions` CAS.

**MUST**

- M1. `channels.listPresets` returns `fields` for both `finance` (3 `channel`, 2 `series`, 3 `episode` definitions) and `custom` (2 `channel`, 1 `series`, 1 `episode` definitions), every `channel`-level and seeded definition having `filledBy: "owner"`.
- M2. `channels.create` seeds `fieldDefinitions` from the chosen niche's preset with auto-slugged keys (`Target Audience` → `target-audience`, etc.).
- M3. Preset suggestion chips (`UI.presetSuggestionChip`) under each attribute table list only the niche's preset definitions not currently active on that level; clicking a chip adds or restores the definition (matching by `key`, restoring soft-removed ones) and saving persists via `channels.setFieldDefinitions` with `baseDefinitions` CAS.
- M4. Every preset field definition of every niche carries a non-empty description (`instruction`, written for the agents, e.g. `Target audience`: `"Who every episode is written for. Agents pick vocabulary and examples from it."`), so a newly created channel's profile `(i)` and the `Asked for each series and episode` table explain each field (coordinator decision, round 3 review).

**MUST NOT**

- N1. Preset suggestion chips MUST NOT duplicate a preset field whose `key` already exists (active or removed) on the channel, and MUST NOT offer a chip for a key already active in the table.
- N2. Existing channels created before presets MUST NOT be migrated or altered automatically.
- N3. A preset field MUST NOT be seeded with a blank `instruction` (no preset field opens `"No description yet."` on a new channel).

#### Scenario REQ-channel-031.S1: listPresets returns custom-field presets for finance and custom niches

- **Proves**: M1
- **Layers**: ut, api-e2e
- **Given** the API is running
- **When** a client calls `channels.listPresets`
- **Then** the `finance` preset includes 8 field definitions (3 `channel`, 2 `series`, 3 `episode`) and the `custom` preset includes 4 field definitions (2 `channel`, 1 `series`, 1 `episode`), all with `filledBy: "owner"`

#### Scenario REQ-channel-031.S2: Creating a channel seeds its niche custom-field preset

- **Proves**: M2
- **Layers**: ut, api-e2e
- **Given** no channel exists
- **When** the owner calls `channels.create` with `{ name: "Macro Brief", niche: "finance" }`
- **Then** the created channel's `fieldDefinitions` contains all 8 `finance` preset fields with slugged keys (`target-audience`, `disclaimer-tagline`, `house-tone`, `core-thesis`, `key-tickers`, `episode-angle`, `primary-sources`, `key-numbers`) and `planValidation.valid` remains `true`

#### Scenario REQ-channel-031.S3: Preset suggestion chips add missing and restore removed preset fields without duplicates

- **Proves**: M3, N1, N2
- **Layers**: ut, ui, web-e2e
- **Given** a finance channel where `Target Audience` (`target-audience`) is active and `House Tone` (`house-tone`) was soft-removed (or missing on a pre-preset channel)
- **When** the owner opens `Edit channel` `Modal`, clicks the `House tone` preset suggestion chip (`UI.presetSuggestionChip`), and clicks `Save changes`
- **Then** `channels.setFieldDefinitions` is called with `baseDefinitions` CAS, `house-tone` is restored/added, `target-audience` is neither offered as a chip nor duplicated, and a consequence toast confirms the save

#### Scenario REQ-channel-031.S4: Every preset field carries a description

- **Proves**: M4, N3
- **Layers**: ut, web-e2e
- **Given** the `finance` and `custom` field presets
- **When** they are listed (`listPresetsMetadata`, `presetFieldsForNiche`) and a new `finance` channel is created and opened on `/channels/<id>`
- **Then** every preset definition has a non-blank `instruction`, distinct from its label
- **And** the profile `(i)` of `Target audience` opens `TID.infoTipPopover` with that instruction, never `"No description yet."`
