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
- **Layers**: it
- **Given** in Postgres a finance channel, write A = `update({ description: "From tab A." })` stopped before its first write, and write B = `setStepReview({ step: "script", mode: "auto" })`
- **When** B commits, `channels.get` is read, and then A goes on and commits
- **Then** the read between them showed B's change and the old description
- **And** the stored channel has description `"From tab A."` and every `script` output approved by `agent`

#### Scenario REQ-channel-016.S2: Output plan save does not drop a field added meanwhile

- **Proves**: M2, N3
- **Layers**: it
- **Given** write A = `updateOutputPlan` (Finance plan with `salvage: "manual"`) stopped before its first write, and write B = `setFieldDefinitions` adding episode field `"Key Stat"`
- **When** B commits and then A commits
- **Then** the stored channel has `salvage: "manual"` and the active episode field `"Key Stat"`

#### Scenario REQ-channel-016.S3: Two value patches on one entity keep both keys

- **Proves**: M2, N2
- **Layers**: it
- **Given** episode fields `"Angle"` and `"Hook"`, write A = `setFieldValues(ep_1, { angle: "Margins" })` stopped before its first write, and write B = `setFieldValues(ep_1, { hook: "Ask why" })`
- **When** B commits, `channels.getFieldValues(ep_1)` is read, and then A commits
- **Then** the read between them returned `{ hook: "Ask why" }`
- **And** `ep_1` stores `{ angle: "Margins", hook: "Ask why" }`

#### Scenario REQ-channel-016.S4: Definition saves on two levels both survive

- **Proves**: M1, M2, N1
- **Layers**: it
- **Given** write A = `setFieldDefinitions(series, ["Arc"])` stopped before its first write, and write B = `setFieldDefinitions(episode, ["Hook"])`
- **When** B commits and then A commits
- **Then** both `"Arc"` (series) and `"Hook"` (episode) are stored and active

#### Scenario REQ-channel-016.S5: Same field, last commit wins, other parts kept

- **Proves**: M3, N1
- **Layers**: it
- **Given** write A = `update({ description: "A wins." })` stopped before its first write, and write B = `update({ name: "Bee", description: "B loses." })`
- **When** B commits and then A commits
- **Then** the stored channel has description `"A wins."` and name `"Bee"`
- **And** A's response shows description `"A wins."` and name `"Bee"`

#### Scenario REQ-channel-016.S6: A write that keeps meeting newer commits still succeeds

- **Proves**: M4, N1, N4
- **Layers**: it
- **Given** in Postgres a finance channel, and write A = `setStepReview({ step: "script", mode: "auto" })` stopped before its first write or locking statement
- **When** six times in a row a write B_k to a different _part_ (`update` of name, description and language; `setStepReview` of `topic`, `material` and `assembly` to `auto`) runs until it commits or waits on a lock, then A goes on and is stopped again before its next write or locking statement, if it makes one
- **Then** A succeeds and every B_k succeeds; none fails with `ChannelChangedError` or `CONFLICT`
- **And** the stored channel has every `script`, `topic`, `material` and `assembly` output approved by `agent` and the name, description and language the B writes set

#### Scenario REQ-channel-016.S7: Twenty concurrent writes to different parts all survive

- **Proves**: M1, M4, N1, N2, N4
- **Layers**: it
- **Given** in Postgres a finance channel with episode field definitions `"K1"` … `"K10"`
- **When** 20 writes to different _parts_ are started at once and awaited together: `setStepReview` of each of the 5 steps to `auto`; `update` of name, description and language (each its own call); `setFieldDefinitions` of the `series` and the `channel` level; and `setFieldValues(ep_1, { k<i>: "v<i>" })` for i = 1 … 10
- **Then** all 20 calls succeed; none fails with `ChannelChangedError` or `CONFLICT`
- **And** the stored channel has every output approved by `agent`, the new name, description and language, the `series` and `channel` definitions, and `ep_1` stores all ten keys `k1` … `k10`

