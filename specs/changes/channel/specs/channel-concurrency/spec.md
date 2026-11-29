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
- N4. A write to an existing channel MUST NOT fail with `CONFLICT` (or any "channel changed" error) because other writes to that channel committed while it ran. The only `CONFLICT` answers of channel writes are `REQ-channel-021` M3, `REQ-channel-022` M1 and `REQ-channel-023` M1.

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

#### Scenario REQ-channel-016.S8: Two value patches on an entity that already holds both keys keep both

- **Proves**: M1, M2, N1, N2
- **Given** in Postgres episode fields `"Angle"` and `"Hook"`, `ep_1` storing `{ angle: "a0", hook: "h0" }`; write A = `setFieldValues(ep_1, { angle: "A" })` stopped before its first write or locking statement, and write B = `setFieldValues(ep_1, { hook: "B" })`
- **When** B commits and then A goes on
- **Then** both succeed and `ep_1` stores `{ angle: "A", hook: "B" }`; B's `hook` is not reverted to `"h0"`
- **And** A's response `values` is `{ angle: "A", hook: "B" }`, the stored map after A's write

#### Scenario REQ-channel-016.S9: A clear and a set racing on one entity both apply

- **Proves**: M1, M2, N1, N2
- **Given** in Postgres `ep_1` storing `{ angle: "a0", hook: "h0" }`; write A = `setFieldValues(ep_1, { angle: null })` stopped before its first write or locking statement, and write B = `setFieldValues(ep_1, { hook: "B" })`
- **When** B commits and then A goes on
- **Then** both succeed and `ep_1` stores exactly `{ hook: "B" }`: `angle` is deleted and B's `hook` is kept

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
- **Description**: A plan save (`updateOutputPlan`) sends the whole plan: every output type with its approver, the order and salvage. A tab that loaded the plan earlier would otherwise put its old copy back over a change another write made since (for example a step-review toggle in another tab). So a plan save carries the plan it was based on, and the server applies it only if that is still the stored plan. Decision: compare-and-set with `CONFLICT`, not a merge, because the owner of the stale tab has not seen the other change and must decide again on the current plan. `setStepReview` is not affected: it sets one step's mode on the plan as stored when it commits (`REQ-channel-008`). Round 3 (D7): `basePlan` is **required**. A call without it is a validation error; there is no unconditional plan replace anywhere (API, service, repository). A save that passes the compare-and-set replaces the plan exactly.

**MUST**

- M1. `channels.updateOutputPlan` takes a required `basePlan` (`{ types, salvage }`, the output plan as the client last read it). When the stored _output plan_ is not equal to it (design → Definitions → _Plan equality_, where `settings` are compared deeply and key order carries no meaning), the call writes nothing and fails with `OutputPlanChangedError`, mapped to oRPC `CONFLICT` with `"Output plan changed elsewhere"`.
- M2. When `basePlan` equals the stored plan when the save commits, the save is applied (types, order, salvage, and the `givenTo` pruning of `REQ-channel-020`).
- M3. The detail page sends, with every plan save (salvage select, approver toggle, move, remove, Add output), `basePlan` = the plan it shows.
- M4. When a plan save answers `CONFLICT`, the page shows the error toast `<prefix>: Output plan changed elsewhere` (for example `Save failed: Output plan changed elsewhere`), re-reads the channel and then shows the stored plan, including the other write's change.
- M5. A plan save without `basePlan` is rejected as a validation error and writes nothing: through the API it answers oRPC `BAD_REQUEST` (input validation), and `ChannelsService.updateOutputPlan` called without one throws `InvalidChannelInputError` `"basePlan is required"`.
- M6. A save that passes the compare-and-set replaces the plan exactly: the stored `types` are exactly the request's types in the request's order (a type the request leaves out is removed), and `salvage` is the request's (or stays as stored when omitted).
- M7. The `approver` (and every other attribute) of a stored output type comes from the request only for a type the request changes relative to `basePlan`; a type the request sends as it is in `basePlan` keeps its stored entry.

**MUST NOT**

- N1. A plan save based on an older plan MUST NOT revert another write's committed change to the plan (an approver set by `setStepReview` or a plan save, the order, salvage, an added or removed output type).
- N2. A plan save answered `CONFLICT` MUST NOT write anything: not the types, not salvage, not the `givenTo` pruning.
- N3. After a `CONFLICT` the page MUST NOT show the rejected plan (or its salvage) as saved, and MUST NOT keep showing the stale plan.
- N4. There MUST NOT be an unconditional plan replace anywhere: a call without `basePlan` MUST NOT change the plan, salvage or any field definition, and MUST NOT answer success.
- N5. A plan save MUST NOT keep a stored output type that the request leaves out, and MUST NOT copy an `approver` from the request over the stored one for a type the request did not change relative to `basePlan`.
- N6. Two plans that differ only in the key order of an output type's `settings` MUST NOT be treated as different (no false `CONFLICT`).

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

