# Video Backfill Test Plan

- **Stage**: `video` (`specs/changes/video/`)
- **Backfill depth**: owner flows + every component state (per [docs/testing-guide.md](../../../docs/testing-guide.md))
- **Scope**: backfill the four new test layers (`api-e2e`, `web-e2e`, `ui`, `visual`) while keeping existing `ut` and `it` coverage intact, plus confirmation of round-named Video test file hygiene.

## Layer Coverage Summary

All **76** scenarios across `specs/changes/video/specs/**/spec.md` declare a `Layers:` line:

| Layer   | Key       | Scenarios | Target Location                                               |
| ------- | --------- | --------: | ------------------------------------------------------------- |
| UT      | `ut`      |        46 | Existing `*.scenarios.test.ts(x)` (kept as-is)                |
| IT      | `it`      |        30 | Existing `*.pg.test.ts` (kept as-is)                          |
| API e2e | `api-e2e` |        16 | `apps/api/test/video.e2e-spec.ts`                             |
| Web e2e | `web-e2e` |        19 | `apps/web/e2e/video.spec.ts`                                  |
| UI      | `ui`      |         9 | `<Component>.stories.tsx` next to each Video/shared component |
| Visual  | `visual`  |         9 | `apps/web/visual/` (BackstopJS generated from Storybook index) |

---

## 1. API e2e (`apps/api/test/video.e2e-spec.ts`)

Boots the NestJS `AppModule` via `Test.createTestingModule({ imports: [AppModule] }).compile()` and `createNestApplication()` against a throwaway Postgres database (`createTestDatabase()`), sending HTTP requests with Supertest. Every oRPC procedure under `contract.episodes` and `contract.production` (`packages/contract/src/contract.ts`) — plus the episode-driven channel activity summary on `channels.get` / `channels.list` — is covered for its success path and every error code named in the spec (`BAD_REQUEST` / 400, `NOT_FOUND` / 404, `CONFLICT` / 409).

### 1.1 `GET /episodes/{episodeId}` (`episodes.get`)

- **Success — full episode detail with step views, outputs, cuts, and `linePosition`**: HTTP 200 returning `status`, `activeRunId`, `linePosition` (`1`-based when `waiting` in ascending `requestedAt` order, `null` otherwise), read-only `topic` (approved series plan), four ordered `steps` (`investigation`, `script`, `material`, `assembly`), scoped `outputs`, `cuts`, `failedTask`, `failedError`, and `checklistExhausted` (`REQ-video-001.S1`, `REQ-video-002.S1`).
- **Error `NOT_FOUND` (404) — nonexistent episode**: returns oRPC `NOT_FOUND` (`REQ-video-001.S3`).

### 1.2 `POST /episodes/{episodeId}/produce` (`episodes.produce`)

- **Success — produce `planned` or `cancelled` episode**: HTTP 200 returning `{ runId, episode }` with `episode.status === "waiting"`, `episode.activeRunId === runId`, four `waiting` `episode_steps` rows, `requestedAt` reset to `now()` on `cancelled` re-produce, and `episode:admit` enqueued (`REQ-video-001.S1`).
- **Error `BAD_REQUEST` (400) — invalid channel output plan**: returns `BAD_REQUEST` carrying the channel's `planValidation.refusal` (e.g. `"Script needs Fact sheet"`), creates no run, leaves episode `planned`, and enqueues no job (`REQ-video-001.S2`).
- **Error `CONFLICT` (409) — series plan not `approved`**: returns oRPC `CONFLICT` when parent series has `planStatus !== "approved"`, creates no run, and enqueues no job (`REQ-video-001.S2`).
- **Error `CONFLICT` (409) — non-producible status**: calling `produce` when episode is `waiting`, `producing`, `held`, `failed`, or `done` returns oRPC `CONFLICT` and creates no duplicate run (`REQ-video-001.S3`).
- **Error `NOT_FOUND` (404) — nonexistent episode**: returns oRPC `NOT_FOUND` and enqueues nothing (`REQ-video-001.S3`).

### 1.3 `POST /episodes/{episodeId}/outputs/{outputId}/approve` (`episodes.approveOutput`)

