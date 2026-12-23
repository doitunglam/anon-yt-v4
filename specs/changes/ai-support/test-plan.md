# AI Support Backfill Test Plan

- **Stage**: `ai-support` (`specs/changes/ai-support/`)
- **Backfill depth**: owner flows + every component state (per [docs/testing-guide.md](../../../docs/testing-guide.md))
- **Scope**: backfill the four new test layers (`api-e2e`, `web-e2e`, `ui`, `visual`) while keeping existing `ut` and `it` coverage intact, plus confirmation of test-file naming hygiene (no round-named AI Support test files exist).

## Layer Coverage Summary

All **53** scenarios across `specs/changes/ai-support/specs/**/spec.md` declare a `Layers:` line:

| Layer   | Key       | Scenarios | Target Location                                                     |
| ------- | --------- | --------: | ------------------------------------------------------------------- |
| UT      | `ut`      |        37 | Existing `*.scenarios.test.ts(x)` (kept as-is)                      |
| IT      | `it`      |        16 | Existing `ai-support.pg.test.ts` in `api` and `worker` (kept as-is) |
| API e2e | `api-e2e` |        19 | `apps/api/test/ai-support.e2e-spec.ts`                              |
| Web e2e | `web-e2e` |        16 | `apps/web/e2e/ai-support.spec.ts`                                   |
| UI      | `ui`      |        12 | `<Component>.stories.tsx` next to each AI Support/shared component  |
| Visual  | `visual`  |         9 | `apps/web/visual/` (BackstopJS generated from Storybook index)      |

---

## 1. API e2e (`apps/api/test/ai-support.e2e-spec.ts`)

Boots the NestJS `AppModule` via `Test.createTestingModule({ imports: [AppModule] }).compile()` and `createNestApplication()` (with `attachOrpcWebSocket` on `/ws`) against a throwaway Postgres database (`createTestDatabase()`), sending HTTP requests with Supertest and WebSocket stream subscriptions over the oRPC WebSocket client. Every procedure under `contract.assistant` (`packages/contract/src/contract.ts`) — plus `WorkContextService` DI wiring against Postgres and open-proposal channel activity — is covered for its success path and every error code named in the spec (`BAD_REQUEST` / 400, `NOT_FOUND` / 404, `CONFLICT` / 409).

### 1.1 `GET /assistant/catalogue` (`assistant.listActions`)

- **Success — lists all 27 owner actions across Channel, Series, Playbook, and Video**: HTTP 200 returning `{ actions }` with every Channel (7), Series (7), Playbook (7), and Video (6) catalogue entry carrying `id`, `label`, `domain`, and `kind` (`quick-write` | `workflow`) (`REQ-ai-support-004.S1`).

### 1.2 `GET /assistant/threads/{threadId}` (`assistant.getThread`)

- **Success — full thread detail with messages, turns, `understoodRequest`, and proposals**: HTTP 200 returning persisted owner and assistant messages, `activeTurn`, non-empty `understoodRequest` on completed turn, assistant message, and proposal, plus thread proposals (`REQ-ai-support-002.S1`, `REQ-ai-support-003.S1`).
- **Error `NOT_FOUND` (404) — nonexistent `threadId`**: returns oRPC `NOT_FOUND` (`REQ-ai-support-014.S2`).

### 1.3 `POST /assistant/threads/{threadId}/messages` (`assistant.sendMessage`)

- **Success — Propose mode creates durable `queued` turn, seq-1 `queued` event, and `open` proposal**: HTTP 200 returning `{ turnId, runId, proposalId, turn }` with `turn.status === "queued"`, non-null `proposalId`, and enqueued `assistant:turn` job before the worker finishes (`REQ-ai-support-002.S1`, `REQ-ai-support-005.S1`).
- **Success — YOLO mode creates durable `queued` turn and records an `applied` proposal card on execution**: HTTP 200 with `mode: "yolo"` executes immediate actions through application services and exposes the resulting `applied` proposal card (`REQ-ai-support-007.S1`).
- **Error `BAD_REQUEST` (400) — invalid payload**: empty `message` or invalid `mode` is rejected by contract validation with `BAD_REQUEST` and creates no turn or job (`REQ-ai-support-002.S1`).
- **Error `CONFLICT` (409) — thread already has a `queued` or `running` turn**: calling `sendMessage` a second time on an active thread returns oRPC `CONFLICT` and creates no second turn or run (`REQ-ai-support-002.S4`).
- **Error `NOT_FOUND` (404) — unknown `threadId` when `createIfMissing` is false**: returns oRPC `NOT_FOUND` (`REQ-ai-support-014.S2`).

