# Design: Channel (Stage 1 Core Rebuild)

## Architectural Alignment & Layer Rules

This change follows the v4 monorepo layer boundaries defined in `AGENTS.md` and `docs/architecture-design.md`:

| Package / App                           | Layer            | Responsibilities in Stage 1                                                                                                                                                                                                                                        | Forbidden Imports                               |
| --------------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------- |
| `packages/contract`                     | Contract         | Zod schemas, step/kind/preset constants, oRPC `channels` procedures, regenerated `openapi.json`.                                                                                                                                                                   | Anything except `zod` and `@orpc/*`.            |
| `apps/api`                              | `domain`         | Pure Channel entities, output-kind registry, Finance preset builder, plan validation (`planProblems`, `planRefusal`), review-map derivation, custom-field key slugging & prompt projection (`channelBrief`, `givenCustom`), and `ChannelRepository` port.          | NestJS, Drizzle, DB, BullMQ, LangChain.         |
| `apps/api`                              | `application`    | `ChannelsService` orchestrating repository reads/writes, niche preset seeding, plan & field validation, and minimal activity summary assembly.                                                                                                                     | NestJS decorators, Drizzle SQL.                 |
| `apps/api`                              | `infrastructure` | Drizzle schema (`channels`, `custom_field_values`), migration SQL, and `DrizzleChannelRepository` implementing `ChannelRepository`.                                                                                                                                | —                                               |
| `apps/api`                              | `interface`      | `ChannelsController` implementing `contract.channels.*` via `@orpc/nest`, wired in `AppModule`.                                                                                                                                                                    | Direct DB access.                               |
| `apps/worker` / `packages/domain-agent` | Worker / Agent   | No new BullMQ jobs or LangGraph graphs in Stage 1 (AI fill and pipeline execution belong to later stages). Existing `jobs` worker stays untouched.                                                                                                                 | —                                               |
| `apps/web`                              | `shared`         | Typed oRPC client (`shared/api`, unchanged except picking up new `contract.channels` types) and `ToastProvider` + `useActionToast` (`shared/ui`).                                                                                                                  | Feature modules.                                |
| `apps/web`                              | `features`       | `features/channels-list` (overview page + create channel modal/form) and `features/channel-detail` (detail page: Now summary, Output Plan + Review Map editor, Custom Fields editor, Description + Channel Field Values editor). Features never import each other. | Direct oRPC client import outside `shared/api`. |
| `apps/web`                              | `routes`         | Thin TanStack Router route files: `routes/channels/index.tsx` and `routes/channels/$channelId.tsx`, plus nav link in `routes/__root.tsx`.                                                                                                                          | Business logic.                                 |

---

## Key Design Decisions & Ambiguity Resolutions

1. **Review Map vs. Per-Output Approver (`[REQ-review-map]` + `[REQ-output-approver]` / `[DES-output-plan]`)**
   - In v3, `[REQ-review-map]` (a per-step switch) was retired by `[REQ-output-approver]` (an approver per output type), while issue #1 lists both in core scope.
   - **Resolution**: Single source of truth on each `OutputType.approver` (`'agent' | 'owner'`). The **Review Map** is derived per step (`'owner'` if any output type in that step has `approver === 'owner'`, `'auto'` if all output types in that step have `approver === 'agent'` or the step has no outputs). A dedicated `channels.setStepReview` procedure (and UI toggle per step) bulk-updates all output types in that step to `'owner'` or `'agent'`. `fullVibe` is `true` iff every step is `'auto'`. This prevents contradictory duplicate state while satisfying both requirements.

2. **Output Kinds & Finance Preset (`playbook-moves` at commit `39047ce`)**
   - At v3 commit `39047ce`, `moves` replaced `animations` and `clippings` was added to step 2 (`investigation`), with `shot-list` needing `voice-over` and `clippings`, and `cut-renders` needing `shot-list` and `moves`.
   - **Resolution**: Adopt the latest v3 output kinds (`series-plan`, `fact-sheet`, `clippings`, `script`, `voice-over`, `shot-list`, `moves`, `cut-renders`, `video`, `package`, `thumbnail`, `shorts`, `document`, `fields`) and the 14-item Finance preset from `production/pipeline/structure.c4` at `39047ce`. Core checklists for `voice-over` and `video` come from `designs/core-checklists.md`.

3. **Custom Field Values on `series` and `episode` Before Stage 2 Exists**
   - Stage 1 does not yet have `series` or `episodes` tables, yet `[REQ-custom-fields]` covers defining and owner-filling fields on `channel`, `series`, and `episode`.
   - **Resolution**: Store custom field values in a dedicated `custom_field_values` table keyed by `(channel_id, entity_level, entity_id)` with `ON DELETE CASCADE` to `channels.id`. For `channel`, `entity_id === channel_id` and is editable on the channel detail page. For `series` and `episode`, the API (`channels.getFieldValues` / `channels.setFieldValues`) validates keys and value kinds against the channel's definitions for that level and persists values immediately, so Stage 1 covers all three levels and Stage 2 plugs in without schema migration.

