# Capability: Assistant Panel, WebSocket Streaming & Understood Request

Terms in _italics_ are defined in `design.md → Definitions`.

## Requirements

### REQ-ai-support-001: One assistant panel opened from any item with selection and server-truthful state

- **v3 sources**: `[RULE-assistant-only]`, `[DES-modes]`, `[DES-proposed-on-items]`, `[REQ-easy-ui]`, `[REQ-action-feedback]`
- **Description**: One shared assistant panel is mounted in the root layout and can be opened from any Channel, Series, Playbook move, or Episode item with `{ kind, id, title }` pre-selected and an optional prefilled request. The mode toggle (`Propose` | `YOLO`, default `Propose`) is remembered per browser in `localStorage` inside a `try/catch` and sent with every turn. Open proposals display a `Proposed change` badge on affected items with a hover/detail list and an `Open in assistant` action, and channel activity counts open proposals. Controls disable while pending, and any mutation error re-reads server state.
- **MUST**:
  - M1. Opening the assistant panel from any Channel, Series, Playbook move, or Episode item selects `{ kind, id, title }` and pre-populates the request input when opened on that item's page. The one `Ask assistant` button sits in the app header beside `Toggle colour scheme` on every page (`RULE-assistant-layer`, owner 2026-12-22); on a page without an item the panel opens with no selection.
  - M6. The panel is a layer over the page docked to the right edge under the header (the whole width below `sm`): opening, closing or resizing it never changes the page's own layout. It is not modal; opening moves focus into it, and `Escape` inside it or its close button closes it and returns focus to the opener. While it is open it follows the owner to the next item page.
  - M2. The panel header renders a `Propose` / `YOLO` mode toggle defaulting to `propose`, persisted in `localStorage` (`assistant-mode`, guarded with `try/catch`), and sent with every `sendMessage` call.
  - M3. While an `open` proposal targets an item, `ProposedBadge` renders `"Proposed change"` listing the pending action labels for that item and an `"Open in assistant"` button; channel activity counts open proposals.
  - M4. Controls (`Apply`, `Discard`, `Send`, `Cancel`, and `Propose`/`YOLO` mode toggle) disable while any mutation is pending; on any `CONFLICT` or server error on `applyProposal`, `discardProposal`, `undoAction`, `cancelTurn`, or `sendMessage`, the panel re-reads `getThread` / `listProposals` so it always renders server state.
  - M5. When `sendMessage` fails after the server committed a `failed` turn (e.g., enqueue failure), or `discardProposal`/`undoAction` fails with `CONFLICT`, the panel re-reads server state and displays the server's `failed` turn or updated proposal status (and reports if the re-read itself fails).
- **MUST NOT**:
  - N1. No item page creates a separate ad-hoc AI chat modal or direct LLM call outside the shared assistant panel.
  - N2. A `localStorage` failure or server `CONFLICT`/error never crashes the panel or leaves it displaying stale optimistic state, and no control remains clickable while another panel mutation is pending.

#### Scenario REQ-ai-support-001.S1: Opening panel from an item pre-selects that item and fills the request

Proves: M1, N1
Layers: ut, web-e2e, ui, visual

- **Given** the owner is on a Channel, Series, Playbook move, or Episode page with the assistant panel closed
- **When** the owner clicks the header's `Ask assistant` button on that item's page
- **Then** the single shared assistant panel opens with `{ kind, id, title }` selected and the request text prefilled in the composer
- **And** no second chat surface or direct LLM call is mounted

#### Scenario REQ-ai-support-001.S2: Mode toggle defaults to Propose, persists in localStorage, and survives storage errors

Proves: M2, N2
Layers: ut, web-e2e, ui, visual

- **Given** a fresh browser session (and a second session whose `localStorage.getItem`/`setItem` throws)
- **When** the panel mounts and the owner toggles between `Propose` and `YOLO`
- **Then** the default mode is `propose`, toggling updates `assistant-mode` and sends the selected mode on `sendMessage`
- **And** when `localStorage` throws, the panel falls back to `propose` without crashing

#### Scenario REQ-ai-support-001.S3: Open proposal renders Proposed change badge on target item and counts in channel activity

Proves: M3
Layers: ut, api-e2e, web-e2e, ui, visual

- **Given** an `open` proposal containing held actions targeting `ch_1` (e.g., `"Update channel"`)
- **When** `ProposedBadge` renders for `ch_1` and channel activity is queried
- **Then** `ProposedBadge` shows `"Proposed change"`, lists `"Update channel"`, and clicking `"Open in assistant"` opens the shared panel on that thread
- **And** channel activity reports `openProposals: 1`

#### Scenario REQ-ai-support-001.S4: Pending mutations disable controls and server errors re-read server state

Proves: M4, N2
Layers: ut, web-e2e, ui, visual

- **Given** an open assistant panel with an `open` proposal whose Apply request is delayed and then fails with `CONFLICT`
- **When** the owner clicks `Apply`
- **Then** all panel controls (`Apply`, `Discard`, `Send`, `Propose`, `YOLO`) are disabled while the request is in flight
- **And** when `CONFLICT` returns, the panel re-reads server state (`getThread` / `listProposals`) and renders the server's `stale` status instead of an optimistic `Applied` state

