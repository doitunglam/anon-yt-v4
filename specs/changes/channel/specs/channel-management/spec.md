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
- **Layers**: ut, api-e2e
- **Given** no channel named "Anon Analyst" exists
- **When** the owner calls `channels.create` with `{ name: "  Anon Analyst ", niche: "finance", description: "Plain-English breakdowns of public filings and market mechanics." }`
- **Then** the channel is persisted with `name: "Anon Analyst"`, `niche: "finance"`, `language: "English"`, and the Finance output plan whose output-type ids are unique
- **And** `planValidation.valid` is `true` with `planValidation.refusal` equal to `null`

#### Scenario REQ-channel-001.S2: Create a custom channel with an empty output plan

- **Proves**: M2
- **Layers**: ut, api-e2e
- **Given** the owner chooses `niche: "custom"`
- **When** the owner calls `channels.create` with `{ name: "Lab Channel", niche: "custom" }`
- **Then** the channel is persisted with `outputPlan.types` empty (`[]`) and `outputPlan.salvage` equal to `"ai"`
- **And** `planValidation.valid` is `false` with `planValidation.refusal` equal to `"No outputs"`

#### Scenario REQ-channel-001.S3: A blank name creates nothing

- **Proves**: N1
- **Layers**: ut, api-e2e
- **Given** one channel exists
- **When** the owner calls `channels.create` with `{ name: "   ", niche: "finance" }`
- **Then** the call is rejected with `"Channel name is required"`
- **And** `channels.list` still returns exactly the one channel

#### Scenario REQ-channel-001.S4: Two finance channels never share output-type ids

- **Proves**: N2
- **Layers**: ut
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
- **Layers**: ut, api-e2e
- **Given** an existing channel with `id: ch_1`
- **When** the owner calls `channels.update` with `{ channelId: "ch_1", name: "Macro Brief ", language: "English", description: "Weekly macro explainers. Built from primary filings." }`
- **Then** `channels.get({ channelId: "ch_1" })` returns `name: "Macro Brief"`, the given `language` and `description`, and `updatedAt` advances

#### Scenario REQ-channel-002.S2: Decimals and abbreviations are not sentence ends

- **Proves**: M2, N1
- **Layers**: ut
- **Given** the descriptions `"The S&P 500 fell 2.5% on Friday. Bonds rallied."`, `"Rates rose 0.25 pts. CPI hit 3.1%. Gold at 2,400.50."`, `"U.S. CPI hit 3.1% vs. 2.9% expected. Core PCE was 2.8%. Fed held at 5.25%."` and `"Covers S&P 500, e.g. Apple Inc. filings, in plain English."`
- **When** each is counted and validated
- **Then** they count 2, 3, 3 and 1 _sentences_ and every one is accepted

#### Scenario REQ-channel-002.S3: Four or more sentences are rejected and nothing changes

- **Proves**: M2, N2, N4
- **Layers**: ut, api-e2e
- **Given** channel `ch_1` with description `"Short."`
- **When** the owner calls `channels.update` with each of `"CPI hit 3.1%. PCE hit 2.8%. GDP grew 2.1%. Jobs beat."`, `"Up? Down! Flat. Again."`, `They said "buy." We said "sell." Rates fell. Then rose.`, `"Wait… Rates fell. Then rose. Again."` and `"Wait... Rates fell. Then rose. Again."`
- **Then** every call is rejected with the lean-description error
- **And** the stored channel (description, name, language, `updatedAt`) is unchanged after each call

#### Scenario REQ-channel-002.S4: A description over 500 characters is rejected

- **Proves**: M2, N4
- **Layers**: ut, api-e2e
- **Given** channel `ch_1`
- **When** the owner calls `channels.update` with a one-sentence description of 501 characters, and then with one of exactly 500 characters
- **Then** the 501-character call is rejected with the lean-description error and leaves the channel unchanged
- **And** the 500-character call is accepted

#### Scenario REQ-channel-002.S5: A partial update leaves other fields alone

