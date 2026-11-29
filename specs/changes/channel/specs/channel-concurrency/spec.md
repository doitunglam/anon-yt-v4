# Capability: Channel Concurrency

Terms in _italics_ are defined in `design.md` → Definitions. Every scenario here runs against Postgres with a _controlled interleaving_: write A is stopped right before its first write or locking statement (`INSERT`/`UPDATE`/`DELETE`/`SELECT … FOR UPDATE`), write B runs until it has finished or is blocked on a lock, and then A goes on. No scenario relies on timing.

## Requirements

### REQ-channel-016: Concurrent owner writes never lose each other's work

- **v3 sources**: `[REQ-no-lost-work]`, `[REQ-easy-ui]`
- **Description**: The owner can have the channel open in two tabs, or start a second save before the first one has been answered. Each write changes only its _part_ of the channel, so two writes to different parts both survive, whatever the interleaving.

**MUST**

- M1. Each write changes only its _part_: `update` → the metadata fields it is given; `updateOutputPlan` → output types, salvage and the `givenTo` pruning of `REQ-channel-020`; `setStepReview` → the `approver` of that step's output types; `setFieldDefinitions` → the definitions of that level; `setFieldValues` → the keys named in the patch on that entity.
- M2. When write A has read the channel and write B commits before A writes, the stored result holds B's change and A's change whenever their _parts_ differ.
- M3. When A and B write the same field, the one that commits last decides that field, and each response shows the state that write committed.
- M4. Writes to one channel are serialized: each write locks the channel row (design → Concurrency rule 5) before it reads the state it changes, so any number of concurrent writes to different _parts_ all commit and all survive. There is no retry limit that a burst of other writes can exhaust.

**MUST NOT**

- N1. A write MUST NOT revert another write's committed change to a different _part_ (no lost update).
- N2. Two patches on the same entity MUST NOT lose a key: both keys are stored.
- N3. An output-plan save MUST NOT drop a field definition that was added after it read the channel.
- N4. A write to an existing channel MUST NOT fail with `CONFLICT` (or any "channel changed" error) because other writes to that channel committed while it ran. The only `CONFLICT` answers of channel writes are `REQ-channel-021` M3 and `REQ-channel-022` M1.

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

#### Scenario REQ-channel-016.S6: A write that keeps meeting newer commits still succeeds

- **Proves**: M4, N1, N4
- **Given** in Postgres a finance channel, and write A = `setStepReview({ step: "script", mode: "auto" })` stopped before its first write or locking statement
- **When** six times in a row a write B_k to a different _part_ (`update` of name, description and language; `setStepReview` of `topic`, `material` and `assembly` to `auto`) runs until it commits or waits on a lock, then A goes on and is stopped again before its next write or locking statement, if it makes one
- **Then** A succeeds and every B_k succeeds; none fails with `ChannelChangedError` or `CONFLICT`
- **And** the stored channel has every `script`, `topic`, `material` and `assembly` output approved by `agent` and the name, description and language the B writes set

#### Scenario REQ-channel-016.S7: Twenty concurrent writes to different parts all survive

- **Proves**: M1, M4, N1, N2, N4
- **Given** in Postgres a finance channel with episode field definitions `"K1"` … `"K10"`
- **When** 20 writes to different _parts_ are started at once and awaited together: `setStepReview` of each of the 5 steps to `auto`; `update` of name, description and language (each its own call); `setFieldDefinitions` of the `series` and the `channel` level; and `setFieldValues(ep_1, { k<i>: "v<i>" })` for i = 1 … 10
- **Then** all 20 calls succeed; none fails with `ChannelChangedError` or `CONFLICT`
- **And** the stored channel has every output approved by `agent`, the new name, description and language, the `series` and `channel` definitions, and `ep_1` stores all ten keys `k1` … `k10`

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

---

### REQ-channel-022: An output-plan save is compare-and-set on the plan the client read