#### Scenario REQ-ai-support-001.S5: Failed sendMessage enqueue or Discard/Undo error re-reads server state

Proves: M4, M5, N2
Layers: ut, ui, visual

- **Given** an open assistant panel where `sendMessage` rejects with `"Could not queue the turn: Redis down"` after the server recorded a `failed` turn on the thread
- **When** the owner submits a message
- **Then** the panel re-reads `getThread` and renders the server's `failed` turn and error message once in the transcript banner (dismissing the pending toast when shown in place, or showing an error toast if no persisted failed-turn error is rendered) instead of leaving the pre-send idle state

---

#### Scenario REQ-ai-support-001.S6: The assistant is a layer opened from the header on every page

Proves: M6
Layers: ut, web-e2e

- **Given** the owner is on Channels, a channel, Series, Jobs or Playbook at 320, 768 or 1440 px
- **When** the owner clicks `Ask assistant` in the header, then presses `Escape`
- **Then** the panel opens over the page with focus in the composer and every element of the page keeps its position and size
- **And** `Escape` closes it and focus returns to the header button

### REQ-ai-support-002: Chat threads and streamed replies over WebSocket with resume, cancel, and steering

- **v3 sources**: `[RULE-assistant-only]`, `[REQ-action-feedback]`, `[REQ-easy-ui]`, `docs/architecture-design.md` (WebSocket / Job event protocol)
- **Description**: Sending a message on a thread persists the owner message, creates a `queued` turn and `runs` row with seq-1 `queued` event before returning `{ turnId, runId, proposalId }`, and enqueues `assistant:turn`. Replies stream over a single oRPC WebSocket stack (`assistant.stream`) carrying `{ runId, seq, traceId }`. Clients reconnect from the last applied `seq` (`afterSeq`) without duplicates or gaps and ignore events for other runs. Owners can cancel an in-flight turn (`cancelTurn`) or steer it (`steerTurn`) onto the per-run Redis steering queue for the next graph step. Sending a second message while a turn is active on the same thread returns `CONFLICT`.
- **MUST**:
  - M1. `sendMessage` persists the owner message, creates a `queued` turn + `runs` row + seq-1 `queued` event before returning `{ turnId, runId, proposalId }`, and enqueues `assistant:turn`.
  - M2. `assistant.stream` streams ordered `AgentEvent`s over oRPC WebSocket (`running`, `step`, `tool.call`, `tool.result`, `message.delta`, terminal event) with `afterSeq` replay on reconnect.
  - M3. `cancelTurn` atomically cancels a `queued` or `running` turn and its run (`cancelled` + terminal event) and publishes the Redis cancel control; `steerTurn` pushes onto the per-run steering queue (`runSteeringKey(runId)`) for reading at the next graph step (never mid-tool-call).
  - M4. Reloading a thread via `getThread` restores persisted messages, turns, and proposals; a second `sendMessage` while the thread has a `queued` or `running` turn fails with `CONFLICT`.
  - M5. The panel keeps reconnecting with `afterSeq` even after a stream opens and closes with zero events or after a reconnect attempt throws a transient network error, until a terminal event is received or the panel unmounts.
- **MUST NOT**:
  - N1. No second WebSocket stack (Socket.IO or Nest `@WebSocketGateway`) is introduced alongside oRPC WS.
  - N2. Reconnecting with `afterSeq` never duplicates already-seen `seq` deltas, drops missed deltas, renders events belonging to a different `runId`, or stops reconnecting after an empty stream or single failed reconnect.
  - N3. `sendMessage` never starts a second concurrent active turn on the same thread, and `cancelTurn`/`steerTurn` on a terminal turn returns `CONFLICT`.

#### Scenario REQ-ai-support-002.S1: Sending a message creates a durable turn, streams deltas over WS, and persists history

Proves: M1, M2, M4, N1
Layers: ut, api-e2e, web-e2e, ui, visual

- **Given** an idle thread `thr_1`
- **When** the owner calls `sendMessage({ threadId: 'thr_1', message: 'Update channel description', mode: 'propose' })` and the worker runs the turn
- **Then** `sendMessage` returns `{ turnId, runId, proposalId }` with `turn.status === 'queued'` before the worker finishes
- **And** `assistant.stream` emits ordered `running`, `tool.call`, `tool.result`, `message.delta`, and `completed` events over oRPC WS, and `getThread('thr_1')` returns both owner and assistant messages

#### Scenario REQ-ai-support-002.S2: WebSocket disconnect reconnects with afterSeq without duplicates and ignores other runs

Proves: M2, N2
Layers: ut, api-e2e, web-e2e, ui

- **Given** the assistant panel is streaming `run_1` and has received `seq: 1..3`
- **When** the WebSocket disconnects, `seq: 4..5` emit on the server while disconnected, an unrelated event for `run_other` arrives, and the client reconnects with `afterSeq: 3`
- **Then** the client receives and renders `seq: 4..5` exactly once with no duplicate of `seq: 1..3`, and ignores `run_other`

