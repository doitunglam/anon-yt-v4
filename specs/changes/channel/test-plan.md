# Channel Backfill Test Plan

- **Stage**: `channel` (`specs/changes/channel/`)
- **Backfill depth**: owner flows + every component state (per [docs/testing-guide.md](../../../docs/testing-guide.md))
- **Scope**: backfill the four new test layers (`api-e2e`, `web-e2e`, `ui`, `visual`) while keeping existing `ut` and `it` coverage intact, plus the consolidation mapping for existing round-named test files.

## Layer Coverage Summary

All **140** scenarios across `specs/changes/channel/specs/**/spec.md` declare a `Layers:` line:

| Layer   | Key       | Scenarios | Target Location                                                 |
| ------- | --------- | --------: | --------------------------------------------------------------- |
| UT      | `ut`      |        92 | Existing `*.test.ts(x)` / `*.scenarios.test.ts(x)` (kept as-is) |
| IT      | `it`      |        57 | Existing `*.pg.test.ts` (kept as-is)                            |
| API e2e | `api-e2e` |        39 | `apps/api/test/channels.e2e-spec.ts`                            |
| Web e2e | `web-e2e` |        17 | `apps/web/e2e/channels*.spec.ts`                                |
| UI      | `ui`      |        18 | `<Component>.stories.tsx` next to each Channel/shared component |
| Visual  | `visual`  |        12 | `apps/web/visual/` (BackstopJS generated from Storybook index)  |

---

## 1. API e2e (`apps/api/test/channels.e2e-spec.ts`)

Boots the NestJS `AppModule` via `Test.createTestingModule({ imports: [AppModule] }).compile()` and `createNestApplication()` against a throwaway Postgres database (`createTestDatabase()`), sending HTTP requests with Supertest. Every oRPC procedure under `contract.channels` (`packages/contract/src/contract.ts`) is covered for its success path and every error code named in the spec (`BAD_REQUEST` / 400, `NOT_FOUND` / 404, `CONFLICT` / 409).

### 1.1 `GET /channels` (`channels.list`)

- **Success — list summaries with readiness, review map, and activity**: returns created channels with `outputCount`, `planValid`, `planRefusal`, `ownerGateCount`, `fullVibe`, `fieldCount`, and `activity` (`REQ-channel-001.S3`, `REQ-channel-007.S5`, `REQ-channel-008.S2`).
- **Success — excludes deleted channels**: after `DELETE /channels/{channelId}`, the deleted channel no longer appears in `GET /channels` (`REQ-channel-003.S1`).

### 1.2 `GET /channels/presets` (`channels.listPresets`)

- **Success — returns presets, steps, and output kinds**: HTTP 200 with `finance` and `custom` niches, the 5 ordered steps (`topic` … `assembly`), and the 14 built-in output kinds with `step`, `needs`, `max`, and default checklists (`REQ-channel-004.S1`).

### 1.3 `POST /channels` (`channels.create`)

- **Success — finance preset**: HTTP 200, trims `name`, defaults `language` to `"English"`, seeds 14 unique output types, returns `planValidation: { valid: true, refusal: null }` (`REQ-channel-001.S1`).
- **Success — custom empty plan**: HTTP 200, `outputPlan: { types: [], salvage: "ai" }`, `planValidation: { valid: false, refusal: "No outputs" }` (`REQ-channel-001.S2`).
- **Success — idempotent repeat**: repeating the same `requestId` with the same payload returns HTTP 200 with the original channel `id` and creates only one row (`REQ-channel-021.S1`).
- **Success — separate creates**: different `requestId`s or omitted `requestId`s create distinct channels (`REQ-channel-021.S4`).
- **Error `BAD_REQUEST` (400) — blank name**: whitespace-only `name` is rejected with `"Channel name is required"` (or input validation error) and leaves `GET /channels` unchanged (`REQ-channel-001.S3`).
- **Error `CONFLICT` (409) — same `requestId` with different payload**: returns oRPC `CONFLICT` with `"Request <requestId> already created a different channel"` and keeps the first channel unchanged (`REQ-channel-021.S3`).

### 1.4 `GET /channels/{channelId}` (`channels.get`)

