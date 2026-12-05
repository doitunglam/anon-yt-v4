# Tasks: Channel (Stage 1 Core Rebuild)

Ordered implementation plan for `feature/channel` (based on `develop`), aligned with `docs/architecture-design.md` (Delivery plane) and `AGENTS.md`.

---

## 1. `contract+red` — Contract, Migration & Failing REQ-Tagged Tests

- **Depends on**: none (spec frozen)
- **Requirements**: `REQ-channel-001` through `REQ-channel-015`
- **Allowed paths**:
  - `packages/contract/src/**`
  - `packages/contract/openapi.json`
  - `apps/api/src/infrastructure/db/schema.ts`
  - `apps/api/drizzle/**`
  - `apps/api/src/domain/**/*.test.ts`
  - `apps/api/src/application/**/*.test.ts`
  - `apps/api/src/interface/**/*.test.ts`
  - `apps/web/src/test/**`
  - `apps/web/src/features/channels-list/**/*.test.tsx`
  - `apps/web/src/features/channel-detail/**/*.test.tsx`
  - `apps/web/src/shared/ui/**/*.test.tsx`
- **Checklist**:
  - [ ] Add Channel, Output Plan, Review Map, Preset, Output Kind, Custom Field Definition/Value, and Channel Activity Zod schemas to `packages/contract/src/schemas.ts` (or a dedicated `packages/contract/src/channel-schemas.ts` re-exported from `index.ts`).
  - [ ] Add `contract.channels` procedures (`list`, `listPresets`, `create`, `get`, `update`, `delete`, `updateOutputPlan`, `setStepReview`, `setFieldDefinitions`, `getFieldValues`, `setFieldValues`) to `packages/contract/src/contract.ts`.
  - [ ] Regenerate `packages/contract/openapi.json` and add `[REQ-channel-*]` contract schema validation tests in `packages/contract/src/contract.test.ts`.
  - [ ] Add `channelsTable` and `customFieldValuesTable` (with unique index and cascade FK) to `apps/api/src/infrastructure/db/schema.ts` and generate the Drizzle migration under `apps/api/drizzle/`.
  - [ ] Write failing unit/integration tests tagged `[REQ-channel-001]`..`[REQ-channel-012]` for API domain logic (`output-kinds`, `presets`, `custom-fields`) and `ChannelsService` / `ChannelsController` (failing on assertions or `NotImplemented` stubs, never syntax/import errors).
  - [ ] Update `apps/web/src/test/mock-api.ts` with `channels` mock handlers and write failing component tests tagged `[REQ-channel-013]`, `[REQ-channel-014]`, `[REQ-channel-015]` for `ChannelsListPage`, `ChannelDetailPage`, and `useActionToast` / `ToastProvider`.
- **Verify**:
  - `pnpm --filter @aio/contract test && pnpm --filter @aio/contract build` passes.
  - New API and web `[REQ-channel-*]` tests fail on assertions (red phase verified).

---

## 2. `green-api` — NestJS API, Domain Logic & Drizzle Repository

- **Depends on**: `1. contract+red`
- **Requirements**: `REQ-channel-001` through `REQ-channel-012`
- **Allowed paths**:
  - `apps/api/src/domain/**` (excluding `*.test.ts`)
  - `apps/api/src/application/**` (excluding `*.test.ts`)
  - `apps/api/src/infrastructure/**` (excluding `schema.ts` and `drizzle/**` unless fixing migration issues coordinated with `contract+red`)
  - `apps/api/src/interface/**` (excluding `*.test.ts`)
- **Checklist**:
  - [ ] Implement pure domain modules in `apps/api/src/domain/`:
    - `channel.ts` (entities, domain errors, lean description validator).
    - `output-kinds.ts` (five steps, 14 built-in output kinds, `validateOutputPlan`, `deriveReviewMap`).
    - `presets.ts` (`finance` 14-item preset with core checklists, `custom` empty preset, `listPresets`).
    - `custom-fields.ts` (`slugFieldKey`, `mergeFieldDefinitions`, `mergeFieldValues`, `formatChannelBrief`, `projectGivenCustomFields`).
    - `ports.ts` (`ChannelRepository` port and injection token).
  - [ ] Implement `DrizzleChannelRepository` in `apps/api/src/infrastructure/db/drizzle-channel.repository.ts`.
  - [ ] Implement `ChannelsService` in `apps/api/src/application/channels.service.ts` (CRUD, preset seeding, plan validation, review map toggling, custom field definitions/values, minimal activity summary).
  - [ ] Implement `ChannelsController` in `apps/api/src/interface/channels.controller.ts` using `@Implement(contract.channels.*)`, map domain errors in `errors.ts`, and wire tokens/providers in `tokens.ts` and `app.module.ts`.
  - [ ] Ensure every locked `[REQ-channel-001]`..`[REQ-channel-012]` API test passes without editing any test file.