- **Success — partial approval keeps hold; approving last owner output releases gate**: HTTP 200 `{ ok: true, episode }`; approving the first of two `proposed` owner outputs stores `status: "approved"`, `approvedBy: "owner"`, and `note` while keeping `episode.status === "held"`; approving the last transitions `episode.status` to `"waiting"` (`pendingAction.kind === "resume"`) and enqueues `episode:admit` (`REQ-video-006.S1`).
- **Success — approve earlier-step `proposed` output**: HTTP 200 updates only that output to `approved` without changing the episode's `held` status on a later step or enqueueing `episode:admit` (`REQ-video-006.S2`).
- **Error `CONFLICT` (409) — non-`proposed` output or invalid episode status**: calling `approveOutput` on an `approved`, `drafting`, `outdated`, `skipped`, or `failed` output (or on a `planned`, `failed`, or `cancelled` episode) returns oRPC `CONFLICT` and leaves rows unchanged (`REQ-video-006.S2`).
- **Error `NOT_FOUND` (404) — nonexistent episode or output**: returns oRPC `NOT_FOUND` (`REQ-video-001.S3`, `REQ-video-006.S2`).

### 1.4 `POST /episodes/{episodeId}/steps/{step}/rework` (`episodes.rework`)

- **Success — rework `script` (or `investigation`)**: HTTP 200 `{ runId, episode }` closing any non-terminal active run (`cancelled`), incrementing `step.round`, marking later steps and outputs `outdated`, deleting episode `cuts` and `MoveUse`s, and queuing a new `waiting` run starting at `fromStep` with `notes` (`REQ-video-010.S1`).
- **Success — rework `material`**: HTTP 200 deleting episode `MoveUse`s and resetting cuts to `planned` (`moveVersionId: null`, `moveUseId: null`), outdating `assembly`, and keeping `investigation` and `script` outputs intact (`REQ-video-010.S2`).
- **Error `CONFLICT` (409) — busy (`producing` or `waiting`)**: returns oRPC `CONFLICT` carrying `"busy"` and creates no run (`REQ-video-010.S3`).
- **Error `CONFLICT` (409) — target step not started (`waiting` or `outdated`)**: returns oRPC `CONFLICT` carrying `"not started"` and modifies nothing (`REQ-video-010.S3`).
- **Error `BAD_REQUEST` (400) — targeting `topic` or blank/whitespace `notes`**: returns `BAD_REQUEST` and creates no run (`REQ-video-010.S3`).
- **Error `NOT_FOUND` (404) — nonexistent episode**: returns oRPC `NOT_FOUND` (`REQ-video-001.S3`, `REQ-video-010.S3`).

### 1.5 `POST /episodes/{episodeId}/retry` (`episodes.retry`)

- **Success — retry transient task failure**: HTTP 200 `{ runId, failedTask }` creating a new run on the same `threadId` (leaving the old run `failed`), clearing `failedTask`/`failedError`, incrementing `retryCount`, setting episode `waiting` (`pendingAction: { kind: "retry", failedTask }`), and enqueueing `episode:admit` (`REQ-video-008.S1`).
- **Error `CONFLICT` (409) — checklist-exhausted failure**: returns oRPC `CONFLICT` when `checklistExhausted === true` without incrementing `retryCount` or enqueueing a job (`REQ-video-008.S2`).
- **Error `CONFLICT` (409) — non-failed episode**: calling `retry` in `planned`, `waiting`, `producing`, `held`, `cancelled`, or `done` returns oRPC `CONFLICT` (`REQ-video-008.S2`).
- **Error `NOT_FOUND` (404) — nonexistent episode**: returns oRPC `NOT_FOUND` (`REQ-video-001.S3`, `REQ-video-008.S2`).

### 1.6 `POST /episodes/{episodeId}/cancel` (`episodes.cancel`)

- **Success — cancel `waiting`, `producing`, or `held` episode**: HTTP 200 `{ ok: true, episode }` transitioning `episode.status` to `"cancelled"`, closing any non-terminal active run (`cancelled` + terminal `cancelled` event), and publishing cancel control (`REQ-video-019.S5`).
- **Error `CONFLICT` (409) — non-cancellable state**: calling `cancel` on `planned`, `done`, `failed`, or already `cancelled` returns oRPC `CONFLICT` and leaves state unchanged (`REQ-video-019.S5`).
- **Error `NOT_FOUND` (404) — nonexistent episode**: returns oRPC `NOT_FOUND` (`REQ-video-001.S3`, `REQ-video-019.S5`).

### 1.7 `GET /episodes/{episodeId}/events` (`episodes.events`)