4. **Minimal Channel Activity (`[REQ-channel-activity]`)**
   - Production chains/items do not exist in Stage 1.
   - **Resolution**: Return a stable `ChannelActivitySummary` shape (`producing: boolean`, `waitingCount: number`, `activeItemsCount: number`) on channel list/detail responses. In Stage 1, channels have no active production runs yet, so summaries report `{ producing: false, waitingCount: 0, activeItemsCount: 0 }` (and the UI renders `"Nothing in production"`). Later stages will populate these counters from production chains without breaking the contract.

5. **Lean Channel Description (`[REQ-lean-description]`)**
   - v3 `record/knowledge/structure.c4` notes `description, at most 3 sentences`.
   - **Resolution**: Enforce a lean description rule in Zod/domain validation: trimmed string, at most 500 _characters_ and at most 3 _sentences_, both as defined under **Definitions** below. One function (`countSentences` in `packages/contract`) is used by both the web schema and the API (`REQ-channel-002` N5).

6. **Tenancy / Auth**
   - The walking skeleton has no `org_id` or Better Auth tables yet. Stage 1 tables omit `org_id` to match `runs` / `run_events`, designed for expand/contract addition when auth/tenancy lands.

---

## Data Model (Drizzle / Postgres)

Added to `apps/api/src/infrastructure/db/schema.ts` and generated as a new Drizzle migration under `apps/api/drizzle/`:

### `channels`

| Column              | SQL Type      | Constraints                  | Notes                                                                             |
| ------------------- | ------------- | ---------------------------- | --------------------------------------------------------------------------------- |
| `id`                | `text`        | `PRIMARY KEY`                | Generated via `IdGenerator` (e.g. UUID).                                          |
| `name`              | `text`        | `NOT NULL`                   | Trimmed, 1–120 chars.                                                             |
| `niche`             | `text`        | `NOT NULL DEFAULT 'custom'`  | Preset ID (`'finance'`) or `'custom'`.                                            |
| `description`       | `text`        | `NOT NULL DEFAULT ''`        | Lean channel description (≤ 3 sentences, ≤ 500 chars).                            |
| `language`          | `text`        | `NOT NULL DEFAULT 'English'` | Trimmed, 1–60 chars.                                                              |
| `salvage`           | `text`        | `NOT NULL DEFAULT 'ai'`      | `'ai' \| 'manual'`.                                                               |
| `output_types`      | `jsonb`       | `NOT NULL DEFAULT '[]'`      | Ordered `OutputType[]` for the channel's output plan.                             |
| `field_definitions` | `jsonb`       | `NOT NULL DEFAULT '[]'`      | Ordered `FieldDefinition[]` across all 3 levels (including soft-removed entries). |
| `create_request_id` | `text`        | `UNIQUE`, nullable           | Idempotency key of the create that made the channel (`REQ-channel-021`).          |
| `created_at`        | `timestamptz` | `NOT NULL DEFAULT now()`     | —                                                                                 |
| `updated_at`        | `timestamptz` | `NOT NULL DEFAULT now()`     | Updated on every write.                                                           |

### `custom_field_values`

| Column         | SQL Type      | Constraints                                          | Notes                                                                    |
| -------------- | ------------- | ---------------------------------------------------- | ------------------------------------------------------------------------ |
| `id`           | `text`        | `PRIMARY KEY`                                        | Generated via `IdGenerator`.                                             |
| `channel_id`   | `text`        | `NOT NULL REFERENCES channels(id) ON DELETE CASCADE` | Owning channel.                                                          |
| `entity_level` | `text`        | `NOT NULL`                                           | `'channel' \| 'series' \| 'episode'`.                                    |
| `entity_id`    | `text`        | `NOT NULL`                                           | For `channel`, equals `channel_id`; for `series`/`episode`, the item ID. |
| `values`       | `jsonb`       | `NOT NULL DEFAULT '{}'`                              | `Record<string, string \| string[]>`, keyed by `FieldDefinition.key`.    |
| `created_at`   | `timestamptz` | `NOT NULL DEFAULT now()`                             | —                                                                        |
| `updated_at`   | `timestamptz` | `NOT NULL DEFAULT now()`                             | Updated on every write.                                                  |

- **Unique index**: `custom_field_values_channel_level_entity_uidx` on `(channel_id, entity_level, entity_id)`.
- **Index**: `custom_field_values_channel_id_idx` on `(channel_id)`.

---

## Contract (`packages/contract`)

Add a `channels` namespace to `contract` in `packages/contract/src/contract.ts` (keeping `health` and `jobs` intact) and regenerate `packages/contract/openapi.json`:

### Shared Enums & Value Schemas

