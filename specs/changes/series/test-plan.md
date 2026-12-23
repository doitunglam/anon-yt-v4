# Series Backfill Test Plan

- **Stage**: `series` (`specs/changes/series/`)
- **Backfill depth**: owner flows + every component state (per [docs/testing-guide.md](../../../docs/testing-guide.md))
- **Scope**: backfill the four new test layers (`api-e2e`, `web-e2e`, `ui`, `visual`) while keeping existing `ut` and `it` coverage intact, plus the consolidation mapping for existing round-named Series test files.

## Layer Coverage Summary

All **118** scenarios across `specs/changes/series/specs/**/spec.md` declare a `Layers:` line:

| Layer   | Key       | Scenarios | Target Location                                                |
| ------- | --------- | --------: | -------------------------------------------------------------- |
| UT      | `ut`      |        69 | Existing `*.test.ts(x)` / `*.scenarios.test.ts(x)` (kept as-is) |
| IT      | `it`      |        49 | Existing `*.pg.test.ts` (kept as-is)                           |
| API e2e | `api-e2e` |        31 | `apps/api/test/series.e2e-spec.ts`                             |
| Web e2e | `web-e2e` |        19 | `apps/web/e2e/series.spec.ts`                                  |
| UI      | `ui`      |        17 | `<Component>.stories.tsx` next to each Series/shared component |
| Visual  | `visual`  |        13 | `apps/web/visual/` (BackstopJS generated from Storybook index) |

---

## 1. API e2e (`apps/api/test/series.e2e-spec.ts`)

Boots the NestJS `AppModule` via `Test.createTestingModule({ imports: [AppModule] }).compile()` and `createNestApplication()` against a throwaway Postgres database (`createTestDatabase()`), sending HTTP requests with Supertest. Every oRPC procedure under `contract.series` (`packages/contract/src/contract.ts`) — plus the Series-driven channel activity summary on `channels.list` / `channels.get` — is covered for its success path and every error code named in the spec (`BAD_REQUEST` / 400, `NOT_FOUND` / 404, `CONFLICT` / 409).

### 1.1 `GET /channels/{channelId}/series` (`series.list`)

- **Success — list channel series summaries**: HTTP 200 returning created series with `planStatus`, `episodeCount`, `plannedEpisodeCount`, `activeRunId`, and `failedTask` (`REQ-series-001.S1`).
- **Success — excludes deleted series**: after `DELETE /series/{seriesId}`, the deleted series no longer appears in `GET /channels/{channelId}/series` (`REQ-series-001.S3`).
- **Error `NOT_FOUND` (404) — nonexistent channel**: returns oRPC `NOT_FOUND` when `channelId` does not exist (`REQ-series-001.S2`).

### 1.2 `POST /channels/{channelId}/series` (`series.create`)

- **Success — create series under existing channel**: HTTP 200, trims `title`/`topic`, defaults `episodeCount` to `5` when omitted, initializes `planStatus: "none"`, `plan: null`, `reviewRun: null`, `activeRunId: null`, and empty `episodes` (`REQ-series-001.S1`).
- **Error `BAD_REQUEST` (400) — invalid input**: blank/whitespace-only `title` or out-of-range `episodeCount` (`0` or `21`) or over-limit `topic` is rejected with `BAD_REQUEST` naming the limit and creates nothing (`REQ-series-001.S4`).
- **Error `NOT_FOUND` (404) — nonexistent channel**: returns oRPC `NOT_FOUND` and stores no series row (`REQ-series-001.S2`).

### 1.3 `GET /series/{seriesId}` (`series.get`)

- **Success — full series detail**: HTTP 200 returning metadata, `planStatus`, `plan`, `reviewRun`, `activeRunId`, `failedTask`, `failedError`, ordered `episodes`, active `series`-level `fieldDefinitions` (excluding soft-removed definitions), and saved `fieldValues` (`REQ-series-001.S1`, `REQ-series-002.S1`).
- **Error `NOT_FOUND` (404) — nonexistent or deleted series**: returns oRPC `NOT_FOUND` (`REQ-series-001.S3`).

### 1.4 `PATCH /series/{seriesId}` (`series.update`)

