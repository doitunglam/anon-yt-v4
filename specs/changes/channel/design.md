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
   - **Resolution**: Enforce a lean description rule in Zod/domain validation: trimmed string, max 500 characters and at most 3 sentences (counting non-empty sentence segments split by `[.!?]+`).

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

| Procedure                      | Method & Path                                               | Input                                           | Output                                   | Purpose                                                                                                            |
| ------------------------------ | ----------------------------------------------------------- | ----------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `channels.list`                | `GET /channels`                                             | —                                               | `ChannelSummarySchema[]`                 | Overview list with per-channel summary & minimal activity.                                                         |
| `channels.listPresets`         | `GET /channels/presets`                                     | —                                               | `PresetSummarySchema[]`                  | Available niche presets (`finance`, `custom`) and output kind metadata.                                            |
| `channels.create`              | `POST /channels`                                            | `{ name, niche, description?, language? }`      | `ChannelDetailSchema`                    | Create channel; seeds output plan from preset (`finance`) or empty (`custom`).                                     |
| `channels.get`                 | `GET /channels/{channelId}`                                 | `{ channelId }`                                 | `ChannelDetailSchema`                    | Full channel detail, plan validation, review map, definitions, channel field values, activity.                     |
| `channels.update`              | `PATCH /channels/{channelId}`                               | `{ channelId, name?, description?, language? }` | `ChannelDetailSchema`                    | Update channel metadata & lean description.                                                                        |
| `channels.delete`              | `DELETE /channels/{channelId}`                              | `{ channelId }`                                 | `OkOutputSchema`                         | Delete channel and cascade its custom field values.                                                                |
| `channels.updateOutputPlan`    | `PUT /channels/{channelId}/output-plan`                     | `{ channelId, types, salvage? }`                | `ChannelDetailSchema`                    | Replace ordered output types & salvage mode; recomputes validation & review map.                                   |
| `channels.setStepReview`       | `PUT /channels/{channelId}/review-map/{step}`               | `{ channelId, step, mode: 'owner' \| 'auto' }`  | `ChannelDetailSchema`                    | Bulk-set approvers for all output types in `step` (`owner` → `'owner'`, `auto` → `'agent'`).                       |
| `channels.setFieldDefinitions` | `PUT /channels/{channelId}/fields/{level}`                  | `{ channelId, level, definitions }`             | `ChannelDetailSchema`                    | Replace active definitions for `level`; auto-slugs new keys, soft-removes omitted keys, restores re-supplied keys. |
| `channels.getFieldValues`      | `GET /channels/{channelId}/field-values/{level}/{entityId}` | `{ channelId, level, entityId }`                | `{ channelId, level, entityId, values }` | Read stored custom field values for an entity.                                                                     |
| `channels.setFieldValues`      | `PUT /channels/{channelId}/field-values/{level}/{entityId}` | `{ channelId, level, entityId, values }`        | `{ channelId, level, entityId, values }` | Merge owner-filled custom field values (`null` clears a key); validates active keys and `text`/`lines` types.      |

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