- `StepIdSchema`: `z.enum(['topic', 'investigation', 'script', 'material', 'assembly'])`
- `NicheIdSchema`: `z.enum(['finance', 'custom'])`
- `ApproverSchema`: `z.enum(['agent', 'owner'])`
- `SalvageModeSchema`: `z.enum(['ai', 'manual'])`
- `StepReviewModeSchema`: `z.enum(['owner', 'auto'])`
- `OutputKindIdSchema`: `z.enum(['series-plan', 'fact-sheet', 'clippings', 'script', 'voice-over', 'shot-list', 'moves', 'cut-renders', 'video', 'package', 'thumbnail', 'shorts', 'document', 'fields'])`
- `FieldLevelSchema`: `z.enum(['channel', 'series', 'episode'])`
- `FieldKindSchema`: `z.enum(['text', 'lines'])`
- `FieldFilledBySchema`: `z.enum(['owner', 'ai'])`
- `OutputTypeSchema`: `{ id, name, kind, step, brief, checklist, partChecklist, approver, settings }`
- `OutputPlanSchema`: `{ types: OutputTypeSchema[], salvage: SalvageModeSchema }`
- `PlanProblemSchema`: `{ code: string, typeId?: string, message: string }`
- `PlanValidationSchema`: `{ valid: boolean, refusal: string | null, problems: PlanProblemSchema[] }`
- `ReviewMapStepSchema`: `{ step: StepIdSchema, mode: StepReviewModeSchema, outputCount: number, ownerApprovedCount: number }`
- `ReviewMapSchema`: `{ steps: ReviewMapStepSchema[], fullVibe: boolean }`
- `FieldDefinitionSchema`: `{ key, label, level, kind, filledBy, instruction, givenTo, removed }`
- `ChannelActivitySummarySchema`: `{ producing: boolean, waitingCount: number, activeItemsCount: number }`
- `ChannelSummarySchema`: `{ id, name, niche, description, language, outputCount, planValid, planRefusal, ownerGateCount, fullVibe, fieldCount, activity, createdAt, updatedAt }`
- `ChannelDetailSchema`: `{ id, name, niche, description, language, outputPlan, planValidation, reviewMap, fieldDefinitions, channelFieldValues, activity, createdAt, updatedAt }`

### oRPC Procedures (`contract.channels`)

| Procedure                      | Method & Path                                               | Input                                                  | Output                                   | Purpose                                                                                                            |
| ------------------------------ | ----------------------------------------------------------- | ------------------------------------------------------ | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `channels.list`                | `GET /channels`                                             | —                                                      | `ChannelSummarySchema[]`                 | Overview list with per-channel summary & minimal activity.                                                         |
| `channels.listPresets`         | `GET /channels/presets`                                     | —                                                      | `PresetSummarySchema[]`                  | Available niche presets (`finance`, `custom`) and output kind metadata.                                            |
| `channels.create`              | `POST /channels`                                            | `{ name, niche, description?, language?, requestId? }` | `ChannelDetailSchema`                    | Create channel; seeds output plan from preset (`finance`) or empty (`custom`).                                     |
| `channels.get`                 | `GET /channels/{channelId}`                                 | `{ channelId }`                                        | `ChannelDetailSchema`                    | Full channel detail, plan validation, review map, definitions, channel field values, activity.                     |
| `channels.update`              | `PATCH /channels/{channelId}`                               | `{ channelId, name?, description?, language? }`        | `ChannelDetailSchema`                    | Update channel metadata & lean description.                                                                        |
| `channels.delete`              | `DELETE /channels/{channelId}`                              | `{ channelId }`                                        | `OkOutputSchema`                         | Delete channel and cascade its custom field values.                                                                |
| `channels.updateOutputPlan`    | `PUT /channels/{channelId}/output-plan`                     | `{ channelId, types, salvage? }`                       | `ChannelDetailSchema`                    | Replace ordered output types & salvage mode; recomputes validation & review map.                                   |
| `channels.setStepReview`       | `PUT /channels/{channelId}/review-map/{step}`               | `{ channelId, step, mode: 'owner' \| 'auto' }`         | `ChannelDetailSchema`                    | Bulk-set approvers for all output types in `step` (`owner` → `'owner'`, `auto` → `'agent'`).                       |
| `channels.setFieldDefinitions` | `PUT /channels/{channelId}/fields/{level}`                  | `{ channelId, level, definitions }`                    | `ChannelDetailSchema`                    | Replace active definitions for `level`; auto-slugs new keys, soft-removes omitted keys, restores re-supplied keys. |
| `channels.getFieldValues`      | `GET /channels/{channelId}/field-values/{level}/{entityId}` | `{ channelId, level, entityId }`                       | `{ channelId, level, entityId, values }` | Read stored custom field values for an entity.                                                                     |
| `channels.setFieldValues`      | `PUT /channels/{channelId}/field-values/{level}/{entityId}` | `{ channelId, level, entityId, values }`               | `{ channelId, level, entityId, values }` | Merge owner-filled custom field values (`null` clears a key); validates active keys and `text`/`lines` types.      |

---

## Domain Logic (`apps/api/src/domain`)

Pure TypeScript modules with zero framework/DB imports:

