# Playbook Backfill Test Plan

- **Stage**: `playbook` (`specs/changes/playbook/`)
- **Backfill depth**: owner flows + every component state (per [docs/testing-guide.md](../../../docs/testing-guide.md))
- **Scope**: backfill the four new test layers (`api-e2e`, `web-e2e`, `ui`, `visual`) while keeping existing `ut` and `it` coverage intact, plus the consolidation mapping for existing round-named Playbook test files.

## Layer Coverage Summary

All **76** scenarios across `specs/changes/playbook/specs/**/spec.md` declare a `Layers:` line:

| Layer   | Key       | Scenarios | Target Location                                                   |
| ------- | --------- | --------: | ----------------------------------------------------------------- |
| UT      | `ut`      |        41 | Existing `*.test.ts(x)` / `*.scenarios.test.ts(x)` (kept as-is)   |
| IT      | `it`      |        38 | Existing `*.pg.test.ts` (kept as-is)                              |
| API e2e | `api-e2e` |        20 | `apps/api/test/playbook.e2e-spec.ts`                              |
| Web e2e | `web-e2e` |        16 | `apps/web/e2e/playbook.spec.ts`                                   |
| UI      | `ui`      |         8 | `<Component>.stories.tsx` next to each Playbook/shared component  |
| Visual  | `visual`  |         8 | `apps/web/visual/` (BackstopJS generated from Storybook index)    |

---

## 1. API e2e (`apps/api/test/playbook.e2e-spec.ts`)

Boots the NestJS `AppModule` via `Test.createTestingModule({ imports: [AppModule] }).compile()` and `createNestApplication()` against a throwaway Postgres database (`createTestDatabase()`), sending HTTP requests with Supertest. Every oRPC procedure under `contract.playbook` (`packages/contract/src/contract.ts`) is covered for its success path and every error code named in the spec (`BAD_REQUEST` / 400, `NOT_FOUND` / 404, `CONFLICT` / 409).

### 1.1 `GET /playbook/moves` (`playbook.listMoves`)

- **Success — list shared global move cards without `channelId`**: HTTP 200 returning created moves sorted alphabetically by `name`, with no `channelId` on any card (`REQ-playbook-001.S1`).
- **Success — prefers highest approved version and excludes rejected-only moves**: when a move has `v1` (`approved`), `v2` (`proposed`), and `v3` (`rejected`), returns `v1`; omits moves whose only versions are `rejected` (`REQ-playbook-001.S2`).

### 1.2 `POST /playbook/moves` (`playbook.createMove`)

- **Success — create move with `v1` (`proposed`, `idle`) and optional `startBuild: true`**: HTTP 200 persisting `v1` (`versionNumber: 1`, `status: "proposed"`, `buildStatus: "idle"` or `"building"` when `startBuild: true`) with no `channelId` (`REQ-playbook-001.S1`).
- **Error `BAD_REQUEST` (400) — invalid timing token, duplicate slot/beat names, empty arrays, or digits in `name`**: rejects `timing: "0.5s"`, duplicate slot or beat names, empty `evidenceTypes` / `variants` / `beats`, and `name: "Q4 Revenue 2024"` with `BAD_REQUEST` and creates no move (`REQ-playbook-002.S2`).
- **Error `CONFLICT` (409) — duplicate move `key`**: creating a second move with an existing `key` returns oRPC `CONFLICT` and creates no second row (`REQ-playbook-001.S3`).

### 1.3 `GET /playbook/moves/{moveId}` (`playbook.getMove`)

- **Success — full move detail with versions newest first**: HTTP 200 returning move metadata and all versions ordered `versionNumber` descending (`v3`, `v2`, `v1`) with no `channelId` (`REQ-playbook-001.S1`, `REQ-playbook-001.S2`).
- **Error `NOT_FOUND` (404) — nonexistent `moveId`**: returns oRPC `NOT_FOUND` (`REQ-playbook-001.S4`).

### 1.4 `POST /playbook/resolve-scene-need` (`playbook.resolveSceneNeed`)

- **Success — pulls matching `approved` move over `proposed` and excludes `rejected`**: HTTP 200 returning `{ outcome: "pulled", matchedMove, matchedVersionId, suggestedVariant, candidates }` with no new move created and no job enqueued (`REQ-playbook-005.S1`).
- **Success — creates general `proposed` + `building` move when unmatched**: HTTP 200 returning `{ outcome: "created", runId, move, version }` where `move.name` contains no digits, `version` is `v1` (`proposed`, `building`), and `playbook-move:start` is enqueued (`REQ-playbook-006.S1`).
- **Error `BAD_REQUEST` (400) — invalid `SceneNeedInput`**: rejects invalid `evidence` enum or empty `intent`/`feel` with `BAD_REQUEST` and creates nothing (`REQ-playbook-004.S3`).

