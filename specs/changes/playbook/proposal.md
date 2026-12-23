# Change: Playbook (Stage 3 Core Rebuild)

- **Standard**: v1
- **Issue**: `doitunglam/anon-yt-v4#3`
- **Branch**: `feature/playbook` (stacked on `feature/series`)
- **v3 Reference**: `/home/lam/anon-yt-v3/specification/` at commit `39047ce` (`playbook-moves`)
- **Scope**: Core functionality only

## Why

In `anon-yt`, visual presentation is driven by one shared **Playbook** of reusable director's moves (`[REQ-playbook]`, `[DEF-playbook]`) rather than per-channel animation catalogues. A move captures a reusable visual technique once, locks its treatment in versioned snapshots (`proposed` / `approved` / `rejected`), and exposes only typed **slots**, **variants**, and token-timed **beats** so cuts compose presentation as pure data (`[DEF-move-use]`).

Stage 3 rebuilds the core **Playbook** capability onto the v4 stack (`packages/contract` oRPC + Zod, `apps/api` NestJS + Drizzle, `packages/domain-agent` LangGraph.js with deterministic fake model + Postgres checkpointer, `apps/worker` BullMQ consumer, `apps/web` React + TanStack Router/Query + `@remotion/player`). It reuses the patterns established in Stages 1–2 (proposed/approved lifecycle, LangGraph drafter/measure/checklist-reviewer loop with fake model, resumable SSE live steps with exact-task Retry, and `useActionToast`) while incorporating the reliability lessons from Stage 2 review (deterministic BullMQ `jobId`s, status transitions at enqueue time, and SSE streams that survive retries).

## What Changes

1. **Playbook Library & Move Uses (`playbook-library`)**
   - Adds global, channel-independent relational tables `playbook_moves`, `playbook_move_versions`, and `playbook_move_uses` (`[DES-playbook-shared]`).
   - Models `Move`, `MoveVersion` (`proposed` | `approved` | `rejected` with `buildStatus`), `MoveSlot` (typed `material` kind, `maxChars`, `required`), `MoveBeat` (`anchor`, `timing` token `fast` | `moderate` | `slow`, `holdSec`), `MoveSample`, and `MoveUse` (a cut's pinned use of a move version with variant, slot fills, and beat anchors, validated as data).
   - Enforces approved-version immutability (`[DES-move-approval]`): an `approved` version is never edited or rejected; revising a move creates a new `proposed` version `v(n+1)` copying only the spec.

2. **Scene Need Resolution & Move-Build Loop (`scene-need-and-move-build`)**
   - Implements `playbook.resolveSceneNeed` (`[DEF-scene-need]`, `[DES-pull-or-create]`): matches a scene need (`intent`, `feel`, `evidence`, `materialKinds`, optional `anchors`) against active playbook cards (`approved` preferred over `proposed`, `rejected` excluded); if a move fits, pulls it without enqueueing work; if none serves the need, creates a general `proposed` move (`v1`) and enqueues a `playbook-move:start` agent job.
   - Implements a versioned LangGraph `playbook-move` workflow (`packages/domain-agent`) backed by a deterministic/fake chat model (`MoveBuilderModelPort`, never a paid LLM): `draft` → `measure` → `review` (against `MOVE_DEFAULT_CHECKLIST`) → `revise` loop until all items pass or `maxRounds` is reached.
   - Enforces `[RULE-checklist-gate]` and `[DES-move-approval]`: exhausting `maxRounds` with unticked items stops `failed` and blocks approval; passing the checklist always pauses at `approval_gate` (`interrupt()`, `awaiting_approval`) for owner Approve/Reject (never auto-approved).

3. **Playbook Job Execution & Live Progress (`playbook-job-execution`)**
   - Runs `playbook-move:start`, `playbook-move:resume`, and `playbook-move:retry` on BullMQ (`AGENT_JOBS_QUEUE`) with deterministic `jobId`s and status transitions at enqueue time to prevent duplicate jobs.
   - Compiles `playbook-move` with LangGraph's durable `PostgresSaver` (`langgraph` schema) so paused approvals and targeted retries survive worker restarts.
   - Streams live job progress over resumable SSE (`playbook.moveEvents`, backed by `run_events` + Redis pub/sub) that survives retries on the same `runId`, emits canonical task names (`[RULE-steps-shown]`), supports targeted exact-task **Retry** for transient node errors (guarding checklist-exhausted failures), and keeps raw prompts/notes/move text out of OTel spans.

4. **Playbook UI & Remotion Preview (`playbook-ui-and-preview`)**
   - Adds a top-level **Playbook** link in `apps/web/src/routes/__root.tsx` (account-wide, independent of any channel) and `/playbook` browse page displaying move cards, version/status badges, and a "Test Scene Need (Pull or Create)" panel.
   - Adds `/playbook/$moveId` detail page displaying version history, slots/variants/beats spec, scoped **Move Checklist** card, live SSE progress & exact-task failure/Retry banner, Approve/Reject/Revise controls, and **Move Uses** list/form.
   - Embeds a Remotion `@remotion/player` preview (`[REQ-video-frameworks]`) rendering a fixed, data-driven `MovePreviewComposition` directly from the selected `MoveVersion` data (or a selected `MoveUse`'s variant and fills), with variant switching and token-timed beats at 30 fps — never executing agent-written TSX in the browser.

## Out of Scope

Explicitly excluded from Stage 3 (per `doitunglam/anon-yt-v4#3`):

- Premium-motion craft tuning (`[REQ-premium-motion]`, `designs/animation-craft.md` visual craft audits, contact sheets, and headless Chrome/bubblewrap render workers).
- Sound library, sound effects, and music mixing (`[DES-move-sound]`, `[DES-sound-library]`, Sounds tab).
- Real-image sourcing (clippings, EDGAR filing exhibits, stock photos, maps, characters).
- Manim mathematical animation engine (`[DES-manim-math]`).
- Episode production pipeline, chapter breakdown, word-clock alignment, and cut rendering (Stage 4).
- Assistant-driven requests and Propose / YOLO modes (Stage 5).
- Paid LLM providers (deterministic/fake chat model only in local dev and tests).