### 1.4 `POST /assistant/turns/{turnId}/cancel` (`assistant.cancelTurn`)

- **Success — cancel `queued` or `running` turn atomically**: HTTP 200 `{ ok: true, turn }` with `turn.status === "cancelled"`, run marked `cancelled` with terminal `cancelled` event, and thread unblocked for a subsequent `sendMessage` (`REQ-ai-support-002.S3`).
- **Error `CONFLICT` (409) — already `completed`, `failed`, or `cancelled` turn**: returns oRPC `CONFLICT` (`REQ-ai-support-002.S3`).
- **Error `NOT_FOUND` (404) — nonexistent `turnId`**: returns oRPC `NOT_FOUND` (`REQ-ai-support-014.S2`).

### 1.5 `POST /assistant/turns/{turnId}/steer` (`assistant.steerTurn`)

- **Success — enqueue steering message on `queued` or `running` turn**: HTTP 200 `{ ok: true, queued: true }`, pushing the message onto `runSteeringKey(runId)` without interrupting an in-flight tool call (`REQ-ai-support-002.S3`).
- **Error `BAD_REQUEST` (400) — empty `message`**: rejected by schema validation (`REQ-ai-support-002.S3`).
- **Error `CONFLICT` (409) — terminal (`completed` / `failed` / `cancelled`) turn**: returns oRPC `CONFLICT` (`REQ-ai-support-002.S3`).
- **Error `NOT_FOUND` (404) — nonexistent `turnId`**: returns oRPC `NOT_FOUND` (`REQ-ai-support-014.S2`).

### 1.6 `GET /assistant/runs/{runId}/stream` (`assistant.stream` — oRPC WebSocket route)

- **Success — ordered event stream over single oRPC WebSocket stack**: subscribing to `assistant.stream` yields ordered `AgentEvent`s (`running`, `tool.call`, `tool.result`, `message.delta`, `completed`) carrying `{ runId, seq, traceId }` with no Socket.IO or `@WebSocketGateway` (`REQ-ai-support-002.S1`).
- **Success — reconnect replay with `afterSeq` without duplicates or cross-run leakage**: reconnecting with `afterSeq: 3` replays only `seq > 3` (`seq: 4..5`) in order, never duplicates `seq: 1..3`, and never yields events belonging to another `runId` (`REQ-ai-support-002.S2`).
- **Error `NOT_FOUND` (404) — unknown `runId`**: returns oRPC `NOT_FOUND` (`REQ-ai-support-014.S2`).

### 1.7 `GET /assistant/threads/{threadId}/proposals` (`assistant.listProposals`)

- **Success — list all thread proposals with `understoodRequest` and ordered actions**: HTTP 200 returning `{ proposals }` including `held` actions with `diff` / `baseSnapshot` (Propose) or `applied` actions with `beforeSnapshot` / `afterSnapshot` (YOLO) and non-empty `understoodRequest` (`REQ-ai-support-003.S1`, `REQ-ai-support-005.S1`, `REQ-ai-support-007.S1`).

### 1.8 `GET /assistant/proposals/open` (`assistant.listOpenProposals`) & Channel Activity

- **Success — filter open proposals by `itemKind` / `itemId` / `channelId` and reflect in channel activity**: HTTP 200 returning `{ proposals }` with pending action labels and `threadId` for `ProposedBadge`, while `GET /channels/{channelId}` / `GET /channels` reports `openProposals: 1` (`REQ-ai-support-001.S3`, `REQ-ai-support-005.S1`).

### 1.9 `POST /assistant/proposals/{proposalId}/apply` (`assistant.applyProposal`)