- **Success — full channel detail**: HTTP 200 with trimmed metadata, `outputPlan`, `planValidation`, `reviewMap`, `fieldDefinitions`, `channelFieldValues`, and `activity` (`REQ-channel-002.S1`, `REQ-channel-007.S5`).
- **Error `NOT_FOUND` (404) — nonexistent or deleted channel**: returns oRPC `NOT_FOUND` (`REQ-channel-002.S6`, `REQ-channel-003.S1`).

### 1.5 `PATCH /channels/{channelId}` (`channels.update`)

- **Success — update metadata**: HTTP 200, trims `name`/`description`/`language`, advances `updatedAt` (`REQ-channel-002.S1`).
- **Success — partial update**: sending only `language` leaves `name` and `description` unchanged (`REQ-channel-002.S5`).
- **Success — boundary 500-character description**: accepted with HTTP 200 (`REQ-channel-002.S4`).
- **Error `BAD_REQUEST` (400) — 4+ sentences**: rejected with `"Description must be lean (at most 3 sentences and 500 characters)"` and leaves stored channel and `updatedAt` unchanged (`REQ-channel-002.S3`).
- **Error `BAD_REQUEST` (400) — >500 characters**: rejected with the lean-description error and leaves channel unchanged (`REQ-channel-002.S4`).
- **Error `NOT_FOUND` (404) — nonexistent channel**: returns oRPC `NOT_FOUND` and creates nothing (`REQ-channel-002.S6`).

### 1.6 `DELETE /channels/{channelId}` (`channels.delete`)

- **Success — delete existing channel**: HTTP 200 `{ ok: true }`; subsequent `GET /channels/{channelId}`, `GET /channels/{channelId}/field-values/...`, and second `DELETE` return `NOT_FOUND` (`REQ-channel-003.S1`).
- **Error `NOT_FOUND` (404) — nonexistent channel**: returns oRPC `NOT_FOUND` and leaves other channels unchanged (`REQ-channel-002.S6`, `REQ-channel-003.S3`).

### 1.7 `PUT /channels/{channelId}/output-plan` (`channels.updateOutputPlan`)

- **Success — add output, toggle approver, change salvage**: HTTP 200, assigns new id to added output, keeps existing ids, updates salvage (`REQ-channel-006.S1`).
- **Success — remove output type & prune `givenTo`**: HTTP 200, omits removed type, prunes removed id from custom field definitions so subsequent `PUT /fields/{level}` succeeds (`REQ-channel-006.S2`, `REQ-channel-020.S1`).
- **Success — reorder output types**: HTTP 200, stores exact order sent (`REQ-channel-006.S3`).
- **Success — omitted salvage keeps stored mode**: HTTP 200, preserves existing `salvage` (`REQ-channel-006.S5`).
- **Success — stores invalid plan and reports problems**: HTTP 200, persists plan with missing prerequisite and returns `planValidation.valid: false`, `refusal: "Script needs Fact sheet"` (`REQ-channel-007.S2`, `REQ-channel-007.S5`).
- **Error `BAD_REQUEST` (400) — incompatible step for kind**: e.g. `video` in `topic` rejected with `Output kind "video" belongs to step "assembly", not "topic"` and leaves channel unchanged (`REQ-channel-004.S2`, `REQ-channel-004.S3`).
- **Error `BAD_REQUEST` (400) — duplicate output-type id**: rejected with `"Output <id> listed twice"` and leaves channel unchanged (`REQ-channel-006.S4`).
- **Error `BAD_REQUEST` (400) — missing `basePlan`**: omitted `basePlan` rejected with `BAD_REQUEST` and writes nothing (`REQ-channel-022.S4`).
- **Error `CONFLICT` (409) — stale `basePlan`**: after another write changed the plan (e.g. `setStepReview`), saving with old `basePlan` returns oRPC `CONFLICT` `"Output plan changed elsewhere"` and writes nothing; refetching and retrying with current `basePlan` returns 200 (`REQ-channel-022.S1`).
- **Error `NOT_FOUND` (404) — nonexistent channel**: returns oRPC `NOT_FOUND` (`REQ-channel-002.S6`).

### 1.8 `PUT /channels/{channelId}/review-map/{step}` (`channels.setStepReview`)