- **Verify**:
  - `pnpm --filter @aio/api typecheck && pnpm --filter @aio/api test && pnpm --filter @aio/api build`

---

## 3. `green-worker` — Worker & Domain Agent Compatibility

- **Depends on**: `1. contract+red`
- **Requirements**: none (Stage 1 introduces no new BullMQ jobs or LangGraph graphs; AI fill and production pipelines belong to later stages)
- **Allowed paths**:
  - `apps/worker/src/**` (read-only verification unless contract type updates require mechanical adjustments)
  - `packages/domain-agent/src/**` (read-only verification)
- **Checklist**:
  - [ ] Confirm `apps/worker` and `packages/domain-agent` compile and pass all existing tests against the updated `@aio/contract` without changes.
- **Verify**:
  - `pnpm --filter @aio/domain-agent typecheck && pnpm --filter @aio/domain-agent test && pnpm --filter @aio/worker typecheck && pnpm --filter @aio/worker build`

---

## 4. `green-web` — Channels Overview, Detail UI & Action Toasts

- **Depends on**: `1. contract+red`
- **Requirements**: `REQ-channel-013`, `REQ-channel-014`, `REQ-channel-015`
- **Allowed paths**:
  - `apps/web/src/shared/ui/**` (excluding `*.test.tsx`)
  - `apps/web/src/shared/styles/**`
  - `apps/web/src/features/channels-list/**` (excluding `*.test.tsx`)
  - `apps/web/src/features/channel-detail/**` (excluding `*.test.tsx`)
  - `apps/web/src/routes/**`
  - `apps/web/src/routeTree.gen.ts`
  - `apps/web/src/main.tsx`
- **Checklist**:
  - [ ] Implement `ToastProvider` and `useActionToast` in `apps/web/src/shared/ui/` and mount `ToastProvider` in `apps/web/src/main.tsx` (or `routes/__root.tsx`).
  - [ ] Implement `features/channels-list/` (`ChannelsListPage.tsx` + `index.ts`): channel list with per-channel summary (niche, lean description, output count, plan readiness, review mode summary, field count, minimal activity) and New channel creation form using `useActionToast`.
  - [ ] Implement `features/channel-detail/` (`ChannelDetailPage.tsx` + `index.ts`): Header + delete confirmation, Now/Activity card, Outputs & Review Map card (5 steps, per-step review toggle, full-vibe indicator, output type editor, plan problem badges, salvage toggle), Custom Fields card (Channel / Series / Episode tabs, add/edit/soft-remove/restore), and Description & Channel Values card — all mutations using `useActionToast`.
  - [ ] Add thin routes `apps/web/src/routes/channels/index.tsx` and `apps/web/src/routes/channels/$channelId.tsx`, add `Channels` navigation link in `apps/web/src/routes/__root.tsx`, and regenerate `routeTree.gen.ts`.
  - [ ] Ensure every locked `[REQ-channel-013]`..`[REQ-channel-015]` web test passes without editing any test file and without violating frontend layer rules (`routes -> features -> shared`, no cross-feature imports).
- **Verify**:
  - `pnpm --filter @aio/web typecheck && pnpm --filter @aio/web test && pnpm --filter @aio/web build`

---

## 5. `verify` — Review, Coverage Check & Full Monorepo Verification

- **Depends on**: `2. green-api`, `3. green-worker`, `4. green-web`
- **Requirements**: `REQ-channel-001` through `REQ-channel-015`
- **Allowed paths**: read-only review (no product code edits)
- **Checklist**:
  - [ ] Verify every requirement `REQ-channel-001` through `REQ-channel-015` has at least one passing `[REQ-channel-NNN]`-tagged test.
  - [ ] Verify layer boundaries (`AGENTS.md`): `packages/contract` imports only `zod` / `@orpc/*`, `apps/api/src/domain` imports no NestJS/Drizzle/LangChain, `apps/web/src/features/*` do not import each other, and only `apps/web/src/shared/api` imports the oRPC client.
  - [ ] Verify no paid LLM calls, no hard-coded ports, and no PII logged in OTel spans.
  - [ ] Run full verification suite (`pnpm verify` and `pnpm lint` / `pnpm format:check`).
  - [ ] Open PR `feature/channel` → `develop` with requirement coverage evidence bundle referencing `doitunglam/anon-yt-v4#1`.