- **Success — apply all held actions in order**: HTTP 200 `{ proposal }` executing quick-writes (`applied` with `beforeSnapshot`/`afterSnapshot`) and workflows (`running` with `runId`) through domain application services and setting `proposal.status === "applied"` (`REQ-ai-support-006.S1`).
- **Success (stale outcome) — owner UI edit before Apply refuses without overwrite**: after `PATCH /channels/{id}` modifies the target, `applyProposal` returns HTTP 200 with action 1 `refused` (`"Changed since proposed"`), `proposal.status === "stale"`, and the owner's edit preserved (`REQ-ai-support-006.S2`).
- **Success (partially applied outcome) — mid-list refusal skips remaining actions**: when action 2's target changed since proposed, `applyProposal` returns HTTP 200 with action 1 `applied`, action 2 `refused` (`"Changed since proposed"`), action 3 `skipped` (`"Stopped after refused action"`), and `proposal.status === "partially_applied"` (`REQ-ai-support-006.S3`).
- **Error `CONFLICT` (409) — non-`open` proposal**: calling `applyProposal` on `applied`, `partially_applied`, `stale`, or `discarded` returns oRPC `CONFLICT` with zero domain writes (`REQ-ai-support-006.S4`).
- **Error `NOT_FOUND` (404) — nonexistent `proposalId`**: returns oRPC `NOT_FOUND` (`REQ-ai-support-014.S2`).

### 1.10 `POST /assistant/proposals/{proposalId}/discard` (`assistant.discardProposal`)

- **Success — discard `open` proposal with zero domain writes**: HTTP 200 `{ proposal }` with `proposal.status === "discarded"` and all child actions `discarded`, leaving target domain entities untouched (`REQ-ai-support-005.S3`).
- **Error `CONFLICT` (409) — already `discarded` or non-`open` proposal**: second `discardProposal` call returns oRPC `CONFLICT` (`REQ-ai-support-005.S3`).
- **Error `NOT_FOUND` (404) — nonexistent `proposalId`**: returns oRPC `NOT_FOUND` (`REQ-ai-support-014.S2`).

### 1.11 `POST /assistant/actions/{actionId}/undo` (`assistant.undoAction`)

- **Success — undo unchanged `applied` quick-write**: HTTP 200 `{ action, proposal }` restoring `beforeSnapshot` through the target domain service and setting `action.status === "undone"` (`REQ-ai-support-007.S2`).
- **Error `CONFLICT` (409) — target changed since apply**: after an owner edit modifies the target item, `undoAction` returns oRPC `CONFLICT` matching `/Changed since/i` and leaves the owner's edit intact (`REQ-ai-support-007.S3`).
- **Error `CONFLICT` (409) — workflow action or non-`applied` (`held`, `undone`, `refused`, `skipped`, `discarded`) action**: returns oRPC `CONFLICT` with zero domain writes (`REQ-ai-support-007.S3`).
- **Error `NOT_FOUND` (404) — nonexistent `actionId`**: returns oRPC `NOT_FOUND` (`REQ-ai-support-014.S2`).

### 1.12 Work Context (`WorkContextService` via booted Nest `AppModule` + Postgres)

> **Note**: `WorkContextService` has no public HTTP route in `contract.assistant`; it is wired into `AppModule` backed by `DrizzleWorkContextRepository` and verified in `ai-support.e2e-spec.ts` against the throwaway Postgres DB alongside real HTTP domain mutations.

- **Success — hot path hit when `work_contexts.outputRevision` matches Postgres**: `loadForItem('episode', 'ep_1')` returns `{ path: 'hot', entries }` without invoking the cold-path lineage loader (`REQ-ai-support-009.S1`).
- **Success — cold-path fallback after owner edit/rework bumps revision**: when an owner mutation advances the DB revision, `loadForItem` falls back to `{ path: 'cold', entries }` and refreshes `work_contexts.outputRevision` (`REQ-ai-support-009.S2`).

---

## 2. Web e2e / Playwright Journeys (`apps/web/e2e/ai-support.spec.ts`)

Runs against the real API, worker, and web app on isolation-slot ports (configured in `playwright.config.ts`) with the deterministic fake assistant model (`FakeAssistantModel`). Never mocks away server state transitions. Each `test(...)` title starts with the scenario IDs it proves.

### Journey 1: Open shared assistant panel from item pages, mode persistence, and `Proposed change` badge

- **Scenarios**: `REQ-ai-support-001.S1`, `REQ-ai-support-001.S2`, `REQ-ai-support-001.S3`
- **Steps**:
  1. Seed a channel `"Macro Watch"` (`ch_1`) via the real API and navigate to `/channels/<ch_1>`.
  2. Click the item's **Ask Assistant** button with a prefilled request (`"Tighten the channel description"`).
  3. Verify the single root-mounted **Assistant** panel opens with `channel` / `"Macro Watch"` selected, composer prefilled, and mode defaulting to `Propose` (`aria-pressed="true"`).
  4. Toggle mode to `YOLO`, reload the page, reopen the panel, and confirm `YOLO` persisted in `localStorage` (`assistant-mode`); toggle back to `Propose`.
  5. Submit a `Propose`-mode request targeting `ch_1`, wait for the open proposal to settle, close the panel, and inspect `ch_1` on `/channels/<ch_1>`.
  6. Click **Open in assistant** on the `Proposed change` badge.