- **Proves**: N3
- **Layers**: ut, api-e2e
- **Given** channel `ch_1` with `name: "Anon Analyst"`, `description: "Filings explained."`, `language: "English"`
- **When** the owner calls `channels.update({ channelId: "ch_1", language: "German" })`
- **Then** `language` is `"German"` and `name` and `description` are unchanged

#### Scenario REQ-channel-002.S6: Every operation on a nonexistent channel returns Not Found

- **Proves**: M3
- **Layers**: ut, api-e2e
- **Given** no channel with `id: ch_missing` exists
- **When** the owner calls each channel operation listed in M3 with `channelId: "ch_missing"`
- **Then** every call fails with `ChannelNotFoundError`, which the API maps to the oRPC `NOT_FOUND` error
- **And** no channel and no `custom_field_values` row is created

#### Scenario REQ-channel-002.S7: Web and API count sentences the same way

- **Proves**: N5
- **Layers**: ut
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
- **Layers**: ut, api-e2e
- **Given** an existing channel `ch_1` with output types and saved custom field values
- **When** the owner calls `channels.delete({ channelId: "ch_1" })`
- **Then** the response is `{ ok: true }`
- **And** `channels.get({ channelId: "ch_1" })` returns `NOT_FOUND` and `channels.list` does not include `ch_1`
- **And** `channels.getFieldValues` for `ch_1` and a second `channels.delete({ channelId: "ch_1" })` both fail with `NOT_FOUND`

#### Scenario REQ-channel-003.S2: Postgres cascade removes values at every level and nothing else

- **Proves**: M2, N1, N2
- **Layers**: it
- **Given** in Postgres, channel `ch_1` has values at `channel`, `series` (`se_1`) and `episode` (`ep_1`) level, and channel `ch_2` has a channel-level value
- **When** the owner deletes `ch_1`
- **Then** no `custom_field_values` row with `channel_id = ch_1` remains
- **And** `ch_2` and its value row are unchanged

#### Scenario REQ-channel-003.S3: Deleting a nonexistent channel is Not Found

- **Proves**: M3
- **Layers**: ut, api-e2e
- **Given** channel `ch_1` exists and `ch_missing` does not
- **When** the owner calls `channels.delete({ channelId: "ch_missing" })`
- **Then** the call fails with `NOT_FOUND`
- **And** `ch_1` is unchanged

---

### REQ-channel-021: Creating a channel is idempotent per request

- **v3 sources**: `[REQ-no-lost-work]`, `[REQ-action-feedback]`, `[REQ-easy-ui]`
- **Description**: A create can be sent twice for one submission: the owner retries after a timeout, the network replays the request, or two tabs submit the same draft. `channels.create` takes an optional `requestId`; calls with the same `requestId` are the _same create request_ (design → Definitions) and make at most one channel. Mechanism: design → Concurrency rule 4.

**MUST**

- M1. `channels.create` accepts an optional `requestId` (1–100 characters) and keeps it with the channel it creates.
- M2. A repeat of the same create request with the same payload returns the channel the first call created (same `id`, in its current state), as a success. "Same payload" compares the repeat with the _create payload_ the first call stored with the channel (design → Definitions), never with the channel's current fields, so an edit made after the create does not change the answer.
- M3. The same `requestId` with a payload different from the stored _create payload_ is rejected with `CONFLICT` and `"Request <requestId> already created a different channel"`.
- M4. The New channel form sends a `requestId` generated once per submission. Pressing Create again after a failure without changing any field resends the same `requestId`; changing any field (name, niche, language, description) after a failure makes the next submit a new request with a new `requestId`; the next submission after a success uses a new `requestId`.
- M5. After a create fails, the New channel form re-reads the channel list, so a channel that the failed call did create (its response was lost) is shown in the list.
- M6. The form decides whether a retry is "unchanged" by comparing the _normalized create form_ of the retry with the one of the failed submission (design → Definitions), never with a stored or returned channel row. Fields that normalize to the same value are unchanged: an empty Language and `English` are the same, and so are values that differ only in surrounding whitespace.
- M7. `create_payload` is stored as a jsonb object (`jsonb_typeof(create_payload) = 'object'`) that holds exactly the _create payload_, never a JSON string.
- M8. Migration `0004` backfills every channel row whose `create_payload` is `NULL` with `{ name, niche, description, language }` of that row's current fields, so a repeat of a create made before the column existed is compared with a stored create payload as well.
- M9. Migration `0004` converts every row whose `create_payload` is a JSON string (`jsonb_typeof(create_payload) = 'string'`, written between the original `0003` and round 3) to the object that string holds (`(create_payload #>> '{}')::jsonb`).
- M10. An _applied migration_ (design → Definitions) is never edited: `0000` … `0003` keep exactly the SQL they were applied with (`0003` is `ALTER TABLE "channels" ADD COLUMN "create_payload" jsonb;` and nothing else) and their journal entries keep their `tag` and `when`. A data fix to rows an applied migration made is a new migration.