- **Verify**:
  - `pnpm verify && pnpm lint && pnpm format:check`

---

## 6. `root-fix` — Spec standard v1, then red, then green

The channel spec now follows [`docs/spec-standard.md`](../../../docs/spec-standard.md) (`Standard: v1` in `proposal.md`). Fix order is spec → test → code.

- **6.1 spec + red (done in this commit)**: MUST / MUST NOT items and scenario ids for `REQ-channel-001` … `REQ-channel-020`; `design.md` state × action tables, concurrency, cross-cutting mapping and definitions; one test per scenario titled by its id; `tests.lock` regenerated. `node scripts/spec-coverage.mjs` passes for `channel`.
- **6.2 green-api** (allowed: `apps/api/src/**` except `*.test.ts` and `apps/api/src/test/**`; `packages/contract/src/channel-schemas.ts` for `countSentences`): make red `REQ-channel-002.S3`, `006.S4`, `009.S4`, `016.S1`–`S5`, `017.S1`–`S3`, `020.S3` pass without editing any locked file.
- **6.3 green-web** (allowed: `apps/web/src/**` except `*.test.tsx` and `apps/web/src/test/**`): make red `REQ-channel-015.S3`, `018.S1`–`S3`, `019.S3`–`S8` pass without editing any locked file.
- **6.4 verify**: `pnpm verify` (now includes `test:scripts` and `spec:coverage`); a spec violation is never a nit (standard §4).

### 6.5 round 2 — channel verify findings (spec + red done; green next)

The verify run of 6.4 was blocking (owner wins; what the UI shows is always true). Spec + red tests added; fix order spec → test → code.

- **spec**: `REQ-channel-019` M10, N6, S9 (a save never puts the click-time copy over a newer refetch); `REQ-channel-021` M2/M3 reworded, M5, N4–N6, S7–S10 (repeat compared with the stored _create payload_; form makes a new request when a field changed after a failure; list re-read after a failed create); `REQ-channel-016` M4, N4, S6, S7 (writes serialized by a row lock, no retry limit, no `CONFLICT`); new `REQ-channel-022` M1–M4, N1–N3, S1–S3 (plan save is compare-and-set on `basePlan`, `CONFLICT` `"Output plan changed elsewhere"`, page re-reads). `design.md`: _Part_ overlap, _Plan equality_, _Create payload_, _Row lock_, controlled interleaving includes locking reads, `create_payload` column, `basePlan` input, Concurrency rules 4–6, new state cells and a New channel form table. `pnpm verify` now runs `pnpm lint`.
- **6.5.1 green-api** (allowed: `apps/api/src/**` except `*.test.ts` and `apps/api/src/test/**`, `apps/api/drizzle/**`, `packages/contract/src/**`, `packages/contract/openapi.json`): make red `REQ-channel-016.S6`, `016.S7`, `021.S7`, `021.S8`, `022.S1`, `022.S2` pass: row lock in one transaction per write (drop `MAX_WRITE_ATTEMPTS`), `create_payload` column + migration, `basePlan` in `UpdateOutputPlanInputSchema`, `OutputPlanChangedError` → `CONFLICT`.
- **6.5.2 green-web** (allowed: `apps/web/src/**` except `*.test.tsx` and `apps/web/src/test/**`): make red `REQ-channel-019.S9`, `021.S9`, `021.S10`, `022.S3` pass.
- **6.5.3 verify**: `pnpm verify` (now with lint).
- **6.5.4 round 2b — whole-collection audit**: new `REQ-channel-023` M1–M4, N1–N3, S1–S5 (`setFieldDefinitions` is compare-and-set on `baseDefinitions`, `CONFLICT` `"Field definitions changed elsewhere"`, page re-reads); design _Level equality_, Concurrency rules 7–8 (audit: only `updateOutputPlan` and `setFieldDefinitions` send a whole collection). Green-api adds `baseDefinitions` to `SetFieldDefinitionsInputSchema` and `FieldDefinitionsChangedError` → `CONFLICT` (red `023.S1`–`S3`); green-web sends it from Save fields / Remove / Restore and re-reads on `CONFLICT` (red `023.S4`, `023.S5`).

### 6.6 round 3 — ROOT-FIX verify round 2 findings D1–D10, F1 (spec + red done; green next)

The round-2 verify (`6e8fe93`) was blocking. Fix order spec → test → code. Coordinator decisions are binding.