- **Success — update metadata fields**: HTTP 200, updates `title`, `topic`, and/or `episodeCount`, advances `updatedAt`, and returns stored detail (`REQ-series-001.S1`).
- **Success — preserves plan and run state**: updating `title` while `planStatus: "drafting"` leaves `planStatus`, `plan`, `reviewRun`, `activeRunId`, `failedTask`, `failedError`, `topic`, and `episodeCount` unchanged (`REQ-series-001.S5`).
- **Error `BAD_REQUEST` (400) — out-of-range input**: e.g. `episodeCount: 21` or blank `title` returns `BAD_REQUEST` naming the limit and leaves the stored series unchanged (`REQ-series-001.S4`).
- **Error `NOT_FOUND` (404) — nonexistent or deleted series**: returns oRPC `NOT_FOUND` and writes nothing (`REQ-series-017.S13`).

### 1.5 `DELETE /series/{seriesId}` (`series.delete`)

- **Success — delete series and cascade episodes & custom field values**: HTTP 200 `{ ok: true }`; subsequent `GET /series/{seriesId}` returns `NOT_FOUND` and cascaded `episodes` and `custom_field_values` rows are gone (`REQ-series-001.S3`).
- **Success — delete drafting series cancels its running run**: HTTP 200 `{ ok: true }`, cancels active `running` run with terminal `cancelled` event (`reason: "Series deleted"`), and drops channel activity to idle (`REQ-series-018.S1`, `REQ-series-004.S2`).
- **Success — delete proposed series closes its paused run**: HTTP 200 `{ ok: true }`, transitions paused `awaiting_approval` run to `cancelled` (`REQ-series-018.S2`).
- **Error `NOT_FOUND` (404) — nonexistent or already-deleted series**: returns oRPC `NOT_FOUND` (`REQ-series-001.S3`, `REQ-series-017.S13`).

### 1.6 `POST /series/{seriesId}/plan` (`series.startPlan`)

- **Success — start fresh plan from `none` or `failed`**: HTTP 200 returning `{ runId, series }` with `planStatus: "drafting"`, `reviewRun: null`, `failedTask: null`, `failedError: null`, and updates channel activity counts (`REQ-series-003.S4`, `REQ-series-004.S1`).
- **Error `BAD_REQUEST` (400) — channel output plan not ready**: custom channel with empty plan returns `BAD_REQUEST` including `"No outputs"`, enqueues no job, and leaves `planStatus: "none"` (`REQ-series-003.S1`).
- **Error `CONFLICT` (409) — already drafting**: calling `startPlan` while `planStatus: "drafting"` returns `CONFLICT` and keeps exactly one run (`REQ-series-003.S2`).
- **Error `CONFLICT` (409) — already proposed or approved**: calling `startPlan` on `proposed` or `approved` returns `CONFLICT` naming Rework and leaves status and paused run intact (`REQ-series-003.S3`).
- **Error `NOT_FOUND` (404) — nonexistent or deleted series**: returns oRPC `NOT_FOUND` and enqueues nothing (`REQ-series-017.S3`).

### 1.7 `POST /series/{seriesId}/plan/approve` (`series.approvePlan`)

- **Success — approve proposed plan with passing checklist**: HTTP 200 `{ ok: true, runId }`, immediately moves `planStatus` to `"drafting"` (approving) and enqueues one resume job (`REQ-series-008.S1`).
- **Error `CONFLICT` (409) — unapproved / failing checklist**: calling `approvePlan` when `reviewRun.passed === false` returns `CONFLICT` (`REQ-series-007.S2`).
- **Error `CONFLICT` (409) — duplicate approve**: calling `approvePlan` a second time while already approving returns `CONFLICT` (`REQ-series-008.S3`).
- **Error `CONFLICT` (409) — outside `proposed`**: calling `approvePlan` in `none`, `drafting`, `approved`, or `failed` returns `CONFLICT` (`REQ-series-008.S6`).
- **Error `NOT_FOUND` (404) — nonexistent or deleted series**: returns oRPC `NOT_FOUND` (`REQ-series-017.S3`).

### 1.8 `POST /series/{seriesId}/plan/rework` (`series.reworkPlan`)

- **Success — rework approved plan**: HTTP 200 `{ runId, series }` with `planStatus: "drafting"`, new `activeRunId`, and rework job carrying notes, `previousPlan`, and `lockedEpisodes` (`REQ-series-009.S1`).
- **Success — rework proposed plan**: HTTP 200, cancels paused `awaiting_approval` run and starts new rework run (`REQ-series-009.S2`).
- **Success — rework drafting plan**: HTTP 200, cancels active `running` run and starts new rework run (`REQ-series-009.S3`).
- **Error `BAD_REQUEST` (400) — empty/whitespace rework notes**: returns `BAD_REQUEST` and leaves series, runs, and queue unchanged (`REQ-series-009.S7`).
- **Error `BAD_REQUEST` (400) — invalid channel output plan**: returns `BAD_REQUEST` carrying `planValidation.refusal` (`REQ-series-003.S1`).
- **Error `CONFLICT` (409) — series in `none`**: returns `CONFLICT` ("Generate a plan first") and creates no run or job (`REQ-series-009.S4`).
- **Error `NOT_FOUND` (404) — nonexistent or deleted series**: returns oRPC `NOT_FOUND` (`REQ-series-017.S3`).