- **Success — toggle single step to `auto`**: HTTP 200, sets all outputs in that step to `approver: "agent"` and updates `reviewMap.steps` (`REQ-channel-008.S1`).
- **Success — all five steps `auto` activates full-vibe**: HTTP 200, `reviewMap.fullVibe: true`, and `GET /channels` reports `ownerGateCount: 0, fullVibe: true` (`REQ-channel-008.S2`).
- **Error `NOT_FOUND` (404) — nonexistent channel**: returns oRPC `NOT_FOUND` (`REQ-channel-002.S6`).

### 1.9 `PUT /channels/{channelId}/fields/{level}` (`channels.setFieldDefinitions`)

- **Success — add definitions with auto-slugged, cross-level unique keys**: HTTP 200, generates `target-audience` then `target-audience-2` (`REQ-channel-009.S1`).
- **Success — soft-remove and restore without losing values**: omitting a key marks `removed: true` while `GET /field-values/...` retains the value; re-supplying the key restores `removed: false` (`REQ-channel-010.S1`).
- **Error `BAD_REQUEST` (400) — AI-filled definition on `channel` level**: rejected with `"Channel fields are filled by you"`, leaving definitions unchanged (`REQ-channel-009.S2`).
- **Error `BAD_REQUEST` (400) — unknown `outputTypeId` in `givenTo`**: rejected with `"No output <id>"`, leaving definitions unchanged (`REQ-channel-009.S3`).
- **Error `BAD_REQUEST` (400) — duplicate `key` in payload**: rejected with `"Field <key> listed twice"`, leaving definitions unchanged (`REQ-channel-009.S4`).
- **Error `BAD_REQUEST` (400) — missing `baseDefinitions`**: omitted `baseDefinitions` rejected with `BAD_REQUEST` and writes nothing (`REQ-channel-023.S6`).
- **Error `CONFLICT` (409) — stale `baseDefinitions`**: saving with an older level base returns oRPC `CONFLICT` `"Field definitions changed elsewhere"` and writes nothing; another level's save succeeds; refetching and retrying returns 200 (`REQ-channel-023.S1`).
- **Error `NOT_FOUND` (404) — nonexistent channel**: returns oRPC `NOT_FOUND` (`REQ-channel-002.S6`).

### 1.10 `GET /channels/{channelId}/field-values/{level}/{entityId}` (`channels.getFieldValues`)

- **Success — read stored values**: HTTP 200 returning `{ channelId, level, entityId, values }` for channel/series/episode entities (`REQ-channel-010.S1`, `REQ-channel-011.S1`).
- **Error `NOT_FOUND` (404) — nonexistent or deleted channel**: returns oRPC `NOT_FOUND` (`REQ-channel-002.S6`, `REQ-channel-003.S1`).

### 1.11 `PUT /channels/{channelId}/field-values/{level}/{entityId}` (`channels.setFieldValues`)

- **Success — merge values and clear with `null`**: HTTP 200, merges named keys, deletes keys set to `null`, leaves unnamed keys intact, and returns the stored map (`REQ-channel-011.S1`).
- **Error `BAD_REQUEST` (400) — wrong value kind**: string for `lines` field rejected with `"<label> takes lines"` (`REQ-channel-011.S2`).
- **Error `BAD_REQUEST` (400) — unknown key**: rejected with `"No field <key>"` (`REQ-channel-011.S2`).
- **Error `BAD_REQUEST` (400) — atomic rejection of mixed patch**: one invalid key/value rejects the entire patch and leaves stored values unchanged (`REQ-channel-011.S3`).
- **Error `BAD_REQUEST` (400) — soft-removed definition**: rejected with `"No field <key>"` and leaves stored values unchanged (`REQ-channel-011.S4`).
- **Error `NOT_FOUND` (404) — nonexistent channel**: returns oRPC `NOT_FOUND` and creates no `custom_field_values` row (`REQ-channel-002.S6`).

---

## 2. Web e2e / Playwright Journeys (`apps/web/e2e/channels.spec.ts`)

Runs against the real API, worker, and web app on isolation-slot ports (configured in `playwright.config.ts`) with the deterministic fake model. Each `test(...)` title starts with the scenario IDs it proves.

### Journey 1: Channels overview, create presets, and navigate to detail

- **Scenarios**: `REQ-channel-013.S1`, `REQ-channel-013.S2`, `REQ-channel-014.S1`
- **Steps**:
  1. Navigate to `/channels`.
  2. Fill the New channel form with Name `"Anon Analyst"`, Niche `Finance`, Description `"Plain-English breakdowns of public filings."` and click `Create channel`.
  3. Create a second channel `"Lab"` with Niche `Custom` and empty description.
  4. Verify both cards on `/channels`, then click `"Anon Analyst"`.