- **spec**:
  - `REQ-channel-020` M4, M5, N4–N6, S4–S9 (D1/D2): a plan save and its `givenTo` pruning are one locked transaction computed from the locked state; never duplicate, never revert another write's definitions change, no internal unconditional definitions write.
  - `REQ-channel-011` M1, M2 reworded, M5, N4, S5 and `REQ-channel-016` S8, S9 (D3/D4): a value patch merges only its keys into the locked stored map, `null` deletes on every backend, the response is the stored map after the write.
  - `REQ-channel-021` M6–M8, N7, N8, S11–S13 (D5/D8): an unchanged retry keeps its `requestId` (compared as _normalized create form_, Language empty → English); `create_payload` is a jsonb object; migration `0003` backfills `NULL` payloads from the row's current fields.
  - `REQ-channel-024` M1–M3, N1, N2, S1–S3 (D6): required repository write port (design → Repository port), the in-memory repository has the same semantics, one write path per service write, no fallbacks.
  - `REQ-channel-022` M1 reworded, M5–M7, N4–N6, S4–S6 and `REQ-channel-023` M1 reworded, M5, M6, N4, N5, S6, S7 (D7/D9): `basePlan` / `baseDefinitions` required (missing → `BAD_REQUEST`), exact plan replace, approver from the request only for changed types; _Plan equality_ compares `settings` key-order-insensitively; _Level equality_ compares `givenTo` as a set.
  - `REQ-channel-019` M11, N7, S10 (F1): after any confirmed write the page shows the returned or re-read server state.
  - `design.md`: Repository port table, Definitions (_givenTo_ set, _Level equality_, _Plan equality_, _Create payload_, _Normalized create form_, _Value patch_), contract table, state cells, Concurrency rows and rules 3, 6, 7, 9–11.
- **red tests** (locked in `tests.lock`): `apps/api/src/application/channels.round3.scenarios.test.ts` (in memory), `apps/api/src/infrastructure/db/channels.round3.pg.test.ts` (Postgres), `packages/contract/src/channel-bases.test.ts`, `ChannelsListPage.test.tsx` (021.S11), `ChannelDetailPage.scenarios.test.tsx` (019.S10). `apps/api/src/test/in-memory-channels.ts` now implements the required port (CAS, pruning in the plan write, patch merge, no unconditional write); the old local mock repositories in `channels.service.test.ts` / `channels-stale-givento.test.ts` use it. Existing saves go through `apps/api/src/test/channel-saves.ts` (`savePlan` / `saveDefinitions` send the base as read).
- **6.6.1 green-api** (allowed: `apps/api/src/**` except `*.test.ts` and `apps/api/src/test/**`, `apps/api/drizzle/**`, `packages/contract/src/**` except `*.test.ts`, `packages/contract/openapi.json`): required port methods in `ports.ts` (drop the `?` and the legacy comments), `setFieldValues(…, patch, now, recordId): Promise<FieldValuesMap>`; Drizzle `updateOutputPlan` prunes inside its transaction, no `mergeOutputTypes`, settings deep-compare without key order; `setFieldValues` merges the patch (null deletes) and returns the stored map; service: one repository call per write, no fallbacks, `basePlan` / `baseDefinitions` required (`InvalidChannelInputError` `"basePlan is required"`, `InvalidFieldDefinitionError` `"baseDefinitions is required"`), contract schemas without `.optional()` on the bases; `create_payload` stored as an object; backfill statement in migration `0003`.
- **6.6.2 green-web** (allowed: `apps/web/src/**` except `*.test.tsx` and `apps/web/src/test/**`): compare the normalized create form on retry (021.S11); re-read the channel after a confirmed values-only save (019.S10).
- **6.6.3 chore (D10)**: remove the unused root `dotenv` dependency from `package.json` (api, worker and domain-agent declare their own) and refresh `pnpm-lock.yaml`.
- **6.6.4 verify**: `pnpm verify`.

### 6.7 round 4 — ROOT-FIX verify round 3 findings E1–E5 (spec + red done; green next)

The round-3 verify (`8c926ee`) was blocking. The root cause of E1–E4 is one class of defect: the service read, validated or derived state outside the row lock. Fix order is spec → test → code, and the coordinator's decisions are binding.