#### Scenario REQ-channel-016.S8: Two value patches on an entity that already holds both keys keep both

- **Proves**: M1, M2, N1, N2
- **Layers**: it
- **Given** in Postgres episode fields `"Angle"` and `"Hook"`, `ep_1` storing `{ angle: "a0", hook: "h0" }`; write A = `setFieldValues(ep_1, { angle: "A" })` stopped before its first write or locking statement, and write B = `setFieldValues(ep_1, { hook: "B" })`
- **When** B commits and then A goes on
- **Then** both succeed and `ep_1` stores `{ angle: "A", hook: "B" }`; B's `hook` is not reverted to `"h0"`
- **And** A's response `values` is `{ angle: "A", hook: "B" }`, the stored map after A's write

#### Scenario REQ-channel-016.S9: A clear and a set racing on one entity both apply

- **Proves**: M1, M2, N1, N2
- **Layers**: it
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
- **Layers**: it
- **Given** in Postgres write A = `update({ description: "Too late." })` stopped before its first write
- **When** `channels.delete` commits and then A goes on
- **Then** A fails with `ChannelNotFoundError`
- **And** no channel row and no value row with that id exist

#### Scenario REQ-channel-017.S2: Value patch racing a delete reports Not Found, not a database error

- **Proves**: M1, N2, N3
- **Layers**: it
- **Given** write A = `setFieldValues(ep_1, { angle: "Margins" })` stopped before its first write
- **When** `channels.delete` commits and then A goes on
- **Then** A fails with `ChannelNotFoundError` (not a foreign-key error)
- **And** no `custom_field_values` row exists for the channel

#### Scenario REQ-channel-017.S3: Plan, review and definition writes racing a delete report Not Found

- **Proves**: M1, M2, N1
- **Layers**: it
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
- M3. The detail page sends each plan save with the last confirmed `basePlan`; passive changes are batched as specified by `REQ-channel-038`.
- M4. When a plan save answers `CONFLICT`, the page shows the error toast `<prefix>: Output plan changed elsewhere` (for example `Could not save changes: Output plan changed elsewhere`), re-reads the channel and then shows the stored plan, including the other write's change.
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
- **Layers**: it, api-e2e
- **Given** in Postgres a finance channel; tab B read its plan `P0` (`script` approvers `owner, agent, agent, agent`, salvage `"ai"`); then tab A called `setStepReview({ step: "script", mode: "auto" })`
- **When** tab B calls `updateOutputPlan({ types: P0.types, salvage: "manual", basePlan: P0 })`
- **Then** the call fails with `OutputPlanChangedError` (`CONFLICT`, `"Output plan changed elsewhere"`)
- **And** the stored plan has every `script` output approved by `agent` and salvage `"ai"`
- **When** tab B re-reads the plan `P1` and calls `updateOutputPlan({ types: P1.types, salvage: "manual", basePlan: P1 })`
- **Then** the call succeeds; the stored plan has salvage `"manual"` and every `script` output still approved by `agent`

#### Scenario REQ-channel-022.S2: A step-review toggle that commits while a plan save is in flight wins

- **Proves**: M1, N1, N2
- **Layers**: it
- **Given** in Postgres a finance channel whose plan is `P0`, write A = `updateOutputPlan({ types: P0.types, salvage: "manual", basePlan: P0 })` stopped before its first write or locking statement, and write B = `setStepReview({ step: "script", mode: "auto" })`
- **When** B commits and then A goes on
- **Then** A fails with `OutputPlanChangedError` and B succeeded
- **And** the stored plan has every `script` output approved by `agent` and salvage `"ai"`

#### Scenario REQ-channel-022.S3: The detail page shows a plan conflict and then the latest plan