- **Expected results**:
  - Toast confirms creation (`Channel created`).
  - `"Anon Analyst"` renders `finance`, `Ready`, `14 outputs`, `5 owner gates`, `Idle`.
  - `"Lab"` renders `custom`, `No outputs` (and no `Ready` badge), `0 outputs`, `Full vibe`, `Idle`.
  - Clicking `"Anon Analyst"` navigates to `/channels/<id>` and renders the layered cards: Header, Outputs & review map, Custom fields, and Description & channel values.

### Journey 2: Manage output plan and step review map

- **Scenarios**: `REQ-channel-006.S1`, `REQ-channel-014.S2`
- **Steps**:
  1. Open `/channels/<id>` for a finance channel.
  2. Click `Add output`, add `"Sponsor Read"` (`document`, step `script`, approver `You`), and click `Save new output`.
  3. Toggle the `Script` output's approver badge from `You` to `Agent` and switch Salvage to `Manual salvage`.
  4. Click `Toggle script review` to switch step `script` to `Auto`, then toggle all remaining `Owner` steps to `Auto`.
- **Expected results**:
  - `"Sponsor Read"` appears in step 3 (`Script`) with `You` approver; salvage shows `Manual salvage`.
  - After toggling step `script` to `Auto`, every output in step `script` shows `Agent`.
  - Once all 5 steps are `Auto`, the `Full vibe` badge appears and persists after page reload.

### Journey 3: Custom fields lifecycle and lean description validation

- **Scenarios**: `REQ-channel-010.S1`, `REQ-channel-014.S3`, `REQ-channel-015.S2`
- **Steps**:
  1. On `/channels/<id>`, inspect the `Channel` tab's `Filled by` select in Custom fields.
  2. Add channel-level text field `"Disclaimer Tagline"` and click `Save fields`.
  3. In Description & channel values, enter `"Not financial advice."` for `"Disclaimer Tagline"` and click `Save description`.
  4. Click `Remove` on `"Disclaimer Tagline"`, verify it moves to `Removed fields`, then click `Restore`.
  5. Enter a 4-sentence description (`"One. Two. Three. Four."`) and click `Save description`.
- **Expected results**:
  - The `Channel` tab's `Filled by` select does not offer `AI`.
  - After saving the value, the Description card displays `Disclaimer Tagline: Not financial advice.`.
  - After soft-remove and restore, `"Disclaimer Tagline"` is active again and still displays `"Not financial advice."`.
  - Submitting 4 sentences transitions the toast to an error containing `Could not save channel` and the lean-description reason, and does not save the invalid text.

### Journey 4: Stale-tab & concurrent-edit recovery (two browser tabs)

- **Scenarios**: `REQ-channel-022.S3`, `REQ-channel-023.S4`, `REQ-channel-019.S4`, `REQ-channel-019.S5`
- **Steps**:
  1. Open the same finance channel (with channel field `"Tagline": "Follow the money"` and `"Sign-off": "Stay curious"`) in two Playwright pages (`tabA` and `tabB`).
  2. **Plan conflict**: in `tabA`, toggle `script` review to `Auto`. In `tabB` (without refetching), select `Manual salvage`.
  3. **Definitions conflict**: in `tabA` (or via API), relabel `"Tagline"` to `"Motto"`. In `tabB` (without refetching), type `"Sign-off 2"` in `Field label` and click `Save fields`.
  4. **Concurrent metadata/value edits**: in `tabB`, type `"My draft."` in Description (leave dirty). In `tabA`, change Description to `"Their version."` and Name to `"Renamed Elsewhere"`, and save. Trigger a refetch in `tabB` (window focus / reload query).
  5. In `tabB`, also edit `"Tagline"` to `"My tagline"` and click `Save description`.
- **Expected results**:
  - Step 2: `tabB` shows toast `Could not save changes: Output plan changed elsewhere`, then refreshes to show `script` as `Auto` and salvage as `AI salvage`.
  - Step 3: `tabB` shows toast `Could not save fields: Field definitions changed elsewhere`, refreshes to show `"Motto"`, and keeps `"Sign-off 2"` in the `Field label` input.
  - Step 4: `tabB` keeps `"My draft."` in Description and renders the `Changed elsewhere` badge next to Description while clean Name updates to `"Renamed Elsewhere"`.
  - Step 5: `tabB`'s save sends only the dirty inputs; `"Renamed Elsewhere"` and `"Stay curious"` are preserved on the server.