- **spec**:
  - New `REQ-channel-025` (M1–M9, N1–N5, S1–S16). Every channel write hands the repository only its _intent_, and the repository reads, validates, derives and writes in one locked transaction (E1 `givenTo` against the locked plan, E2 slugs against all locked keys, E3 value keys and kinds against the locked active definitions, E4 every given metadata field written, salvage from the locked row).
  - `design.md` → Concurrency rule 5 is now a MUST for every channel write.
  - New _Concurrency matrix_ in `design.md`. It covers 49 ordered pairs of U/P/R/D/V/C/X with A held at its lock. 20 cells have an owner-visible outcome and are scenarios; the other 29 are safe, each with a one-line reason.
  - `REQ-channel-021`: M8 reworded, new M9, M10, N9, N10 and S13 reworded, new S14 and S15 (E5). `0003` is restored to its applied SQL. New `0004` backfills `NULL` payloads and converts string payloads. An applied migration is never edited (Concurrency rule 12).
  - `REQ-channel-019` M12, N8, S11: a failed re-read after a confirmed values save shows `Saved, but refresh failed: <reason>`, never `Save failed`.
  - Repository port signatures: `update(patch: ChannelMetadataPatch)`, `updateOutputPlan(channelId, plan: OutputPlanIntent, basePlan, now)` and `updateFieldDefinitions(channelId, level, definitions: FieldDefinitionInput[], baseDefinitions, now)`. `setFieldValues` validates under the lock.
  - Definitions: _Intent_, _Held at its lock_, _Applied migration_.
- **red tests** (locked in `tests.lock`):
  - `apps/api/src/infrastructure/db/channels.round4.pg.test.ts` (025.S1–S15, 021.S14, 021.S15).
  - `apps/api/src/application/channels.round4.scenarios.test.ts` (025.S16).
  - `apps/web/src/features/channel-detail/ChannelDetailPage.round4.test.tsx` (019.S11).
  - `apps/api/src/test/in-memory-channels.ts` now implements the round-4 port semantics and still accepts today's call shapes.