### 1.5 `POST /playbook/versions/{versionId}/build` (`playbook.buildVersion`)

- **Success — build `idle` or `failed` proposed version**: HTTP 200 transitioning `buildStatus` to `"building"`, clearing `reviewRun`/`failedTask`/`failedError`, creating a run + `queued` event, and enqueueing `playbook-move:start` (`REQ-playbook-003.S5`).
- **Error `CONFLICT` (409) — `approved` version**: returns oRPC `CONFLICT` and leaves `approved` version untouched (`REQ-playbook-003.S1`).
- **Error `CONFLICT` (409) — `ready`, `building`, or `rejected` version**: returns oRPC `CONFLICT` and creates no run or job (`REQ-playbook-003.S3`).
- **Error `NOT_FOUND` (404) — nonexistent `versionId`**: returns oRPC `NOT_FOUND` (`REQ-playbook-001.S4`).

### 1.6 `POST /playbook/versions/{versionId}/approve` (`playbook.approveVersion`)

- **Success — approve paused `proposed` + `ready` version with passing checklist**: HTTP 200 keeping `status: "proposed"` and moving `buildStatus` to `"building"` (_approving_) at enqueue time while enqueueing `playbook-move:resume` (`REQ-playbook-009.S1`).
- **Success — approve seeded `proposed` + `ready` version with `activeRunId: null`**: HTTP 200 immediately transitioning to `status: "approved"`, `buildStatus: "ready"`, `runId: null` without enqueueing a resume job (`REQ-playbook-009.S4`).
- **Error `CONFLICT` (409) — failing/unapproved checklist or not `ready`**: returns oRPC `CONFLICT` and keeps `status: "proposed"` (`REQ-playbook-008.S2`).
- **Error `CONFLICT` (409) — already `approved` or `rejected` version**: returns oRPC `CONFLICT` (`REQ-playbook-003.S1`, `REQ-playbook-003.S3`).
- **Error `NOT_FOUND` (404) — nonexistent `versionId`**: returns oRPC `NOT_FOUND` (`REQ-playbook-001.S4`).

### 1.7 `POST /playbook/versions/{versionId}/reject` (`playbook.rejectVersion`)

- **Success — reject paused `proposed` + `ready` version**: HTTP 200 setting `status: "rejected"`, `buildStatus: "idle"`, cancelling its `awaiting_approval` run with terminal `cancelled` event, and leaving earlier `approved` versions untouched (`REQ-playbook-003.S2`).
- **Success — reject `proposed` + `building` version**: HTTP 200 setting `status: "rejected"`, `buildStatus: "idle"`, and cancelling its `running` run in the same DB transaction (`REQ-playbook-017.S8`).
- **Error `CONFLICT` (409) — `approved` or already `rejected` version**: returns oRPC `CONFLICT` and leaves version untouched (`REQ-playbook-003.S1`, `REQ-playbook-003.S3`).
- **Error `NOT_FOUND` (404) — nonexistent `versionId`**: returns oRPC `NOT_FOUND` (`REQ-playbook-001.S4`).

### 1.8 `POST /playbook/moves/{moveId}/revise` (`playbook.reviseMove`)

- **Success — revise move to clean `v(n+1)` `proposed` + `building`**: HTTP 200 leaving `v1` (`approved`) untouched, creating `v2` (`versionNumber: 2`, `status: "proposed"`, `buildStatus: "building"`, `sample: null`, `reviewRun: null`), and enqueueing `playbook-move:start` (`REQ-playbook-003.S1`).
- **Error `BAD_REQUEST` (400) — blank/whitespace `notes`**: returns `BAD_REQUEST` and creates no version or job (`REQ-playbook-003.S3`).
- **Error `CONFLICT` (409) — another version of the move is currently `building`**: returns oRPC `CONFLICT` and creates no version or job (`REQ-playbook-003.S3`).
- **Error `NOT_FOUND` (404) — nonexistent `moveId`**: returns oRPC `NOT_FOUND` (`REQ-playbook-001.S4`).

### 1.9 `POST /playbook/versions/{versionId}/retry` (`playbook.retryMoveBuild`)

- **Success — retry transient node failure**: HTTP 200 transitioning `buildStatus` to `"building"`, clearing `failedTask`/`failedError`, incrementing `retryCount`, and enqueueing `playbook-move:retry` (`REQ-playbook-011.S2`).
- **Error `CONFLICT` (409) — checklist-exhausted failure**: returns oRPC `CONFLICT` and enqueues no job (`REQ-playbook-011.S2`).
- **Error `CONFLICT` (409) — `approved`, `rejected`, or non-failed version**: returns oRPC `CONFLICT` (`REQ-playbook-003.S1`, `REQ-playbook-003.S3`).
- **Error `NOT_FOUND` (404) — nonexistent `versionId`**: returns oRPC `NOT_FOUND` (`REQ-playbook-001.S4`).