- `channel.ts`: Domain types and errors (`ChannelNotFoundError`, `InvalidChannelInputError`, `InvalidFieldDefinitionError`, `InvalidFieldValueError`).
- `output-kinds.ts`:
  - `STEP_IDS` (`['topic', 'investigation', 'script', 'material', 'assembly']`) and `OUTPUT_KINDS` registry with `label`, `step`, `parts`, `needs`, `max`, `defaultChecklist`, `defaultPartChecklist`.
  - `validateOutputPlan(plan, fieldDefinitions)`: checks empty plan (`"No outputs"`), missing `series-plan` (`"No Series plan"`), prerequisite ordering (`"{name} needs {kind label}"`), `max` cardinality (`"{kind label} allows at most {max}"`), `fields` per-level uniqueness (`"{Level} fields planned twice"`), and missing `fields` type when an active `filledBy: 'ai'` definition exists for `series` or `episode` (`"{Level} fields need Fields"`).
  - `deriveReviewMap(plan)`: computes per-step `{ step, mode, outputCount, ownerApprovedCount }` and `fullVibe`.
- `presets.ts`:
  - `financePresetPlan(idGen)`: constructs the 14-item Finance preset output plan with default briefs, checklists (including Voice-over and Video core checklists from `DES-core-checklists`), and approvers.
  - `presetPlanForNiche(niche, idGen)`: returns `financePresetPlan` for `'finance'`, empty `{ types: [], salvage: 'ai' }` for `'custom'`.
- `custom-fields.ts`:
  - `slugFieldKey(label, takenKeys)`: lower-kebab ASCII slug (`field` fallback), suffixed `-2`, `-3`… until unique across all keys on the channel (including removed).
  - `mergeFieldDefinitions(existingAll, level, incoming, validOutputTypeIds)`: validates `channel` level rejects `filledBy: 'ai'` (`"Channel fields are filled by you"`) and `givenTo` IDs exist in the plan (`"No output <id>"`); preserves existing keys, generates keys for new ones, soft-removes omitted definitions (`removed: true`), restores re-supplied removed keys (`removed: false`).
  - `mergeFieldValues(definitions, level, existingValues, patch)`: validates each patched key is an active (non-removed) definition of `level` (`"No field <key>"`) and matches `text` (string) vs `lines` (string[]) (`"<label> takes text"` / `"<label> takes lines"`); `null` deletes the key.
  - `formatChannelBrief(channel)` & `projectGivenCustomFields(definitions, level, values, outputTypeIds)`: pure projection helpers for downstream stages (`[REQ-lean-description]`, `[DES-given-fields]`).

---

## Worker / Domain Agent (`apps/worker`, `packages/domain-agent`)

- Stage 1 introduces **no new BullMQ queues, worker consumers, or LangGraph subgraphs**.
- AI-assisted output drafting and AI custom-field filling (`output.fields`) are explicitly deferred to the AI Support stage.
- Existing `jobs` worker and `domain-agent` tests must remain passing without modification.

---

## Frontend (`apps/web`)

### Shared UI (`apps/web/src/shared/ui/`)

- `ToastProvider.tsx` & `useActionToast.ts`:
  - Context + accessible toast region (`role="status"` / `aria-live="polite"`).
  - `runWithToast(actionFn, { pending, success, error })`: immediately renders a pending toast, awaits the async mutation, and transitions the same toast to success or error (with error message).
  - Every channel mutation in `features/channels-list` and `features/channel-detail` goes through `useActionToast`.

### Routes (`apps/web/src/routes/`)

- `routes/__root.tsx`: add top-level navigation links for `Channels` (`/channels`) and `Jobs` (`/jobs`).
- `routes/channels/index.tsx`: renders `ChannelsListPage` from `features/channels-list`.
- `routes/channels/$channelId.tsx`: renders `ChannelDetailPage` from `features/channel-detail`.

### Features (`apps/web/src/features/`)

- `features/channels-list/`:
  - `ChannelsListPage.tsx`: queries `channels.list`; renders channel summary cards (name link, niche badge, lean description, output count, plan status badge, review mode summary, field count, activity status) and a "New channel" form (Name, Niche select `[Finance | Custom]`, Language, Lean Description) wrapped in `useActionToast`.
- `features/channel-detail/`:
  - `ChannelDetailPage.tsx`: queries `channels.get` and `channels.listPresets`; renders:
    1. **Header**: channel name, niche badge, plan readiness badge, Delete channel action (with confirmation).
    2. **Now / Activity Card**: minimal activity summary (`"Nothing in production"` when idle).
    3. **Outputs & Review Map Card**: 5-step summary with per-step Review Map toggle (`Owner` / `Auto`), `Full vibe` indicator, output-type badges with approver tags, plan validation problem badges, and an expandable/overlay editor to add, edit, remove, reorder output types, toggle per-output approvers, and switch salvage mode (`AI` / `Manual`).
    4. **Custom Fields Card**: level summary (`Channel`, `Series`, `Episode` counts) and tabbed editor to add, edit, soft-remove, and restore definitions (hiding `AI` filled-by option on the `Channel` tab).
    5. **Description & Channel Values Card**: displays lean description, language, and active channel-level custom field values; edit form updates channel metadata (`channels.update`) and channel field values (`channels.setFieldValues`).

---

## Definitions

Every rule in the specs that depends on one of these terms means exactly this.