- **Proves**: M3, M4, N3
- **Layers**: ut, web-e2e, ui, visual
- **Given** the owner has `ch_1` open with `script` gate `Pause for me` and salvage `AI repairs it`; then another tab sets `script` to `Keep going` (`auto`) on the server
- **When** the owner, without a refetch, selects `I fix it` (`salvage: "manual"`)
- **Then** `channels.updateOutputPlan` was called with a `basePlan` whose `script` approvers include `owner`
- **And** the passive-submit error toast reads `Could not save changes: Output plan changed elsewhere`, with no pending or success toast
- **And** the page then shows `script` gate as `Keep going` and salvage as `AI repairs it`, which is the server's state
- **And** the server still has every `script` output approved by `agent` and salvage `"ai"`

#### Scenario REQ-channel-022.S4: A plan save without basePlan is rejected

- **Proves**: M5, N4
- **Layers**: ut, it, api-e2e
- **Given** a finance channel `ch_1` with 14 output types and salvage `"ai"` (in memory, and in Postgres through the API)
- **When** a client calls `updateOutputPlan` with the plan minus its first output type, `salvage: "manual"` and no `basePlan`
- **Then** the API answers `BAD_REQUEST` and the service throws `InvalidChannelInputError` `"basePlan is required"`
- **And** the stored plan still has the 14 output types and salvage `"ai"`, and `updatedAt` is unchanged

#### Scenario REQ-channel-022.S5: A plan save replaces the plan exactly

- **Proves**: M2, M6, M7, N5
- **Layers**: ut, it
- **Given** a finance channel with plan `P0` (14 output types)
- **When** the owner saves `P0` without `Shorts` and with `Script` changed to `approver: "agent"`, with `basePlan: P0` (in memory and in Postgres)
- **Then** the stored plan has exactly the 13 sent types in the sent order; `Shorts` is gone
- **And** `Script` is approved by `agent`, and every other type is deep-equal to its entry in `P0`

#### Scenario REQ-channel-022.S6: Settings key order does not make a plan conflict

- **Proves**: M1, N6
- **Layers**: ut, it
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
- M3. The detail page sends, with every definitions save (`Save changes` in `Edit channel` for channel fields, `Save fields` in `Series and episode fields` for series/episode fields), `baseDefinitions` = the definitions of that level it shows.
- M4. When a definitions save answers `CONFLICT`, the page shows the error toast `Could not save fields: Field definitions changed elsewhere`, re-reads the channel and then shows the stored definitions, including the other write's change; the unsaved row drafts stay intact so the owner can review and retry.
- M5. A definitions save without `baseDefinitions` is rejected as a validation error and writes nothing: through the API it answers oRPC `BAD_REQUEST` (input validation), and `ChannelsService.setFieldDefinitions` called without one throws `InvalidFieldDefinitionError` `"baseDefinitions is required"`.
- M6. _Level equality_ compares `givenTo` as a set: a `baseDefinitions` whose `givenTo` lists the same output ids in another order equals the stored level.

- M7. During a pending EditorModal save, Save changes remains focusable and focused; on definitions conflict, focus moves to Load latest fields and never falls to the document body.

**MUST NOT**

- N1. A definitions save based on an older level MUST NOT revert another write's committed change to that level: a label, kind, filledBy, instruction or `givenTo` change, a field added (it must not be soft-removed) or a field removed or restored.
- N2. A definitions save answered `CONFLICT` MUST NOT write anything (no definition added, changed, removed or restored).
- N3. After a `CONFLICT` the page MUST NOT show the rejected definitions as saved, and MUST NOT keep showing the stale level.
- N4. There MUST NOT be an unconditional definitions replace anywhere: a call without `baseDefinitions` MUST NOT change any definition and MUST NOT answer success.
- N5. A `givenTo` that differs from the stored one only in order MUST NOT cause a `CONFLICT`.

#### Scenario REQ-channel-023.S1: A stale tab's definitions save does not revert a relabel