**MUST NOT**

- N1. A repeated or concurrent create of the same request MUST NOT create a second channel.
- N2. A concurrent duplicate MUST NOT surface a raw database error (unique violation); it answers like M2 or M3.
- N3. Creates with different `requestId`s, or without one, MUST NOT be merged into one channel.
- N4. A repeat of the same request with the same payload MUST NOT be answered `CONFLICT` because the channel was edited after the first create.
- N5. A repeat MUST NOT change the channel it returns (it does not re-apply the create payload over later edits).
- N6. The New channel form MUST NOT send a changed payload under an earlier submission's `requestId` (which can only ever answer `CONFLICT`), and MUST NOT leave a channel that was created by a call whose response was lost missing from the list.
- N7. An unchanged retry after a failed or lost create MUST NOT get a new `requestId` (which makes a second channel when the lost call had committed), also when a field is defaulted (Language empty → `English`).
- N8. A repeat MUST NOT be decided by comparing the channel's current fields because its `create_payload` is missing or stored as a string.
- N9. After migrating to the latest migration, a database that had already run the original `0003` MUST NOT hold a channel row whose `create_payload` is `NULL` or a JSON string.
- N10. Migration `0004` MUST NOT change a `create_payload` that is already a jsonb object (a channel renamed after its create keeps the payload it was created with).

#### Scenario REQ-channel-021.S1: A repeated create returns the first channel

- **Proves**: M1, M2, N1
- **Layers**: it, api-e2e
- **Given** in Postgres no channel exists
- **When** the owner calls `channels.create({ name: "Macro Watch", niche: "finance", requestId: "req-1" })` twice, one after the other
- **Then** both calls succeed with the same channel `id`
- **And** exactly one channel row exists, with `create_request_id = "req-1"`

#### Scenario REQ-channel-021.S2: Two concurrent creates of the same request make one channel

- **Proves**: N1, N2
- **Layers**: it
- **Given** in Postgres create A (`requestId: "req-2"`) is stopped right before its first write (_controlled interleaving_)
- **When** create B with the same input commits, and then A goes on
- **Then** both A and B succeed and return the same channel `id`
- **And** exactly one channel row with `create_request_id = "req-2"` exists, and neither call failed with a database error

#### Scenario REQ-channel-021.S3: The same requestId with a different payload is a conflict

- **Proves**: M3, N1
- **Layers**: it, api-e2e
- **Given** in Postgres a channel created with `{ name: "Macro Watch", niche: "finance", requestId: "req-3" }`
- **When** the owner calls `channels.create` through the API with `{ name: "Other", niche: "custom", requestId: "req-3" }`
- **Then** the call fails with oRPC `CONFLICT` and `"Request req-3 already created a different channel"`
- **And** still exactly one channel row exists for `req-3`, named `"Macro Watch"`

#### Scenario REQ-channel-021.S4: Different or missing requestIds are separate creates