- **Expected results**:
  - Exactly one `<aside aria-label="Assistant">` is mounted in the DOM (no second ad-hoc chat modal).
  - Mode defaults to `Propose`, persists `YOLO` across reload, and switches back cleanly to `Propose`.
  - While the proposal is `open`, `ProposedBadge` renders `"Proposed change"` listing the pending action label (`"Update channel"`) and clicking **Open in assistant** reopens the shared panel on that thread.

### Journey 2 (Live-update journey): Streamed assistant reply over WebSocket with reconnect, "What it understood", and Propose → Apply

- **Scenarios**: `REQ-ai-support-002.S1`, `REQ-ai-support-002.S2`, `REQ-ai-support-003.S2`, `REQ-ai-support-005.S1`, `REQ-ai-support-006.S1`, `REQ-ai-support-008.S1`, `REQ-ai-support-008.S2`
- **Steps**:
  1. Open the assistant panel on channel `"Macro Watch"` (`ch_1`, description `"Old desc"`) in `Propose` mode.
  2. Enter `"Update Macro Watch description to focus on central bank liquidity"` and click **Send**.
  3. While the assistant reply streams `message.delta` chunks over the oRPC WebSocket (`/ws`), drop the active WebSocket connection once (after at least one delta renders) so the client automatically reconnects with `afterSeq` and finishes streaming the remaining deltas without duplicates.
  4. Once the turn completes, inspect the assistant message and the `open` `ProposalCard`: expand the action row to inspect the `before → after` diff (`Old desc → …`), verify `"What it understood it was asked"` and its summary appear directly beside both the assistant reply and the proposal card, and verify `ch_1` in Postgres/UI still shows `"Old desc"` (zero domain writes while `open`).
  5. Verify **Apply (n)** is the sole primary button in the panel and zero **Undo** buttons are shown while `open`, then click **Apply (n)**.
- **Expected results**:
  - Step 2–3: Pending toast (`Sending…`) settles to `Sent`; **Send** and mode toggles disable while streaming; after the forced WebSocket drop, the client reconnects with `afterSeq`, renders the complete reply without duplicate deltas, and persists history across reload.
  - Step 4: `"What it understood it was asked"` with the exact `understoodRequest.summary` is visible beside both the reply and the proposal card; `"Old desc"` is untouched on `ch_1` until Apply.
  - Step 5: Clicking **Apply (n)** fires `Applying…` → `Apply finished` toasts, updates the card rows to `Applied` (with **Undo** on the quick-write row and `Running` on any workflow row), removes **Apply** / **Discard**, and persists the updated description on `ch_1`.

### Journey 3 (Stale-tab / concurrent action journey): Propose-mode proposal goes stale after owner UI edit (never overwrites owner) and two-tab conflict recovery

- **Scenarios**: `REQ-ai-support-006.S2`, `REQ-ai-support-001.S4`, `REQ-ai-support-008.S2`
- **Steps**:
  1. Seed channel `"Macro Watch"` (`ch_1`, description `"Initial desc"`) and open `/channels/<ch_1>` in two Playwright pages (`tabA` and `tabB`).
  2. In `tabA`, open the assistant panel in `Propose` mode and send a request proposing to update `ch_1`'s description to `"Assistant draft"`. Wait until the `open` proposal card renders in both `tabA` and `tabB`.
  3. **Owner UI edit makes proposal stale**: In `tabB`, directly edit `ch_1`'s Description in the Channel Detail UI to `"Owner manual edit"` and click **Save description** (wait for `Saved` toast).
  4. Return to `tabA` (where the `open` proposal card is still shown) and click **Apply (1)**.
  5. **Two-tab concurrent Apply `CONFLICT` recovery**: Create a second `open` proposal on `ch_1` visible in both `tabA` and `tabB`; click **Apply (1)** in `tabA` (succeeds), then click **Apply (1)** in stale `tabB` while `tabB` still shows the open card.