#### Scenario REQ-channel-022.S4: A plan save without basePlan is rejected

- **Proves**: M5, N4
- **Given** a finance channel `ch_1` with 14 output types and salvage `"ai"` (in memory, and in Postgres through the API)
- **When** a client calls `updateOutputPlan` with the plan minus its first output type, `salvage: "manual"` and no `basePlan`
- **Then** the API answers `BAD_REQUEST` and the service throws `InvalidChannelInputError` `"basePlan is required"`
- **And** the stored plan still has the 14 output types and salvage `"ai"`, and `updatedAt` is unchanged

#### Scenario REQ-channel-022.S5: A plan save replaces the plan exactly

- **Proves**: M2, M6, M7, N5
- **Given** a finance channel with plan `P0` (14 output types)
- **When** the owner saves `P0` without `Shorts` and with `Script` changed to `approver: "agent"`, with `basePlan: P0` (in memory and in Postgres)
- **Then** the stored plan has exactly the 13 sent types in the sent order; `Shorts` is gone
- **And** `Script` is approved by `agent`, and every other type is deep-equal to its entry in `P0`

#### Scenario REQ-channel-022.S6: Settings key order does not make a plan conflict

- **Proves**: M1, N6
- **Given** a finance channel whose `Script` output has `settings: { "words": 900, "tone": { "pace": "slow", "mood": "dry" } }`, read back as `P1`
- **When** the owner saves `P1.types` with `salvage: "manual"` and a `basePlan` equal to `P1` except that `Script`'s `settings` (and its nested `tone`) list their keys in the reverse order (in memory and in Postgres)
- **Then** the save succeeds and the stored salvage is `"manual"`
- **When** the owner then saves with a `basePlan` whose `Script` settings have `"words": 901`
- **Then** that call fails with `OutputPlanChangedError` and writes nothing

---

### REQ-channel-023: A field-definitions save is compare-and-set on the level the client read

- **v3 sources**: `[REQ-no-lost-work]`, `[REQ-easy-ui]`, `[REQ-action-feedback]`
- **Description**: `setFieldDefinitions` sends the whole list of one level: every active definition with its label, kind, filledBy, instruction and `givenTo`, and it soft-removes every definition it leaves out (`REQ-channel-010`). A tab that loaded the level earlier would otherwise put its old copy back over another write's change (a relabel, a changed `givenTo`, a field added or removed elsewhere — an added field would even be soft-removed). So the save carries the level it was based on, and the server applies it only if that is still the stored level. Same decision as `REQ-channel-022`: compare-and-set with `CONFLICT`, not a merge. Only the level the save targets is compared, so saves of different levels never conflict (`REQ-channel-016.S4`). Round 3 (D7/D9): `baseDefinitions` is **required**; a call without it is a validation error and there is no unconditional definitions replace anywhere (API, service, repository, or an internal write of a plan save). `givenTo` is a set: its order carries no meaning when levels are compared.

**MUST**

- M1. `channels.setFieldDefinitions` takes a required `baseDefinitions` (the stored definitions of `level`, including soft-removed ones, as the client last read them). When the stored definitions of that level are not equal to it (design → Definitions → _Level equality_), the call writes nothing and fails with `FieldDefinitionsChangedError`, mapped to oRPC `CONFLICT` with `"Field definitions changed elsewhere"`.
- M2. When `baseDefinitions` equals the stored level when the save commits, the save is applied as before (`REQ-channel-009`, `REQ-channel-010`); a save of another level is not affected by changes to this one.
- M3. The detail page sends, with every definitions save (Save fields, Remove, Restore), `baseDefinitions` = the definitions of that level it shows.
- M4. When a definitions save answers `CONFLICT`, the page shows the error toast `Save failed: Field definitions changed elsewhere`, re-reads the channel and then shows the stored definitions, including the other write's change; the new-field form keeps what the owner typed.
- M5. A definitions save without `baseDefinitions` is rejected as a validation error and writes nothing: through the API it answers oRPC `BAD_REQUEST` (input validation), and `ChannelsService.setFieldDefinitions` called without one throws `InvalidFieldDefinitionError` `"baseDefinitions is required"`.
- M6. _Level equality_ compares `givenTo` as a set: a `baseDefinitions` whose `givenTo` lists the same output ids in another order equals the stored level.

**MUST NOT**