### 1.10 `GET /playbook/versions/{versionId}/events` (`playbook.moveEvents`)

- **Success — SSE replay from `afterSeq` and live streaming across retry/resume**: SSE response (`text/event-stream`) replays events with `seq > afterSeq` in order, does not close prematurely on a historical `failed` or `awaiting_approval` event while `buildStatus === "building"`, yields live events without duplicate `seq` values, and closes on the new `awaiting_approval` or terminal event (`REQ-playbook-010.S1`).
- **Error `NOT_FOUND` (404) — nonexistent `versionId`**: returns oRPC `NOT_FOUND` (`REQ-playbook-001.S4`).

### 1.11 `POST /playbook/uses` (`playbook.createMoveUse`)

- **Success — persist valid `MoveUse` pinned to `v1` surviving later revision**: HTTP 200 persisting `MoveUse` pinned to `v1.id`, remaining pinned to `v1.id` unchanged after `reviseMove` creates `v2` (`REQ-playbook-004.S1`).
- **Error `BAD_REQUEST` (400) — invalid variant, missing required slot, wrong material kind, over-limit text, or missing beat anchor**: returns `BAD_REQUEST` and persists no row (`REQ-playbook-004.S2`).
- **Error `CONFLICT` (409) — `rejected` version**: returns oRPC `CONFLICT` and persists no row (`REQ-playbook-004.S2`).
- **Error `NOT_FOUND` (404) — nonexistent `moveVersionId`**: returns oRPC `NOT_FOUND` (`REQ-playbook-001.S4`).

### 1.12 `GET /playbook/versions/{versionId}/uses` (`playbook.listMoveUses`)

- **Success — list all `MoveUse`s pinned to `versionId`**: HTTP 200 returning recorded uses for `v1` unchanged after `v2` is created (`REQ-playbook-004.S1`).
- **Error `NOT_FOUND` (404) — nonexistent `versionId`**: returns oRPC `NOT_FOUND` (`REQ-playbook-001.S4`).

---

## 2. Web e2e / Playwright Journeys (`apps/web/e2e/playbook.spec.ts`)

Runs against the real API, worker, and web app on isolation-slot ports (configured in `playwright.config.ts`) with the deterministic fake move-builder model (`FakeMoveBuilderModel`). Never mocks away server state transitions. Each `test(...)` title starts with the scenario IDs it proves.

### Journey 1: Account-wide Playbook navigation, empty state, browse cards, and pull matching scene need

- **Scenarios**: `REQ-playbook-013.S2`, `REQ-playbook-013.S1`, `REQ-playbook-005.S1`
- **Steps**:
  1. Navigate to `/` (no channel selected) and click the top-level **Playbook** link in primary navigation (`/playbook`).
  2. Observe the empty library state (`No moves yet. Resolve a scene need above to create your first move.`).
  3. Seed an approved `"Number Lands"` (`v1`, `evidenceTypes: ["magnitude"]`, required slot `figure`) move and a rejected-only move via the real API, then reload `/playbook`.
  4. Fill the **Test Scene Need (Pull or Create)** form with Intent `"Land one defining figure cleanly"`, Feel `"impact"`, Evidence `Magnitude`, Material Kind `figure`, and click **Resolve Scene Need**.
  5. Click **Open Move** on the pulled result banner to navigate to `/playbook/<moveId>`.
- **Expected results**:
  - Top-level **Playbook** nav works without any channel context.
  - Empty state renders `"No moves yet"` before moves exist.
  - After seeding, `"Number Lands"` renders with `v1`, `Approved`, and `magnitude` badges; the rejected-only move is absent.
  - Submitting the scene need shows pending toast (`Resolving scene need…`) → success toast (`Scene need resolved`), displays `Pulled: Number Lands (v1, variant: default)`, and creates no new move or job.
  - Clicking **Open Move** opens `/playbook/<moveId>`.

### Journey 2 (Live-update journey): Unmatched scene need build over SSE, reconnect, retry after transient failure, and Approve reaching finalized `Approved`