- **Proves**: M1, M2, N1, N2
- **Layers**: it, api-e2e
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
- **Layers**: it
- **Given** in Postgres episode fields `"Hook"` and `"Angle"` (level `E0`), write A = `setFieldDefinitions(episode, [Hook (label "Opening Hook"), Angle], baseDefinitions: E0)` stopped before its first write or locking statement, and write B = `setFieldDefinitions(episode, [Hook], baseDefinitions: E0)` (removes `"Angle"`)
- **When** B commits and then A goes on
- **Then** A fails with `FieldDefinitionsChangedError` and B succeeded
- **And** `"Hook"` keeps label `"Hook"` and `"Angle"` stays soft-removed

#### Scenario REQ-channel-023.S3: A stale save does not revert another tab's givenTo

- **Proves**: M1, N1, N2
- **Layers**: it
- **Given** in Postgres a finance channel with episode field `"Hook"` given to output `X` (level `E0`, read by tab B); then tab A changed `"Hook"` to be given to `X` and `Y`
- **When** tab B calls `setFieldDefinitions(episode, [Hook given to X, "Angle"], baseDefinitions: E0)`
- **Then** the call fails with `FieldDefinitionsChangedError`
- **And** `"Hook"` is still given to `X` and `Y`, and no `"angle"` definition exists

#### Scenario REQ-channel-023.S4: The detail page shows a definitions conflict and then the latest fields

- **Proves**: M3, M4, N1, N3
- **Layers**: ut, web-e2e, ui, visual
- **Given** the owner has `ch_1` open with channel field `"Tagline"`; then another tab relabels it to `"Motto"` on the server
- **When** the owner, without a refetch, opens `Edit channel`, adds a `"Sign-off"` row in the Channel fields attribute table, and clicks `Save changes`
- **Then** `channels.setFieldDefinitions` was called with `baseDefinitions` holding `"Tagline"`
- **And** the toast reads `Could not save fields: Field definitions changed elsewhere`
- **And** the page then shows the field `"Motto"`, not `"Tagline"`, while the unsaved `"Sign-off"` draft row stays visible
- **And** the server has `"Motto"` and no `"sign-off"` definition

#### Scenario REQ-channel-023.S8: Focus survives a pending and conflicting save

Proves: M7
Layers: web-e2e

- **Given** the owner edits channel field definitions while another tab changes them
- **When** the owner saves and the request is pending, then receives a conflict
- **Then** Save changes remains focusable and focused while loading; when the conflict alert appears, focus moves to Load latest fields; focus never falls to the document body

#### Scenario REQ-channel-023.S5: A stale Remove does not soft-remove a field added elsewhere

- **Proves**: M3, M4, N1, N2, N3
- **Layers**: ut
- **Given** the owner has `ch_1` open with channel field `"Tagline"`; then another tab adds channel field `"Sign-off"` on the server
- **When** the owner, without a refetch, opens `Edit channel`, marks `"Tagline"` removed in its row menu, and clicks `Save changes`
- **Then** `channels.setFieldDefinitions` was called with `baseDefinitions` holding only `"Tagline"`, and the toast reads `Could not save fields: Field definitions changed elsewhere`
- **And** the server still has `"Tagline"` and `"Sign-off"` active, and the page shows both

#### Scenario REQ-channel-023.S6: A definitions save without baseDefinitions is rejected

- **Proves**: M5, N4
- **Layers**: ut, it, api-e2e
- **Given** a finance channel with episode field `"Hook"` (in memory, and in Postgres through the API)
- **When** a client calls `setFieldDefinitions(episode, [Hook labelled "Opening Hook", "Angle"])` without `baseDefinitions`
- **Then** the API answers `BAD_REQUEST` and the service throws `InvalidFieldDefinitionError` `"baseDefinitions is required"`
- **And** the episode level is still exactly `"Hook"`; no `"angle"` definition exists

#### Scenario REQ-channel-023.S7: givenTo order does not make a definitions conflict