- **Success — SSE replay from `afterSeq` and live streaming across gate resume**: SSE response (`text/event-stream`) replays persisted events with `seq > afterSeq` in order, does not close prematurely on a historical `awaiting_approval` event while the episode is `producing` on that `runId`, yields live `step` events carrying canonical task names (`^episode\.(investigation|script|material|assembly)\.[a-z-]+$`) without gaps or duplicates, and closes on terminal `completed` / `failed` / `cancelled` (`REQ-video-007.S1`).
- **Error `NOT_FOUND` (404) — nonexistent episode**: returns oRPC `NOT_FOUND` (`REQ-video-001.S3`, `REQ-video-007.S1`).

### 1.8 `GET /episodes/{episodeId}/composition` (`episodes.composition`)

- **Success — returns 30 fps `EpisodeCompositionProps` after `cut-renders`**: HTTP 200 returning `fps: 30`, deterministic `startFrame` / `durationFrames` per composed cut, and `durationInFrames` (`REQ-video-016.S1`).
- **Success — returns `null` before `cut-renders` exists**: HTTP 200 `null` on an episode whose `material` / `cut-renders` output has not yet been built (`REQ-video-016.S1`).
- **Error `NOT_FOUND` (404) — nonexistent episode**: returns oRPC `NOT_FOUND` (`REQ-video-001.S3`, `REQ-video-016.S1`).

### 1.9 `GET /production/settings` (`production.getSettings`)

- **Success — returns stored `episodesInProduction` cap**: HTTP 200 returning `{ episodesInProduction: 1 }` by default and reflecting subsequent updates (`REQ-video-002.S3`).

### 1.10 `PUT /production/settings` (`production.updateSettings`)

- **Success — updates cap within `1..10` and enqueues `episode:admit`**: HTTP 200 returning `{ episodesInProduction: 2 }` and immediately triggering admission for waiting episodes (`REQ-video-002.S3`).
- **Error `BAD_REQUEST` (400) — out-of-range or non-integer cap**: `0`, `11`, or non-integer values return `BAD_REQUEST` and leave the stored cap unchanged (`REQ-video-002.S3`).

### 1.11 Channel Activity Integration (`GET /channels/{channelId}` & `GET /channels`)

- **Success — reflects episode `producing`, `held`, and `waiting` counts**: with `ep_1` `held`, `ep_2` `producing`, `ep_3` `waiting`, and `ep_4` `done`, `GET /channels/{channelId}` returns `activity.producing: true`, `activity.waitingCount` including `ep_1` (`1`), and `activity.activeItemsCount` including `ep_1`, `ep_2`, `ep_3` (`3`) (`REQ-video-007.S2`).

---

## 2. Web e2e / Playwright Journeys (`apps/web/e2e/video.spec.ts`)

Runs against the real API, worker, and web app on isolation-slot ports (configured in `playwright.config.ts`) with the deterministic fake episode writer, `FakeTts`, and `FakeRenderer` (never mocking away server state transitions). Each `test(...)` title starts with the scenario IDs it proves.

### Journey 1: Produce from series episode cards, cap queueing, and `/settings` raising the cap

- **Scenarios**: `REQ-video-001.S1`, `REQ-video-002.S3`, `REQ-video-018.S3`, `REQ-video-018.S4`, `REQ-video-018.S8`
- **Steps**:
  1. Seed a finance channel (`episodesInProduction = 1`) with an approved 3-episode series (`ep_1`, `ep_2`, `ep_3`, all `planned`).
  2. Navigate to `/channels/<channelId>/series/<seriesId>` and verify all three episode cards show `Planned` with **Produce** buttons and links to `/episodes/<episodeId>`.
  3. Click **Produce** on `ep_1`, then click **Produce** on `ep_2`, then click **Produce** on `ep_3`.
  4. Verify the series cards show `ep_1` as `Producing` (no **Produce**), `ep_2` as `Waiting · 1st in line` (no **Produce**), and `ep_3` as `Waiting · 2nd in line` (no **Produce**).
  5. Open `/episodes/<ep_2>` in `tabA` (shows `Waiting` + `Waiting · 1st in line` badge).
  6. In `tabB`, navigate to `/settings`, change `Episodes in production (1–10)` from `1` to `2`, and click **Save**.
- **Expected results**:
  - Step 3–4: Each **Produce** shows pending toast (`Producing episode…`) → `Episode queued`; **Produce** is hidden on `waiting` and `producing` cards.
  - Step 6: `/settings` shows pending toast (`Saving production settings…`) → `Episodes in production set to 2` and persists `2` across reload.
  - In `tabA`, `/episodes/<ep_2>` automatically polls while `waiting` and transitions to `Producing` without a manual reload (hiding **Approve** and **Rework** while `producing`).