- **Scenarios**: `REQ-playbook-006.S1`, `REQ-playbook-008.S3`, `REQ-playbook-009.S2`, `REQ-playbook-010.S1`, `REQ-playbook-014.S1`, `REQ-playbook-014.S5`, `REQ-playbook-020.S6`
- **Steps**:
  1. On `/playbook`, submit an unmatched scene need (`Intent: "Show how cash flows through subsidiaries in 2024"`, `Feel: "clarity"`, `Evidence: Mechanism`, `Material Kinds: series, phrase`) and click **Resolve Scene Need**.
  2. Click **Open Move** to open `/playbook/<moveId>` while `v1` is `Proposed` + `Building`.
  3. Watch **Live Steps** stream real worker SSE events (`playbook.move.draft`, `playbook.move.measure`, `playbook.move.review`). Mid-stream (after at least one step renders), abort the active `/playbook/versions/<id>/events` SSE request once via `page.route` to force automatic reconnect with `afterSeq`.
  4. Verify that on a passing build, `v1` pauses at `Proposed` + `Ready` with a passing **Move Checklist** (never auto-approved).
  5. For the retry-then-approve path, run a move configured with a first-attempt transient failure at `playbook.move.review` (e.g., via fake-model deterministic fault trigger / seeded retryable failure checkpoint on `thread_id = run_1`): observe the **Build Failed** banner naming `playbook.move.review` and click **Retry**, watch live SSE steps finish from checkpoint (`Proposed` + `Ready`), then click **Approve**.
  6. Observe **Approve** transition `v1` through `Building` (_approving_, **Approve** hidden, `Approved` not shown yet) → SSE `resumed` → `playbook.move.finalize` → `completed` → server refresh settling to `Approved` + `Ready`.
- **Expected results**:
  - Step 1: Created move's `name` contains no digits (`2024` stripped); `v1` starts `Proposed` + `Building`.
  - Step 3: After the dropped SSE stream, the `Reconnecting…` badge appears briefly, the page reconnects with `afterSeq`, and live steps continue without duplicates.
  - Step 4: Passing checklist pauses at `Proposed` + `Ready` with **Approve** and **Reject** visible; never auto-approves.
  - Step 5–6: Clicking **Retry** resumes the original checkpoint thread without re-running `playbook.move.draft` and reaches `Proposed` + `Ready`; clicking **Approve** enters `Building` without prematurely showing `Approved`, then reaches finalized `Approved` + `Ready` via SSE `completed` and persists across reload.

### Journey 3: Remotion preview, Move Uses pinned to `v1`, and Revise approved move to `v2`

- **Scenarios**: `REQ-playbook-003.S1`, `REQ-playbook-004.S1`, `REQ-playbook-014.S3`, `REQ-playbook-015.S2`
- **Steps**:
  1. Open `/playbook/<moveId>` for an `Approved` move `v1` with variants `["default", "compact"]` and zero Move Uses.
  2. Verify **Move Uses (v1)** shows `"No cut uses it yet."`.
  3. Fill **Cut Ref** `"cut_09"`, select variant `"compact"`, and click **Add Move Use**.
  4. In **Remotion Preview**, verify the `<Player>` renders `data-beat` elements at 30 fps; switch **Variant** to `"compact"`, then switch **Preview Source** to `Move Use: cut_09 (compact)`.
  5. In **Revise Move**, enter `"Add tighter transition hold"` in **Revision Notes** and click **Revise Move**. Wait for `v2` to finish building (`Proposed` + `Ready`).
  6. Switch back to `v1` in **Version History**.
- **Expected results**:
  - Step 3: Toast confirms `Recorded move use for cut_09`; `cut_09` (`compact`) appears in **Move Uses (v1)** without page reload.
  - Step 4: Preview updates variant to `"compact"` and switches fills/narration to `Cut cut_09`.
  - Step 5–6: `v2` is created as `Proposed` + `Building` → `Ready` with fresh review run; switching to `v1` confirms `v1` is still `Approved` untouched and `cut_09` remains pinned to `v1`.

### Journey 4 (Stale-tab / concurrent action journey): Reject racing a running build step (stays rejected) and stale-tab conflict recovery

- **Scenarios**: `REQ-playbook-014.S4`, `REQ-playbook-017.S8`
- **Steps**:
  1. Create a move with `startBuild: true` (or trigger **Build Version** / **Revise Move**) with worker step delay enabled so `v1` is actively `Proposed` + `Building` on a running build step.
  2. Open `/playbook/<moveId>` in two Playwright pages (`tabA` and `tabB`). Both tabs show `Proposed` + `Building` with live SSE steps streaming.
  3. **Reject racing a running build step**: In `tabA`, while the worker is mid-step, click **Reject**.
  4. Wait past the worker's step delay (long enough for the in-flight worker step to finish and attempt its compare-and-set write) and reload `tabA`.
  5. **Stale-tab conflict recovery**: Before `tabB` refreshes (or on a second `Proposed` + `Ready` move opened in both tabs where `tabA` clicks **Reject**), click **Approve** (or **Reject**) in stale `tabB`.
  6. **Version switch clears stale live events**: On a move with `v1` (`Approved`) and `v2` (`Building` with live SSE events), click `v1` in **Version History**.