- **Expected results**:
  - Step 4: `tabA`'s Apply never overwrites `"Owner manual edit"`; the server marks action 1 `refused` with `"Changed since proposed"` and the proposal `Stale`. `tabA` renders the `Stale` status badge and `"Changed since proposed"` reason, and reloading `/channels/<ch_1>` confirms `ch_1.description` is still `"Owner manual edit"`.
  - Step 5: While `tabB`'s request is in flight, all panel controls disable; when `CONFLICT` returns, `tabB` shows the error toast (`Could not apply proposal: <reason>`), automatically re-reads `getThread`, and updates the card to the server's `Applied` state (never leaving stale `Apply` buttons or optimistic state).

### Journey 4: Discard open proposal with zero domain writes and cancel an in-flight turn

- **Scenarios**: `REQ-ai-support-005.S3`, `REQ-ai-support-002.S3`, `REQ-ai-support-008.S2`
- **Steps**:
  1. Open the assistant panel on `ch_1` (`description: "Keep me"`) in `Propose` mode, generate an `open` proposal, and click **Discard**.
  2. Start a second turn configured with a deterministic worker step delay so the turn stays `running`, then click **Cancel** in the streaming bar while the turn is active.
  3. Immediately send a new message on the same thread after cancellation settles.
- **Expected results**:
  - Step 1: Toast transitions `Discarding…` → `Discarded`; the proposal card heading updates to `"Discarded"`, **Apply** / **Discard** / **Undo** are absent, and `ch_1.description` remains `"Keep me"`.
  - Step 2–3: Clicking **Cancel** fires `Cancelling…` → `Cancelled` toast, stops the active stream, leaves no duplicate/late deltas, and unblocks the thread so the next message sends cleanly.

### Journey 5: YOLO mode immediate execution and Undo on an unchanged quick-write

- **Scenarios**: `REQ-ai-support-007.S1`, `REQ-ai-support-007.S2`, `REQ-ai-support-008.S2`
- **Steps**:
  1. Open the assistant panel on `ch_1` (`description: "Before YOLO"`), switch the mode toggle to `YOLO`, and send `"Change channel description to After YOLO"`.
  2. Wait for the turn to complete and verify `ch_1`'s description on the page immediately reflects `"After YOLO"` and the proposal card renders `Applied` with an **Undo** button on the quick-write row (and no **Apply**/**Discard** buttons).
  3. Click **Undo** on the quick-write row.
- **Expected results**:
  - Step 2: YOLO executes immediately through `ChannelsService.update` without waiting for Apply; the card renders `Applied` + **Undo**.
  - Step 3: Clicking **Undo** fires `Undoing…` → `Undo finished` toasts, updates the row status to `Undone` (removing the **Undo** button), and restores `ch_1.description` to `"Before YOLO"` across reload.

---

## 3. Storybook UI Stories & Interaction Tests (`*.stories.tsx`)

Stories live beside each component and run headlessly via `@storybook/addon-vitest` in `pnpm verify:e2e`. Interaction tests use `storybook/test` (`expect`, `userEvent`, `within`, `fn`).

> **Note on shared UI**: `AssistantPanel` uses `ToastProvider` / `useActionToast` from `apps/web/src/shared/ui/`. It does not import `StatusBadge.tsx` (which is typed for `JobStatus`).

### 3.1 `apps/web/src/features/assistant-panel/AssistantPanel.stories.tsx`