- **Proves**: M2, M6, N5
- **Layers**: ut, it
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
- **Layers**: ut, it
- **Given** the in-memory repository and a `DrizzleChannelRepository` on Postgres
- **When** their write methods are inspected
- **Then** `update`, `updateOutputPlan`, `setStepReview`, `updateFieldDefinitions` and `setFieldValues` are functions on both

#### Scenario REQ-channel-024.S2: Each owner write calls exactly one repository write method

- **Proves**: M3, N1
- **Layers**: ut
- **Given** a finance channel with episode field `"Hook"` in the in-memory repository, whose write methods are observed
- **When** the owner calls, one at a time, `updateChannel({ name })`, `updateOutputPlan` (with `basePlan`), `setStepReview`, `setFieldDefinitions` (with `baseDefinitions`) and `setFieldValues(ep_1, { hook: null })`
- **Then** each call reached exactly the one repository write method named in M3 and no other
- **And** `updateOutputPlan` received the request's `basePlan`, `updateFieldDefinitions` the request's `baseDefinitions`, and `setFieldValues` the patch `{ hook: null }` itself

#### Scenario REQ-channel-024.S3: The in-memory and the Postgres repository give the same results

- **Proves**: M2, N2
- **Layers**: it
- **Given** a fresh finance channel on each backend with channel field `"Tagline"` (value `"x"`), series field `"Arc"` and episode field `"Hook"` given to the first output type `X`
- **When** the same sequence runs on both: a plan save with `salvage: "manual"`; a plan save without `X`; a plan save with a stale `basePlan`; a definitions save with a stale `baseDefinitions`; `setFieldValues(channel, { tagline: null })`
- **Then** each step has the same outcome on both backends (success, or the same error class)
- **And** both end with the same field definitions (key, label, level, removed, `givenTo` length), the same salvage and type count, and the same stored channel values `{}`

---

### REQ-channel-025: Every channel write decides under its row lock

- **v3 sources**: `[REQ-no-lost-work]`, `[REQ-easy-ui]`, `[REQ-action-feedback]`
- **Description**: Round 4 (E1–E4). The round-3 defects had one root cause: the service read the channel, then validated, derived or chose what to write from that read, and only then handed the result to the repository, which took the row lock. Anything another write committed between that read and the lock was ignored (a removed output, a key taken on another level, a removed field, a rename). This requirement closes the class, not the instances: the service hands the repository only the caller's _intent_ (design → Definitions), and the repository reads, validates, derives and writes inside one transaction under the _row lock_ (design → Concurrency rule 5). The outcome of every pair of channel writes is fixed by the _Concurrency matrix_ in `design.md`; every cell of it that the owner can observe is a scenario below or in `REQ-channel-016`, `REQ-channel-017`, `REQ-channel-020`, `REQ-channel-021`, `REQ-channel-022` or `REQ-channel-023`.

**MUST**

- M1. Each owner write of `ChannelsService` to an existing channel (`updateChannel`, `updateOutputPlan`, `setStepReview`, `setFieldDefinitions`, `setFieldValues`) calls its one repository write method with only the caller's _intent_: the metadata patch; the plan types with the request's `salvage` (absent when the request omits it) and `basePlan`; the step and mode; the level, the request's definitions as sent and `baseDefinitions`; the entity and the value patch. It makes no repository read before that call.
- M2. `update` writes every metadata field its patch names (`name`, `description`, `language`), also when the value equals what the channel held when the request arrived, so the write that commits last decides each field it names; its response shows the committed state.
- M3. After the compare-and-set of `REQ-channel-023` passes, `updateFieldDefinitions` validates and prunes `givenTo` against the output plan as locked (`"No output <id>"` for an id that is neither in the locked plan nor already stored on that definition), and slugs every new key against all definitions as locked, every level, removed ones included.
- M4. `setFieldValues` validates every patch key and value kind against the active definitions of that level as locked (`"No field <key>"`, `"<label> takes text"`, `"<label> takes lines"`); a patch that is valid against the locked definitions is applied.
- M5. `updateOutputPlan` takes an omitted `salvage` from the locked row.
- M6. `setStepReview` sets the approvers of the step's output types on the plan as locked, including output types a plan save added after the request arrived.
- M7. A held plan save whose `basePlan` was the stored plan when it arrived answers `CONFLICT` when another plan save on the same base commits first; the committed one is kept.
- M8. A delete held at its lock while another write commits removes that write's result with the channel, `custom_field_values` rows included; a second delete of the same channel fails with `ChannelNotFoundError`.
- M9. A repeated create (same `requestId`, same payload) held while the channel that request created is deleted creates a new channel (the key went with the deleted one).