### 1.9 `POST /series/{seriesId}/plan/retry` (`series.retryPlanTask`)

- **Success — retry task failure**: HTTP 200 `{ runId, failedTask }`, creates new run on the same plan thread, moves `planStatus` to `"drafting"`, clears failure columns, and keeps old run `failed` (`REQ-series-011.S3`).
- **Error `CONFLICT` (409) — checklist-exhausted failure**: returns `CONFLICT` naming Rework and creates no run or job (`REQ-series-007.S3`).
- **Error `CONFLICT` (409) — not failed**: calling `retryPlanTask` in `none`, `drafting`, `proposed`, or `approved` returns `CONFLICT` (`REQ-series-011.S2`).
- **Error `NOT_FOUND` (404) — nonexistent or deleted series**: returns oRPC `NOT_FOUND` (`REQ-series-017.S3`).

### 1.10 `GET /series/{seriesId}/plan/events` (`series.planEvents`)

- **Success — replay from `afterSeq` then stream live events**: SSE response (`text/event-stream`) replays stored events with `seq > afterSeq` in order and yields subsequent live events without duplicates (`REQ-series-010.S1`).
- **Success — streams new run after retry**: after `retryPlanTask`, opening `planEvents` yields only the new run's events and remains open across `awaiting_approval` (`REQ-series-010.S3`).
- **Success — ends with `cancelled` when superseded by rework**: open stream on `run_1` receives `cancelled` and terminates cleanly when `reworkPlan` supersedes `run_1` (`REQ-series-010.S4`).
- **Error `NOT_FOUND` (404) — nonexistent or deleted series**: returns oRPC `NOT_FOUND` (`REQ-series-001.S3`).

### 1.11 Channel Activity Integration (`GET /channels` & `GET /channels/{channelId}`)

- **Success — reflects drafting and proposed series**: returns `activity: { producing: true, waitingCount: 2, activeItemsCount: 3 }` when channel has 1 drafting, 2 proposed, and 1 approved series (`REQ-series-004.S1`).
- **Success — deleted series drops from activity**: deleting the only drafting series resets `activity` to `{ producing: false, waitingCount: 0, activeItemsCount: 0 }` (`REQ-series-004.S2`).

---

## 2. Web e2e / Playwright Journeys (`apps/web/e2e/series.spec.ts`)

Runs against the real API, worker, and web app on isolation-slot ports (configured in `playwright.config.ts`) with the deterministic fake planner model (`FakeSeriesPlannerModel`). Never mocks away server state transitions. Each `test(...)` title starts with the scenario IDs it proves.

### Journey 1: Create series from Channel detail, edit metadata, and invalid-plan readiness gate

- **Scenarios**: `REQ-series-001.S1`, `REQ-series-013.S1`, `REQ-series-014.S4`
- **Steps**:
  1. Seed a `finance` channel (`ch_fin`, valid plan) and a `custom` channel (`ch_empty`, empty output plan with refusal `"No outputs"`).
  2. Navigate to `/channels/<ch_fin>`. In the **Series** section, fill `"SEC Deep Dives"`, topic `"Annual 10-K red flags"`, episode count `4`, and click **Create series**.
  3. Click `"SEC Deep Dives"` to navigate to `/channels/<ch_fin>/series/<id>`.
  4. Verify the empty plan card controls, then click **Edit**, update title to `"SEC Filing Traps"` and episode count to `3`, and click **Save changes**.
  5. Create a series on `ch_empty` and navigate to its detail page.
- **Expected results**:
  - Pending toast (`Creating series…`) appears immediately and settles to `Series created`; `"SEC Deep Dives"` appears in the list with badge `None` and `0 / 4 planned`.
  - On the valid channel's new series detail page: **Generate Plan**, **Edit**, and **Delete series** are enabled; **Approve Plan**, **Rework Plan**, and **Retry** are absent; no SSE stream opens.
  - After editing, header shows `"SEC Filing Traps"` and `Target: 3 episodes`, persisting across reload.
  - On `ch_empty`'s series detail page: **Generate Plan** is disabled and the alert shows `Channel output plan is not ready: No outputs`.