- **Proves**: N3
- **Layers**: it, api-e2e
- **Given** in Postgres no channel exists
- **When** the owner creates `"Twin"` with `requestId: "req-a"`, `"Twin"` with `requestId: "req-b"`, and `"Twin"` twice without a `requestId`
- **Then** four channels named `"Twin"` exist

#### Scenario REQ-channel-021.S5: The New channel form reuses its requestId only for retries

- **Proves**: M4, N6
- **Layers**: ut
- **Given** the owner is on `/channels` and the server rejects the next `channels.create` with `"Network down"`
- **When** the owner submits `"Macro Watch"`, sees the error toast, and submits again
- **Then** both `channels.create` calls carried the same non-empty `requestId`
- **When** the owner then submits a second channel `"Rates Desk"`
- **Then** that call carries a different `requestId`

#### Scenario REQ-channel-021.S6: A repeat after the channel was deleted creates a new channel

- **Proves**: M1, N1
- **Layers**: it
- **Given** in Postgres a channel created with `requestId: "req-6"` and then deleted
- **When** the owner calls `channels.create` with the same input and `requestId: "req-6"`
- **Then** the call succeeds with a new channel `id`
- **And** exactly one channel row exists for `req-6`

#### Scenario REQ-channel-021.S7: A repeat after the channel was edited returns it unchanged

- **Proves**: M2, N1, N4, N5
- **Layers**: it
- **Given** in Postgres a channel created with `{ name: "Macro Watch", niche: "finance", requestId: "req-7" }`, then renamed to `"Renamed Watch"` with `channels.update`
- **When** the owner repeats `channels.create({ name: "Macro Watch", niche: "finance", requestId: "req-7" })`
- **Then** the call succeeds with the first channel's `id` and shows name `"Renamed Watch"`
- **And** exactly one channel row exists for `req-7`, still named `"Renamed Watch"`

#### Scenario REQ-channel-021.S8: The stored create payload decides, not the channel's current fields

- **Proves**: M3, N1
- **Layers**: it
- **Given** in Postgres a channel created with `{ name: "Macro Watch", niche: "finance", requestId: "req-8" }`, then renamed to `"Renamed Watch"`
- **When** the owner calls `channels.create({ name: "Renamed Watch", niche: "finance", requestId: "req-8" })`
- **Then** the call fails with `ChannelRequestConflictError` (`"Request req-8 already created a different channel"`)
- **And** exactly one channel row exists for `req-8`

#### Scenario REQ-channel-021.S9: Editing the form after a failed create starts a new request

- **Proves**: M4, N6
- **Layers**: ut
- **Given** the owner is on `/channels` and the server rejects the next `channels.create` with `"Network down"` (nothing is created)
- **When** the owner submits `"Macro Wtach"`, sees the error toast, corrects the name to `"Macro Watch"` and submits again
- **Then** the second `channels.create` carried a `requestId` different from the first, and it succeeded
- **And** the list shows `"Macro Watch"` once and no toast reads `Request … already created a different channel`

#### Scenario REQ-channel-021.S10: A create whose response was lost is shown, not stuck on CONFLICT

- **Proves**: M4, M5, N6
- **Layers**: ut
- **Given** the owner is on `/channels` and the server commits the next `channels.create` but its response is lost (the call fails with `"Network down"`)
- **When** the owner submits `"Macro Wtach"` and sees the error toast
- **Then** the list shows `"Macro Wtach"` (re-read after the failure)
- **When** the owner corrects the name to `"Macro Watch"` and submits again
- **Then** that call carried a new `requestId` and succeeded, the list shows both `"Macro Wtach"` and `"Macro Watch"`, and no toast reads `Could not create channel: Request … already created a different channel`

#### Scenario REQ-channel-021.S11: An unchanged retry with an empty Language keeps its requestId