**MUST NOT**

- N1. The service MUST NOT validate, derive a key or default, prune, or choose which fields to write from a read taken before the _row lock_; and MUST NOT pass the repository a value computed from such a read (a merged definitions list, a full channel to diff against, a salvage default).
- N2. A metadata update that commits last MUST NOT leave another write's value in a field it names, and MUST NOT answer success while its response shows another value in that field.
- N3. A definitions save MUST NOT store an active definition whose `givenTo` names an output type that is not in the plan as locked (which a later save would widen to _given to all_), and MUST NOT store a key that another definition on the channel holds as locked.
- N4. A values save MUST NOT store a value for a key that has no active definition of that level as locked, or of the wrong kind as locked; and MUST NOT reject a patch that is valid against the locked definitions because of an earlier read.
- N5. A write that answers `CONFLICT`, `NOT_FOUND` or a validation error MUST NOT have written anything.

#### Scenario REQ-channel-025.S1: A rename equal to the early read still wins when it commits last

- **Proves**: M1, M2, N1, N2
- **Layers**: it
- **Given** in Postgres a finance channel named `"Anon Analyst"`, write A = `updateChannel({ name: "Anon Analyst" })` stopped before its first write or locking statement, and write B = `updateChannel({ name: "Other Tab Name" })`
- **When** B commits and then A goes on
- **Then** both succeed and the stored name is `"Anon Analyst"`
- **And** A's response shows name `"Anon Analyst"`, not `"Other Tab Name"`

#### Scenario REQ-channel-025.S2: A definitions save that names an output removed meanwhile is rejected

- **Proves**: M1, M3, N1, N3, N5
- **Layers**: it
- **Given** in Postgres a finance channel with plan `P0` and no episode fields; write A = `setFieldDefinitions(episode, ["Clip Hook" given to Shorts], baseDefinitions: [])` stopped before its first write or locking statement, and write B = `updateOutputPlan(P0 without Shorts, basePlan: P0)`
- **When** B commits and then A goes on
- **Then** B succeeded and A fails with `InvalidFieldDefinitionError` `"No output <Shorts id>"`
- **And** the stored episode level is empty and no active definition on the channel names an output type outside the stored plan

#### Scenario REQ-channel-025.S3: A definitions save on a level that a plan save pruned meanwhile is a conflict

- **Proves**: M1, M3, N5
- **Layers**: it
- **Given** in Postgres a finance channel with episode field `"Hook"` given to Shorts and series field `"Arc"` given to Script, read as level bases `E0` and `S0`; write A = `setFieldDefinitions(episode, [Hook labelled "Opening Hook", given to Shorts], baseDefinitions: E0)` stopped before its first write or locking statement, and write B = `updateOutputPlan(plan without Shorts)`
- **When** B commits and then A goes on
- **Then** A fails with `FieldDefinitionsChangedError` and `"Hook"` stays labelled `"Hook"`, soft-removed with `givenTo: []` by B's pruning
- **When** write A' = `setFieldDefinitions(series, [Arc labelled "Season Arc", given to Script], baseDefinitions: S0)` is stopped the same way while write B' = `updateOutputPlan(plan without Thumbnail B)` commits
- **Then** both succeed: `"Arc"` is labelled `"Season Arc"` and given to Script, and the plan has no Thumbnail B

