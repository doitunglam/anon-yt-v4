# Capability: Custom Fields

## Requirements

### REQ-channel-009: Define and edit custom fields per level (`channel`, `series`, `episode`)

- **v3 sources**: `[REQ-custom-fields]`, `[DEF-custom-field]`, `[DES-field-shape]`, `[DES-channel-fields]`
- **Description**: A channel holds custom field definitions scoped to three levels: `channel`, `series`, and `episode`. Each definition has an immutable slug `key` generated from its initial `label` (lower-kebab ASCII, `'field'` fallback, `-2`/`-3` deduplicated across all keys on the channel including removed ones), `label`, `level`, `kind` (`text` | `lines`), `filledBy` (`owner` | `ai`), `instruction`, `givenTo` (array of `outputTypeId`s; empty means all output types), and `removed` (boolean). Channel-level fields must have `filledBy: "owner"`, and every `givenTo` ID must reference an output type in the channel's plan.

#### Scenario: Add channel and series custom field definitions with auto-slugged keys

- **Given** a finance channel `ch_1`
- **When** the owner calls `channels.setFieldDefinitions` for `level: "channel"` with `[{ label: "Target Audience", kind: "text", filledBy: "owner", instruction: "Who watches", givenTo: [] }]`
- **Then** the saved definition gets `key: "target-audience"`, `removed: false`
- **And** adding a second field with label `"Target Audience"` on `level: "series"` generates `key: "target-audience-2"`

#### Scenario: Reject AI-filled definition at the channel level

- **Given** an existing channel `ch_1`
- **When** the owner calls `channels.setFieldDefinitions` for `level: "channel"` with `filledBy: "ai"`
- **Then** the request is rejected with error `"Channel fields are filled by you"`

#### Scenario: Reject unknown outputTypeId in givenTo

- **Given** an existing channel `ch_1`
- **When** the owner calls `channels.setFieldDefinitions` with `givenTo: ["nonexistent-output-id"]`
- **Then** the request is rejected with error `"No output nonexistent-output-id"`

---

### REQ-channel-010: Soft-remove and restore custom field definitions without losing values

- **v3 sources**: `[REQ-custom-fields]`, `[DES-field-shape]`, `[DES-fields-untouched]`
- **Description**: Omitting a previously saved field definition when calling `channels.setFieldDefinitions` marks it `removed: true` rather than deleting it, leaving all existing entity values untouched in storage. Re-supplying that `key` restores the definition (`removed: false`) and makes the preserved values visible again. Renaming a definition's `label` preserves its `key` and existing values.

#### Scenario: Removing a field hides it but preserves stored values; restoring brings them back

- **Given** channel `ch_1` has an active channel-level field `key: "tagline"` with stored value `"Follow the money"`
- **When** the owner calls `channels.setFieldDefinitions` for `level: "channel"` with `definitions: []`
- **Then** the `"tagline"` definition is marked `removed: true`
- **And** the stored value `"Follow the money"` remains in `custom_field_values`
- **When** the owner later calls `channels.setFieldDefinitions` for `level: "channel"` including `{ key: "tagline", label: "Channel Tagline", kind: "text", filledBy: "owner", instruction: "", givenTo: [] }`
- **Then** `"tagline"` is restored with `removed: false`, updated label `"Channel Tagline"`, and `channels.getFieldValues` still returns `{ tagline: "Follow the money" }`

---

### REQ-channel-011: Fill and clear custom field values by owner

- **v3 sources**: `[REQ-custom-fields]`, `[DES-field-values]`, `[DES-fields-actions]`
- **Description**: The owner can read and update custom field values for any entity level (`channel`, `series`, `episode`) via `channels.getFieldValues` and `channels.setFieldValues`. Updates merge into existing values; setting a key to `null` clears that key. The API rejects keys that do not match an active (non-removed) definition for that level (`"No field <key>"`) and rejects values whose type mismatches the field's `kind` (`"<label> takes text"` or `"<label> takes lines"`).

#### Scenario: Fill and clear values on channel and episode entities

- **Given** channel `ch_1` defines channel field `key: "voice-tone"` (`kind: "text"`) and episode field `key: "key-tickers"` (`kind: "lines"`, `label: "Key Tickers"`)
- **When** the owner calls `channels.setFieldValues` for `level: "channel", entityId: "ch_1"` with `{ "voice-tone": "Dry, analytical" }`
- **And** calls `channels.setFieldValues` for `level: "episode", entityId: "ep_1"` with `{ "key-tickers": ["NVDA", "MSFT"] }`
- **Then** `channels.getFieldValues` returns `{ "voice-tone": "Dry, analytical" }` for `ch_1` and `{ "key-tickers": ["NVDA", "MSFT"] }` for `ep_1`
- **When** the owner calls `channels.setFieldValues` for `ep_1` with `{ "key-tickers": null }`
- **Then** `"key-tickers"` is removed from `ep_1`'s stored values

#### Scenario: Reject wrong value kind or unknown/removed key

- **Given** channel `ch_1` defines episode field `key: "key-tickers"` (`kind: "lines"`, `label: "Key Tickers"`)
- **When** the owner calls `channels.setFieldValues` for `ep_1` with `{ "key-tickers": "NVDA" }` (a string instead of string array)
- **Then** the request is rejected with error `"Key Tickers takes lines"`
- **When** the owner calls `channels.setFieldValues` for `ep_1` with `{ "unknown-key": "x" }`
- **Then** the request is rejected with error `"No field unknown-key"`

---

### REQ-channel-012: Project lean channel brief and scoped custom field values for prompts

- **v3 sources**: `[REQ-lean-description]`, `[REQ-custom-fields]`, `[DES-given-fields]`, `[DES-field-blocks]`
- **Description**: Domain helpers produce (1) the lean channel brief (`name`, `niche`, `language`, `description`, omitting empty fields) and (2) the labelled map of custom field values (`{ [label]: value }`) for a given level and target output type IDs, including only active (non-removed), non-empty values whose `givenTo` is empty (all) or intersects the target output type IDs. Returns `undefined` when no custom fields apply so prompts without custom fields stay untouched.

#### Scenario: Project only active, non-empty, output-scoped custom fields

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