- **Expected results**:
  - Step 3–4: `tabA` shows `Move version rejected`, `v1` transitions to `Rejected` + `Idle`, and even after the in-flight worker step finishes, `v1` **stays `Rejected` + `Idle`** (never overwritten back to `Proposed` + `Ready`).
  - Step 5: `tabB`'s stale action fails with `CONFLICT`, shows the persistent error toast (`Could not …: <reason>`), automatically re-reads `playbook.getMove`, and updates `tabB` to `Rejected` + `Idle` (removing stale **Approve**/**Reject** controls).
  - Step 6: Switching from `v2` (`Building`) to `v1` (`Approved`) immediately clears `v2`'s live steps panel.

---

## 3. Storybook UI Stories & Interaction Tests (`*.stories.tsx`)

Stories live beside each component and run headlessly via `@storybook/addon-vitest` in `pnpm verify:e2e`. Interaction tests use `storybook/test` (`expect`, `userEvent`, `within`, `fn`).

> **Note on shared UI**: `PlaybookListPage` and `PlaybookDetailPage` use `ToastProvider` / `useActionToast` from `apps/web/src/shared/ui/`. They style status and build-status badges directly via `.badge` CSS classes (they do not import `StatusBadge.tsx`, which is typed for `JobStatus`).

### 3.1 `apps/web/src/features/playbook-list/PlaybookListPage.stories.tsx`

| Story Name               | State Covered                                                                        | `play` Interaction / Assertion                                                                    | Scenario IDs          |
| ------------------------ | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- | --------------------- |
| `Loading`                | Initial `playbook.listMoves` query pending (`Loading playbook moves…`)               | Asserts loading text is visible and Scene Need form is rendered                                   | `REQ-playbook-013.S1` |
| `Empty`                  | Zero active moves (`No moves yet. Resolve a scene need above…`)                      | Asserts `"No moves yet"` message and enabled **Resolve Scene Need** button                        | `REQ-playbook-013.S2` |
| `LoadError`              | `playbook.listMoves` rejects (`Could not load moves: <reason>`)                      | Asserts error text is visible                                                                     | `REQ-playbook-013.S1` |
| `PopulatedMixedStatuses` | Approved (`v1`, `Approved`, `magnitude`) + Proposed (`v2`, `Proposed`, `mechanism`)  | Asserts cards, badges, slot/beat counts, and clicking **Inspect** calls `onSelectMove`            | `REQ-playbook-013.S1` |
| `ResolvePendingDisabled` | `resolveSceneNeed` held pending (`Resolving…` disabled button + pending toast)       | Fills Intent/Feel, submits, asserts button disabled (`Resolving…`) and pending toast visible      | `REQ-playbook-013.S1` |
| `ResolvePulledResult`    | Scene need resolved with `outcome: "pulled"` banner (`Pulled: Number Lands …`)       | Submits form, asserts `Scene need resolved` toast, pulled banner, and **Open Move** calls select  | `REQ-playbook-013.S1` |
| `ResolveCreatedResult`   | Scene need resolved with `outcome: "created"` banner (`Created: … — build started`)  | Submits form, asserts `Scene need resolved` toast, created banner, and **Open Move** calls select | `REQ-playbook-013.S1` |
| `ResolveErrorToast`      | `resolveSceneNeed` rejects (`Could not resolve scene need: …` persistent error toast) | Submits form, asserts `.toast--error` persists and no result banner renders                       | `REQ-playbook-013.S1` |

### 3.2 `apps/web/src/features/playbook-detail/PlaybookDetailPage.stories.tsx`