### Journey 5: Live-update / refresh and channel switching

- **Scenarios**: `REQ-channel-019.S1`, `REQ-channel-019.S2`, `REQ-channel-019.S3`
- **Steps**:
  1. Open `ch_1` in `tabA` and `tabB` (clean editors).
  2. In `tabA`, rename `ch_1` to `"Renamed Elsewhere"` and set description to `"Changed elsewhere."`; trigger refetch in `tabB`.
  3. In `tabB`, type `"Unsaved draft edit."` into Description, then toggle step `topic` review (unrelated mutation) and trigger a refetch.
  4. Save `"  Trimmed after save.  "` in `tabB`, navigate to `ch_2`, type an unsaved draft on `ch_2`, then navigate back to `ch_1`.
- **Expected results**:
  - Step 2: `tabB`'s clean Name and Description inputs update to `"Renamed Elsewhere"` and `"Changed elsewhere."`.
  - Step 3: `tabB`'s dirty Description input retains `"Unsaved draft edit."` across both the unrelated mutation and the refetch.
  - Step 4: After save, `ch_1` shows `"Trimmed after save."`; switching to `ch_2` loads `ch_2`'s values; returning to `ch_1` shows `ch_1`'s saved description, not `ch_2`'s unsaved draft.

### Journey 6: Full action-toast coverage, delete channel, and deleted-elsewhere handling

- **Scenarios**: `REQ-channel-015.S4`, `REQ-channel-019.S8`
- **Steps**:
  1. Open `ch_1` in `tabA` and `tabB`.
  2. In `tabA`, perform a step toggle, salvage change, add field, save description/value, and observe the pending → success toast for each write.
  3. In `tabA`, click `Delete channel` → `Confirm delete`.
  4. Trigger a refetch in `tabB` (and also test saving a dirty description in a second tab against a channel deleted elsewhere).
- **Expected results**:
  - Every write in `tabA` displays its pending toast then success toast; after delete, `tabA` navigates back to `/channels` and `ch_1` is absent.
  - `tabB` displays `Channel not found` and renders no `Save description` button or editors.

---

## 3. Storybook UI Stories & Interaction Tests (`*.stories.tsx`)

Stories live beside each component and run headlessly via `@storybook/addon-vitest` in `pnpm verify:e2e`. Interaction tests use `storybook/test` (`expect`, `userEvent`, `within`, `fn`).

> **Note on shared UI**: `ChannelsListPage` and `ChannelDetailPage` use `ToastProvider` / `useActionToast` from `apps/web/src/shared/ui/`. They style status badges directly via `.status-badge` CSS classes (they do not import `StatusBadge.tsx`, which is typed for `JobStatus`).

### 3.1 `apps/web/src/features/channels-list/ChannelsListPage.stories.tsx`

| Story Name                | State Covered                                                                   | `play` Interaction / Assertion                                                        | Scenario IDs         |
| ------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | -------------------- |
| `Loading`                 | Initial `channels.list` query pending (`Loading channels…`)                     | Asserts loading text is visible and Create button disabled when blank                 | `REQ-channel-013.S1` |
| `Empty`                   | Zero channels (`No channels yet`)                                               | Asserts empty message and enabled form inputs                                         | `REQ-channel-013.S1` |
| `LoadError`               | `channels.list` rejects (`Failed to load channels: …` `.alert-error`)           | Asserts error alert text is visible                                                   | `REQ-channel-013.S1` |
| `PopulatedMixedReadiness` | Finance (`Ready`, 5 owner gates, Idle) + Custom (`No outputs`, Full vibe, Idle) | Asserts both cards, no `Ready` badge on Custom, clicking name calls `onSelectChannel` | `REQ-channel-013.S1` |
| `PopulatedProducing`      | Channel with `activity.producing: true, waitingCount: 2` + `Full vibe`          | Asserts `Producing (2 waiting)` and `Full vibe` badges                                | `REQ-channel-013.S1` |
| `CreatePendingDisabled`   | Create request held pending (`Creating…` disabled button, pending toast)        | Submits form, clicks twice + Enter, asserts 1 API call and disabled btn               | `REQ-channel-013.S3` |
| `CreateSuccess`           | Owner fills form and creates a finance channel                                  | Submits form, asserts `Channel created` toast and new card in list                    | `REQ-channel-013.S2` |
| `CreateErrorToast`        | Server rejects create with `"Network down"`                                     | Submits form, asserts `Could not create channel: Network down` error toast                       | `REQ-channel-013.S2` |