- **Character**: one UTF-16 code unit of the trimmed text, i.e. JavaScript `string.length` after `trim()`. The 500-character limit is `length <= 500`.
- **Sentence**: counted by `countSentences(text)` (`packages/contract`), the only implementation, used by both the web schema and the API:
  1. The text is trimmed; empty text has 0 sentences.
  2. These periods are _protected_ and never end a sentence: a period with a digit on both sides (`2.5`, `2,400.50`); every period of _dotted initials_ — two or more single letters each followed by a period (`U.S.`, `e.g.`, `i.e.`); the period ending a _listed abbreviation_ — `e.g`, `i.e`, `vs`, `mr`, `mrs`, `ms`, `dr`, `prof`, `inc`, `ltd`, `corp`, `co`, `jr`, `sr`, `st`, `etc`, `no`, `fig`, `approx` as a whole word, any case.
  3. A _terminator_ is a run of one or more of `.` `!` `?` `…` (U+2026) that are not protected, optionally followed by closing quotes or brackets (`"` `'` `”` `’` `)` `]`), and then followed by whitespace or the end of the text. `...` is a terminator like `…`.
  4. The sentence count is the number of segments between terminators that contain at least one letter or digit.
  - Consequence (accepted): a listed abbreviation or dotted initials at the very end of a sentence (`… listed in the U.S. Next …`) do not end it, so such a pair counts as one sentence.
- **Lean description**: a description that, after trimming, has at most 500 characters and at most 3 sentences.
- **Duplicate output type**: two entries of one `updateOutputPlan` payload with the same `id`. Entries without an `id` are never duplicates.
- **Duplicate field key**: two entries of one `setFieldDefinitions` payload with the same `key`. Entries without a `key` get distinct slugs and are never duplicates.
- **Given to all**: a definition with `givenTo: []`. Its value goes to every output type of its level. A non-empty `givenTo` gives it only to those output types.
- **Active definition**: a field definition with `removed: false`. Only active definitions take values (`REQ-channel-011`) and appear in projections (`REQ-channel-012`).
- **Part (of a channel)**: what one write owns. `metadata.name`, `metadata.description`, `metadata.language` (each separately); `outputPlan` (types, order and salvage, plus the `givenTo` pruning that the same save causes); `approver` of the output types of one step; the field definitions of one level; the value of one key on one entity (`channel_id`, `level`, `entity_id`, `key`).
- **Same create request**: two `channels.create` calls carrying the same non-empty `requestId`. The web form generates the `requestId` (a UUID) once per submission and resends it unchanged when the owner retries that submission. Calls without a `requestId`, or with different ones, are different requests. The same `requestId` with a different payload (trimmed `name`, `niche`, `description`, `language` after defaults) is a misuse, answered `CONFLICT`.
- **Write**: one call of `create`, `update`, `updateOutputPlan`, `setStepReview`, `setFieldDefinitions`, `setFieldValues` or `delete`. It _commits_ when its database transaction commits.
- **In flight**: a write that has read the channel but not yet committed.
- **Controlled interleaving**: in a test, write A runs until right before its first `INSERT`/`UPDATE`/`DELETE` statement and is held there; write B then runs until it has resolved or is waiting on a Postgres lock (seen in `pg_stat_activity`); then A is released. No sleeps decide the order.
- **Pending (web)**: an action whose request has been sent and has not yet been answered.
- **Draft, base, dirty, clean (web)**: per input of the Description & Channel Values form. The _base_ is the server value the input was last initialized from (page load, channel switch, or a confirmed save of that input). The _draft_ is what the input shows. The input is _dirty_ when draft ≠ base after trimming (for `lines` fields, after splitting into trimmed non-empty lines), otherwise _clean_.
- **Changed elsewhere (web)**: a _dirty_ input whose latest server value ≠ its base.
- **Job**: a BullMQ/LangGraph run. Stage 1 has no job that reads or writes a channel; the only jobs are the walking-skeleton `runs`, which are not tied to channels.

---

## State × action tables

Each cell is the resulting state (or the error), followed by the scenarios that prove it. `n/a` means the action cannot apply to that state, with the reason. Job columns are `n/a` in Stage 1 because no job acts on a channel (see Concurrency).

### Channel (API)