- N1. A definitions save based on an older level MUST NOT revert another write's committed change to that level: a label, kind, filledBy, instruction or `givenTo` change, a field added (it must not be soft-removed) or a field removed or restored.
- N2. A definitions save answered `CONFLICT` MUST NOT write anything (no definition added, changed, removed or restored).
- N3. After a `CONFLICT` the page MUST NOT show the rejected definitions as saved, and MUST NOT keep showing the stale level.
- N4. There MUST NOT be an unconditional definitions replace anywhere: a call without `baseDefinitions` MUST NOT change any definition and MUST NOT answer success.
- N5. A `givenTo` that differs from the stored one only in order MUST NOT cause a `CONFLICT`.

#### Scenario REQ-channel-023.S1: A stale tab's definitions save does not revert a relabel

- **Proves**: M1, M2, N1, N2
- **Given** in Postgres a finance channel with episode field `"Hook"` and series field `"Arc"`; tab B read both levels (`E0`, `S0`); then tab A relabelled `"Hook"` to `"Opening Hook"`
- **When** tab B calls `setFieldDefinitions(episode, [Hook (label "Hook"), "Angle"], baseDefinitions: E0)`
- **Then** the call fails with oRPC `CONFLICT` and `"Field definitions changed elsewhere"`
- **And** the stored episode level is `"Opening Hook"` only; no `"angle"` definition exists
- **When** tab B saves the series level `[Arc, "Season"]` with `baseDefinitions: S0`
- **Then** that call succeeds (only the targeted level is compared)
- **When** tab B re-reads the episode level `E1` and saves `[Hook (label "Opening Hook"), "Angle"]` with `baseDefinitions: E1`
- **Then** the call succeeds; `"Opening Hook"` and `"Angle"` are active

#### Scenario REQ-channel-023.S2: A remove that commits while a relabel is in flight wins

- **Proves**: M1, N1, N2
- **Given** in Postgres episode fields `"Hook"` and `"Angle"` (level `E0`), write A = `setFieldDefinitions(episode, [Hook (label "Opening Hook"), Angle], baseDefinitions: E0)` stopped before its first write or locking statement, and write B = `setFieldDefinitions(episode, [Hook], baseDefinitions: E0)` (removes `"Angle"`)
- **When** B commits and then A goes on
- **Then** A fails with `FieldDefinitionsChangedError` and B succeeded
- **And** `"Hook"` keeps label `"Hook"` and `"Angle"` stays soft-removed

#### Scenario REQ-channel-023.S3: A stale save does not revert another tab's givenTo

- **Proves**: M1, N1, N2
- **Given** in Postgres a finance channel with episode field `"Hook"` given to output `X` (level `E0`, read by tab B); then tab A changed `"Hook"` to be given to `X` and `Y`
- **When** tab B calls `setFieldDefinitions(episode, [Hook given to X, "Angle"], baseDefinitions: E0)`
- **Then** the call fails with `FieldDefinitionsChangedError`
- **And** `"Hook"` is still given to `X` and `Y`, and no `"angle"` definition exists

#### Scenario REQ-channel-023.S4: The detail page shows a definitions conflict and then the latest fields

- **Proves**: M3, M4, N1, N3
- **Given** the owner has `ch_1` open with channel field `"Tagline"`; then another tab relabels it to `"Motto"` on the server
- **When** the owner, without a refetch, types `"Sign-off"` into Field label and clicks `Save fields`
- **Then** `channels.setFieldDefinitions` was called with `baseDefinitions` holding `"Tagline"`
- **And** the toast reads `Save failed: Field definitions changed elsewhere`
- **And** the page then shows the field `"Motto"`, not `"Tagline"`, and Field label still holds `"Sign-off"`
- **And** the server has `"Motto"` and no `"sign-off"` definition

#### Scenario REQ-channel-023.S5: A stale Remove does not soft-remove a field added elsewhere

- **Proves**: M3, M4, N1, N2, N3
- **Given** the owner has `ch_1` open with channel field `"Tagline"`; then another tab adds channel field `"Sign-off"` on the server
- **When** the owner, without a refetch, clicks `Remove` on `"Tagline"`
- **Then** `channels.setFieldDefinitions` was called with `baseDefinitions` holding only `"Tagline"`, and the toast reads `Save failed: Field definitions changed elsewhere`
- **And** the server still has `"Tagline"` and `"Sign-off"` active, and the page shows both

#### Scenario REQ-channel-023.S6: A definitions save without baseDefinitions is rejected