- **v3 sources**: `[REQ-no-lost-work]`, `[REQ-easy-ui]`, `[REQ-action-feedback]`
- **Description**: A plan save (`updateOutputPlan`) sends the whole plan: every output type with its approver, the order and salvage. A tab that loaded the plan earlier would otherwise put its old copy back over a change another write made since (for example a step-review toggle in another tab). So a plan save carries the plan it was based on, and the server applies it only if that is still the stored plan. Decision: compare-and-set with `CONFLICT`, not a merge, because the owner of the stale tab has not seen the other change and must decide again on the current plan. `setStepReview` is not affected: it sets one step's mode on the plan as stored when it commits (`REQ-channel-008`). A call without `basePlan` (scripts, older clients) replaces the plan unconditionally; the web never sends one.

**MUST**

- M1. `channels.updateOutputPlan` takes an optional `basePlan` (`{ types, salvage }`, the output plan as the client last read it). When it is given and the stored _output plan_ (design → Definitions → _Plan equality_) is not equal to it, the call writes nothing and fails with `OutputPlanChangedError`, mapped to oRPC `CONFLICT` with `"Output plan changed elsewhere"`.
- M2. When `basePlan` equals the stored plan when the save commits, the save is applied (types, order, salvage, and the `givenTo` pruning of `REQ-channel-020`).
- M3. The detail page sends, with every plan save (salvage select, approver toggle, move, remove, Add output), `basePlan` = the plan it shows.
- M4. When a plan save answers `CONFLICT`, the page shows the error toast `<prefix>: Output plan changed elsewhere` (for example `Save failed: Output plan changed elsewhere`), re-reads the channel and then shows the stored plan, including the other write's change.

**MUST NOT**

- N1. A plan save based on an older plan MUST NOT revert another write's committed change to the plan (an approver set by `setStepReview` or a plan save, the order, salvage, an added or removed output type).
- N2. A plan save answered `CONFLICT` MUST NOT write anything: not the types, not salvage, not the `givenTo` pruning.
- N3. After a `CONFLICT` the page MUST NOT show the rejected plan (or its salvage) as saved, and MUST NOT keep showing the stale plan.

#### Scenario REQ-channel-022.S1: A stale tab's plan save does not revert a step-review toggle

- **Proves**: M1, M2, N1, N2
- **Given** in Postgres a finance channel; tab B read its plan `P0` (`script` approvers `owner, agent, agent, agent`, salvage `"ai"`); then tab A called `setStepReview({ step: "script", mode: "auto" })`
- **When** tab B calls `updateOutputPlan({ types: P0.types, salvage: "manual", basePlan: P0 })`
- **Then** the call fails with `OutputPlanChangedError` (`CONFLICT`, `"Output plan changed elsewhere"`)
- **And** the stored plan has every `script` output approved by `agent` and salvage `"ai"`
- **When** tab B re-reads the plan `P1` and calls `updateOutputPlan({ types: P1.types, salvage: "manual", basePlan: P1 })`
- **Then** the call succeeds; the stored plan has salvage `"manual"` and every `script` output still approved by `agent`

#### Scenario REQ-channel-022.S2: A step-review toggle that commits while a plan save is in flight wins

- **Proves**: M1, N1, N2
- **Given** in Postgres a finance channel whose plan is `P0`, write A = `updateOutputPlan({ types: P0.types, salvage: "manual", basePlan: P0 })` stopped before its first write or locking statement, and write B = `setStepReview({ step: "script", mode: "auto" })`
- **When** B commits and then A goes on
- **Then** A fails with `OutputPlanChangedError` and B succeeded
- **And** the stored plan has every `script` output approved by `agent` and salvage `"ai"`

#### Scenario REQ-channel-022.S3: The detail page shows a plan conflict and then the latest plan

- **Proves**: M3, M4, N3
- **Given** the owner has `ch_1` open with `script` review `Owner` and salvage `AI salvage`; then another tab sets `script` to `Auto` on the server
- **When** the owner, without a refetch, selects `Manual salvage`
- **Then** `channels.updateOutputPlan` was called with a `basePlan` whose `script` approvers include `owner`
- **And** the toast reads `Save failed: Output plan changed elsewhere`
- **And** the page then shows `Toggle script review` as `Auto` and the salvage select as `AI salvage`, which is the server's state
- **And** the server still has every `script` output approved by `agent` and salvage `"ai"`