### 3.2 `apps/web/src/features/channel-detail/ChannelDetailPage.stories.tsx`

| Story Name                     | State Covered                                                              | `play` Interaction / Assertion                                                      | Scenario IDs                                                     |
| ------------------------------ | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `Loading`                      | `channels.get` pending (`Loading channel…`)                                | Asserts loading card                                                                | `REQ-channel-014.S1`                                             |
| `NotFound`                     | `channels.get` returns `NOT_FOUND` (`Channel not found`, no editors)       | Asserts `Channel not found` alert and absence of `Save description`                 | `REQ-channel-019.S8`                                             |
| `LoadError`                    | `channels.get` fails with generic error (`Failed to load channel: …`)      | Asserts `.alert-error` message                                                      | `REQ-channel-014.S1`                                             |
| `PopulatedFinanceDefault`      | Finance channel: all 5 cards, `Ready`, `Nothing in production`, 5 steps    | Asserts all 5 card headings, 14 outputs, `Channel` tab has no `AI` option           | `REQ-channel-014.S1`, `REQ-channel-014.S3`                       |
| `InvalidPlanWithProblems`      | Missing `fact-sheet` (`Script needs Fact sheet` refusal & problem badges)  | Asserts destructive problem badge and non-Ready header badge                        | `REQ-channel-014.S1`                                             |
| `FullVibeMode`                 | All 5 steps `Auto` (`Full vibe` badge visible)                             | Toggles last `Owner` step to `Auto`, asserts `Full vibe` badge                      | `REQ-channel-014.S2`                                             |
| `ProducingActivity`            | `activity: { producing: true, activeItemsCount: 3, waitingCount: 1 }`      | Asserts `Producing 3 active items (1 waiting for review)`                           | `REQ-channel-014.S1`                                             |
| `AddOutputPanelOpen`           | `Add output` subpanel expanded with kind/step/approver/brief fields        | Clicks `Add output`, selects fixed-step kind, asserts step select locked            | `REQ-channel-014.S1`                                             |
| `CustomFieldsWithRemoved`      | Active + soft-removed definitions (`Removed fields`)                       | Switches tabs (`Channel`/`Series`/`Episode`), asserts `AI` option rules             | `REQ-channel-014.S3`                                             |
| `DeleteConfirmOpen`            | `Confirm delete` + `Cancel` buttons visible in header                      | Clicks `Delete channel`, asserts `Confirm delete` and `Cancel`                      | `REQ-channel-014.S1`                                             |
| `WritePendingDisabled`         | Write held pending: all action buttons disabled, editor inputs `readOnly`  | Triggers step toggle / save / delete while held, asserts 1 call & disabled controls | `REQ-channel-018.S1`, `REQ-channel-018.S2`, `REQ-channel-018.S3` |
| `ChangedElsewhereDirtyDraft`   | Dirty description draft with `Changed elsewhere` warning badge             | Edits draft, triggers server update + refetch, asserts draft & badge                | `REQ-channel-019.S4`                                             |
| `PlanConflictToast`            | `Could not save changes: Output plan changed elsewhere` toast + refreshed server plan | Changes salvage on stale plan, asserts conflict toast & reverted select             | `REQ-channel-022.S3`                                             |
| `DefinitionsConflictToast`     | `Could not save fields: Field definitions changed elsewhere` + preserved field draft | Submits new field on stale level, asserts conflict toast & kept input               | `REQ-channel-023.S4`                                             |
| `ValidationErrorToast`         | 4-sentence description rejected; error toast shown & draft preserved       | Submits 4 sentences, asserts `Could not save channel` toast & retained draft                   | `REQ-channel-015.S2`, `REQ-channel-019.S6`                       |
| `StepToggleFailedKeepsOldMode` | `setStepReview` rejects; error toast shown & step remains `Owner`          | Clicks `Toggle script review`, asserts error toast & button still `Owner`           | `REQ-channel-014.S4`                                             |