### Journey 2 (Live-update journey): Production steps over SSE, held for approval, reconnect, retry after a failure, and final `Video` approval

- **Scenarios**: `REQ-video-005.S1`, `REQ-video-006.S1`, `REQ-video-007.S1`, `REQ-video-008.S1`, `REQ-video-017.S2`, `REQ-video-018.S1`, `REQ-video-018.S2`, `REQ-video-018.S6`, `REQ-video-018.S8`
- **Steps**:
  1. On a finance channel with owner review enabled on `investigation`, `script`, and `assembly` (and deterministic single-attempt transient TTS failure configured on `episode.script.voice-over`), open `/episodes/<ep_1>` and click **Produce**.
  2. Watch the **Live production** banner stream real worker SSE `step` events (`episode.investigation.fact-sheet`). Mid-stream (after at least one `step` event renders), abort the active `/episodes/<ep_1>/events` SSE request once via `page.route` to force automatic reconnect with `afterSeq`.
  3. Wait for `investigation` to pause at `Held for review`: verify step 1 (`1. Series plan`) is read-only `Approved`, step 2 (`2. Investigation`) shows `Waiting for review`, `Research` shows `Proposed` with its scoped checklist and **Approve**, and `Clippings` shows `Skipped` with no **Approve**.
  4. Click **Approve** on `Research` and watch SSE resume into step `script` until the deterministic transient TTS failure on `episode.script.voice-over` lands.
  5. Verify the **Failure** banner names `episode.script.voice-over` and its error with **Retry** visible; click **Retry** and watch live SSE resume from checkpoint (skipping already-completed `episode.script.script`) until step `script` holds with `Script` and `Voice-over` both `Proposed`.
  6. Approve `Script` first (episode remains `Held for review`), then approve `Voice-over` (releases gate into `material` → `assembly`).
  7. When step `assembly` holds with `Video` (`Proposed`), click **Approve** on `Video`.
- **Expected results**:
  - Step 2: After the dropped SSE stream, the banner briefly shows `· reconnecting`, reconnects with `afterSeq`, and continues receiving canonical task names with no duplicates.
  - Step 3: Only `proposed` owner outputs display **Approve**; `skipped` outputs never display **Approve**.
  - Step 5: Clicking **Retry** shows `Retrying episode…` → `Episode retrying`, clears the failure banner, skips `episode.script.script`, and completes `Voice-over`.
  - Step 6–7: Partial approval keeps the hold; approving the last owner output releases the gate; approving `Video` finishes `ep_1` to `Done` with step `Assembly` `Done` and a **Download draft** link (no upload).

### Journey 3: Full-vibe unattended run, `EpisodePlayer` preview, cuts table links, and draft download

- **Scenarios**: `REQ-video-005.S2`, `REQ-video-016.S2`
- **Steps**:
  1. Seed a finance channel with all steps set to `Auto` (`Full vibe`) and an approved series with `ep_1`.
  2. Open `/episodes/<ep_1>` and click **Produce**.
  3. Wait for `ep_1` to run unattended through `investigation` → `script` → `material` → `assembly` to `Done` without any hold.
  4. Inspect the **Cuts** table, the **Episode preview** (`EpisodePlayer`) panel, and the **Download draft** link.
- **Expected results**:
  - `ep_1` transitions directly to `Done` with every built output `Approved` (`agent`) and zero `awaiting_approval` holds.
  - **Cuts** table renders each cut's chapter/order, timing, narration, scene need intent, `composed` status, and a link to `/playbook/<moveId>` (never the pinned version id).
  - `EpisodePlayer` renders the fixed `EpisodeComposition` inside `@remotion/player` displaying cut fills and `data-beat` markers; **Download draft** points to `/media/episodes/<ep_1>/draft.mp4`.

### Journey 4: Rework a started step with owner notes

- **Scenarios**: `REQ-video-010.S1`
- **Steps**:
  1. Open `/episodes/<ep_1>` for an episode `Held for review` at `material` (or `Done`) with completed `investigation`, `script`, and cuts.
  2. In step `3. Script`'s **Rework Script** form, enter `"Open on the 2008 crash"` and click **Start**.
  3. Watch the episode transition to `Waiting` → `Producing` on the new rework run and complete `script` with updated outputs.