| State                    | create                                                                                                                                                            | create again with the same `requestId`                                                                       | get / list                                        | update                                                                                                       | updateOutputPlan                                                                                                                                                         | setStepReview                                   | setFieldDefinitions                                                                      | setFieldValues                                                       | getFieldValues                           | delete                                                                                                      | retry of a failed write                                 | job event (start, step, pause, finish)    | owner action on a running or paused job | stream resume                      |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | ---------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | ----------------------------------------- | --------------------------------------- | ---------------------------------- |
| absent                   | `active` REQ-channel-001.S1, REQ-channel-001.S2; blank name stays `absent` REQ-channel-001.S3; different or no `requestId` → separate channels REQ-channel-021.S4 | n/a (no earlier create to repeat)                                                                            | `NOT_FOUND` REQ-channel-002.S6                    | `NOT_FOUND` REQ-channel-002.S6                                                                               | `NOT_FOUND` REQ-channel-002.S6                                                                                                                                           | `NOT_FOUND` REQ-channel-002.S6                  | `NOT_FOUND` REQ-channel-002.S6                                                           | `NOT_FOUND`, no row created REQ-channel-002.S6                       | `NOT_FOUND` REQ-channel-002.S6           | `NOT_FOUND` REQ-channel-003.S3                                                                              | `NOT_FOUND` like the first try REQ-channel-002.S6       | n/a (no job acts on a channel in Stage 1) | n/a (no job in Stage 1)                 | n/a (no channel stream in Stage 1) |
| active                   | n/a (create never targets an existing id; new ids never collide, REQ-channel-001.S4)                                                                              | same channel returned, nothing created REQ-channel-021.S1; different payload → `CONFLICT` REQ-channel-021.S3 | `active` REQ-channel-002.S1, REQ-channel-007.S5   | `active` REQ-channel-002.S1, REQ-channel-002.S5; rejected → unchanged REQ-channel-002.S3, REQ-channel-002.S4 | `active` REQ-channel-006.S1, REQ-channel-006.S2, REQ-channel-006.S3, REQ-channel-006.S5, REQ-channel-020.S1; rejected → unchanged REQ-channel-004.S3, REQ-channel-006.S4 | `active` REQ-channel-008.S1, REQ-channel-008.S3 | `active` REQ-channel-009.S1; rejected → unchanged REQ-channel-009.S2, REQ-channel-009.S4 | `active` REQ-channel-011.S1; rejected → unchanged REQ-channel-011.S3 | `active` REQ-channel-011.S1              | `deleted` REQ-channel-003.S1, REQ-channel-003.S2                                                            | `active`, same result as a first try REQ-channel-019.S6 | n/a (no job in Stage 1)                   | n/a (no job in Stage 1)                 | n/a (no channel stream in Stage 1) |
| active · write in flight | n/a (create never targets an existing id)                                                                                                                         | one channel; the later create returns it REQ-channel-021.S2                                                  | `active`, last committed state REQ-channel-016.S1 | both parts kept; same field → last commit wins REQ-channel-016.S1, REQ-channel-016.S5                        | both parts kept REQ-channel-016.S2                                                                                                                                       | both parts kept REQ-channel-016.S1              | both parts kept REQ-channel-016.S2, REQ-channel-016.S4                                   | both keys kept REQ-channel-016.S3                                    | last committed values REQ-channel-016.S3 | `deleted`; the in-flight write fails `NOT_FOUND` REQ-channel-017.S1, REQ-channel-017.S2, REQ-channel-017.S3 | same as the write it repeats REQ-channel-016.S5         | n/a (no job in Stage 1)                   | n/a (no job in Stage 1)                 | n/a (no channel stream in Stage 1) |
| deleted                  | n/a (ids are never reused)                                                                                                                                        | `active`: a new channel (the key went with the deleted one) REQ-channel-021.S6                               | `NOT_FOUND`, not listed REQ-channel-003.S1        | `NOT_FOUND`, nothing written REQ-channel-017.S1                                                              | `NOT_FOUND` REQ-channel-017.S3                                                                                                                                           | `NOT_FOUND` REQ-channel-017.S3                  | `NOT_FOUND` REQ-channel-017.S3                                                           | `NOT_FOUND`, no row inserted REQ-channel-017.S2                      | `NOT_FOUND` REQ-channel-003.S1           | `NOT_FOUND` REQ-channel-003.S1                                                                              | `NOT_FOUND` REQ-channel-017.S1                          | n/a (no job in Stage 1)                   | n/a (no job in Stage 1)                 | n/a (no channel stream in Stage 1) |

### Field definition (API)

| State   | save its level, included                 | save its level, omitted                   | save its level, included with a new label                 | save another level           | plan save drops some of its `givenTo` outputs | plan save drops all of its `givenTo` outputs             | `setFieldValues` on its key                                  | payload lists its key twice                 | channel deleted                             |
| ------- | ---------------------------------------- | ----------------------------------------- | --------------------------------------------------------- | ---------------------------- | --------------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------- | ------------------------------------------- |
| absent  | `active`, slugged key REQ-channel-009.S1 | n/a (nothing to omit)                     | n/a (a new definition has no old label)                   | n/a (nothing to change)      | n/a (no definition)                           | n/a (no definition)                                      | rejected `No field <key>`, stays `absent` REQ-channel-011.S2 | rejected, stays `absent` REQ-channel-009.S4 | n/a (no definition)                         |
| active  | `active` REQ-channel-009.S1              | `removed`, values kept REQ-channel-010.S1 | `active`, same key, values kept REQ-channel-010.S2        | unchanged REQ-channel-010.S3 | `active`, ids pruned REQ-channel-020.S1       | `removed`, `givenTo: []`, values kept REQ-channel-020.S3 | `active`, value merged REQ-channel-011.S1                    | rejected, unchanged REQ-channel-009.S4      | `absent` with all values REQ-channel-003.S2 |
| removed | `active` (restored) REQ-channel-010.S1   | `removed` REQ-channel-010.S1              | `active` (restored) with the new label REQ-channel-010.S1 | unchanged REQ-channel-010.S3 | `removed`, ids pruned REQ-channel-020.S3      | `removed`, `givenTo: []` REQ-channel-020.S3              | rejected `No field <key>` REQ-channel-011.S4                 | rejected, unchanged REQ-channel-009.S4      | `absent` with all values REQ-channel-003.S2 |