- **Proves**: M4, M6, N1, N7
- **Layers**: ut
- **Given** the owner is on `/channels`, has typed `"Macro Watch"` and cleared the Language search (the `Select` falls back to `English`), and the server commits the next `channels.create` but its response is lost (the call fails with `"Network down"`)
- **When** the owner submits, sees the error toast, and presses Create again without changing any field
- **Then** both `channels.create` calls carried the same `requestId`
- **And** the server has exactly one channel named `"Macro Watch"` (language `English`) and the list shows it once

#### Scenario REQ-channel-021.S12: The create payload is stored as a jsonb object

- **Proves**: M1, M7, N8
- **Layers**: it
- **Given** in Postgres no channel exists
- **When** the owner calls `channels.create({ name: " Macro Watch ", niche: "finance", requestId: "req-12" })`
- **Then** the row's `jsonb_typeof(create_payload)` is `'object'`
- **And** `create_payload` is exactly `{ "name": "Macro Watch", "niche": "finance", "description": "", "language": "English" }`

#### Scenario REQ-channel-021.S13: The migrations backfill the create payload of older channels

- **Proves**: M2, M3, M8, N4, N8
- **Layers**: it
- **Given** a Postgres database migrated up to `0002`, holding a channel row `{ name: "Macro Watch", niche: "finance", description: "", language: "English", create_request_id: "req-13" }` and a row `"No Key"` without a request id
- **When** every later migration runs (`0003`, which adds the column, and `0004`, which backfills it)
- **Then** both rows have a `create_payload` object equal to their `{ name, niche, description, language }`
- **When** the first channel is renamed to `"Renamed Watch"` and the owner repeats `channels.create({ name: "Macro Watch", niche: "finance", requestId: "req-13" })`
- **Then** the call succeeds with that channel's `id`, showing `"Renamed Watch"`
- **And** `channels.create({ name: "Renamed Watch", niche: "finance", requestId: "req-13" })` fails with `ChannelRequestConflictError`

#### Scenario REQ-channel-021.S14: A database that already ran the original 0003 is backfilled by 0004

- **Proves**: M2, M3, M8, M9, N4, N8, N9, N10
- **Layers**: it
- **Given** a Postgres database migrated up to `0003` with the original `0003` SQL (`ALTER TABLE "channels" ADD COLUMN "create_payload" jsonb;` only), holding three channel rows: `"Macro Watch"` (`create_request_id` `"req-null"`, `create_payload` `NULL`); `"Str Watch"` (`"req-str"`, `create_payload` the JSON string `'{"name":"Str Watch","niche":"finance","description":"","language":"English"}'`); and `"Renamed Obj"` (`"req-obj"`, `create_payload` the object `{ name: "Obj Watch", niche: "finance", description: "", language: "English" }`)
- **When** the latest migrations run
- **Then** every row has `jsonb_typeof(create_payload) = 'object'`: `"Macro Watch"` holds `{ name: "Macro Watch", niche: "finance", description: "", language: "English" }`, `"Str Watch"` holds the object its string held, and `"Renamed Obj"` still holds `{ name: "Obj Watch", … }`
- **When** the owner repeats `channels.create` with the stored payload of each (`"Macro Watch"`/`"req-null"`, `"Str Watch"`/`"req-str"`, `"Obj Watch"`/`"req-obj"`)
- **Then** each call succeeds with that row's `id`
- **And** `channels.create({ name: "Renamed Obj", niche: "finance", requestId: "req-obj" })` fails with `ChannelRequestConflictError`

#### Scenario REQ-channel-021.S15: Applied migrations are never edited

- **Proves**: M10
- **Layers**: it
- **Given** the migrations folder `apps/api/drizzle`
- **When** its files and journal are read
- **Then** `0000_abnormal_bloodstrike.sql`, `0001_damp_tomas.sql`, `0002_channel_create_request_id.sql` and `0003_free_monster_badoon.sql` have the sha256 of the SQL they were applied with, and `0003` is exactly `ALTER TABLE "channels" ADD COLUMN "create_payload" jsonb;`
- **And** the journal entries `0` … `3` keep their `tag` and `when`, and every later entry has a larger `when`