- **Proves**: M5, N4
- **Given** a finance channel with episode field `"Hook"` (in memory, and in Postgres through the API)
- **When** a client calls `setFieldDefinitions(episode, [Hook labelled "Opening Hook", "Angle"])` without `baseDefinitions`
- **Then** the API answers `BAD_REQUEST` and the service throws `InvalidFieldDefinitionError` `"baseDefinitions is required"`
- **And** the episode level is still exactly `"Hook"`; no `"angle"` definition exists

#### Scenario REQ-channel-023.S7: givenTo order does not make a definitions conflict

- **Proves**: M2, M6, N5
- **Given** a finance channel with episode field `"Hook"` given to `Script` and `Shorts`, stored level `E0`
- **When** the owner saves `[Hook labelled "Opening Hook", given to Script and Shorts]` with `baseDefinitions` = `E0` whose `"Hook"` lists `givenTo` as `[Shorts, Script]` (in memory and in Postgres)
- **Then** the save succeeds and `"Hook"` is labelled `"Opening Hook"`

---

### REQ-channel-024: Every backend implements the same required write port

- **v3 sources**: `[REQ-no-lost-work]`, `[REQ-easy-ui]`
- **Description**: Round 3 (D6). The owner-wins guarantees of `REQ-channel-016`, `REQ-channel-020`, `REQ-channel-022` and `REQ-channel-023` live in the repository write methods. When those were optional, the service silently fell back to other write paths that skip compare-and-set, and the in-memory tests ran those fallbacks instead of the production path. Now every write method is required, every backend implements it with the same semantics (design → Repository port), and the service has exactly one write path per owner write.

**MUST**

- M1. `ChannelRepository` (`apps/api/src/domain/ports.ts`) declares as required methods `update` (metadata), `updateOutputPlan`, `setStepReview`, `updateFieldDefinitions` and `setFieldValues`, with the signatures of design → Repository port; none is optional.
- M2. The Drizzle repository and the in-memory test repository (`apps/api/src/test/in-memory-channels.ts`) implement every one of them with the same semantics: one atomic step (Postgres: one transaction under the _row lock_; in memory: no `await` between the read and the write), compare-and-set on the required `basePlan` / `baseDefinitions`, exact plan replace with the `givenTo` pruning in the same step, one level replaced per definitions write, patch keys merged with `null` deleting, the stored map returned, and `ChannelNotFoundError` when the channel is gone.
- M3. Each owner write of `ChannelsService` calls exactly one repository write method: `updateChannel` → `update`; `updateOutputPlan` → `updateOutputPlan` with the request's `basePlan`; `setStepReview` → `setStepReview`; `setFieldDefinitions` → `updateFieldDefinitions` with the request's `baseDefinitions`; `setFieldValues` → `setFieldValues` with the request's patch, its `null`s kept.

**MUST NOT**

- N1. The service MUST NOT fall back to another write path (the full-channel `update`, a definitions write with no base, a merged value map in place of the patch) or skip compare-and-set because a repository method is missing.
- N2. The in-memory and the Postgres repository MUST NOT give different results for the same sequence of writes.

#### Scenario REQ-channel-024.S1: Both repositories implement every required write method

- **Proves**: M1, M2
- **Given** the in-memory repository and a `DrizzleChannelRepository` on Postgres
- **When** their write methods are inspected
- **Then** `update`, `updateOutputPlan`, `setStepReview`, `updateFieldDefinitions` and `setFieldValues` are functions on both

#### Scenario REQ-channel-024.S2: Each owner write calls exactly one repository write method

- **Proves**: M3, N1
- **Given** a finance channel with episode field `"Hook"` in the in-memory repository, whose write methods are observed
- **When** the owner calls, one at a time, `updateChannel({ name })`, `updateOutputPlan` (with `basePlan`), `setStepReview`, `setFieldDefinitions` (with `baseDefinitions`) and `setFieldValues(ep_1, { hook: null })`
- **Then** each call reached exactly the one repository write method named in M3 and no other
- **And** `updateOutputPlan` received the request's `basePlan`, `updateFieldDefinitions` the request's `baseDefinitions`, and `setFieldValues` the patch `{ hook: null }` itself

#### Scenario REQ-channel-024.S3: The in-memory and the Postgres repository give the same results

- **Proves**: M2, N2
- **Given** a fresh finance channel on each backend with channel field `"Tagline"` (value `"x"`), series field `"Arc"` and episode field `"Hook"` given to the first output type `X`
- **When** the same sequence runs on both: a plan save with `salvage: "manual"`; a plan save without `X`; a plan save with a stale `basePlan`; a definitions save with a stale `baseDefinitions`; `setFieldValues(channel, { tagline: null })`
- **Then** each step has the same outcome on both backends (success, or the same error class)
- **And** both end with the same field definitions (key, label, level, removed, `givenTo` length), the same salvage and type count, and the same stored channel values `{}`