### Description & Channel Values input (web)

| State  | owner types                                                 | refetch, server unchanged               | refetch, changed elsewhere                                  | Save                                                                    | save confirmed                          | save rejected                                       | `update` ok, `setFieldValues` rejected                      | Save again after a rejection (retry)             | other channel opened                                                               | channel deleted elsewhere                                   |
| ------ | ----------------------------------------------------------- | --------------------------------------- | ----------------------------------------------------------- | ----------------------------------------------------------------------- | --------------------------------------- | --------------------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------ | ---------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| clean  | `dirty` REQ-channel-019.S1                                  | `clean` REQ-channel-019.S3              | `clean`, shows the new value REQ-channel-019.S3             | `clean`, nothing sent REQ-channel-019.S5                                | n/a (nothing pending)                   | n/a (nothing pending)                               | n/a (nothing pending)                                       | n/a (nothing was rejected)                       | `clean`, that channel's values REQ-channel-019.S2                                  | `Channel not found` REQ-channel-019.S8                      |
| dirty  | `dirty` REQ-channel-019.S1                                  | `dirty`, draft kept REQ-channel-019.S1  | `dirty`, draft kept, `Changed elsewhere` REQ-channel-019.S4 | `saving`, only dirty inputs sent REQ-channel-018.S2, REQ-channel-019.S5 | n/a (nothing pending)                   | n/a (nothing pending)                               | n/a (nothing pending)                                       | `saving`, the same draft sent REQ-channel-019.S6 | `clean`, that channel's values (draft dropped) REQ-channel-019.S2                  | `Channel not found` REQ-channel-019.S8                      |
| saving | n/a (inputs are read-only while saving, REQ-channel-018 M1) | `saving`, draft kept REQ-channel-019.S6 | `saving`, draft kept REQ-channel-019.S6                     | `saving`, no second request REQ-channel-018.S2                          | `clean`, saved value REQ-channel-019.S2 | `dirty`, draft kept, error toast REQ-channel-019.S6 | metadata `clean` (saved), values `dirty` REQ-channel-019.S7 | `saving`, no second request REQ-channel-018.S2   | n/a (the page unmounts; the save still settles with its toast per REQ-channel-015) | `NOT_FOUND` answer → `Channel not found` REQ-channel-019.S8 |

### Owner action control and its toast (web)

| State     | click the control                                                                      | server confirms                                                   | server rejects                                                           | a read taken before the write is delivered                     | 60 s pass                                         |
| --------- | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------ | -------------------------------------------------------------- | ------------------------------------------------- |
| idle      | `pending`, pending toast REQ-channel-015.S1, REQ-channel-015.S4                        | n/a (nothing sent)                                                | n/a (nothing sent)                                                       | `idle`, shows what the server returned REQ-channel-019.S3      | n/a (no toast)                                    |
| pending   | disabled, no second request REQ-channel-018.S1, REQ-channel-018.S2, REQ-channel-018.S3 | `succeeded`, success toast REQ-channel-014.S2, REQ-channel-018.S1 | `failed`, error toast with reason REQ-channel-014.S4, REQ-channel-015.S2 | `pending`, does not replace confirmed state REQ-channel-018.S4 | `pending`, toast stays pending REQ-channel-015.S1 |
| succeeded | `pending` again REQ-channel-015.S4                                                     | n/a (already settled)                                             | n/a (already settled)                                                    | confirmed state kept REQ-channel-018.S4                        | n/a (success toasts may dismiss themselves)       |
| failed    | `pending` (retry) REQ-channel-019.S6                                                   | n/a (already settled)                                             | n/a (already settled)                                                    | shows the server state, not the attempt REQ-channel-014.S4     | error toast still shown REQ-channel-015.S3        |

---

## Concurrency

**Baseline (binding for every stage): the owner's action always wins.** Every job-side write is a compare-and-set on the expected state and the current run id (`UPDATE … WHERE id = $item AND state = $expected AND run_id = $run`). If it updates 0 rows, the run was superseded: it ends `cancelled` and writes nothing more.

**Stage 1 (this change).** No job reads or writes a channel, so there is no job-side write to guard; the job columns of the tables above are `n/a`. What can run at the same time are owner writes: the same channel open in two tabs, or a second save sent before the first is answered.

| Owner action                    | Runs at the same time as              | Outcome                                                     | Scenario                                                   |
| ------------------------------- | ------------------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------- |
| `update` (metadata)             | `setStepReview` on the same channel   | both kept                                                   | REQ-channel-016.S1                                         |
| `update` (one field)            | `update` of the same field            | last commit wins; other fields of both kept                 | REQ-channel-016.S5                                         |
| `updateOutputPlan`              | `setFieldDefinitions` adding a field  | both kept; pruning never drops the new field                | REQ-channel-016.S2                                         |
| `setFieldDefinitions` (level X) | `setFieldDefinitions` (level Y)       | both kept                                                   | REQ-channel-016.S4                                         |
| `setFieldValues` (key a)        | `setFieldValues` (key b), same entity | both keys kept                                              | REQ-channel-016.S3                                         |
| `create` (requestId r)          | `create` with the same requestId r    | one channel; both calls return it; no raw unique-violation  | REQ-channel-021.S2                                         |
| any write                       | `delete` of the same channel          | delete wins; the write fails `NOT_FOUND` and writes nothing | REQ-channel-017.S1, REQ-channel-017.S2, REQ-channel-017.S3 |
| any write from the detail page  | a second write from the same page     | the second is not sent while the first is pending           | REQ-channel-018.S1, REQ-channel-018.S2, REQ-channel-018.S3 |
| a refetch                       | a write from the same page            | the confirmed write is not replaced by the older read       | REQ-channel-018.S4                                         |