- **Expected results**:
  - Toast shows `Starting rework…` → `Rework started` and clears the notes input.
  - `Investigation` outputs remain unchanged, `Material` and `Assembly` steps/outputs are marked `Outdated`, old cuts are cleared until `shot-list` rebuilds them, and the new run executes from `script` forward.

### Journey 5 (Stale-tab / concurrent action journey): Owner cancels or reworks while a production step runs (owner wins) and stale-tab conflict recovery

- **Scenarios**: `REQ-video-011.S1`, `REQ-video-011.S2`, `REQ-video-018.S5`
- **Steps**:
  1. Configure a worker step delay so `ep_1` stays actively `Producing` mid-step (`episode.script.script`) on `run_1`, and open `/episodes/<ep_1>` in two Playwright pages (`tabA` and `tabB`).
  2. **Cancel racing a running production step (owner wins)**: In `tabA`, while the worker is mid-step and SSE is streaming, click **Cancel**. Wait past the worker's step delay (so the in-flight worker step finishes and attempts its compare-and-set write) and reload `tabA`.
  3. **Stale-tab conflict recovery**: Before `tabB` refreshes, click **Cancel** (or on a second `Held for review` episode `ep_2` opened in both tabs where `tabA` cancels or reworks `script` while `tabB` still shows `Held for review`, click **Approve** in stale `tabB`).
  4. **Rework racing a stale resume**: On `ep_3` held at `script`, trigger **Rework Script** with `"Tighter opening"` while a stale resume/approval races, and confirm the rework run (`run_2`) owns `ep_3` through completion.
- **Expected results**:
  - Step 2: `tabA` shows `Episode cancelled`, transitions to `Cancelled` (showing **Produce** and hiding **Cancel**), and even after the in-flight worker step finishes, `ep_1` **stays `Cancelled`** (never overwritten back to `Producing` or `Held for review`).
  - Step 3: Stale `tabB`'s action fails with `CONFLICT`, shows persistent error toast (`Could not approve output: …` / `Could not cancel episode: …`), automatically re-reads `episodes.get`, and updates `tabB` to the server's true `Cancelled` state (never leaving stale `Held for review` or `Producing` controls on screen).
  - Step 4: The owner's rework supersedes the old run cleanly; `ep_3` follows `run_2` without stale `run_1` writes taking effect.

---

## 3. Storybook UI Stories & Interaction Tests (`*.stories.tsx`)

Stories live beside each component and run headlessly via `@storybook/addon-vitest` in `pnpm verify:e2e`. Interaction tests use `storybook/test` (`expect`, `userEvent`, `within`, `fn`).

> **Note on shared UI**: `EpisodeDetailPage`, `ProductionSettingsPage`, and `SeriesDetailPage` use `ToastProvider` / `useActionToast` from `apps/web/src/shared/ui/`. They render episode, step, and output status badges via `.badge` CSS classes (they do not import `StatusBadge.tsx`, which is typed for `JobStatus`).

### 3.1 `apps/web/src/features/episode-detail/EpisodeDetailPage.stories.tsx`