| Story Name                      | State Covered                                                                                    | `play` Interaction / Assertion                                                                          | Scenario IDs                               |
| ------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `Loading`                       | `playbook.getMove` pending (`Loading move…`)                                                     | Asserts loading message                                                                                 | `REQ-playbook-014.S1`                      |
| `NotFoundLoadError`             | `playbook.getMove` rejects / returns `NOT_FOUND` (`Move not found.` + **Back to Playbook**)      | Asserts error message and clicking **Back to Playbook** calls `onBackToPlaybook`                        | `REQ-playbook-014.S1`                      |
| `ProposedIdleWithBuild`         | `Proposed` + `Idle`, no review run yet (`No review run recorded yet.`), **Build Version** & **Reject** | Asserts **Build Version** and **Reject** enabled; **Approve** and **Retry** absent                      | `REQ-playbook-014.S1`                      |
| `BuildingLiveSteps`             | `Proposed` + `Building` with **Live Steps** streaming (`#1 playbook.move.draft`, `#2 …`), **Revise** disabled | Streams step events, asserts ordered steps, **Revise Move** disabled (`anyBuilding`), no **Approve**    | `REQ-playbook-014.S1`, `REQ-playbook-014.S4` |
| `ReconnectingBanner`            | `Proposed` + `Building` after stream drop showing `Reconnecting…` badge                          | Drops stream once after `seq: 2`, asserts `Reconnecting…` badge and reconnect with `afterSeq: 2`        | `REQ-playbook-014.S5`                      |
| `PopulatedProposedReady`        | `Proposed` + `Ready`, passing **Move Checklist** (`Passed`), **Approve** & **Reject**, empty Move Uses | Asserts `Passed` badge, checkmarks, **Approve** enabled, `"No cut uses it yet."`                        | `REQ-playbook-014.S1`, `REQ-playbook-014.S3` |
| `PopulatedApprovedWithUses`     | `Approved` + `Ready`, recorded `MoveUse`s (`cut_01`, `cut_09`), **Approve**/**Reject** hidden    | Asserts `Approved` badge, Move Uses list, **Revise Move** enabled, no **Approve**/**Reject**/**Build**  | `REQ-playbook-014.S1`, `REQ-playbook-014.S3` |
| `RejectedVersionReadOnly`       | `Rejected` + `Idle`, no **Approve**/**Reject**/**Build** and Move Use creation form hidden       | Asserts `Rejected` badge and absence of action buttons and **Cut Ref** form                             | `REQ-playbook-014.S4`                      |
| `FailedTransientWithRetry`      | `Proposed` + `Failed` (`failedTask: "playbook.move.review"`, `reviewRun: null`), **Retry** shown | Asserts `playbook.move.review` and error text; clicking **Retry** calls `retryMoveBuild` with toast     | `REQ-playbook-014.S2`                      |
| `FailedChecklistExhausted`      | `Proposed` + `Failed` (`reviewRun.passed: false`, 3 rounds), **Retry** hidden, Revise guidance   | Asserts `Not Passed` checklist rounds with `✗` items, Revise guidance, and absence of **Retry**/**Approve** | `REQ-playbook-014.S2`                      |
| `VersionSwitcherMultipleVersions` | Multiple versions (`v2` Building with live steps, `v1` Approved); switching clears live steps   | Clicks `v1` button in **Version History**, asserts `v2` live steps cleared and `v1` checklist/uses shown | `REQ-playbook-014.S4`                      |
| `ActionPendingDisabled`         | **Approve** held pending: all action buttons (**Approve**, **Reject**, **Revise**, **Add Move Use**) disabled | Clicks **Approve** twice while held, asserts 1 API call and every action button disabled                | `REQ-playbook-014.S4`                      |
| `RefreshFailedAfterActionToast` | Confirmed action followed by failed `getMove`: non-error toast `Approval submitted, but refresh failed: …` | Clicks **Approve**, asserts non-error toast text and no `.toast--error`                                 | `REQ-playbook-014.S1`                      |
| `ActionConflictErrorToast`      | Action rejects with `CONFLICT` (version rejected elsewhere): error toast + refreshed `Rejected` UI | Clicks **Approve**, asserts persistent error toast and UI refreshed to `Rejected` (`Approve` removed)   | `REQ-playbook-014.S4`                      |
| `MoveUseSubmitSuccess`          | Owner submits `"cut_09"` in **Move Uses** form and sees it appear immediately without reload     | Fills **Cut Ref**, clicks **Add Move Use**, asserts success toast and `"cut_09"` in list                | `REQ-playbook-014.S3`                      |

### 3.3 `apps/web/src/features/playbook-detail/MovePreviewPlayer.stories.tsx`

| Story Name                      | State Covered                                                                        | `play` Interaction / Assertion                                                                   | Scenario IDs          |
| ------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ | --------------------- |
| `SampleDefaultDocumentGraphic`  | `document` + `graphic` move with filled `sample`, variants `["default", "compact"]`  | Asserts 30 fps frame count header, `<Player>` rendered, and `data-beat` elements present         | `REQ-playbook-015.S2` |
| `IllustrationTextVariantSwitched` | `illustration` + `text` move after switching **Variant** select to `"compact"`       | Selects `"compact"` in **Variant**, asserts composition header updates to `"compact"`            | `REQ-playbook-015.S2` |
| `MoveUseSourceSelected`         | **Preview Source** switched to a recorded `MoveUse` (`cut_09`, variant `"compact"`)  | Selects `Move Use: cut_09 (compact)`, asserts **Variant** and rendered fills/narration update    | `REQ-playbook-015.S2` |
| `NoSamplePlaceholderSlots`      | Proposed `idle` version with `sample: null` (renders `[slotName]` placeholders)      | Asserts placeholder slot tokens (`[value]`) render cleanly without crashing                      | `REQ-playbook-015.S2` |

### 3.4 `apps/web/src/shared/ui/ToastProvider.stories.tsx` (shared with Channel & Series)

| Story Name     | State Covered                                                       | `play` Interaction / Assertion                                                | Scenario IDs                               |
| -------------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------ |
| `PendingToast` | Single pending toast (`Resolving scene need…` / `Approving…`)       | Asserts `role="status"` and `.toast--pending`                                 | `REQ-playbook-013.S1`, `REQ-playbook-014.S1` |
| `SuccessToast` | Pending transitioning to success (`Scene need resolved`)            | Triggers action, asserts pending → success and no pending toast remains       | `REQ-playbook-013.S1`, `REQ-playbook-014.S1` |
| `ErrorToast`   | Persistent error toast (`Could not approve move version: …`) + dismiss | Asserts `.toast--error` persists, clicks `Dismiss notification`, asserts gone | `REQ-playbook-013.S1`, `REQ-playbook-014.S4` |