### Journey 2 (Live-update journey): Generate plan, live SSE steps, reconnect, and Approve reaching Approved

- **Scenarios**: `REQ-series-005.S1`, `REQ-series-008.S2`, `REQ-series-014.S1`, `REQ-series-014.S3`, `REQ-series-015.S1`, `REQ-series-015.S5`, `REQ-series-015.S9`, `REQ-series-015.S10`
- **Steps**:
  1. Open a `none` series (`episodeCount: 3`) on an owner-approved finance channel.
  2. Click **Generate Plan** and watch the **Planning in progress** card as the real worker streams live SSE `step` events (`series.plan.draft`, `series.plan.measure`, `series.plan.review`).
  3. Mid-stream (after at least one step renders), abort/drop the active SSE connection once via Playwright network interception (`page.route` aborting the first `/plan/events` request once, then continuing normal traffic) to verify automatic reconnect with `afterSeq`.
  4. Wait for `awaiting_approval` to settle the page to `Proposed`. Inspect the **Series Plan** (`Premise`, `Viewer Promise`), **Series Plan Checklist** (all items `Pass`), and **Planned Episodes** (still empty).
  5. Click **Approve Plan** on the live-watched tab (`tabA`) and observe the transition through `Drafting` (approving, no episodes yet, **Approve Plan** hidden) to `Approved` with 3 ordered `Planned` episodes (`#1..#3`).
  6. Repeat on a second proposed series opened in a fresh tab (`tabB` — never saw `run_1`'s earlier SSE events) and click **Approve Plan** without reloading.
- **Expected results**:
  - Step 2–3: Live task names render in order; after the dropped stream, the page reconnects with `afterSeq` and displays no duplicate step.
  - Step 4: Status badge reads `Proposed`; checklist shows only this series' passing round; **Approve Plan** and **Rework Plan** are visible; **Planned Episodes** shows empty message.
  - Step 5: Immediately after **Approve Plan**, badge reads `Drafting` (no optimistic `Approved` or episodes), then SSE `resumed` → `series.plan.materialize` → `completed` updates the page to `Approved` with 3 ordered `Planned` episodes (`#1..#3`), **Rework Plan** visible, and **Approve Plan** / **Generate Plan** / **Retry** absent.
  - Step 6: On the fresh tab, replayed `awaiting_approval` does not freeze the page; it follows `series.plan.materialize` and reaches `Approved` with episodes without reload.

### Journey 3: Agent-approved (Full vibe) series auto-approves without pausing

- **Scenarios**: `REQ-series-005.S2`
- **Steps**:
  1. Create a finance channel and toggle the `topic` step (or `series-plan` output type) to `approver: "agent"`.
  2. Create a series with `episodeCount: 3`, open its detail page, and click **Generate Plan**.
- **Expected results**:
  - The worker runs `draft` → `measure` → `review` → `materialize` without pausing at `Proposed`.
  - The page transitions from `Drafting` directly to `Approved` with a passing checklist round and 3 ordered `Planned` episodes.

### Journey 4: Rework an approved plan with owner notes and save series custom fields

- **Scenarios**: `REQ-series-002.S1`, `REQ-series-009.S1`
- **Steps**:
  1. On a finance channel with an active `series`-level custom field (`target_audience`) and a soft-removed `series`-level field (`old_note`), open an `Approved` series.
  2. In **Series Custom Fields**, verify `target_audience` is shown and `old_note` is absent; enter `"Retail investors"` and click **Save custom fields**.
  3. In **Rework notes**, enter `"Focus more on 2024 SEC filings"` and click **Rework Plan**.
  4. Wait for the rework run to reach `Proposed`, then click **Approve Plan** and wait for `Approved`.
- **Expected results**:
  - Toast confirms `Series custom fields saved` and `"Retail investors"` persists after reload.
  - Submitting **Rework Plan** shows toast `Rework started`, transitions to `Drafting` on a new run, reaches `Proposed`, and after approval materializes the revised planned episodes.

### Journey 5 (Stale-tab / concurrent action journey): Rework racing a drafting job and stale-tab conflict recovery

- **Scenarios**: `REQ-series-009.S3`, `REQ-series-015.S6`, `REQ-series-015.S16`
- **Steps**:
  1. Open the same series in two Playwright pages (`tabA` and `tabB`).
  2. **Rework while drafting**: In `tabA`, click **Generate Plan** so the series is `Drafting`. While `tabA` shows **Planning in progress**, enter `"Pivot to cash-flow quality"` in **Rework notes** and submit **Rework Plan**.
  3. Wait for the rework run to settle to `Proposed` in both `tabA` and `tabB`.
  4. **Stale-tab Approve race**: In `tabA`, click **Approve Plan** (moving the server to `Drafting` / `Approved`). In `tabB` (which still displays the stale `Proposed` state and **Approve Plan** button), click **Approve Plan**.
- **Expected results**:
  - Step 2: Rework succeeds while drafting, supersedes the first run, and `tabA` follows only the new rework run's live steps to `Proposed`.
  - Step 4: `tabB`'s stale **Approve Plan** fails with `CONFLICT`, shows the error toast (`Could not approve plan: …`), automatically re-reads `series.get`, and updates `tabB` to the server's current state (`Drafting` or `Approved`) with **Approve Plan** removed (never staying on stale `Proposed`).

### Journey 6: Delete series while idle and while drafting

- **Scenarios**: `REQ-series-001.S3`, `REQ-series-018.S1`
- **Steps**:
  1. Open an approved series with 3 planned episodes, click **Delete series**, and verify navigation back to `/channels/<channelId>`.
  2. Create a second series, open its detail page, click **Generate Plan** (status `Drafting`), and immediately click **Delete series** while the plan job is active.
- **Expected results**:
  - Toast confirms `Series deleted`; the page navigates back to `/channels/<channelId>`.
  - Neither deleted series appears in the **Series** list; navigating directly to `/channels/<channelId>/series/<deletedId>` shows `Could not load series.` (`NOT_FOUND`).
  - Channel detail header / **Now** card returns to `Nothing in production` (`producing: false, activeItemsCount: 0`).

---

## 3. Storybook UI Stories & Interaction Tests (`*.stories.tsx`)

Stories live beside each component and run headlessly via `@storybook/addon-vitest` in `pnpm verify:e2e`. Interaction tests use `storybook/test` (`expect`, `userEvent`, `within`, `fn`).

> **Note on shared UI**: `ChannelSeriesSection` and `SeriesDetailPage` use `ToastProvider` / `useActionToast` from `apps/web/src/shared/ui/`. They render plan status and checklist badges via `.badge` CSS classes (they do not import `StatusBadge.tsx`, which is typed for `JobStatus`).

### 3.1 `apps/web/src/features/series-list/ChannelSeriesSection.stories.tsx`

| Story Name               | State Covered                                                                                         | `play` Interaction / Assertion                                                              | Scenario IDs        |
| ------------------------ | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ------------------- |
| `Loading`                | Initial `series.list` query pending (`Loading series…`)                                               | Asserts loading text and form rendered                                                      | `REQ-series-013.S1` |
| `Empty`                  | Zero series (`No series yet. Create one below to start planning episodes.`)                           | Asserts empty message and enabled **Create series** form                                    | `REQ-series-013.S1` |
| `LoadError`              | `series.list` rejects (`Could not load series.` `role="alert"`)                                       | Asserts error alert text is visible                                                         | `REQ-series-013.S1` |
| `PopulatedMixedStatuses` | 5 series covering all plan statuses (`None`, `Drafting`, `Proposed`, `Approved`, `Failed` + task tag) | Asserts all 5 badges, `Failed: series.plan.review` chip, planned counts, click calls select | `REQ-series-013.S1` |
| `CreatePendingDisabled`  | Create request held pending (`Creating…` disabled button + pending toast)                             | Submits form, asserts button disabled (`Creating…`) and pending toast visible               | `REQ-series-013.S1` |
| `CreateSuccess`          | Owner fills title/topic/count and creates a series                                                    | Submits form, asserts `Series created` toast, cleared inputs, and new `None` row in list    | `REQ-series-013.S1` |
| `CreateErrorToast`       | Server rejects create with `BAD_REQUEST` (`"Title is required"`)                                      | Submits form, asserts persistent error toast `Could not create series: …` and unchanged list | `REQ-series-013.S2` |

### 3.2 `apps/web/src/features/series-detail/SeriesDetailPage.stories.tsx`

| Story Name                      | State Covered                                                                                   | `play` Interaction / Assertion                                                                     | Scenario IDs                               |
| ------------------------------- | ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `Loading`                       | `series.get` pending (`Loading series…`)                                                        | Asserts loading card                                                                               | `REQ-series-014.S1`                        |
| `LoadError`                     | `series.get` fails or returns `NOT_FOUND` (`Could not load series.` `role="alert"`)             | Asserts error alert and absence of action controls                                                 | `REQ-series-014.S1`                        |
| `EmptyNonePlanValid`            | `planStatus: "none"`, valid channel plan: **Generate Plan**, **Edit**, **Delete series** only   | Asserts **Generate Plan** enabled; **Approve Plan**, **Rework Plan**, **Retry** absent             | `REQ-series-014.S4`                        |
| `EmptyNoneChannelInvalid`       | `planStatus: "none"`, invalid channel plan (`Channel output plan is not ready: No outputs`)     | Asserts refusal alert visible and **Generate Plan** disabled                                       | `REQ-series-014.S4`                        |
| `DraftingLiveSteps`             | `planStatus: "drafting"` with live **Planning in progress** ordered step list + Rework form     | Streams `series.plan.draft` & `series.plan.review`, asserts ordered steps and no **Approve Plan**  | `REQ-series-015.S1`, `REQ-series-015.S6`   |
| `ReconnectingBanner`            | `planStatus: "drafting"` after stream drop showing `Reconnecting to live updates…`              | Drops stream once, asserts reconnecting status appears then clears when next stream delivers seq 4 | `REQ-series-015.S5`, `REQ-series-015.S12`  |
| `PopulatedProposed`             | `planStatus: "proposed"`, passing checklist (4 `Pass` items), **Approve Plan** & **Rework**     | Asserts premise, promise, 4 ticked items, **Approve Plan** enabled, empty planned episodes         | `REQ-series-014.S1`                        |
| `PopulatedApprovedWithEpisodes` | `planStatus: "approved"`, passing checklist, 3 ordered `Planned` episodes (`#1..#3`), **Rework** | Asserts `Approved` badge, 3 episodes with questions/pitches, no **Approve Plan**/**Generate Plan** | `REQ-series-014.S3`                        |
| `FailedTaskWithRetry`           | `planStatus: "failed"` task error (`series.plan.review`, `"Model timeout"`), **Retry** button   | Asserts failure banner with task & error; clicking **Retry** calls `retryPlanTask` with toast      | `REQ-series-015.S2`                        |
| `FailedChecklistExhausted`      | `planStatus: "failed"` checklist exhausted (unticked item + note), points to **Rework Plan**    | Asserts unticked `Fail` badge + note, no **Approve Plan**, no **Retry**, pointer to **Rework Plan** | `REQ-series-014.S2`, `REQ-series-015.S3`   |
| `EditMetadataOpen`              | Header inline **Edit** form expanded with title, topic, episode count, **Save changes**         | Clicks **Edit**, updates title, submits **Save changes**, asserts `Series updated` toast           | `REQ-series-014.S1`                        |
| `CustomFieldsPopulated`         | Series custom fields card with both `text` input and `lines` textarea populated                 | Edits both fields, clicks **Save custom fields**, asserts `Series custom fields saved` toast       | `REQ-series-014.S1`                        |
| `ActionPendingDisabled`         | Action held pending (`Approving…`): every action button (**Edit**, **Delete**, **Rework**, etc.) disabled | Triggers action while held, clicks second button, asserts 1 API call and all controls disabled     | `REQ-series-015.S7`, `REQ-series-015.S11`  |
| `RefreshFailedAfterActionToast` | Confirmed action followed by failed `series.get`: non-error toast `Plan approved, but refresh failed: …` | Clicks **Approve Plan**, asserts non-error toast text and no `.toast--error`                       | `REQ-series-015.S8`                        |
| `ActionConflictErrorToast`      | Action rejects (e.g. `CONFLICT` / `"redis down"`), error toast shown & page re-reads server state | Clicks **Generate Plan** / **Approve Plan**, asserts error toast and updated server `Failed` state | `REQ-series-015.S16`                       |
| `RetrySwitchesToNewRun`         | Clicking **Retry** clears `run_1` steps and streams only `run_2` without `afterSeq`             | Clicks **Retry**, asserts `run_1` steps cleared and only `run_2` steps rendered                    | `REQ-series-015.S4`                        |

### 3.3 `apps/web/src/shared/ui/ToastProvider.stories.tsx` (shared with Channel)

| Story Name     | State Covered                                         | `play` Interaction / Assertion                                                | Scenario IDs                            |
| -------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------- | --------------------------------------- |
| `PendingToast` | Single pending toast (`Creating series…`)             | Asserts `role="status"` and `.toast--pending`                                 | `REQ-series-013.S1`                     |
| `SuccessToast` | Pending transitioning to success (`Series created`)   | Triggers action, asserts pending → success and no pending toast remains       | `REQ-series-013.S1`                     |
| `ErrorToast`   | Error toast (`Could not create series: …`) + dismiss  | Asserts `.toast--error` persists, clicks `Dismiss notification`, asserts gone | `REQ-series-013.S2`, `REQ-series-015.S16` |

---

## 4. Visual Regression (`apps/web/visual/` — BackstopJS)

BackstopJS scenarios are generated from the built Storybook `index.json` and executed in Docker (`backstop test --docker`) so fonts and pixels render identically across macOS, Linux, and CI. Reference baselines (`bitmaps_reference`) are committed in git and updated only via `backstop approve`.

### Viewports

- **`desktop`**: `1280 × 800` (covers the `.app-main` 960px centered layout with margins)
- **`mobile`**: `375 × 812` (covers narrow responsive stacking of header controls, status badges, episode cards, and forms)

### Stories Included in BackstopJS

| Component              | Story                           | Viewports       | Scenario IDs                             |
| ---------------------- | ------------------------------- | --------------- | ---------------------------------------- |
| `ChannelSeriesSection` | `Loading`                       | desktop, mobile | `REQ-series-013.S1`                      |
| `ChannelSeriesSection` | `Empty`                         | desktop, mobile | `REQ-series-013.S1`                      |
| `ChannelSeriesSection` | `LoadError`                     | desktop, mobile | `REQ-series-013.S1`                      |
| `ChannelSeriesSection` | `PopulatedMixedStatuses`        | desktop, mobile | `REQ-series-013.S1`                      |
| `ChannelSeriesSection` | `CreatePendingDisabled`         | desktop         | `REQ-series-013.S1`                      |
| `SeriesDetailPage`     | `Loading`                       | desktop         | `REQ-series-014.S1`                      |
| `SeriesDetailPage`     | `LoadError`                     | desktop, mobile | `REQ-series-014.S1`                      |
| `SeriesDetailPage`     | `EmptyNonePlanValid`            | desktop, mobile | `REQ-series-014.S4`                      |
| `SeriesDetailPage`     | `EmptyNoneChannelInvalid`       | desktop, mobile | `REQ-series-014.S4`                      |
| `SeriesDetailPage`     | `DraftingLiveSteps`             | desktop, mobile | `REQ-series-015.S1`, `REQ-series-015.S6` |
| `SeriesDetailPage`     | `ReconnectingBanner`            | desktop         | `REQ-series-015.S12`                     |
| `SeriesDetailPage`     | `PopulatedProposed`             | desktop, mobile | `REQ-series-014.S1`                      |
| `SeriesDetailPage`     | `PopulatedApprovedWithEpisodes` | desktop, mobile | `REQ-series-014.S3`                      |
| `SeriesDetailPage`     | `FailedTaskWithRetry`           | desktop, mobile | `REQ-series-015.S2`                      |
| `SeriesDetailPage`     | `FailedChecklistExhausted`      | desktop, mobile | `REQ-series-014.S2`, `REQ-series-015.S3` |
| `SeriesDetailPage`     | `EditMetadataOpen`              | desktop, mobile | `REQ-series-014.S1`                      |
| `SeriesDetailPage`     | `CustomFieldsPopulated`         | desktop, mobile | `REQ-series-014.S1`                      |
| `SeriesDetailPage`     | `ActionPendingDisabled`         | desktop         | `REQ-series-015.S11`                     |
| `SeriesDetailPage`     | `RefreshFailedAfterActionToast` | desktop         | `REQ-series-015.S8`                      |
| `SeriesDetailPage`     | `ActionConflictErrorToast`      | desktop         | `REQ-series-015.S16`                     |

_Interaction-only stories (`CreateSuccess`, `CreateErrorToast`, `RetrySwitchesToNewRun`) are tagged `visual: false` / excluded from BackstopJS because their visual surfaces are already captured by the state stories above and `ToastProvider`._

---

## 5. Consolidation Mapping for Round-Named Test Files

Per [docs/testing-guide.md](../../../docs/testing-guide.md) §3 ("Name files after the target or the behaviour, NEVER after a round, fix, or task" and "One target maps to one test file per layer"), the eleven existing `*.roundN.*` Series test files will be merged into target- or behaviour-named files in a follow-up cleanup task (**mapping only — no files moved here**):

| Current Round-Named File                                             | Scenarios Contained                                                                                        | Target Destination File                                                                                                                                                                                                                                   | Action         |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| `apps/api/src/infrastructure/db/series.round2.pg.test.ts`            | `REQ-series-011.S5` (1)                                                                                    | `apps/api/src/infrastructure/db/series.pg.test.ts`                                                                                                                                                                                                        | Merge & delete |
| `apps/api/src/infrastructure/db/series.round3.pg.test.ts`            | `REQ-series-011.S8`, `REQ-series-017.S14`, `REQ-series-019.S2` (3)                                         | Split by behaviour: `apps/api/src/infrastructure/db/series.pg.test.ts` (start-input durability & port parity: `011.S8`, `019.S2`) and `apps/api/src/infrastructure/db/series.concurrency.pg.test.ts` (post-commit failure race: `017.S14`)                | Merge & delete |
| `apps/api/src/infrastructure/db/series.round4.pg.test.ts`            | `REQ-series-017.S15` (1)                                                                                   | `apps/api/src/infrastructure/db/series.concurrency.pg.test.ts`                                                                                                                                                                                            | Merge & delete |
| `apps/api/src/infrastructure/db/series.round5.pg.test.ts`            | `REQ-series-017.S16` (1)                                                                                   | `apps/api/src/infrastructure/db/series.concurrency.pg.test.ts`                                                                                                                                                                                            | Merge & delete |
| `apps/worker/src/series-plan.round2.pg.test.ts`                      | `REQ-series-011.S6`, `016.S9–S10`, `020.S1–S4`, `021.S1–S4` (11)                                           | Split by behaviour: `apps/worker/src/series-plan.pg.test.ts` (empty-thread retry: `011.S6`) and `apps/worker/src/series-plan.concurrency.pg.test.ts` (abort/failure races, series-run agreement invariants & at-least-once races: `016.S9–S10`, `020.S1–S4`, `021.S1–S4`) | Merge & delete |
| `apps/worker/src/series-plan.round3.pg.test.ts`                      | `REQ-series-021.S5`, `REQ-series-021.S7`, `REQ-series-021.S8` (3)                                          | `apps/worker/src/series-plan.concurrency.pg.test.ts`                                                                                                                                                                                                      | Merge & delete |
| `apps/worker/src/series-plan.round4.pg.test.ts`                      | `REQ-series-021.S9` (1)                                                                                    | `apps/worker/src/series-plan.concurrency.pg.test.ts`                                                                                                                                                                                                      | Merge & delete |
| `apps/worker/src/series-plan.round5.pg.test.ts`                      | `REQ-series-011.S9` (1)                                                                                    | `apps/worker/src/series-plan.pg.test.ts`                                                                                                                                                                                                                  | Merge & delete |
| `apps/web/src/features/series-detail/SeriesDetailPage.round2.test.tsx` | `REQ-series-015.S9`, `REQ-series-015.S10`, `REQ-series-015.S11`, `REQ-series-015.S12`, `REQ-series-015.S13` (5) | `apps/web/src/features/series-detail/SeriesDetailPage.scenarios.test.tsx`                                                                                                                                                                                 | Merge & delete |
| `apps/web/src/features/series-detail/SeriesDetailPage.round3.test.tsx` | `REQ-series-015.S14`, `REQ-series-015.S15` (2)                                                             | `apps/web/src/features/series-detail/SeriesDetailPage.scenarios.test.tsx`                                                                                                                                                                                 | Merge & delete |
| `apps/web/src/features/series-detail/SeriesDetailPage.round5.test.tsx` | `REQ-series-015.S16` (1)                                                                                   | `apps/web/src/features/series-detail/SeriesDetailPage.scenarios.test.tsx`                                                                                                                                                                                 | Merge & delete |

### Optional Hygiene Follow-Up (Non-Round Split Files)

While moving the round-named files, the following existing suites can also be co-located so each target has one behaviour/concurrency file per layer:

- Existing Postgres lock-interleaving races in `apps/api/src/infrastructure/db/series.pg.test.ts` (`REQ-series-008.S4`, `011.S4`, `017.S1–S7`, `017.S10–S13`) → `apps/api/src/infrastructure/db/series.concurrency.pg.test.ts` (leaving cascade/parity tests `001.S3`, `011.S5`, `011.S8`, `019.S1–S2` in `series.pg.test.ts`).
- Existing worker interleaving races in `apps/worker/src/series-plan.pg.test.ts` (`REQ-series-016.S1–S8`, `018.S3`) → `apps/worker/src/series-plan.concurrency.pg.test.ts` (leaving materialization/idempotency/retry tests `009.S5–S6`, `011.S6`, `011.S9`, `012.S2` in `series-plan.pg.test.ts`).
- `packages/agent-events/src/series-plan-retry-start-input.test.ts` (`REQ-series-011.S7`) → `packages/agent-events/src/series-plan-jobs.test.ts` (`REQ-series-010.S5`).