#### Scenario REQ-channel-025.S4: New keys are unique across levels saved at the same time

- **Proves**: M1, M3, N1, N3
- **Layers**: it
- **Given** in Postgres a finance channel without fields; write A = `setFieldDefinitions(series, ["Hook"], baseDefinitions: [])` stopped before its first write or locking statement, and write B = `setFieldDefinitions(episode, ["Hook"], baseDefinitions: [])`
- **When** B commits and then A goes on
- **Then** both succeed; the episode field has key `"hook"` and the series field key `"hook-2"`
- **And** no key appears twice in the stored `fieldDefinitions`

#### Scenario REQ-channel-025.S5: A value for a field removed meanwhile is rejected

- **Proves**: M1, M4, N1, N4, N5
- **Layers**: it
- **Given** in Postgres episode fields `"Hook"` and `"Angle"` (level `E0`); write A = `setFieldValues(ep_1, { angle: "late" })` stopped before its first write or locking statement, and write B = `setFieldDefinitions(episode, [Hook], baseDefinitions: E0)` (soft-removes `"Angle"`)
- **When** B commits and then A goes on
- **Then** A fails with `InvalidFieldValueError` `"No field angle"`
- **And** `ep_1` stores no `angle` value

#### Scenario REQ-channel-025.S6: A value of the kind a field had before a change is rejected

- **Proves**: M1, M4, N4, N5
- **Layers**: it
- **Given** in Postgres episode field `"Hook"` of kind `text` (level `E0`); write A = `setFieldValues(ep_1, { hook: "One line" })` stopped before its first write or locking statement, and write B = `setFieldDefinitions(episode, [Hook of kind lines], baseDefinitions: E0)`
- **When** B commits and then A goes on
- **Then** A fails with `InvalidFieldValueError` `"Hook takes lines"`
- **And** `ep_1` stores no `hook` value

#### Scenario REQ-channel-025.S7: A value for a field restored meanwhile is accepted

- **Proves**: M1, M4, N1, N4
- **Layers**: it
- **Given** in Postgres episode fields `"Hook"` active and `"Angle"` soft-removed (level `E0`); write A = `setFieldValues(ep_1, { angle: "Margins" })` stopped before its first write or locking statement, and write B = `setFieldDefinitions(episode, [Hook, Angle], baseDefinitions: E0)` (restores `"Angle"`)
- **When** B commits and then A goes on
- **Then** both succeed and `ep_1` stores `{ angle: "Margins" }`; A's response `values` is that map

#### Scenario REQ-channel-025.S8: A value for a field that a plan save soft-removed meanwhile is rejected

- **Proves**: M1, M4, N4, N5
- **Layers**: it
- **Given** in Postgres episode field `"Angle"` given only to Shorts; write A = `setFieldValues(ep_1, { angle: "late" })` stopped before its first write or locking statement, and write B = `updateOutputPlan(plan without Shorts)`
- **When** B commits and then A goes on
- **Then** B succeeded, `"Angle"` is soft-removed, and A fails with `InvalidFieldValueError` `"No field angle"`
- **And** `ep_1` stores no `angle` value

#### Scenario REQ-channel-025.S9: Two plan saves on the same base: the later one is a conflict

- **Proves**: M7, N5
- **Layers**: it
- **Given** in Postgres a finance channel with plan `P0` (salvage `"ai"`); write A = `updateOutputPlan(P0 without its first output type, basePlan: P0)` stopped before its first write or locking statement, and write B = `updateOutputPlan(P0 with salvage "manual", basePlan: P0)`
- **When** B commits and then A goes on
- **Then** A fails with `OutputPlanChangedError` and B succeeded
- **And** the stored plan has all 14 output types and salvage `"manual"`

#### Scenario REQ-channel-025.S10: A step review applies to the plan a plan save committed meanwhile