### 3.3 `apps/web/src/shared/ui/ToastProvider.stories.tsx`

| Story Name     | State Covered                                         | `play` Interaction / Assertion                                                | Scenario IDs                               |
| -------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------ |
| `PendingToast` | Single pending toast (`Saving…`) in `role="status"`   | Asserts `role="status"` and `.toast--pending`                                 | `REQ-channel-015.S1`                       |
| `SuccessToast` | Pending transitioning to success (`Saved`)            | Triggers action, asserts pending → success and no pending toast remains       | `REQ-channel-015.S1`                       |
| `ErrorToast`   | Error toast (`Could not save changes: boom`) with dismiss button | Asserts `.toast--error` persists, clicks `Dismiss notification`, asserts gone | `REQ-channel-015.S2`, `REQ-channel-015.S3` |

---

## 4. Visual Regression (`apps/web/visual/` — BackstopJS)

BackstopJS scenarios are generated from the built Storybook `index.json` and executed in Docker (`backstop test --docker`) so fonts and pixels render identically across macOS, Linux, and CI. Reference baselines (`bitmaps_reference`) are committed in git and updated only via `backstop approve`.

### Viewports

- **`desktop`**: `1280 × 800` (covers the `.app-main` 960px centered layout with margins)
- **`mobile`**: `375 × 812` (covers narrow responsive stacking of `.form-grid`, `.channel-card__header`, and `.output-item`)

### Stories Included in BackstopJS

| Component           | Story                        | Viewports       | Scenario IDs                               |
| ------------------- | ---------------------------- | --------------- | ------------------------------------------ |
| `ChannelsListPage`  | `Loading`                    | desktop, mobile | `REQ-channel-013.S1`                       |
| `ChannelsListPage`  | `Empty`                      | desktop, mobile | `REQ-channel-013.S1`                       |
| `ChannelsListPage`  | `LoadError`                  | desktop, mobile | `REQ-channel-013.S1`                       |
| `ChannelsListPage`  | `PopulatedMixedReadiness`    | desktop, mobile | `REQ-channel-013.S1`                       |
| `ChannelsListPage`  | `PopulatedProducing`         | desktop, mobile | `REQ-channel-013.S1`                       |
| `ChannelsListPage`  | `CreatePendingDisabled`      | desktop         | `REQ-channel-013.S3`                       |
| `ChannelDetailPage` | `Loading`                    | desktop         | `REQ-channel-014.S1`                       |
| `ChannelDetailPage` | `NotFound`                   | desktop, mobile | `REQ-channel-019.S8`                       |
| `ChannelDetailPage` | `LoadError`                  | desktop         | `REQ-channel-014.S1`                       |
| `ChannelDetailPage` | `PopulatedFinanceDefault`    | desktop, mobile | `REQ-channel-014.S1`, `REQ-channel-014.S3` |
| `ChannelDetailPage` | `InvalidPlanWithProblems`    | desktop, mobile | `REQ-channel-014.S1`                       |
| `ChannelDetailPage` | `FullVibeMode`               | desktop         | `REQ-channel-014.S2`                       |
| `ChannelDetailPage` | `ProducingActivity`          | desktop         | `REQ-channel-014.S1`                       |
| `ChannelDetailPage` | `AddOutputPanelOpen`         | desktop, mobile | `REQ-channel-014.S1`                       |
| `ChannelDetailPage` | `CustomFieldsWithRemoved`    | desktop, mobile | `REQ-channel-014.S3`                       |
| `ChannelDetailPage` | `DeleteConfirmOpen`          | desktop         | `REQ-channel-014.S1`                       |
| `ChannelDetailPage` | `WritePendingDisabled`       | desktop         | `REQ-channel-018.S1`                       |
| `ChannelDetailPage` | `ChangedElsewhereDirtyDraft` | desktop         | `REQ-channel-019.S4`                       |
| `ChannelDetailPage` | `PlanConflictToast`          | desktop         | `REQ-channel-022.S3`                       |
| `ChannelDetailPage` | `DefinitionsConflictToast`   | desktop         | `REQ-channel-023.S4`                       |
| `ToastProvider`     | `PendingToast`               | desktop         | `REQ-channel-015.S1`                       |
| `ToastProvider`     | `SuccessToast`               | desktop         | `REQ-channel-015.S1`                       |
| `ToastProvider`     | `ErrorToast`                 | desktop         | `REQ-channel-015.S2`                       |