| Story Name                        | State Covered                                                                                         | `play` Interaction / Assertion                                                                               | Scenario IDs                               |
| --------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------ |
| `Closed`                          | `open: false` (renders `null`)                                                                        | Asserts no `aside[aria-label="Assistant"]` is in the DOM                                                     | `REQ-ai-support-001.S1`                    |
| `EmptyIdle`                       | Open panel with empty thread, no selection, default `Propose` mode                                    | Asserts `Propose` `aria-pressed="true"`, enabled composer and **Send** button                                | `REQ-ai-support-001.S2`                    |
| `LoadError`                       | `getThread` rejects (`role="alert"` error banner)                                                     | Asserts error alert text is visible                                                                          | `REQ-ai-support-001.S4`                    |
| `OpenWithSelectionAndPrefill`     | Opened from an item (`channel` / `"Macro Watch"`) with prefilled composer text                        | Asserts selection kind/title chip and prefilled textarea value                                               | `REQ-ai-support-001.S1`                    |
| `ModeToggleProposeAndYolo`        | Toggling `Propose` ↔ `YOLO` persists `localStorage` and survives storage error fallback               | Clicks `YOLO`, asserts `aria-pressed="true"` and `sendMessage` receives `mode: "yolo"`                       | `REQ-ai-support-001.S2`                    |
| `StreamingLiveReply`              | Active `running` turn streaming live `message.delta` reply, `running` indicator, **Cancel** button    | Emits deltas, asserts live reply text, **Cancel** visible, **Send** and mode buttons disabled                | `REQ-ai-support-002.S1`, `REQ-ai-support-002.S4` |
| `StreamingReconnectWithAfterSeq`  | Mid-stream disconnect reconnecting with `afterSeq: 3`, ignoring `run_other`, zero duplicate deltas    | Drops stream after seq 3, injects `run_other` + seq 4..5, asserts exact deduplicated reply                   | `REQ-ai-support-002.S2`                    |
| `StreamingEmptyAndErrorReconnect` | Empty stream close followed by transient throw, then reconnect delivering `seq: 3`                    | Closes empty stream, throws once, then yields `seq: 3`, asserts `afterSeq: 2` reused and `seq: 3` rendered   | `REQ-ai-support-002.S5`                    |
| `OpenProposalWithUnderstood`      | Completed turn with `"What it understood it was asked"` beside reply + `open` `ProposalCard`          | Asserts exact understood summary on both reply and proposal card, sole primary `Apply (2)`, ghost `Discard`  | `REQ-ai-support-003.S2`, `REQ-ai-support-008.S1` |
| `ActionPendingDisabled`           | `applyProposal` held pending: `Apply`, `Discard`, `Send`, `Propose`, `YOLO`, textarea all disabled    | Clicks `Apply (2)` while held, asserts every panel control disabled and pending toast `Applying…` shown      | `REQ-ai-support-001.S4`                    |
| `ConflictApplyReReadsStale`       | `applyProposal` rejects with `CONFLICT`: error toast `Could not apply proposal: CONFLICT: Changed since proposed` + re-read showing `Stale` card    | Clicks `Apply (1)`, asserts error toast and card refreshed to `Stale` / `"Changed since proposed"`           | `REQ-ai-support-001.S4`, `REQ-ai-support-008.S2` |
| `FailedEnqueueTurnBanner`         | `sendMessage` rejects after server recorded `failed` turn (`"Could not queue the turn: Redis down"`)  | Submits message, asserts error toast, `getThread` re-read, and inline `failed` turn error banner             | `REQ-ai-support-001.S5`                    |

### 3.2 `apps/web/src/features/assistant-panel/ProposalCard.stories.tsx`

| Story Name                    | State Covered                                                                                        | `play` Interaction / Assertion                                                                                  | Scenario IDs            |
| ----------------------------- | ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `OpenWithDiffExpanded`        | `open` proposal with 1 quick-write (`before → after` diff) + 1 workflow (`Starts … on …`), `Apply (2)` | Clicks action toggle to expand diff, asserts `before → after`, sole primary `Apply (2)`, `Discard`, 0 `Undo`    | `REQ-ai-support-008.S1` |
| `AppliedQuickWriteAndWorkflow`| `applied` card: quick-write (`Applied` + `Undo`) and workflow (`Running`, no `Undo`)                 | Asserts `Undo` appears only on quick-write row; clicking `Undo` calls `onUndo(action.id)`                       | `REQ-ai-support-008.S2` |
| `PartiallyAppliedMixed`       | `partially_applied` card: `Applied` (+ `Undo`), `refused` (`"Changed since proposed"`), `Skipped`    | Asserts `Partially applied` badge, refusal reason, `Skipped — Stopped after refused action`, 1 `Undo` button    | `REQ-ai-support-008.S2` |
| `StaleChangedSinceProposed`   | `stale` card: `Stale` badge, action refused `"Changed since proposed"`, no `Apply`/`Discard`/`Undo`  | Asserts `Stale` badge, `"Changed since proposed"`, and absence of `Apply`, `Discard`, and `Undo` buttons        | `REQ-ai-support-008.S2` |
| `DiscardedCard`               | `discarded` card: heading `"Discarded"`, all rows `Discarded`, no footer buttons or `Undo`           | Asserts `"Discarded"` heading and zero `Apply`, `Discard`, or `Undo` buttons                                    | `REQ-ai-support-008.S2` |
| `UndoneQuickWriteRow`         | `applied` card after Undo: quick-write row shows `Undone` with `Undo` button removed                 | Asserts `Undone` status label and zero `Undo` buttons                                                           | `REQ-ai-support-008.S2` |
| `DisabledWhilePending`        | `open` card with `disabled: true` (`Apply (2)` and `Discard` disabled)                               | Asserts both footer buttons disabled while pending                                                              | `REQ-ai-support-001.S4` |

