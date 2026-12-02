Standard: v1

# Change: Channel (Stage 1 Core Rebuild)

- **Issue**: `doitunglam/anon-yt-v4#1`
- **Branch**: `feature/channel` (off `develop`)
- **v3 Reference**: `/home/lam/anon-yt-v3/specification/` at commit `39047ce` (`playbook-moves`)
- **Scope**: Core functionality only

## Why

In `anon-yt`, every piece of production work — series, episodes, scripts, media, and reviews — hangs off a **Channel**. The repository currently contains only the walking skeleton (`jobs` demo proving oRPC, NestJS ESM, Drizzle, BullMQ, LangGraph pause/resume, SSE, and the React/TanStack shell).

Stage 1 rebuilds the **Channel** capability from the v3 specification onto the v4 stack (`packages/contract` oRPC + Zod, `apps/api` NestJS + Drizzle, `apps/web` React + TanStack Router/Query). It establishes the channel data model, niche-driven output plans, step review controls, extensible custom fields, the Channels overview/detail UI, and immediate toast feedback for every asynchronous action.

## What Changes

1. **Channel Management (`channel-management`)**
   - Full CRUD for channels: `name`, `niche`, lean `description` (at most 3 sentences), and `language`.
   - New channels ask for a `niche` and seed their initial output plan from that niche's preset (`finance` preset included; `custom` starts with an empty output plan).
   - Deleting a channel cascades its output plan and custom field values.

2. **Output Plan & Review Map (`output-plan`)**
   - Models the five fixed episode steps (`topic`, `investigation`, `script`, `material`, `assembly`) and the built-in output kinds (`series-plan`, `fact-sheet`, `clippings`, `script`, `voice-over`, `shot-list`, `moves`, `cut-renders`, `video`, `package`, `thumbnail`, `shorts`, `document`, `fields`).
   - Provides the `finance` niche preset with default briefs, checklists, and approvers (using `moves` per v3 commit `39047ce`).
   - Lets the owner add, edit, reorder, and remove output types per step, choose each output type's `approver` (`agent` | `owner`), and set `salvage` mode (`ai` | `manual`).
   - Validates the output plan (non-empty, has `series-plan`, dependency ordering across/within steps, cardinality limits, and `fields` output requirements for AI-filled custom fields) and exposes readiness / refusal reasons.
   - Provides a per-step **Review Map** derived from output-type approvers with step-level bulk toggling (`owner` vs `auto`) and a "full vibe" indicator when every step runs autonomously.

3. **Custom Fields (`custom-fields`)**
   - Lets the owner define, edit, soft-remove, and restore custom field definitions per level (`channel`, `series`, `episode`), with stable slug keys, kind (`text` | `lines`), `filledBy` (`owner` | `ai`; channel restricted to `owner`), `instruction`, and `givenTo` output-type scoping, plus per-niche custom-field presets seeded on `create` and restorable via `Add preset fields` (`REQ-channel-031`).
   - Lets the owner fill, update, and clear custom field values for `channel`, `series`, and `episode` entities without altering or losing existing values when definitions change or are soft-removed.
   - Exposes pure domain helpers to project the lean channel brief and scoped custom field values for downstream prompt construction (without leaking raw definitions or unrequested values).

4. **Channel Concurrency (`channel-concurrency`)** — added under `docs/spec-standard.md`
   - Concurrent owner writes (two tabs, or a second save before the first is answered) change only their own part of the channel and never lose each other's work (`REQ-channel-016`).
   - A write that races a delete reports `NOT_FOUND`, writes nothing, and never surfaces a raw database error (`REQ-channel-017`).
   - A create sent twice for one submission (retry, replay, two tabs) makes one channel: `channels.create` takes an optional `requestId` idempotency key (`REQ-channel-021`).

5. **Channels UI & Action Feedback (`channel-ui`)**
   - Adds `/channels` overview page listing all channels with per-channel summary (niche, lean description, output count, derived global `EntityStatusBadge`, review mode summary, and custom fields count) plus a "New channel" flow.
   - Adds `/channels/$channelId` detail page following the entity page template (`EntityHeader` with status badge + `Edit channel` Modal, conditional Activity zone omitted when idle, Output Plan & Review Map as a vertical `Timeline` with `@hello-pangea/dnd` + `Move up`/`Move down` Menu reordering, Custom Fields with `Add preset fields`, and read-only Description & Channel Field Values).
   - Adds a shared toast notification system so every async mutation immediately answers with a pending toast and settles to success or failure; error toasts stay until dismissed.
   - Shows every pending write and blocks a second one on top of it (`REQ-channel-018`), and keeps the owner's unsaved drafts true to the server: clean inputs follow refetches, dirty ones are kept and flagged when changed elsewhere, saves send only what changed, and partial failures show what was saved (`REQ-channel-019`).

6. **Spec amendments under `docs/spec-standard.md` (Standard: v1)**
   - Every requirement now states numbered MUST / MUST NOT items and scenario ids `REQ-channel-NNN.S<k>`; `design.md` adds the state × action tables, concurrency rules, the cross-cutting v3 mapping and precise definitions (sentence, character, dirty, part, …).
   - Closes the PR #7 gaps: the sentence definition (decimals, abbreviations, quotes, ellipses), duplicate output ids and field keys, output types removed while fields are given to them (`REQ-channel-020`), editor state vs refetch, partial saves, the Postgres-level cascade, and lost updates on concurrent edits.

## Out of Scope

Explicitly excluded from Stage 1 (deferred to later stages):

- YouTube channel linking, OAuth, analytics, and publishing.
- Settings-scope hierarchy (`/settings` screen, Account/System tabs) and per-agent model settings.
- AI assistant actions ("Draft outputs", "Draft fields", "Fill fields" AI execution, Propose/YOLO modes) — AI fill comes with the AI Support stage.
- Series and Episode CRUD, production pipelines, LangGraph step execution, and live SSE change-mark streaming (Stage 2+ will attach to the Channel output plan and `custom_field_values` table).
- Multi-tenant `org_id` / Better Auth / Postgres RLS (not yet introduced in the walking skeleton).
- Paid LLM calls (deterministic/fake LLM only; Stage 1 requires no LLM calls).