| Story Name                         | State Covered                                                                                         | `play` Interaction / Assertion                                                                                    | Scenario IDs                       |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| `Loading`                          | Initial `episodes.get` query pending (`Loading episode…`)                                             | Asserts loading text is visible                                                                                   | `REQ-video-018.S1`                 |
| `LoadError`                        | `episodes.get` fails or returns `NOT_FOUND` (`Could not load the episode.`)                           | Asserts `.badge--danger` error message and absence of action buttons                                              | `REQ-video-018.S1`                 |
| `PlannedEmptySteps`                | `status: "planned"`, four `Waiting` steps, zero outputs/cuts, **Produce** enabled                     | Asserts `Planned` badge, **Produce** enabled, **Cancel** absent, no **Rework** forms                              | `REQ-video-018.S1`                 |
| `WaitingInLine`                    | `status: "waiting"`, `linePosition: 2` (`Waiting · 2nd in line`), **Cancel** shown, auto-polls        | Asserts `Waiting · 2nd in line` badge, **Cancel** enabled, **Produce**/**Rework** absent, poll updates to Producing | `REQ-video-018.S8`                 |
| `ProducingLiveSteps`               | `status: "producing"` with **Live production** SSE banner (`episode.script.script`), **Cancel** only  | Streams live step events, asserts task name & step count, asserts **Approve** and **Rework** hidden while producing | `REQ-video-018.S6`, `REQ-video-018.S8` |
| `ProducingReconnectingBanner`      | `status: "producing"` after non-terminal SSE close showing `episode.script.script · reconnecting`     | Drops stream after `seq: 2`, asserts `· reconnecting`, reconnects with `afterSeq: 2`, ignores `run_other` event    | `REQ-video-018.S6`, `REQ-video-018.S7` |
| `HeldForReviewScopedOutputs`       | `status: "held"` at `investigation`: `Research` (`Proposed`, owner, **Approve** + checklist), `Clippings` (`Skipped`) | Asserts `Waiting for review` on step 2, **Approve** on `Research` only, no **Approve** on `Clippings`, Rework shown | `REQ-video-018.S1`                 |
| `FailedTaskWithRetry`              | `status: "failed"`, `checklistExhausted: false`, `failedTask: "episode.script.voice-over"`, **Retry** | Asserts task & error text; clicks **Retry**, asserts pending toast and `episodes.retry` called once               | `REQ-video-018.S2`                 |
| `FailedChecklistExhausted`         | `status: "failed"`, `checklistExhausted: true`, **Retry** hidden, checklist message + **Rework** form | Asserts `"The checklist did not pass after all rounds."`, absence of **Retry**, presence of **Rework** form       | `REQ-video-018.S2`                 |
| `CancelledCanReproduce`            | `status: "cancelled"`, **Produce** shown, **Cancel** hidden                                           | Asserts `Cancelled` badge, **Produce** enabled, **Cancel** absent                                                 | `REQ-video-018.S1`                 |
| `DoneWithCutsPlayerAndDraft`       | `status: "done"`, all 5 steps done, **Cuts** table (`/playbook/<moveId>` links), `EpisodePlayer`, **Download draft** | Asserts `Done` badge, cuts table link stripped of `-vN`, `EpisodePlayer` rendered, draft download link present    | `REQ-video-018.S1`, `REQ-video-016.S2` |
| `ActionPendingDisabled`            | **Approve** held pending: all action controls (**Approve**, **Cancel**, **Rework Start**) disabled    | Clicks **Approve** twice while held, asserts 1 API call and every action control disabled                         | `REQ-video-018.S5`                 |
| `ActionConflictErrorToast`         | **Approve** rejects with `CONFLICT` (server already `cancelled`): error toast + refreshed `Cancelled` | Clicks **Approve**, asserts persistent error toast and UI refreshed to `Cancelled` (no stale `Held for review`)   | `REQ-video-018.S5`                 |
| `RefreshFailedAfterActionToast`    | Action fails (or succeeds) and post-action `episodes.get` throws: toast reports `but refresh failed:` | Triggers **Retry** with failing refresh, asserts toast names refresh failure reason                               | `REQ-video-018.S7`                 |
| `ReworkSubmitSuccess`              | Owner enters notes in **Rework Script** and submits **Start**                                         | Fills notes, submits **Start**, asserts `Rework started` toast and cleared input                                  | `REQ-video-018.S1`                 |

### 3.2 `apps/web/src/features/episode-detail/EpisodePlayer.stories.tsx`

| Story Name                      | State Covered                                                                        | `play` Interaction / Assertion                                                                   | Scenario IDs       |
| ------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ | ------------------ |
| `DefaultMultiCutEpisode`        | Multi-cut 30 fps `EpisodeCompositionProps` rendered at frame `0` (`cut_1` active)    | Asserts `data-testid="episode-player"`, `"Episode preview"` heading, and `@remotion/player` root | `REQ-video-016.S2` |
| `MidCutWithFillAndBeatMarker`   | Rendered at `initialFrame={50}` on `cut_2` (`startFrame: 36`, fill `"$3.4B"`, beat `"land"`) | Asserts `"$3.4B"` fill text and `[data-beat="land"]` marker rendered inside fixed composition    | `REQ-video-016.S2` |
| `SingleCutMinimalProps`         | Minimal 1-cut 30-frame composition with default width/height fallback (`640×360`)    | Asserts player mounts cleanly with `durationInFrames: 30` and no runtime errors                  | `REQ-video-016.S2` |

### 3.3 `apps/web/src/features/production-settings/ProductionSettingsPage.stories.tsx`

| Story Name             | State Covered                                                                   | `play` Interaction / Assertion                                                                     | Scenario IDs       |
| ---------------------- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------ |
| `DefaultLoaded`        | `production.getSettings` returns `{ episodesInProduction: 1 }`                  | Asserts heading `"Production settings"`, input value `"1"`, and enabled **Save** button            | `REQ-video-018.S4` |
| `SavePendingDisabled`  | `production.updateSettings` held pending (`Saving…` disabled button + pending toast) | Enters `3`, clicks **Save**, asserts button reads `"Saving…"` disabled and pending toast visible  | `REQ-video-018.S4` |
| `SaveSuccessToast`     | Owner changes cap to `3` and saves (`Episodes in production set to 3` toast)    | Enters `3`, submits, asserts `production.updateSettings({ episodesInProduction: 3 })` & toast      | `REQ-video-018.S4` |
| `SaveErrorToast`       | Server rejects update (`Could not save production settings: …` error toast)     | Submits invalid/failing save, asserts persistent `.toast--error` remains visible                   | `REQ-video-018.S4` |

### 3.4 `apps/web/src/features/series-detail/SeriesDetailPage.stories.tsx` (Series Episode Cards for Video)

Extends `SeriesDetailPage.stories.tsx` (from the Series test plan) with Video episode-card states:

| Story Name                       | State Covered                                                                                         | `play` Interaction / Assertion                                                                          | Scenario IDs       |
| -------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------ |
| `EpisodesMixedProductionStates`  | 7 episode cards covering `Planned`, `Waiting · 2nd in line`, `Producing`, `Waiting for review`, `Failed`, `Cancelled`, `Done` | Asserts each status label, `/episodes/<id>` links, and **Produce** shown ONLY on `Planned` & `Cancelled` | `REQ-video-018.S3` |
| `EpisodeProducePendingDisabled`  | Clicking **Produce** on a `Planned` card disables all action buttons while pending + pending toast    | Clicks **Produce** while held, asserts `Producing episode…` toast and disabled buttons                  | `REQ-video-018.S3` |
| `EpisodeProduceConflictToast`    | `episodes.produce` rejects (`CONFLICT` / invalid channel plan): error toast + refreshed server state  | Clicks **Produce**, asserts `Could not produce episode: …` error toast and server state refresh         | `REQ-video-018.S3` |

### 3.5 `apps/web/src/shared/ui/ToastProvider.stories.tsx` (shared with Channel, Series & Playbook)

| Story Name     | State Covered                                                        | `play` Interaction / Assertion                                                | Scenario IDs                         |
| -------------- | -------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------ |
| `PendingToast` | Single pending toast (`Approving output…` / `Saving production settings…`) | Asserts `role="status"` and `.toast--pending`                                 | `REQ-video-018.S2`, `REQ-video-018.S4` |
| `SuccessToast` | Pending transitioning to success (`Output approved` / `Episode queued`) | Triggers action, asserts pending → success and no pending toast remains       | `REQ-video-018.S4`                   |
| `ErrorToast`   | Persistent error toast (`Could not approve output: …`) + dismiss     | Asserts `.toast--error` persists, clicks `Dismiss notification`, asserts gone | `REQ-video-018.S5`, `REQ-video-018.S7` |

---

## 4. Visual Regression (`apps/web/visual/` — BackstopJS)

BackstopJS scenarios are generated from the built Storybook `index.json` and executed in Docker (`backstop test --docker`) so fonts and pixels render identically across macOS, Linux, and CI. Reference baselines (`bitmaps_reference`) are committed in git and updated only via `backstop approve`.

### Viewports

- **`desktop`**: `1280 × 800` (covers the `.app-main` centered layout, cuts table columns, step cards, and 16:9 `EpisodePlayer`)
- **`mobile`**: `375 × 812` (covers narrow responsive stacking of episode header badges, step cards, rework forms, settings form, and series episode cards)

### Stories Included in BackstopJS

| Component                | Story                           | Viewports       | Scenario IDs                           |
| ------------------------ | ------------------------------- | --------------- | -------------------------------------- |
| `EpisodeDetailPage`      | `Loading`                       | desktop         | `REQ-video-018.S1`                     |
| `EpisodeDetailPage`      | `LoadError`                     | desktop, mobile | `REQ-video-018.S1`                     |
| `EpisodeDetailPage`      | `PlannedEmptySteps`             | desktop, mobile | `REQ-video-018.S1`                     |
| `EpisodeDetailPage`      | `WaitingInLine`                 | desktop, mobile | `REQ-video-018.S8`                     |
| `EpisodeDetailPage`      | `ProducingLiveSteps`            | desktop, mobile | `REQ-video-018.S6`, `REQ-video-018.S8` |
| `EpisodeDetailPage`      | `ProducingReconnectingBanner`   | desktop         | `REQ-video-018.S6`, `REQ-video-018.S7` |
| `EpisodeDetailPage`      | `HeldForReviewScopedOutputs`    | desktop, mobile | `REQ-video-018.S1`                     |
| `EpisodeDetailPage`      | `FailedTaskWithRetry`           | desktop, mobile | `REQ-video-018.S2`                     |
| `EpisodeDetailPage`      | `FailedChecklistExhausted`      | desktop, mobile | `REQ-video-018.S2`                     |
| `EpisodeDetailPage`      | `CancelledCanReproduce`         | desktop, mobile | `REQ-video-018.S1`                     |
| `EpisodeDetailPage`      | `DoneWithCutsPlayerAndDraft`    | desktop, mobile | `REQ-video-018.S1`, `REQ-video-016.S2` |
| `EpisodeDetailPage`      | `ActionPendingDisabled`         | desktop         | `REQ-video-018.S5`                     |
| `EpisodeDetailPage`      | `ActionConflictErrorToast`      | desktop         | `REQ-video-018.S5`                     |
| `EpisodeDetailPage`      | `RefreshFailedAfterActionToast` | desktop         | `REQ-video-018.S7`                     |
| `EpisodePlayer`          | `DefaultMultiCutEpisode`        | desktop, mobile | `REQ-video-016.S2`                     |
| `EpisodePlayer`          | `MidCutWithFillAndBeatMarker`   | desktop         | `REQ-video-016.S2`                     |
| `EpisodePlayer`          | `SingleCutMinimalProps`         | desktop         | `REQ-video-016.S2`                     |
| `ProductionSettingsPage` | `DefaultLoaded`                 | desktop, mobile | `REQ-video-018.S4`                     |
| `ProductionSettingsPage` | `SavePendingDisabled`           | desktop         | `REQ-video-018.S4`                     |
| `ProductionSettingsPage` | `SaveErrorToast`                | desktop         | `REQ-video-018.S4`                     |
| `SeriesDetailPage`       | `EpisodesMixedProductionStates` | desktop, mobile | `REQ-video-018.S3`                     |
| `SeriesDetailPage`       | `EpisodeProducePendingDisabled` | desktop         | `REQ-video-018.S3`                     |
| `SeriesDetailPage`       | `EpisodeProduceConflictToast`   | desktop         | `REQ-video-018.S3`                     |

_Interaction-only stories (`ReworkSubmitSuccess`, `SaveSuccessToast`) are tagged `visual: false` / excluded from BackstopJS because their visual surfaces are already captured by the state stories above and `ToastProvider`._

---

## 5. Consolidation Mapping for Round-Named Test Files

Confirmed: **there are zero round-named (`*.roundN.*`, `*.fixN.*`, `*.rN.*`, `*.new.*`) Video test files** in the repository. All five existing Video test files already follow the target- and behaviour-named conventions in [docs/testing-guide.md](../../../docs/testing-guide.md) §3:

| Existing Video Test File                                                 | Layer | Status                  |
| ------------------------------------------------------------------------ | ----- | ----------------------- |
| `apps/api/src/application/episodes.scenarios.test.ts`                    | UT    | Compliant (keep as-is)  |
| `apps/api/src/infrastructure/db/drizzle-episode.repository.concurrency.pg.test.ts` (was `video.pg.test.ts`) | IT | Moved beside its module |
| `apps/web/src/features/episode-detail/EpisodeDetailPage.scenarios.test.tsx` | UT | Compliant (keep as-is)  |
| `apps/worker/src/episode-production-handler.scenarios.test.ts` (was `video-pipeline.scenarios.test.ts`) | UT | Moved beside its module |
| `apps/worker/src/episode-production-store.concurrency.pg.test.ts` (was `video.pg.test.ts`) | IT | Moved beside its module |
| `apps/worker/src/episode-production-store.pg.test.ts` (was `video-step-rows.pg.test.ts`) | IT | Moved beside its module |
| `apps/worker/src/episode-production-handler.pg.test.ts` (was `video-preset-checklists.pg.test.ts` + `video-move-anchors.pg.test.ts`) | IT | Consolidated beside its module |

### Module-named test files (P4-D3 exit)

The integration gate moved every orphan Video backend test beside the module it exercises (`drizzle-episode.repository`, `episode-production-store`, `episode-production-handler`), with the race suites in `*.concurrency.pg.test.ts`, so `scripts/test-structure.allow.json` carries no Video entry.