### 3.3 `apps/web/src/features/assistant-panel/ProposedBadge.stories.tsx`

| Story Name              | State Covered                                                                       | `play` Interaction / Assertion                                                                       | Scenario IDs            |
| ----------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ----------------------- |
| `HiddenNoMatch`         | No open proposals matching `itemId` (renders `null`)                                | Asserts badge is not rendered in the DOM                                                             | `REQ-ai-support-001.S3` |
| `SingleOpenProposal`    | One open proposal on `ch_1` with `"Update channel"` label and `"Open in assistant"` | Asserts `"Proposed change"`, `"Update channel"`, and clicking `"Open in assistant"` calls callback   | `REQ-ai-support-001.S3` |
| `MultipleOpenProposals` | Multiple open proposals targeting the same item with multiple action labels         | Asserts all pending labels render and each `"Open in assistant"` button passes its `threadId`        | `REQ-ai-support-001.S3` |

### 3.4 `apps/web/src/features/assistant-panel/AskAssistantButton.stories.tsx`

| Story Name               | State Covered                                                            | `play` Interaction / Assertion                                                                   | Scenario IDs            |
| ------------------------ | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ | ----------------------- |
| `DefaultItemButton`      | Item ask-button with `{ kind: 'channel', id: 'ch_1', title: 'Macro Watch' }` | Clicks **Ask Assistant**, asserts `onAsk` called with item and `undefined` request               | `REQ-ai-support-001.S1` |
| `PrefilledRequestButton` | Item ask-button with prefilled `request: "Tighten channel description"`  | Clicks **Ask Assistant**, asserts `onAsk` called with item and exact prefilled request string    | `REQ-ai-support-001.S1` |

### 3.5 `apps/web/src/shared/ui/ToastProvider.stories.tsx` (shared with Channel, Series & Playbook)

| Story Name     | State Covered                                                               | `play` Interaction / Assertion                                                | Scenario IDs                                 |
| -------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | -------------------------------------------- |
| `PendingToast` | Single pending toast (`Sending…` / `Applying…` / `Undoing…`)                | Asserts `role="status"` and `.toast--pending`                                 | `REQ-ai-support-008.S1`, `REQ-ai-support-008.S2` |
| `SuccessToast` | Pending transitioning to success (`Apply finished` / `Discarded` / `Sent`)  | Triggers action, asserts pending → success and no pending toast remains       | `REQ-ai-support-008.S1`, `REQ-ai-support-008.S2` |
| `ErrorToast`   | Persistent error toast (`Could not apply proposal: …` / `Could not undo change: Changed since`) + dismiss | Asserts `.toast--error` persists, clicks `Dismiss notification`, asserts gone | `REQ-ai-support-001.S4`, `REQ-ai-support-001.S5` |

---

## 4. Visual Regression (`apps/web/visual/` — BackstopJS)

BackstopJS scenarios are generated from the built Storybook `index.json` and executed in Docker (`backstop test --docker`) so fonts and pixels render identically across macOS, Linux, and CI. Reference baselines (`bitmaps_reference`) are committed in git and updated only via `backstop approve`.

### Viewports

- **`desktop`**: `1280 × 800` (covers the docked/overlay `AssistantPanel` alongside main layout, header mode toggle, proposal diff rows, and footer controls)
- **`mobile`**: `375 × 812` (covers full-width drawer layout, wrapped selection chips, stacked diff rows, and badge wrapping)

### Stories Included in BackstopJS

