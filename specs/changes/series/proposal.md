Standard: v1

# Change: Series (Stage 2 Core Rebuild)

- **Issue**: `doitunglam/anon-yt-v4#2`
- **Branch**: `feature/series` (stacked on `feature/channel`)
- **v3 Reference**: `/home/lam/anon-yt-v3/specification/` at commit `39047ce` (`playbook-moves`)
- **Scope**: Core functionality only

## Why

Stage 1 (`feature/channel`) established the Channel data model, output plans, review map, custom fields, and toast-driven UI. In `anon-yt`, production work begins at Step 1 (**Topic discovery**) on a **Series** — a run of episodes on a channel whose premise, viewer promise, and ordered episode slate are drafted by AI, checked against a checklist, and approved by the owner (or agent, per the channel's output plan) before episodes are materialized.

Stage 2 rebuilds the **Series** capability onto the v4 stack (`packages/contract` oRPC + Zod, `apps/api` NestJS + Drizzle, `packages/domain-agent` LangGraph.js with deterministic fake model + Postgres checkpointer, `apps/worker` BullMQ consumer, `apps/web` React + TanStack Router/Query). It is the first product stage that executes AI workflow jobs using the skeleton's BullMQ + LangGraph + resumable SSE event pipeline.

## What Changes

1. **Series Management (`series-management`)**
   - Full CRUD for series under a channel (`title`, `topic` / seed prompt, `episodeCount`), cascading on channel delete and cascading planned episodes and series/episode custom field values on series delete.
   - Integration with Stage 1 custom fields (`custom_field_values` at `entity_level: 'series'`): series detail exposes active `series`-level definitions and saved values, and planning jobs project only `givenTo`-scoped custom fields plus the lean channel brief (`formatChannelBrief`, `projectGivenCustomFields`).
   - Enforces the Stage 1 production readiness gate: starting a series plan job is refused when the channel's output plan is invalid (`planValidation.valid === false`), returning the exact `planValidation.refusal`.
   - Populates real `ChannelActivitySummary` (`producing`, `waitingCount`, `activeItemsCount`) on `channels.list` and `channels.get` from active series planning runs and pending owner approvals.

2. **Series Planning Loop (`series-planning-loop`)**
   - Models `SeriesPlan` (`premise`, `promise`, ordered `episodes` slate with `order`, `title`, `question`, `pitch`, `demand`, `surprise`, `cost`) and plan lifecycle (`none` | `drafting` | `proposed` | `approved` | `failed`) plus `reviewRun` (per-round checklist results).
   - Implements a versioned LangGraph `series-plan` workflow (`packages/domain-agent`) backed by a deterministic/fake chat model (`SeriesPlannerModelPort`, never a paid LLM): `draft` → `measure` → `review` (against the channel's `series-plan` checklist, with built-in default fallback) → `revise` loop until every checklist item is ticked or `maxRounds` is reached.
   - Enforces `[RULE-checklist-gate]`: a plan that exhausts `maxRounds` with any unticked checklist item ends `failed` (unapproved), never opens owner approval, and creates no episodes.
   - Respects `[REQ-output-approver]`: when all checklist items pass and `series-plan.approver === 'owner'`, the graph pauses at `interrupt()` (`awaiting_approval`) with `planStatus: 'proposed'`; when `approver === 'agent'`, it auto-approves and immediately materializes planned episodes.
   - Supports **Approve** (resumes paused run and creates ordered `episodes` rows with `status: 'planned'`, no production yet) and **Rework** with owner notes (re-runs planning from the current draft while preserving any non-`planned` episodes).

3. **Series Job Execution & Live Progress (`series-job-execution`)**
   - Runs `series-plan` jobs on BullMQ (`AGENT_JOBS_QUEUE`) with LangGraph's durable `PostgresSaver` checkpointer (`langgraph` schema), surviving worker restarts while paused at `awaiting_approval`.
   - Streams live job progress over resumable SSE (`series.planEvents`, backed by `run_events` + Redis pub/sub, resumable by `afterSeq`), keeping raw prompts and plan content out of OTel spans.
   - Enforces `[RULE-steps-shown]`: every graph node carries a canonical task name (`series.plan.draft`, `series.plan.measure`, `series.plan.review`, `series.plan.revise`, `series.plan.materialize`); a failure records the exact `failedTask`, and **Retry** (`series.retryPlanTask`) resumes from the last LangGraph checkpoint to re-run only that failed task rather than restarting from scratch.

4. **Series Concurrency (`series-concurrency`)** — added in the root-fix round (spec → test → code)
   - **The owner always wins.** Every job-side write (draft, proposed, materialize, failed, every run event) is a compare-and-set on the series' active run and plan status, or on the run not being terminal. A write that updates 0 rows means the run was superseded: the job stops without writing anything and leaves the run as the owner's action left it (`REQ-series-016`). Ending or pausing a run commits with its event in one transaction, so a series and its run never disagree (`REQ-series-020`); redelivered jobs are no-ops and stalled jobs are failed so Retry works (`REQ-series-021`).
   - Every owner plan action (`startPlan`, `approvePlan`, `reworkPlan`, `retryPlanTask`, `update`, `delete`) passes only its intent to the repository, which reads, decides and writes under the series row lock in one transaction. Double submits never make a second run or job (`REQ-series-017`).
   - Delete and rework close the active run (running or paused) in the same transaction: the run row becomes `cancelled` with its terminal event, so nothing is left running or waiting (`REQ-series-018`).
   - Retry starts a new run on the same plan thread, so the old run's terminal event never ends the new stream (`REQ-series-011`, `REQ-series-010`).
   - One required repository port; the in-memory double implements the same semantics (`REQ-series-019`).

5. **Series UI (`series-ui`)**
   - Adds a **Series** section on `/channels/$channelId` listing the channel's series with plan status badges, planned episode counts, and a "New series" form using Stage 1's `useActionToast`.
   - Adds `/channels/$channelId/series/$seriesId` (`SeriesDetailPage`) displaying the series header, Series Plan card (premise, promise, Generate Plan / Approve / Rework controls), a scoped Checklist card showing **only** this series' own checklist and tick/fail results (`[RULE-checklist-gate]`), the ordered Planned Episodes list, and the Series Custom Fields card.
   - Streams live SSE progress on `SeriesDetailPage` while a plan job runs, and renders the exact `failedTask` name + error with a targeted **Retry** button on failure (`[RULE-steps-shown]`).

## Out of Scope

Explicitly excluded from Stage 2 (deferred to later stages):

- Episode production pipeline (Steps 2–5: research, clippings, script, voice-over, shot list, moves, cut renders, assembly, package, thumbnails, shorts — Stage 4).
- AI-filled custom fields execution (`fieldsWorkflow` / `output.fields`) and assistant-driven requests / Propose & YOLO modes (Stage 5).
- YouTube analytics, publishing, and multi-tenant auth / RLS (`org_id`).
- Paid LLM providers (deterministic/fake model only in local dev and tests).
