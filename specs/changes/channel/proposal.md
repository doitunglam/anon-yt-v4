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
   - Lets the owner define, edit, soft-remove, and restore custom field definitions per level (`channel`, `series`, `episode`), with stable slug keys, kind (`text` | `lines`), `filledBy` (`owner` | `ai`; channel restricted to `owner`), `instruction`, and `givenTo` output-type scoping.
   - Lets the owner fill, update, and clear custom field values for `channel`, `series`, and `episode` entities without altering or losing existing values when definitions change or are soft-removed.
   - Exposes pure domain helpers to project the lean channel brief and scoped custom field values for downstream prompt construction (without leaking raw definitions or unrequested values).

4. **Channels UI & Action Feedback (`channel-ui`)**
   - Adds `/channels` overview page listing all channels with per-channel summary (niche, lean description, output count, plan readiness, review mode summary, custom fields count, and minimal production activity summary) plus a "New channel" flow.
   - Adds `/channels/$channelId` detail page with layered cards for Activity/Now summary, Output Plan & Review Map, Custom Fields (Channel / Series / Episode tabs), and Description & Channel Field Values.
   - Adds a shared toast notification system so every async mutation immediately answers with a pending toast and settles to success or failure.

## Out of Scope

Explicitly excluded from Stage 1 (deferred to later stages):

- YouTube channel linking, OAuth, analytics, and publishing.
- Settings-scope hierarchy (`/settings` screen, Account/System tabs) and per-agent model settings.
- AI assistant actions ("Draft outputs", "Draft fields", "Fill fields" AI execution, Propose/YOLO modes) — AI fill comes with the AI Support stage.
- Series and Episode CRUD, production pipelines, LangGraph step execution, and live SSE change-mark streaming (Stage 2+ will attach to the Channel output plan and `custom_field_values` table).
- Multi-tenant `org_id` / Better Auth / Postgres RLS (not yet introduced in the walking skeleton).
- Paid LLM calls (deterministic/fake LLM only; Stage 1 requires no LLM calls).