| Component            | Story                          | Viewports       | Scenario IDs                                     |
| -------------------- | ------------------------------ | --------------- | ------------------------------------------------ |
| `AssistantPanel`     | `EmptyIdle`                    | desktop, mobile | `REQ-ai-support-001.S2`                          |
| `AssistantPanel`     | `LoadError`                    | desktop, mobile | `REQ-ai-support-001.S4`                          |
| `AssistantPanel`     | `OpenWithSelectionAndPrefill`  | desktop, mobile | `REQ-ai-support-001.S1`                          |
| `AssistantPanel`     | `StreamingLiveReply`           | desktop, mobile | `REQ-ai-support-002.S1`                          |
| `AssistantPanel`     | `OpenProposalWithUnderstood`   | desktop, mobile | `REQ-ai-support-003.S2`, `REQ-ai-support-008.S1` |
| `AssistantPanel`     | `ActionPendingDisabled`        | desktop         | `REQ-ai-support-001.S4`                          |
| `AssistantPanel`     | `ConflictApplyReReadsStale`    | desktop         | `REQ-ai-support-001.S4`, `REQ-ai-support-008.S2` |
| `AssistantPanel`     | `FailedEnqueueTurnBanner`      | desktop, mobile | `REQ-ai-support-001.S5`                          |
| `ProposalCard`       | `OpenWithDiffExpanded`         | desktop, mobile | `REQ-ai-support-008.S1`                          |
| `ProposalCard`       | `AppliedQuickWriteAndWorkflow` | desktop, mobile | `REQ-ai-support-008.S2`                          |
| `ProposalCard`       | `PartiallyAppliedMixed`        | desktop, mobile | `REQ-ai-support-008.S2`                          |
| `ProposalCard`       | `StaleChangedSinceProposed`    | desktop, mobile | `REQ-ai-support-008.S2`                          |
| `ProposalCard`       | `DiscardedCard`                | desktop         | `REQ-ai-support-008.S2`                          |
| `ProposalCard`       | `UndoneQuickWriteRow`          | desktop         | `REQ-ai-support-008.S2`                          |
| `ProposalCard`       | `DisabledWhilePending`         | desktop         | `REQ-ai-support-001.S4`                          |
| `ProposedBadge`      | `SingleOpenProposal`           | desktop, mobile | `REQ-ai-support-001.S3`                          |
| `ProposedBadge`      | `MultipleOpenProposals`        | desktop         | `REQ-ai-support-001.S3`                          |
| `AskAssistantButton` | `DefaultItemButton`            | desktop         | `REQ-ai-support-001.S1`                          |

_Interaction-only or empty-null stories (`Closed`, `ModeToggleProposeAndYolo`, `StreamingReconnectWithAfterSeq`, `StreamingEmptyAndErrorReconnect`, `HiddenNoMatch`, `PrefilledRequestButton`) are tagged `visual: false` / excluded from BackstopJS because their visual surfaces are already captured by the state stories above and `ToastProvider`._

---

## 5. Consolidation Mapping for Round-Named Test Files

Confirmed: **there are zero round-named (`*.roundN.*`, `*.fixN.*`, `*.rN.*`, `*.new.*`) AI Support test files.** Every existing AI Support test file already follows [docs/testing-guide.md](../../../docs/testing-guide.md) §3 ("One target maps to one test file per layer", named after the target or behaviour):

| Existing AI Support Test File                                            | Layer | Scenarios Contained                                                                                | Status           |
| ------------------------------------------------------------------------ | ----- | -------------------------------------------------------------------------------------------------- | ---------------- |
| `apps/api/src/application/assistant.scenarios.test.ts`                   | `ut`  | `002.S1`, `002.S3–S4`, `003.S1`, `004.S1–S3`, `005.S1–S3`, `006.S1–S4`, `007.S1–S3`, `009.S1–S2`, `009.S4`, `014.S1–S2` (22) | Compliant (keep) |
| `apps/api/src/infrastructure/db/ai-support.pg.test.ts`                   | `it`  | `011.S4`, `012.S1–S6` (7)                                                                          | Compliant (keep) |
| `apps/worker/src/assistant-turn.scenarios.test.ts`                       | `ut`  | `003.S3`, `009.S3`, `010.S1–S3` (5)                                                                | Compliant (keep) |
| `apps/worker/src/ai-support.pg.test.ts`                                  | `it`  | `011.S1–S3`, `011.S5`, `013.S1–S5` (9)                                                             | Compliant (keep) |
| `apps/web/src/features/assistant-panel/AssistantPanel.scenarios.test.tsx` | `ut`  | `001.S1–S5`, `002.S2`, `002.S5`, `003.S2`, `008.S1–S2` (10)                                        | Compliant (keep) |

No file moves or merges are required for AI Support.
