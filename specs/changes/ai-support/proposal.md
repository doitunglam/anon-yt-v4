# Change: AI Support (Stage 5 Core Rebuild)

Standard: v1

- **Issue**: `doitunglam/anon-yt-v4#5`
- **Branch**: `feature/ai-support` (stacked on `feature/video` → `feature/playbook` → `feature/series` → `feature/channel`)
- **v3 Reference**: `/home/lam/anon-yt-v3/specification/` at commit `39047ce` (`playbook-moves`)
- **Scope**: Core functionality only

## Why

Stages 1–4 built the full production domain — Channels, Series, Playbook moves, and Episode video
production — driven by owner actions in the UI. Stage 5 adds the **common assistant**, the single
surface through which the owner talks to AI (`[RULE-assistant-only]`).

In v3, the assistant and pages drifted when they used separate write paths; Stage 5 enforces
`[REQ-ai-parity]` by generating assistant tools 1-to-1 from one shared `ACTION_CATALOGUE` that
calls the **same application services** (`ChannelsService`, `SeriesService`, `PlaybookService`,
`EpisodesService`, `ProductionSettingsService`) as the UI, never repositories directly. Every
owner-wins guarantee proven in Stages 1–4 (intent-only row-locked decisions, compare-and-set worker
writes, base-version checks) therefore holds for assistant actions too.

## What Changes

1. **Assistant panel, WebSocket streaming & "what it understood" (`assistant-panel`)**
   - One shared assistant panel opened from any Channel, Series, Playbook, or Episode item with
     `{ kind, id, title }` selected and an optional prefilled request (`[RULE-assistant-only]`).
   - Chat replies stream over oRPC WebSocket (`assistant.stream`) as ordered `AgentEvent`s carrying
     `{ runId, seq, traceId }`, with keep-alive pings, `afterSeq` resume on reconnect, turn
     cancellation, and next-step steering.
   - Every turn stores and displays `understoodRequest` ("What it understood it was asked") beside
     the reply, proposal card, and produced output (`[REQ-see-what-was-asked]`). Raw prompts and
     tool payloads remain in Postgres and never enter OTel spans or logs.
2. **Action parity (`action-parity`)**
   - One `ACTION_CATALOGUE` covering every owner action across Channel, Series, Playbook, and Video
     (create, update, delete, output plan, review map, custom fields, plan/approve/rework/retry,
     move build/approve/reject/revise, episode produce/approve/rework/retry/cancel/settings).
   - Assistant tools are generated 1-to-1 from `ACTION_CATALOGUE` with isolated per-turn request
     context and call application services exclusively (`[REQ-ai-parity]`).
3. **Assistant modes: Propose & YOLO (`assistant-modes`)**
   - Mode toggle (`Propose` | `YOLO`, default `Propose`, remembered per browser) sent with every turn
     (`[REQ-assistant-modes]`, `designs/assistant-modes.md`).
   - **Propose**: the assistant performs the full request without mid-turn prompts; every action is
     validated against virtual overlaid state and held in one `open` proposal with `before → after`
     diffs and base snapshots. Nothing takes effect before the owner's single **Apply**; an owner
     action taken meanwhile in the UI always wins (the proposal becomes `stale` / refuses with
     `"Changed since proposed"`). **Discard** drops all held actions.
   - **YOLO**: each action runs immediately through its application service and produces an
     `applied` card; quick-writes keep `beforeSnapshot` for **Undo** (refused `"Changed since"` if
     the owner edited meanwhile; workflow actions cannot be undone).
   - Open proposals show a `Proposed change` badge on affected items and are counted in channel
     activity.
4. **Minimal hot path & call economy (`hot-path-and-economy`)**
   - Shared `work_contexts` per item chain (`{ itemKind, itemId }`) lets agents start from what
     earlier agents made and why when DB revisions match, falling back transparently to the cold
     path on any owner edit or rework (`[REQ-hot-path]`, `designs/hot-path.md`). Resumable stage
     sessions support on-demand `askAgent` without holding idle leases.
   - Model provider sits behind `AssistantModelPort` with a deterministic `FakeAssistantModel` in
     dev and tests (zero paid LLM calls). `CallBuilder` enforces role-scoped contracts, stable
     system prefixes for caching, explicit failure on undeclared contract versions, `maxSteps`
     caps, and PII-free `call_manifest` records (`[REQ-call-economy]`, `designs/token-economy.md`).
5. **Concurrency & required ports (`ai-support-concurrency`)**
   - Compare-and-set worker writes (`AssistantTurnStore`), row-locked owner actions
     (`AssistantRepository`), atomic turn+run transitions, redelivery idempotency, stalled-job
     recovery (`failAbandonedTurn`), and identical semantics across Drizzle and in-memory doubles.

## Out of Scope

Per issue #5: MCP servers for CLI providers, evals harness, cost reports, provider fallback, and
paid LLM provider integrations.