- **6.7.1 green-api** (allowed: `apps/api/src/**` except `*.test.ts` and `apps/api/src/test/**`; `apps/api/drizzle/**`):
  - `ports.ts`: export `ChannelMetadataPatch` and `OutputPlanIntent` and use the new signatures.
  - Service: one intent call per write and no `findById` before it.
  - Drizzle repository: under the lock, `update` writes every given field; `updateOutputPlan` takes salvage from the locked row; `updateFieldDefinitions` does the compare-and-set, then `mergeFieldDefinitions` against the locked row; `setFieldValues` calls `mergeFieldValues` against the locked definitions before merging.
  - Migrations: restore `0003_free_monster_badoon.sql` to exactly `ALTER TABLE "channels" ADD COLUMN "create_payload" jsonb;` (no trailing newline). Add `0004` (journal `when` greater than `0003`'s) with the two `UPDATE`s of rule 12.
- **6.7.2 green-web** (allowed: `apps/web/src/**` except `*.test.tsx` and `apps/web/src/test/**`): when the re-read after a confirmed values-only save fails, confirm the saved inputs from the `setFieldValues` response, show `Saved, but refresh failed: <reason>` and invalidate the channel query (019.S11).
- **6.7.3 verify**: `pnpm verify`; in addition, run the matrix cells' tests against Postgres.

---

## 7. `ui-entity-rules` — Entity UI Rules Pilot (`REQ-channel-028`..`032`)

- **7.1 spec + identity registry (this task)**: `AGENTS.md`, `docs/ui-guide.md`, `docs/ui-checklist.md`, `.agents/skills/ui-ux/SKILL.md`, `specs/changes/channel/` (`channel-ui`, `custom-fields`, `design.md`, `proposal.md`, `tasks.md`, `ui-ids.md`), `apps/web/src/shared/ui/test-ids.ts`.
- **7.2 `red-api`** (allowed: `packages/contract/src/*.test.ts`, `apps/api/src/domain/presets.test.ts`, `apps/api/src/application/channels*.test.ts`, `apps/api/test/*.e2e-spec.ts`):
  - [ ] Add failing `REQ-channel-031.S1` and `REQ-channel-031.S2` tests for `listPresets.fields` and `channels.create` custom-field preset seeding.
- **7.3 `red-web`** (allowed: `apps/web/src/**/*.test.tsx`, `apps/web/src/**/*.stories.tsx`, `apps/web/e2e/**/*.spec.ts`, `apps/web/src/test/**`):
  - [ ] Update impacted locked tests (`tests.lock`) per coordinator relock and add failing tests/stories for `REQ-channel-028`..`032`.
- **7.4 `green-api`** (allowed: `packages/contract/src/**` except `*.test.ts`, `packages/contract/openapi.json`, `apps/api/src/domain/presets.ts`, `apps/api/src/application/channels.service.ts`):
  - [ ] Add `fields` to `PresetSummarySchema`, implement `presetFieldsForNiche`, seed `fieldDefinitions` in `channels.create`, and return `fields` in `channels.listPresets`.
- **7.5 `green-web-header`** (allowed: `apps/web/src/shared/ui/**`, `apps/web/src/features/channels-list/**`, `apps/web/src/features/channel-detail/ChannelDetailPage.tsx`, `apps/web/src/features/channel-detail/EntityHeader*`, `apps/web/src/features/channel-detail/ActivityZone*`, `apps/web/src/features/channel-detail/DescriptionCard*`, `apps/web/src/features/channel-detail/EditChannelModal*`):
  - [ ] Implement `EntityHeader`, `EntityStatusBadge`, conditional `ActivityZone` (absent when idle), read-only `DescriptionCard`, `EditChannelModal` (`fullScreen` below `sm`, dirty-close confirmation), and `ChannelsListPage` card status.
- **7.6 `green-web-steps`** (allowed: `apps/web/package.json`, `pnpm-lock.yaml`, `apps/web/src/features/channel-detail/OutputPlanCard*`):
  - [ ] Install `@hello-pangea/dnd@18.0.1`, render 5 steps as Mantine `Timeline` with Phosphor `bullet` icons, add drag handle (`DotsSixVerticalIcon`), keyboard DnD, row `Menu` (`Move up`/`Move down`/`Remove`), cross-step rule, and CAS + rollback.
- **7.7 `green-web-presets`** (allowed: `apps/web/src/features/channel-detail/CustomFieldsModal*`):
  - [ ] Add `Add preset fields` button in `CustomFieldsModal` calling `channels.setFieldDefinitions` with `baseDefinitions` CAS without duplicating existing keys.
- **7.8 `verify`**: `pnpm verify && pnpm verify:e2e`.

---

## 8. `ui-r3` — Studio Desk Round 3 (`REQ-channel-033`..`037` + amended UI REQs)

Approved owner review round 3 ("Studio desk", visual reference `docs/ui-proposals/studio-desk.html`). Disjoint file ownership for parallel red and green waves:

- **8.1 `ui-r3-spec` (this task)**: `AGENTS.md`, `docs/ui-guide.md`, `docs/ui-checklist.md`, `.agents/skills/ui-ux/SKILL.md`, `specs/changes/channel/` (`channel-ui`, `custom-fields`, `channel-concurrency`, `design.md`, `proposal.md`, `tasks.md`, `ui-ids.md`, `test-list.md`), `apps/web/src/shared/ui/test-ids.ts`.
- **8.2 Red wave (3 parallel disjoint red workers + coordinator relock of `tests.lock`)**:
  - **8.2.1 `red-web-A` — Theme, Shared Tokens, Channels List, New Channel Modal & Profile Header** (`REQ-channel-013`, `028`, `029`, `033`, `036`, `037`, `[UIC-H2]`, `[UIC-H3]`, `[UIC-H5]`):
    - Allowed paths: `apps/web/src/shared/ui/*.test.ts(x)`, `apps/web/src/shared/ui/*.stories.tsx`, `apps/web/src/features/channels-list/*.test.tsx`, `apps/web/src/features/channels-list/*.stories.tsx`, `apps/web/src/features/channel-detail/ChannelDetailPage.entity-ui.test.tsx`, `apps/web/src/features/channel-detail/ChannelDetailPage.load-states.test.tsx`, `apps/web/e2e/channels-overview.spec.ts`, `apps/web/e2e/channels-color-scheme.spec.ts`, `apps/web/e2e/support/oracles.ts` (add `expectAlignment`, `expectTokenForms`, `expectExplainTooltips`, drop removed popover testids), `apps/web/e2e/channels-quality.spec.ts` (header/profile/list/alignment/token assertions), `apps/web/e2e/channels-quality-checklist.spec.ts`.
    - [ ] Update impacted locked tests in these files and add failing `ut`/`ui`/`web-e2e`/`visual` tests for Studio desk `theme.ts` (`cobalt` + `@fontsource`), dot-form `EntityStatusBadge`, `CategoryText`, `ActorChip`, `InfoTip`, `ChannelsListPage` + `NewChannelModal`, `EntityHeader` profile header + `⋯` delete menu, `#production-plan` anchor, and `expectAlignment` / `expectTokenForms`.
  - **8.2.2 `red-web-B` — Production Plan Card, Gate Bands, Row Menu & Consequence Copy** (`REQ-channel-014.S1/S2/S4`, `015`, `018`, `022.S3`, `027.S3/S4`, `030`, `035`, `[UIC-H4]`):
    - Allowed paths: `apps/web/src/features/channel-detail/ChannelDetailPage.test.tsx`, `apps/web/src/features/channel-detail/ChannelDetailPage.scenarios.test.tsx`, `apps/web/src/features/channel-detail/ChannelDetailHoverAndLayers.stories.tsx`, `apps/web/src/features/channel-detail/ChannelDetailPage.stories.tsx`, `apps/web/e2e/channels-output-plan.spec.ts`, `apps/web/e2e/channels-hover-and-layers.spec.ts`, `apps/web/e2e/channels-toasts-and-delete.spec.ts`, `apps/web/e2e/channels-stale-tabs.spec.ts`.
    - [ ] Update impacted locked tests in these files and add failing `ut`/`ui`/`web-e2e`/`visual` tests for `Production plan`, salvage sentence control, `Pause for me`/`Keep going` `SegmentedControl` + `gateBand`, shared-grid `OutputRow` (`ActorChip` + single `⋯` `Menu`), consequence `Tooltip`s (`openDelay={350}`, hover/focus/touch), `InfoTip` `Popover`s, and domain consequence toasts (incl. output-removal `Undo`).
  - **8.2.3 `red-web-C` — Attribute-Table Editor (`Edit channel` + `Edit fields`), Preset Chips & Responsive** (`REQ-channel-014.S3`, `019`, `023.S4/S5`, `026.S3`, `027.S5`, `031.S3`, `032`, `034`):
    - Allowed paths: `apps/web/src/features/channel-detail/AttributeTable.test.tsx` (replaces `CustomFieldsModal.test.tsx`), `apps/web/src/features/channel-detail/ChannelDetailPage.editor-state.test.tsx`, `apps/web/src/features/channel-detail/ChannelDetailPage.field-identities.test.tsx`, `apps/web/src/features/channel-detail/ChannelDetailPage.round4.test.tsx`, `apps/web/src/features/channel-detail/ChannelDetailOverlays.stories.tsx`, `apps/web/e2e/channels-custom-fields.spec.ts`, `apps/web/e2e/channels-entity-ui.spec.ts`, `apps/web/e2e/channels-live-update.spec.ts`, `apps/web/e2e/channels-responsive.spec.ts`, `scripts/seeded-faults/01..12` + `run.mjs`.
    - [ ] Update impacted locked tests, replace `CustomFieldsModal.test.tsx` with `AttributeTable.test.tsx`, add failing tests for `EditChannelModal` (`Basics` + `Channel fields` attribute table), `EditFieldsModal` (`Asked for each series and episode` + `Collapse`), preset suggestion chips, row menu (`Expand`/`Move`/`Duplicate`/soft `Remove`+`Undo`), `Enter`-to-add (and `lines` exclusion), stacked `< sm` rows, and retarget impacted seeded faults.
  - **8.2.4 Coordinator**: merge red wave, verify red failures + `node scripts/spec-coverage.mjs`, lock updated tests in `tests.lock`.
- **8.3 Green wave (4 parallel disjoint green workers after `green-theme` or `green-theme` first → 3 parallel)**:
  - **8.3.1 `green-theme` — Studio Desk Theme, Fonts & Shared Token Components**:
    - Allowed paths: `apps/web/package.json`, `pnpm-lock.yaml`, `apps/web/src/main.tsx`, `apps/web/.storybook/preview.tsx`, `apps/web/src/routes/__root.tsx`, `apps/web/src/routes/__root.module.css`, `apps/web/src/shared/ui/theme.ts`, `apps/web/src/shared/ui/theme.module.css`, `apps/web/src/shared/ui/EntityStatusBadge.tsx`, `apps/web/src/shared/ui/EntityStatusBadge.module.css`, `apps/web/src/shared/ui/CategoryText.tsx`, `apps/web/src/shared/ui/ActorChip.tsx`, `apps/web/src/shared/ui/ActorChip.module.css`, `apps/web/src/shared/ui/InfoTip.tsx`, `apps/web/src/shared/ui/IconAction.tsx`, `apps/web/src/shared/ui/ToastProvider.tsx`, `apps/web/src/shared/ui/useActionToast.ts`, `apps/web/src/shared/ui/ColorSchemeToggle.tsx`.
    - [ ] Install pinned `@fontsource-variable/bricolage-grotesque@5.3.0`, `@fontsource/instrument-sans@5.3.0`, `@fontsource/jetbrains-mono@5.3.0`; update `theme.ts` (`cobalt` primary tuple, fonts, page ground, soft radii, no resting card shadow); implement dot-form `EntityStatusBadge`, `CategoryText`, `ActorChip`, `InfoTip`, `openDelay={350}` hover/focus/touch `IconAction`, and `Undo`-capable `ToastProvider`.
  - **8.3.2 `green-profile` — Channels List, New Channel Modal, Profile Header & Activity Zone** (parallel after `green-theme`):
    - Allowed paths: `apps/web/src/features/channels-list/**` (non-test/story), `apps/web/src/shared/ui/EntityHeader.tsx`, `apps/web/src/shared/ui/EntityHeader.module.css`, `apps/web/src/features/channel-detail/ActivityZone.tsx`, `apps/web/src/features/channel-detail/ChannelDetailPage.tsx`, `apps/web/src/features/channel-detail/channelDetail.module.css`, remove `DescriptionCard.tsx` and `CustomFieldsCard.tsx`.
    - [ ] Implement Studio desk `ChannelsListPage`, `ChannelCard`, `NewChannelModal` (removing `NewChannelCard`), profile `EntityHeader` (avatar, dot pill, category meta, description, channel fields with `Not set · Add value` & `(i)` `InfoTip`, single `Edit channel` + `⋯` delete menu), `#production-plan` anchor in `ActivityZone`, and wire `ChannelDetailPage`.
  - **8.3.3 `green-plan` — Production Plan Card, Gate Bands & Output Rows** (parallel with `green-profile` & `green-table`):
    - Allowed paths: `apps/web/src/features/channel-detail/OutputPlanCard.tsx`, `apps/web/src/features/channel-detail/OutputRow.tsx`, `apps/web/src/features/channel-detail/outputPlan.module.css`, `apps/web/src/features/channel-detail/AddOutputModal.tsx`, `apps/web/src/features/channel-detail/useOutputPlanReorder.ts`, `apps/web/src/features/channel-detail/useChannelDetailWrites.ts`, `apps/web/src/features/channel-detail/channelDetailLabels.ts`.
    - [ ] Implement `Production plan` (`id="production-plan"`), salvage sentence `SegmentedControl`, token legend, 32px-aligned `Timeline` + `Pause for me`/`Keep going` `SegmentedControl` + `gateBand`, shared-grid `OutputRow` (`ActorChip` + single `⋯` `Menu`), consequence tooltips, and domain consequence toasts (incl. output-removal `Undo`).
  - **8.3.4 `green-table` — Attribute-Table Editor (`EditChannelModal`, `EditFieldsModal`, `SeriesEpisodeFieldsCard`)** (parallel with `green-profile` & `green-plan`):
    - Allowed paths: `apps/web/src/shared/ui/AttributeTable.tsx`, `apps/web/src/shared/ui/AttributeTable.module.css`, `apps/web/src/features/channel-detail/EditChannelModal.tsx`, `apps/web/src/features/channel-detail/EditFieldsModal.tsx`, `apps/web/src/features/channel-detail/SeriesEpisodeFieldsCard.tsx`, `apps/web/src/features/channel-detail/useDescriptionEditor.ts`, `apps/web/src/features/channel-detail/usePresetFields.ts`, `apps/web/src/features/channel-detail/channelDetailForm.ts`, remove `CustomFieldsModal.tsx`.
    - [ ] Implement shared `AttributeTable` (channel & series/episode modes, `+ Add field`, `Enter`-to-add, row `☰` `Menu` with `Expand`/`Move`/`Duplicate`/soft `Remove`+`Undo`, changed-row marker, unsaved count, preset suggestion chips, stacked `< sm`), `EditChannelModal` (`Basics` + `Channel fields` + `REQ-channel-019` draft/CAS rules), `SeriesEpisodeFieldsCard` (`Collapse` > 3), and `EditFieldsModal`.
  - **8.3.5 Cleanup**: delete `@deprecated` Round-3 keys from `apps/web/src/shared/ui/test-ids.ts` once all green branches merge.
- **8.4 `verify`**: `pnpm verify && pnpm verify:e2e && pnpm test:seeded-faults`, plus independent reviewer charters (`CH-A1`, `CH-A7`, `CH-C1`, `CH-D4`, `CH-E2`, `CH-F1`, `CH-H2`, `CH-H3`) and deliberate `backstop approve` commit for new Studio desk visual baselines.