_Interaction-only stories (`CreateSuccess`, `CreateErrorToast`, `ValidationErrorToast`, `StepToggleFailedKeepsOldMode`) are tagged `visual: false` / excluded from BackstopJS because their visual surfaces are already captured by the state stories above and `ToastProvider`._

---

## 5. Consolidation Mapping for Round-Named Test Files

Per [docs/testing-guide.md](../../../docs/testing-guide.md) §3 ("Name files after the target or the behaviour, NEVER after a round, fix, or task" and "One target maps to one test file per layer"), the five existing `*.roundN.*` Channel test files were merged into target- or behaviour-named files (**completed in ui-pilot round 4, T2**; `scripts/test-structure.allow.json` is now empty):

| Former Round-Named File                                                  | Scenarios Contained                                                                                              | Target Destination File                                                                                                                                                                                                                                                                                                                                                                | Status |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `apps/api/src/application/channels.round3.scenarios.test.ts`             | `REQ-channel-011.S5`, `020.S4`, `020.S7`, `020.S9`, `022.S4–S6`, `023.S6–S7`, `024.S1–S2` (11)                   | `apps/api/src/application/channels.scenarios.test.ts`                                                                                                                                                                                                                                                                                                                                  | Done   |
| `apps/api/src/application/channels.round4.scenarios.test.ts`             | `REQ-channel-025.S16` (1)                                                                                        | `apps/api/src/application/channels.scenarios.test.ts`                                                                                                                                                                                                                                                                                                                                  | Done   |
| `apps/api/src/infrastructure/db/channels.round3.pg.test.ts`              | `REQ-channel-011.S5`, `016.S8–S9`, `020.S4–S8`, `021.S12–S13`, `022.S4–S6`, `023.S6–S7`, `024.S1`, `024.S3` (17) | Split by behaviour: `apps/api/src/infrastructure/db/drizzle-channel.repository.pg.test.ts` (data rules, migrations, port parity: `011.S5`, `020.S4`, `020.S7`, `021.S12–S13`, `022.S4–S6`, `023.S6–S7`, `024.S1`, `024.S3`) and `apps/api/src/infrastructure/db/drizzle-channel.repository.concurrency.pg.test.ts` (controlled-interleaving races: `016.S8–S9`, `020.S5–S6`, `020.S8`) | Done   |
| `apps/api/src/infrastructure/db/channels.round4.pg.test.ts`              | `REQ-channel-021.S14–S15`, `REQ-channel-025.S1–S15` (17)                                                         | Split by behaviour: `apps/api/src/infrastructure/db/drizzle-channel.repository.pg.test.ts` (migrations: `021.S14–S15`) and `apps/api/src/infrastructure/db/drizzle-channel.repository.concurrency.pg.test.ts` (row-lock interleaving races: `025.S1–S15`)                                                                                                                              | Done   |
| `apps/web/src/features/channel-detail/ChannelDetailPage.round4.test.tsx` | `REQ-channel-019.S11` (1)                                                                                        | `apps/web/src/features/channel-detail/ChannelDetailPage.scenarios.test.tsx`                                                                                                                                                                                                                                                                                                            | Done   |

### Hygiene Consolidation (Non-Round Split Files — Done)

Also consolidated into target-named files in round 4 T2:

- `apps/api/src/application/channels-stale-givento.test.ts` (`REQ-channel-020.S1–S2`) → `apps/api/src/application/channels.scenarios.test.ts` (Done)
- `apps/web/src/features/channel-detail/ChannelDetailPage.editor-state.test.tsx` (`REQ-channel-019.S1–S2`) and `.load-states`, `.field-identities`, `.entity-ui` → `ChannelDetailPage.test.tsx` / `ChannelDetailPage.scenarios.test.tsx` (Done)
- Existing concurrency races in `apps/api/src/infrastructure/db/channels.pg.test.ts` (`REQ-channel-016.S1–S7`, `017.S1–S3`, `021.S2`, `022.S2`, `023.S2`) → `apps/api/src/infrastructure/db/drizzle-channel.repository.concurrency.pg.test.ts` (and non-concurrency tests → `drizzle-channel.repository.pg.test.ts`) (Done)
