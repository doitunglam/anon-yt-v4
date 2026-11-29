# Capability: Channel Concurrency

Terms in _italics_ are defined in `design.md` → Definitions. Every scenario here runs against Postgres with a _controlled interleaving_: write A is stopped right before its first write statement, write B runs until it has finished or is blocked on a lock, and then A goes on. No scenario relies on timing.

## Requirements

### REQ-channel-016: Concurrent owner writes never lose each other's work

- **v3 sources**: `[REQ-no-lost-work]`, `[REQ-easy-ui]`
- **Description**: The owner can have the channel open in two tabs, or start a second save before the first one has been answered. Each write changes only its _part_ of the channel, so two writes to different parts both survive, whatever the interleaving.

**MUST**

- M1. Each write changes only its _part_: `update` → the metadata fields it is given; `updateOutputPlan` → output types, salvage and the `givenTo` pruning of `REQ-channel-020`; `setStepReview` → the `approver` of that step's output types; `setFieldDefinitions` → the definitions of that level; `setFieldValues` → the keys named in the patch on that entity.
- M2. When write A has read the channel and write B commits before A writes, the stored result holds B's change and A's change whenever their _parts_ differ.
- M3. When A and B write the same field, the one that commits last decides that field, and each response shows the state that write committed.

**MUST NOT**

- N1. A write MUST NOT revert another write's committed change to a different _part_ (no lost update).
- N2. Two patches on the same entity MUST NOT lose a key: both keys are stored.
- N3. An output-plan save MUST NOT drop a field definition that was added after it read the channel.

#### Scenario REQ-channel-016.S1: Description save and step review toggle both survive

- **Proves**: M1, M2, N1
- **Given** in Postgres a finance channel, write A = `update({ description: "From tab A." })` stopped before its first write, and write B = `setStepReview({ step: "script", mode: "auto" })`
- **When** B commits, `channels.get` is read, and then A goes on and commits
- **Then** the read between them showed B's change and the old description
- **And** the stored channel has description `"From tab A."` and every `script` output approved by `agent`

#### Scenario REQ-channel-016.S2: Output plan save does not drop a field added meanwhile

- **Proves**: M2, N3
- **Given** write A = `updateOutputPlan` (Finance plan with `salvage: "manual"`) stopped before its first write, and write B = `setFieldDefinitions` adding episode field `"Key Stat"`
- **When** B commits and then A commits
- **Then** the stored channel has `salvage: "manual"` and the active episode field `"Key Stat"`

#### Scenario REQ-channel-016.S3: Two value patches on one entity keep both keys

- **Proves**: M2, N2
- **Given** episode fields `"Angle"` and `"Hook"`, write A = `setFieldValues(ep_1, { angle: "Margins" })` stopped before its first write, and write B = `setFieldValues(ep_1, { hook: "Ask why" })`
- **When** B commits, `channels.getFieldValues(ep_1)` is read, and then A commits
- **Then** the read between them returned `{ hook: "Ask why" }`
- **And** `ep_1` stores `{ angle: "Margins", hook: "Ask why" }`

#### Scenario REQ-channel-016.S4: Definition saves on two levels both survive

- **Proves**: M1, M2, N1
- **Given** write A = `setFieldDefinitions(series, ["Arc"])` stopped before its first write, and write B = `setFieldDefinitions(episode, ["Hook"])`
- **When** B commits and then A commits
- **Then** both `"Arc"` (series) and `"Hook"` (episode) are stored and active

#### Scenario REQ-channel-016.S5: Same field, last commit wins, other parts kept

- **Proves**: M3, N1
- **Given** write A = `update({ description: "A wins." })` stopped before its first write, and write B = `update({ name: "Bee", description: "B loses." })`
- **When** B commits and then A commits
- **Then** the stored channel has description `"A wins."` and name `"Bee"`
- **And** A's response shows description `"A wins."` and name `"Bee"`

---

### REQ-channel-017: Writes that race a channel delete

- **v3 sources**: `[REQ-no-lost-work]`, `[REQ-no-dead-items]`, `[REQ-action-feedback]`, `[REQ-easy-ui]`
- **Description**: The owner can delete a channel while another write to it is in flight (another tab, or a save the page sent just before). The delete wins; the other write reports that the channel is gone.

**MUST**

- M1. A write whose channel is deleted after it read the channel and before it wrote fails with `ChannelNotFoundError` (`NOT_FOUND`).
- M2. After the race the channel and every one of its `custom_field_values` rows stay absent.

**MUST NOT**

- N1. A write that changed no row MUST NOT report success.
- N2. A write MUST NOT re-create a channel row or insert a `custom_field_values` row for a deleted channel.
- N3. The race MUST NOT surface a raw database error (such as a foreign-key violation) instead of `NOT_FOUND`.

#### Scenario REQ-channel-017.S1: Metadata update racing a delete reports Not Found

- **Proves**: M1, M2, N1, N2
- **Given** in Postgres write A = `update({ description: "Too late." })` stopped before its first write
- **When** `channels.delete` commits and then A goes on
- **Then** A fails with `ChannelNotFoundError`
- **And** no channel row and no value row with that id exist

#### Scenario REQ-channel-017.S2: Value patch racing a delete reports Not Found, not a database error

- **Proves**: M1, N2, N3
- **Given** write A = `setFieldValues(ep_1, { angle: "Margins" })` stopped before its first write
- **When** `channels.delete` commits and then A goes on
- **Then** A fails with `ChannelNotFoundError` (not a foreign-key error)
- **And** no `custom_field_values` row exists for the channel

#### Scenario REQ-channel-017.S3: Plan, review and definition writes racing a delete report Not Found

- **Proves**: M1, M2, N1
- **Given** each of `updateOutputPlan`, `setStepReview` and `setFieldDefinitions` as write A, stopped before its first write, on its own channel
- **When** that channel's delete commits and then A goes on
- **Then** every A fails with `ChannelNotFoundError` and its channel stays absent