---

## 4. Visual Regression (`apps/web/visual/` — BackstopJS)

BackstopJS scenarios are generated from the built Storybook `index.json` and executed in Docker (`backstop test --docker`) so fonts and pixels render identically across macOS, Linux, and CI. Reference baselines (`bitmaps_reference`) are committed in git and updated only via `backstop approve`.

### Viewports

- **`desktop`**: `1280 × 800` (covers the `.app-main` 960px centered layout, `.grid-2` forms, and 16:9 Remotion preview)
- **`mobile`**: `375 × 812` (covers narrow responsive stacking of move cards, version history buttons, header action buttons, and preview controls)

### Stories Included in BackstopJS

| Component            | Story                             | Viewports       | Scenario IDs                                 |
| -------------------- | --------------------------------- | --------------- | -------------------------------------------- |
| `PlaybookListPage`   | `Loading`                         | desktop, mobile | `REQ-playbook-013.S1`                        |
| `PlaybookListPage`   | `Empty`                           | desktop, mobile | `REQ-playbook-013.S2`                        |
| `PlaybookListPage`   | `LoadError`                       | desktop, mobile | `REQ-playbook-013.S1`                        |
| `PlaybookListPage`   | `PopulatedMixedStatuses`          | desktop, mobile | `REQ-playbook-013.S1`                        |
| `PlaybookListPage`   | `ResolvePendingDisabled`          | desktop         | `REQ-playbook-013.S1`                        |
| `PlaybookListPage`   | `ResolvePulledResult`             | desktop, mobile | `REQ-playbook-013.S1`                        |
| `PlaybookListPage`   | `ResolveCreatedResult`            | desktop         | `REQ-playbook-013.S1`                        |
| `PlaybookDetailPage` | `Loading`                         | desktop         | `REQ-playbook-014.S1`                        |
| `PlaybookDetailPage` | `NotFoundLoadError`               | desktop, mobile | `REQ-playbook-014.S1`                        |
| `PlaybookDetailPage` | `ProposedIdleWithBuild`           | desktop, mobile | `REQ-playbook-014.S1`                        |
| `PlaybookDetailPage` | `BuildingLiveSteps`               | desktop, mobile | `REQ-playbook-014.S1`, `REQ-playbook-014.S4` |
| `PlaybookDetailPage` | `ReconnectingBanner`              | desktop         | `REQ-playbook-014.S5`                        |
| `PlaybookDetailPage` | `PopulatedProposedReady`          | desktop, mobile | `REQ-playbook-014.S1`, `REQ-playbook-014.S3` |
| `PlaybookDetailPage` | `PopulatedApprovedWithUses`       | desktop, mobile | `REQ-playbook-014.S1`, `REQ-playbook-014.S3` |
| `PlaybookDetailPage` | `RejectedVersionReadOnly`         | desktop, mobile | `REQ-playbook-014.S4`                        |
| `PlaybookDetailPage` | `FailedTransientWithRetry`        | desktop, mobile | `REQ-playbook-014.S2`                        |
| `PlaybookDetailPage` | `FailedChecklistExhausted`        | desktop, mobile | `REQ-playbook-014.S2`                        |
| `PlaybookDetailPage` | `ActionPendingDisabled`           | desktop         | `REQ-playbook-014.S4`                        |
| `PlaybookDetailPage` | `RefreshFailedAfterActionToast`   | desktop         | `REQ-playbook-014.S1`                        |
| `PlaybookDetailPage` | `ActionConflictErrorToast`        | desktop         | `REQ-playbook-014.S4`                        |
| `MovePreviewPlayer`  | `SampleDefaultDocumentGraphic`    | desktop, mobile | `REQ-playbook-015.S2`                        |
| `MovePreviewPlayer`  | `IllustrationTextVariantSwitched` | desktop         | `REQ-playbook-015.S2`                        |
| `MovePreviewPlayer`  | `MoveUseSourceSelected`           | desktop         | `REQ-playbook-015.S2`                        |
| `MovePreviewPlayer`  | `NoSamplePlaceholderSlots`        | desktop         | `REQ-playbook-015.S2`                        |

_Interaction-only stories (`ResolveErrorToast`, `VersionSwitcherMultipleVersions`, `MoveUseSubmitSuccess`) are tagged `visual: false` / excluded from BackstopJS because their visual surfaces are already captured by the state stories above and `ToastProvider`._

---

## 5. Consolidation Mapping for Round-Named Test Files