#### Scenario REQ-ai-support-002.S3: Cancel closes an active turn atomically and steer queues for the next graph step

Proves: M3, N3
Layers: ut, api-e2e, web-e2e

- **Given** a `running` turn `turn_1` on `thr_1` (and a separate `completed` turn `turn_done`)
- **When** the owner calls `steerTurn({ turnId: 'turn_1', message: 'Keep it concise' })` and then `cancelTurn({ turnId: 'turn_1' })`
- **Then** `steerTurn` enqueues onto `runSteeringKey(run_1)` without interrupting an in-flight tool call, `cancelTurn` marks `turn_1` and `run_1` `cancelled` with a terminal event and allows a new turn on `thr_1`
- **And** calling `cancelTurn` or `steerTurn` on `turn_done` or already-cancelled `turn_1` returns `CONFLICT`

#### Scenario REQ-ai-support-002.S4: Sending a second message while a thread has an active turn returns CONFLICT

Proves: M4, N3
Layers: ut, api-e2e, ui

- **Given** thread `thr_1` has an active turn in `queued` or `running` status
- **When** the owner calls `sendMessage` on `thr_1` again
- **Then** the API returns `CONFLICT`, no second turn or run is created, and the panel keeps the send button disabled while streaming

#### Scenario REQ-ai-support-002.S5: Stream closing with zero events or failing a reconnect still reconnects with afterSeq

Proves: M5, N2
Layers: ut, ui

- **Given** the assistant panel is streaming `run_1` and has received `seq: 2`
- **When** the stream closes, the next reconnect opens and closes with zero events, and the following reconnect throws once before a subsequent reconnect succeeds and emits `seq: 3`
- **Then** the panel keeps reconnecting with `afterSeq: 2` through both the empty stream and the transient error, and renders `seq: 3` without reload

---

### REQ-ai-support-003: Store and show "what it understood it was asked" beside every assistant output

- **v3 sources**: `[REQ-see-what-was-asked]`, `[REQ-easy-ui]`, `AGENTS.md` (PII rule)
- **Description**: Every assistant turn records a non-empty structured `understoodRequest` (`{ summary, intent, mode, targetItem? }`) on `assistant_turns`, copies it onto the turn's proposal, and attaches it to produced outputs. The UI renders `"What it understood it was asked"` directly beside the assistant's reply and proposal card. Raw prompts, `understoodRequest` text, and tool outputs remain in Postgres and never appear in OTel spans or logs.
- **MUST**:
  - M1. Every completed assistant turn stores a non-empty `understoodRequest` on `assistant_turns`, on the assistant `assistant_messages` row, and on any `assistant_proposals` row created by that turn.
  - M2. The UI displays `"What it understood it was asked"` and `understoodRequest.summary` directly beside the assistant reply and proposal card.
  - M3. OTel spans emitted for assistant turns carry only IDs (`runId`, `turnId`, `threadId`), sizes, token counts, and hashes — never raw prompts, `understoodRequest.summary`, or tool payloads.
- **MUST NOT**:
  - N1. A turn or proposal never completes with a missing or empty `understoodRequest`.
  - N2. Raw user prompt text, `understoodRequest` text, or tool output payloads never appear in any OTel span attribute or log payload.

#### Scenario REQ-ai-support-003.S1: Assistant turn persists understoodRequest on turn, message, and proposal

Proves: M1, N1
Layers: ut, api-e2e

- **Given** an assistant turn on `thr_1` with selection `{ kind: 'channel', id: 'ch_1', title: 'Macro Watch' }`
- **When** the worker completes the turn
- **Then** `assistant_turns.understoodRequest`, the assistant `assistant_messages.understoodRequest`, and `assistant_proposals.understoodRequest` all contain the same non-empty `{ summary, intent, mode, targetItem }`

#### Scenario REQ-ai-support-003.S2: UI displays "What it understood it was asked" beside reply and proposal card

Proves: M2
Layers: ut, web-e2e, ui, visual

- **Given** a thread with a completed assistant turn and proposal whose `understoodRequest.summary` is `"Update Macro Watch description to focus on central bank liquidity"`
- **When** `AssistantPanel` renders the thread
- **Then** `"What it understood it was asked"` and the exact summary appear directly beside the assistant reply and proposal card

#### Scenario REQ-ai-support-003.S3: OTel spans contain only IDs, sizes, token counts, and hashes — never PII or raw prompts

Proves: M3, N2
Layers: ut

- **Given** an assistant turn whose user message contains a sentinel secret string `"SENSITIVE_PROMPT_TOKEN_99"` and tool payload `"SENSITIVE_TOOL_OUTPUT_42"`
- **When** the worker runs the turn with an in-memory OTel span exporter
- **Then** the emitted spans include `aio.run_id`, `aio.turn_id`, `aio.thread_id`, `aio.prompt_chars`, `aio.prompt_hash`, and token counts
- **And** no span attribute or event contains `"SENSITIVE_PROMPT_TOKEN_99"`, `"SENSITIVE_TOOL_OUTPUT_42"`, or the raw `understoodRequest.summary`