Rules the implementation must follow (they are what the scenarios check, not a choice of mechanism):

1. Each write changes only its _part_ (Definitions). A write never writes back columns or jsonb entries it did not change from a copy it read earlier. Ways to meet this: column-scoped `UPDATE`, jsonb merge in SQL, or `SELECT … FOR UPDATE` in one transaction around the read-modify-write.
2. Every write that targets an existing channel checks, in the same statement or transaction, that the channel still exists. Zero rows updated means `ChannelNotFoundError`, never success. A foreign-key violation on `custom_field_values.channel_id` is mapped to `ChannelNotFoundError`.
3. `updateOutputPlan` applies the `givenTo` pruning of `REQ-channel-020` to the definitions as they are when it commits, not as they were when it read.

4. **Create idempotency** (`REQ-channel-021`): `CreateChannelInput` gets an optional `requestId` (string, 1–100 chars). `channels` gets a nullable column `create_request_id text` with a `UNIQUE` index (migration owned by green-api). Create inserts with `ON CONFLICT (create_request_id) DO NOTHING`; if nothing was inserted it reads the row with that key: same payload → return it as the result; different payload → `ChannelRequestConflictError`, mapped to oRPC `CONFLICT` with `"Request <requestId> already created a different channel"`. A unique violation is never surfaced raw. The key lives on the channel row, so it is released when the channel is deleted.

**Binding on Stage 2+ (recorded here, owned by the stage that adds the job).** When series, episodes and production runs exist on a channel:

- Deleting a channel (or a series/episode) first supersedes every run on it: each run's next compare-and-set updates 0 rows, the run ends `cancelled`, and it writes nothing more (no event after the terminal one, no re-created row).
- An owner edit or reject on an item while its run is `running` or `awaiting_approval` wins the same way; the run's late write updates 0 rows and is dropped.
- Retry or resume after `failed` / `cancelled` starts a new run id; events of the old run id are ignored, and a resumed stream continues after the last event id the client saw without duplicates.
- Those rules get their own REQs, scenarios and Postgres tests in that stage; Stage 1 tests cover only the owner-vs-owner and write-vs-delete races above.

---

## Cross-cutting v3 requirements

| v3 requirement                                                                                                                                   | In scope here                    | Satisfied by                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `[REQ-no-lost-work]` — concurrent work, the owner's edits included, never overwrites or loses another's                                          | yes                              | REQ-channel-016 (concurrent writes), REQ-channel-021 (one channel per create request), REQ-channel-017 (writes vs delete), REQ-channel-019 (drafts vs refetch, partial saves), REQ-channel-010 / REQ-channel-011 / REQ-channel-020 (values never lost on remove, rename or plan change), REQ-channel-007 N2 (invalid plans are stored, not refused) |
| `[REQ-proposed-approved]` — everything produced is proposed until approved; later steps build on proposed work (retires `[REQ-output-approver]`) | partly: Stage 1 produces nothing | REQ-channel-006 and REQ-channel-008 store who approves each output type; the proposed/approved state of produced outputs belongs to Stage 2+                                                                                                                                                                                                        |
| `[RULE-steps-shown]` / `[REQ-no-dead-items]` — every step and its state is shown; nothing shows as running when nothing runs it                  | yes (for owner actions)          | REQ-channel-018 (pending actions shown, nothing left pending), REQ-channel-015 N2 (no pending toast after settle), REQ-channel-019 M9 (a deleted channel is not shown as live), activity summary shows `Nothing in production` (REQ-channel-013, REQ-channel-014)                                                                                   |
| `[REQ-action-feedback]` — every action answers at once, then says whether it worked                                                              | yes                              | REQ-channel-015 (pending → success / error, error stays), REQ-channel-018                                                                                                                                                                                                                                                                           |
| `[REQ-easy-ui]` — what it shows is always true                                                                                                   | yes                              | REQ-channel-007 N1 (never `Ready` when invalid), REQ-channel-014 N2 (failed write not shown as done), REQ-channel-018 N2, REQ-channel-019 (clean inputs follow the server, `Changed elsewhere`, partial failure shows what was saved, deleted channel shows `Channel not found`), REQ-channel-002 N5 (web and API agree on lean descriptions)       |
| `[RULE-checklist-gate]` — a hand-off waits for an approved review                                                                                | partly: Stage 1 has no hand-offs | REQ-channel-007 (a channel produces nothing until its plan is valid); the gate itself belongs to Stage 2+                                                                                                                                                                                                                                           |