Per [docs/testing-guide.md](../../../docs/testing-guide.md) §3 ("Name files after the target or the behaviour, NEVER after a round, fix, or task" and "One target maps to one test file per layer"), the seven former `*.roundN.*` Playbook test files have been consolidated into their target- and behaviour-named files:

| Former Round-Named File                                                  | Scenarios Contained                                                                          | Destination File(s)                                                                                                                                                                                                                                           | Status           |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| `apps/api/src/infrastructure/db/playbook.round2.pg.test.ts`              | `REQ-playbook-001.S4`, `004.S2`, `017.S7`, `018.S1`, `019.S1`, `019.S2` (6)                  | Split by behaviour: `apps/api/src/infrastructure/db/playbook.pg.test.ts` (transaction atomicity, `startInput` durability, failed-enqueue cleanup & event publication: `004.S2`, `017.S7`, `018.S1`, `019.S1`, `019.S2`) and `apps/api/src/infrastructure/db/playbook.concurrency.pg.test.ts` (concurrent-delete race: `001.S4`) | Merged & deleted |
| `apps/api/src/infrastructure/db/playbook.round3.pg.test.ts`              | `REQ-playbook-017.S9`, `020.S6`, `020.S7`, `020.S8` (4)                                      | Split by behaviour: `apps/api/src/infrastructure/db/playbook.pg.test.ts` (checkpoint thread preservation across retries & approve: `020.S6`, `020.S7`, `020.S8`) and `apps/api/src/infrastructure/db/playbook.concurrency.pg.test.ts` (concurrent `buildVersion` move-lock race: `017.S9`) | Merged & deleted |
| `apps/api/src/infrastructure/db/playbook.round4.pg.test.ts`              | `REQ-playbook-020.S9`, `020.S10` (2)                                                         | `apps/api/src/infrastructure/db/playbook.pg.test.ts` (fresh `buildVersion` checkpoint `thread_id` lifecycle)                                                                                                                                                  | Merged & deleted |
| `apps/worker/src/playbook-move.round2.pg.test.ts`                        | `REQ-playbook-011.S2`, `016.S1`, `018.S1`, `020.S2`, `020.S4`, `020.S5` (6)                  | Split by behaviour: `apps/worker/src/playbook-move.pg.test.ts` (empty-thread retry, durable finalize retry, atomic version+event store commit, stalled-run cleanup: `011.S2`, `018.S1`, `020.S2`, `020.S4`) and `apps/worker/src/playbook-move.concurrency.pg.test.ts` (superseded stop & redelivered resume no-op: `016.S1`, `020.S5`) | Merged & deleted |
| `apps/worker/src/playbook-move.round3.pg.test.ts`                        | `REQ-playbook-020.S6`, `020.S8` (2)                                                          | `apps/worker/src/playbook-move.pg.test.ts` (PostgresSaver thread resumption after 1–2 retries)                                                                                                                                                                | Merged & deleted |
| `apps/worker/src/playbook-move.round4.pg.test.ts`                        | `REQ-playbook-020.S9`, `020.S10` (2)                                                         | `apps/worker/src/playbook-move.pg.test.ts` (PostgresSaver fresh-build thread resumption & retry)                                                                                                                                                              | Merged & deleted |
| `apps/web/src/features/playbook-detail/PlaybookDetailPage.round2.test.tsx` | `REQ-playbook-014.S3` (1)                                                                    | `apps/web/src/features/playbook-detail/page/PlaybookDetailPage/PlaybookDetailPage.scenarios.test.tsx`                                                                                                                                                         | Merged & deleted |

### Hygiene Consolidation (Non-Round Split Files — Completed)

The existing non-round split suites have also been co-located so each target has one behaviour/concurrency file per layer:

- Postgres lock-interleaving races from `apps/api/src/infrastructure/db/playbook.pg.test.ts` (`REQ-playbook-017.S1–S6`, `017.S8`) → `apps/api/src/infrastructure/db/playbook.concurrency.pg.test.ts` (leaving lifecycle/durability/publication tests `003.S2`, `004.S2`, `017.S7`, `018.S1`, `019.S1–S2`, `020.S6–S10` in `playbook.pg.test.ts`).
- Worker interleaving races from `apps/worker/src/playbook-move.pg.test.ts` (`REQ-playbook-016.S1–S8`, `020.S1`) → `apps/worker/src/playbook-move.concurrency.pg.test.ts` (leaving PostgresSaver durability, finalize attribution, and retry/stalled tests `009.S3`, `011.S1–S2`, `012.S1`, `012.S4`, `018.S1`, `020.S2–S4`, `020.S6`, `020.S8–S10` in `playbook-move.pg.test.ts`).
- `apps/worker/src/playbook-move-handler.step-delay.test.ts` → merged into `apps/worker/src/playbook-move-handler.test.ts` (and deleted).