- **Proves**: M1, M6
- **Layers**: it
- **Given** in Postgres a finance channel with plan `P0`; write A = `setStepReview({ step: "script", mode: "auto" })` stopped before its first write or locking statement, and write B = `updateOutputPlan(P0 plus a document output "Glossary" in step script approved by owner, salvage "manual", basePlan: P0)`
- **When** B commits and then A goes on
- **Then** both succeed; every `script` output, `"Glossary"` included, is approved by `agent`, and salvage is `"manual"`

#### Scenario REQ-channel-025.S11: Two step reviews of one step: the last commit decides

- **Proves**: M6
- **Layers**: it
- **Given** in Postgres a finance channel; write A = `setStepReview({ step: "script", mode: "auto" })` stopped before its first write or locking statement, and write B = `setStepReview({ step: "script", mode: "owner" })`
- **When** B commits and then A goes on
- **Then** both succeed and every `script` output is approved by `agent`; A's response shows step `script` as `auto`

#### Scenario REQ-channel-025.S12: Two value patches of one key: the last commit decides

- **Proves**: M4
- **Layers**: it
- **Given** in Postgres episode field `"Angle"` and `ep_1` storing `{ angle: "a0" }`; write A = `setFieldValues(ep_1, { angle: "A" })` stopped before its first write or locking statement, and write B = `setFieldValues(ep_1, { angle: "B" })`
- **When** B commits and then A goes on
- **Then** both succeed, `ep_1` stores `{ angle: "A" }`, and A's response `values` is `{ angle: "A" }`

#### Scenario REQ-channel-025.S13: A delete held while a value save commits removes it with the channel

- **Proves**: M8, N5
- **Layers**: it
- **Given** in Postgres a channel with episode field `"Angle"`; write A = `deleteChannel` stopped before its first write or locking statement, and write B = `setFieldValues(ep_1, { angle: "x" })`
- **When** B commits and then A goes on
- **Then** both succeed; no channel row and no `custom_field_values` row with that channel id exist

#### Scenario REQ-channel-025.S14: The second of two deletes is Not Found

- **Proves**: M8, N5
- **Layers**: it
- **Given** in Postgres a channel; write A = `deleteChannel` stopped before its first write or locking statement, and write B = `deleteChannel` of the same channel
- **When** B commits and then A goes on
- **Then** B succeeded and A fails with `ChannelNotFoundError`; the channel stays absent

#### Scenario REQ-channel-025.S15: A repeated create held while its channel is deleted creates a new one

- **Proves**: M9
- **Layers**: it
- **Given** in Postgres a channel created by `channels.create({ name: "Macro Watch", niche: "finance", requestId: "req-25" })`; write A = the same create again, stopped before its first write or locking statement, and write B = `deleteChannel` of that channel
- **When** B commits and then A goes on
- **Then** A succeeds with a new channel id named `"Macro Watch"`; exactly one channel row has `create_request_id` `"req-25"`

#### Scenario REQ-channel-025.S16: Every owner write hands the repository only its intent

- **Proves**: M1, M5, N1
- **Layers**: ut
- **Given** a finance channel with episode field `"Hook"` in the in-memory repository, whose methods are observed in call order
- **When** the owner calls, one at a time, `updateChannel({ name: "Renamed" })`, `updateOutputPlan` without `salvage` (with `basePlan`), `setStepReview`, `setFieldDefinitions(episode, [Hook labelled "Opening Hook"], baseDefinitions)` and `setFieldValues(ep_1, { hook: "h" })`
- **Then** no call reached `findById`, `listAll` or `getFieldValues` before its repository write method
- **And** `update` received exactly `{ id, name: "Renamed", updatedAt }` and nothing else; `updateOutputPlan` received the plan types without a `salvage`; `updateFieldDefinitions` received the request's definitions exactly as sent; `setFieldValues` received the patch `{ hook: "h" }`
- **And** the stored channel then has name `"Renamed"`, salvage `"ai"` (taken from the locked row), `"Hook"` labelled `"Opening Hook"`, and `ep_1` stores `{ hook: "h" }`
