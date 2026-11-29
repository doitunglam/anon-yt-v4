# Design: Series (Stage 2 Core Rebuild)

## Architectural Alignment & Layer Rules

This change follows the v4 monorepo layer boundaries defined in `AGENTS.md` and `docs/architecture-design.md`:

| Package / App           | Layer            | Responsibilities in Stage 2                                                                                                                                                                                                                                                                                         | Forbidden Imports                                                                   |
| ----------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `packages/contract`     | Contract         | Zod schemas for Series, SeriesPlan, PlanEpisodeIdea, ChecklistResult, ReviewRun, PlannedEpisode, and oRPC `contract.series.*` procedures (including `planEvents` SSE `eventIterator`), plus regenerated `openapi.json`.                                                                                             | Anything except `zod` and `@orpc/*`.                                                |
| `packages/agent-events` | Events           | Add `series-plan` BullMQ job payload schemas / discriminators (reusing `AGENT_JOBS_QUEUE` and `AgentEvent` union; optional `failedTask` field on `FailedEventSchema` in `@aio/contract`).                                                                                                                           | `apps/*`.                                                                           |
| `packages/domain-agent` | Domain Agent     | Versioned `series-plan` LangGraph `StateGraph` (`SERIES_PLAN_GRAPH_VERSION = '1.0.0'`), `SeriesPlannerModelPort` domain port, deterministic `FakeSeriesPlannerModel` implementation, `SeriesPlanPersistencePort` (for materialization / draft checkpoints), and `SERIES_PLAN_DEFAULT_CHECKLIST`.                    | `apps/*`, direct DB/HTTP clients inside graph nodes (nodes call only domain ports). |
| `apps/api`              | `domain`         | Pure `Series`, `PlannedEpisode`, `SeriesPlan` domain types, status transition guards, `SERIES_PLAN_DEFAULT_CHECKLIST` fallback on `output-kinds.ts`, and `SeriesRepository` + `SeriesJobQueue` ports.                                                                                                               | NestJS, Drizzle, DB, BullMQ, LangChain.                                             |
| `apps/api`              | `application`    | `SeriesService` orchestrating series CRUD, Stage 1 output-plan readiness check, lean channel brief + `givenTo` custom-field projection, plan job start/approve/rework/retry, and SSE event streaming; updates `ChannelsService` to compute real `ChannelActivitySummary` from series state.                         | NestJS decorators, Drizzle SQL.                                                     |
| `apps/api`              | `infrastructure` | Drizzle schema (`series`, `episodes`), migration SQL, `DrizzleSeriesRepository`, and `BullMqJobQueue` extensions for `series-plan:start`, `series-plan:resume`, and `series-plan:retry`.                                                                                                                            | —                                                                                   |
| `apps/api`              | `interface`      | `SeriesController` implementing `contract.series.*` via `@orpc/nest`, error mapping in `errors.ts`, wired in `AppModule`.                                                                                                                                                                                           | Direct DB access.                                                                   |
| `apps/worker`           | Worker           | Dispatches `series-plan:start`, `series-plan:resume`, and `series-plan:retry` jobs on `AGENT_JOBS_QUEUE`, compiles the `series-plan` LangGraph with `PostgresSaver` (`langgraph` schema), persists drafted plans & materialized `episodes` via `SeriesPlanStore`, and emits `AgentEvent`s + OTel spans without PII. | Direct API imports.                                                                 |
| `apps/web`              | `shared`         | Reuses `shared/api` (oRPC client picks up `contract.series.*`) and `shared/ui` (`ToastProvider`, `useActionToast`).                                                                                                                                                                                                 | Feature modules.                                                                    |
| `apps/web`              | `features`       | `features/series-list` (`ChannelSeriesSection`: list + create series form) and `features/series-detail` (`SeriesDetailPage`: plan viewer, Approve/Rework, scoped checklist card, live SSE progress & failure/Retry banner, planned episodes list, series custom fields card). Features never import each other.     | Direct oRPC client import outside `shared/api`, cross-feature imports.              |
| `apps/web`              | `routes`         | Composes `ChannelDetailPage` + `ChannelSeriesSection` in `routes/channels/$channelId.tsx`; adds thin route `routes/channels/$channelId_.series.$seriesId.tsx` rendering `SeriesDetailPage`.                                                                                                                         | Business logic.                                                                     |

---

## Key Design Decisions & Ambiguity Resolutions

1. **Default Checklist for `series-plan` (`[RULE-checklist-gate]`, `designs/core-checklists.md`)**
   - Stage 1's `apps/api/src/domain/output-kinds.ts` seeded `series-plan` with `defaultChecklist: []`.
   - **Resolution**: Provide a 4-item `SERIES_PLAN_DEFAULT_CHECKLIST` on `series-plan` in `output-kinds.ts` and as a fallback in `packages/domain-agent`:
     1. `"Premise and viewer promise are specific, clear, and aligned with the channel brief"`
     2. `"Episode slate matches the requested episode count in logical order"`
     3. `"Every episode has a distinct question, pitch, and non-overlapping angle"`
     4. `"No episode repeats an existing in-production episode on this series"`
   - If the owner customizes the `series-plan` output type's `checklist` on the channel, the review loop uses the channel's checklist; if empty, it falls back to `SERIES_PLAN_DEFAULT_CHECKLIST`. This preserves backwards compatibility with all Stage 1 tests while guaranteeing every series plan has a real checklist gate.

2. **Owner Approval vs. Agent Auto-Approval (`[REQ-proposed-approved]`, `[REQ-output-approver]`)**
   - The Finance preset sets `series-plan.approver = 'owner'`, while the owner can toggle step `topic` to `auto` (`approver = 'agent'`).
   - **Resolution**: After the checklist reviewer ticks every item:
     - If `approver === 'owner'`: the graph persists `planStatus = 'proposed'` and calls `interrupt(approvalRequest)`, emitting `awaiting_approval`. Calling `series.approvePlan` moves the series to _approving_ (`planStatus = 'drafting'`, same run) under the row lock and enqueues one `series-plan:resume` (job id `<runId>-series-plan-resume`), which runs `Command({ resume: { approved: true, note } })` → `materialize` node → sets `planStatus = 'approved'` and creates the `episodes` rows (fixes B1).
     - If `approver === 'agent'`: the graph skips `interrupt()` and routes directly to `materialize`, setting `planStatus = 'approved'` and creating the `episodes` rows immediately.

3. **Targeted Task Retry (`[RULE-steps-shown]`)**
   - `[RULE-steps-shown]` requires that a failure names the exact task that failed and Retry re-runs only that task, never the whole pipeline from the start.
   - **Resolution**: Every LangGraph node in `series-plan` has a canonical task name (`series.plan.draft`, `series.plan.measure`, `series.plan.review`, `series.plan.revise`, `series.plan.materialize`).
     - On a runtime error inside any node, the worker catches it, emits `failed` with `{ error, failedTask }` and writes `plan_status = 'failed'`, `failed_task` and `failed_error` (compare-and-set, `REQ-series-016`). Because LangGraph checkpoints after each completed node, a retry resumes the _plan thread_ from the checkpoint before `failedTask` and re-executes only `failedTask` and the nodes after it.
     - **Retry starts a new run** (root-fix round, `REQ-series-011` M2): `series.retryPlanTask` creates a new run id with its own `queued` event and enqueues `series-plan:retry { runId: <new>, threadId: <plan thread>, failedTask }`; the worker invokes `graph.invoke(null, { configurable: { thread_id: threadId } })`. The failed run stays `failed` and gets no further event, so its terminal event never ends the new run's stream (fixes B2). A run is one attempt; the plan thread is the chain of attempts.
     - A checklist-exhausted stop is not retried (`REQ-series-007` M3): the owner reworks.

4. **Deterministic Fake Model Behavior for Testing**
   - `AGENTS.md` mandates a deterministic/fake chat model in local dev and tests (never a paid LLM).
   - **Resolution**: `FakeSeriesPlannerModel` implements `SeriesPlannerModelPort` deterministically from `(series.title, series.topic, episodeCount, channelBrief, customFields, ownerNotes, round)`:
     - On round 1, if `topic` (or a test directive / default mode) triggers a revision pass (e.g., default behavior produces a draft with 1 intentional checklist gap on round 1 when `simulateRevision` or a deterministic rule applies, or configurable via constructor options for unit tests), the reviewer marks that item unticked, the `revise` node fixes it on round 2, and round 2 ticks all items — proving the full `draft → review → revise → review` loop deterministically.
     - Special test directives on `SeriesPlannerModelPort` (or mock injection in tests) allow simulating a single-task failure (e.g. failing `series.plan.review` once and succeeding on retry) and an unfixable checklist failure (exhausting `maxRounds`).

5. **Rework While Episodes Exist (`[DES-one-chain]`, `[PRM-series-revise]`)**
   - Reworking a series plan replaces only unstarted (`status = 'planned'`) episodes once the new plan is approved; any episode whose `status !== 'planned'` (for Stage 4 forward compatibility) is passed to the planner as "keep and do not repeat" and left untouched during materialization.
   - Kept episodes keep their `order`; the new slate is numbered after the highest kept order (`REQ-series-009` M5), so orders never collide (fixes N4).
   - Rework is allowed while a run is drafting or paused: it supersedes that run (owner always wins, `REQ-series-009` M3), which also closes a paused run (fixes N3). Rework of a proposed plan is how the owner rejects it; there is no separate reject action in Stage 2.

6. **Frontend Layer Compliance (`routes -> features -> shared`)**
   - `features/channel-detail` must not import `features/series-list`.
   - **Resolution**: `apps/web/src/routes/channels/$channelId.tsx` composes `<ChannelDetailPage channelId={channelId} />` and `<ChannelSeriesSection channelId={channelId} />` side-by-side. Series detail lives at `apps/web/src/routes/channels/$channelId_.series.$seriesId.tsx` (using TanStack Router's `$channelId_` non-layout suffix) and renders `<SeriesDetailPage channelId={channelId} seriesId={seriesId} />`.

7. **Series Custom Fields Reuse (`[REQ-custom-fields]`)**
   - Stage 1 already provides `custom_field_values` and `channels.setFieldValues` for `level: 'series'`.
   - **Resolution**: `series.get` returns `fieldDefinitions` (active `series`-level definitions from the channel) and `fieldValues` (read from `custom_field_values`). Editing series custom fields on `SeriesDetailPage` calls `channels.setFieldValues({ channelId, level: 'series', entityId: seriesId, values })` — no duplicate field-value endpoint needed. Deleting a series also cleans up `custom_field_values` rows for that series and its episodes.

---

## Data Model (Drizzle / Postgres)

Added to `apps/api/src/infrastructure/db/schema.ts` and generated as a new Drizzle migration under `apps/api/drizzle/`:

### `series`

| Column            | SQL Type      | Constraints                                          | Notes                                                                                    |
| ----------------- | ------------- | ---------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `id`              | `text`        | `PRIMARY KEY`                                        | Generated via `EntityIdGenerator` (e.g. UUID).                                           |
| `channel_id`      | `text`        | `NOT NULL REFERENCES channels(id) ON DELETE CASCADE` | Owning channel.                                                                          |
| `title`           | `text`        | `NOT NULL`                                           | Trimmed, 1–160 chars.                                                                    |
| `topic`           | `text`        | `NOT NULL DEFAULT ''`                                | Seed prompt / topic direction (≤ 2000 chars).                                            |
| `episode_count`   | `integer`     | `NOT NULL DEFAULT 5`                                 | Target number of planned episodes (1–20).                                                |
| `plan_status`     | `text`        | `NOT NULL DEFAULT 'none'`                            | `'none' \| 'drafting' \| 'proposed' \| 'approved' \| 'failed'`.                          |
| `plan`            | `jsonb`       | `NULL`                                               | `SeriesPlan \| null` (`{ premise, promise, episodes: PlanEpisodeIdea[] }`).              |
| `plan_review_run` | `jsonb`       | `NULL`                                               | `PlanReviewRun \| null` (`{ passed, rounds: ReviewRound[] }`).                           |
| `active_run_id`   | `text`        | `NULL REFERENCES runs(id) ON DELETE SET NULL`        | Latest `runs.id` for SSE streaming, approve resume, and retry.                           |
| `plan_thread_id`  | `text`        | `NULL`                                               | _Plan thread_: LangGraph `thread_id` of the active run's checkpoints (migration `0006`). |
| `failed_task`     | `text`        | `NULL`                                               | Exact canonical task name when `plan_status = 'failed'`.                                 |
| `failed_error`    | `text`        | `NULL`                                               | Human-readable failure reason when `plan_status = 'failed'`.                             |
| `created_at`      | `timestamptz` | `NOT NULL DEFAULT now()`                             | —                                                                                        |
| `updated_at`      | `timestamptz` | `NOT NULL DEFAULT now()`                             | Updated on every write.                                                                  |

- **Index**: `series_channel_id_idx` on `(channel_id)`.

### `episodes`

| Column       | SQL Type      | Constraints                                          | Notes                                                    |
| ------------ | ------------- | ---------------------------------------------------- | -------------------------------------------------------- |
| `id`         | `text`        | `PRIMARY KEY`                                        | Generated via `EntityIdGenerator`.                       |
| `series_id`  | `text`        | `NOT NULL REFERENCES series(id) ON DELETE CASCADE`   | Owning series.                                           |
| `channel_id` | `text`        | `NOT NULL REFERENCES channels(id) ON DELETE CASCADE` | Denormalized for fast channel queries & cascade.         |
| `order`      | `integer`     | `NOT NULL`                                           | 1-based position in the series slate.                    |
| `title`      | `text`        | `NOT NULL`                                           | Episode title from approved plan.                        |
| `question`   | `text`        | `NOT NULL`                                           | Central viewer question (`[DEF-series-plan]`).           |
| `pitch`      | `text`        | `NOT NULL`                                           | Short pitch / synopsis.                                  |
| `demand`     | `text`        | `NOT NULL DEFAULT ''`                                | Why viewers search/care about it.                        |
| `surprise`   | `text`        | `NOT NULL DEFAULT ''`                                | Unexpected insight or twist.                             |
| `cost`       | `text`        | `NOT NULL DEFAULT ''`                                | Production effort / complexity note.                     |
| `status`     | `text`        | `NOT NULL DEFAULT 'planned'`                         | `'planned'` in Stage 2 (Stage 4 adds production states). |
| `created_at` | `timestamptz` | `NOT NULL DEFAULT now()`                             | —                                                        |
| `updated_at` | `timestamptz` | `NOT NULL DEFAULT now()`                             | —                                                        |

- **Index**: `episodes_series_id_order_idx` on `(series_id, order)`.

---

## Contract (`packages/contract`)

Add `packages/contract/src/series-schemas.ts` (re-exported from `index.ts`), extend `FailedEventSchema` in `packages/contract/src/events.ts` with optional `failedTask: z.string().optional()`, add a `series` namespace to `contract` in `packages/contract/src/contract.ts`, and regenerate `packages/contract/openapi.json`.

### Shared Enums & Value Schemas

- `SeriesPlanStatusSchema`: `z.enum(['none', 'drafting', 'proposed', 'approved', 'failed'])`
- `SeriesPlanTaskNameSchema`: `z.enum(['series.plan.draft', 'series.plan.measure', 'series.plan.review', 'series.plan.revise', 'series.plan.materialize'])`
- `EpisodeStatusSchema`: `z.enum(['planned'])` (extensible in Stage 4)
- `PlanEpisodeIdeaSchema`: `{ order, title, question, pitch, demand, surprise, cost }`
- `SeriesPlanSchema`: `{ premise, promise, episodes: PlanEpisodeIdeaSchema[] }`
- `ChecklistItemResultSchema`: `{ criterion: string, passed: boolean, note: string }`
- `ReviewRoundSchema`: `{ round: number, checks: ChecklistItemResultSchema[], allPassed: boolean }`
- `PlanReviewRunSchema`: `{ passed: boolean, rounds: ReviewRoundSchema[] }`
- `PlannedEpisodeSchema`: `{ id, seriesId, channelId, order, title, question, pitch, demand, surprise, cost, status, createdAt, updatedAt }`
- `SeriesSummarySchema`: `{ id, channelId, title, topic, episodeCount, planStatus, plannedEpisodeCount, activeRunId, failedTask, createdAt, updatedAt }`
- `SeriesDetailSchema`: `{ id, channelId, title, topic, episodeCount, planStatus, plan, reviewRun, activeRunId, failedTask, failedError, episodes: PlannedEpisodeSchema[], fieldDefinitions: FieldDefinitionSchema[], fieldValues: FieldValuesMapSchema, createdAt, updatedAt }`

### oRPC Procedures (`contract.series`)

| Procedure              | Method & Path                          | Input                                         | Output                                          | Purpose                                                                                                    |
| ---------------------- | -------------------------------------- | --------------------------------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `series.list`          | `GET /channels/{channelId}/series`     | `{ channelId }`                               | `SeriesSummarySchema[]`                         | List all series belonging to a channel.                                                                    |
| `series.create`        | `POST /channels/{channelId}/series`    | `{ channelId, title, topic?, episodeCount? }` | `SeriesDetailSchema`                            | Create a new series under a channel.                                                                       |
| `series.get`           | `GET /series/{seriesId}`               | `{ seriesId }`                                | `SeriesDetailSchema`                            | Full series detail, plan, scoped review run, planned episodes, and series custom fields.                   |
| `series.update`        | `PATCH /series/{seriesId}`             | `{ seriesId, title?, topic?, episodeCount? }` | `SeriesDetailSchema`                            | Update series metadata.                                                                                    |
| `series.delete`        | `DELETE /series/{seriesId}`            | `{ seriesId }`                                | `OkOutputSchema`                                | Delete series, cascading planned episodes and series/episode custom field values.                          |
| `series.startPlan`     | `POST /series/{seriesId}/plan`         | `{ seriesId }`                                | `{ runId: string, series: SeriesDetailSchema }` | From `none` / `failed` only: validate channel output plan readiness and enqueue a `series-plan:start` job. |
| `series.approvePlan`   | `POST /series/{seriesId}/plan/approve` | `{ seriesId, note? }`                         | `{ ok: boolean, runId: string }`                | Approve a `proposed` plan: series → approving, one `series-plan:resume` to materialize planned episodes.   |
| `series.reworkPlan`    | `POST /series/{seriesId}/plan/rework`  | `{ seriesId, notes }`                         | `{ runId: string, series: SeriesDetailSchema }` | Supersede the active run (running or paused) and enqueue a rework `series-plan:start` job.                 |
| `series.retryPlanTask` | `POST /series/{seriesId}/plan/retry`   | `{ seriesId }`                                | `{ runId: string, failedTask: string }`         | Start a new run that resumes the plan thread at the exact `failedTask` (`series-plan:retry`).              |
| `series.planEvents`    | `GET /series/{seriesId}/plan/events`   | `{ seriesId, afterSeq? }`                     | `eventIterator(AgentEventSchema)`               | Resumable SSE stream of the series' active plan job events.                                                |

---

## Worker & Domain Agent (`packages/domain-agent`, `apps/worker`)

### LangGraph `series-plan` Graph (`packages/domain-agent/src/series-plan/`)

- **Version**: `SERIES_PLAN_GRAPH_VERSION = '1.0.0'`
- **State (`SeriesPlanGraphState`)**:
  - Inputs: `seriesId`, `channelId`, `title`, `topic`, `episodeCount`, `channelBrief`, `customFields`, `planBrief`, `checklist`, `approver` (`'owner' | 'agent'`), `mode` (`'initial' | 'rework'`), `ownerNotes`, `lockedEpisodes`, `maxRounds` (default `3`).
  - Working state: `draft` (`SeriesPlan | null`), `measureProblems` (`string[]`), `round` (`number`), `reviewRounds` (`ReviewRound[]`), `checklistPassed` (`boolean`), `approvalDecision` (`{ approved: boolean; note?: string } | null`), `outcome` (`'pending' | 'approved' | 'unapproved' | 'rejected'`).
- **Nodes & Canonical Task Names**:
  1. `draft` (`series.plan.draft`): Calls `SeriesPlannerModelPort.draftPlan(...)` (initial draft or owner-notes rework). Persists working draft.
  2. `measure` (`series.plan.measure`): Deterministic code check verifying `draft.episodes.length === episodeCount` and non-empty premise/promise/titles.
  3. `review` (`series.plan.review`): Calls `SeriesPlannerModelPort.reviewPlan(...)` against every item in `checklist` (plus `measureProblems`). Appends `ReviewRound` to `reviewRounds`.
  4. `revise` (`series.plan.revise`): Calls `SeriesPlannerModelPort.revisePlan(...)` with failed checklist items and reviewer notes; increments `round` and loops back to `measure`.
  5. `approval_gate` (`series.plan.approval_gate`): Only reached when `checklistPassed === true && approver === 'owner'`. Persists `plan_status = 'proposed'` + `plan` + `plan_review_run`, then calls `interrupt(...)`.
  6. `materialize` (`series.plan.materialize`): Reached when `checklistPassed === true` and either `approver === 'agent'` or owner approved at `approval_gate`. Calls `SeriesPlanPersistencePort.approveAndMaterializeEpisodes(...)` (replaces only `status = 'planned'` episodes, preserving any non-`planned` episodes).
- **Routing**:
  - `START` → `draft` → `measure` → `review`
  - After `review`:
    - If `allPassed && approver === 'owner'` → `approval_gate`
    - If `allPassed && approver === 'agent'` → `materialize`
    - If `!allPassed && round < maxRounds` → `revise` → `measure`
    - If `!allPassed && round >= maxRounds` → `END` (`outcome: 'unapproved'`; worker marks `plan_status = 'failed'`, `failed_task = 'series.plan.review'`)
  - After `approval_gate`:
    - If `approvalDecision.approved` → `materialize` → `END`
    - Else → `END` (`outcome: 'rejected'`)

### BullMQ Dispatch (`apps/worker/src/worker.ts`)

- Keeps existing `start` / `resume` handlers for skeleton `jobs` intact.
- Adds `series-plan:start`, `series-plan:resume`, and `series-plan:retry` job handlers on `AGENT_JOBS_QUEUE`:
  - Compiles `buildSeriesPlanGraph(managedCheckpointer.checkpointer, { modelPort, persistencePort, observer })`.
  - Uses `thread_id: threadId ?? runId` (the _plan thread_) in `PostgresSaver` (`langgraph` schema) for durable pause/resume and checkpointed retry. `series-plan:resume` and `series-plan:retry` payloads carry an optional `threadId` (defaults to `runId`).
  - Every write is compare-and-set (`REQ-series-016`); `clearFailure` is removed (the worker never writes `drafting`).
  - Wraps each node in an OTel span carrying only `aio.run_id`, `aio.series_id`, `aio.channel_id`, `aio.task_name`, `aio.round` (never raw prompts or plan text).
  - On node failure, records `failedTask` on both the emitted `failed` `AgentEvent` and `series` row.

---

## Frontend (`apps/web`)

### Routes (`apps/web/src/routes/`)

- `routes/channels/$channelId.tsx`: renders `<ChannelDetailPage channelId={channelId} />` followed by `<ChannelSeriesSection channelId={channelId} />` (keeping `channel-detail` and `series-list` features decoupled).
- `routes/channels/$channelId_.series.$seriesId.tsx`: renders `<SeriesDetailPage channelId={channelId} seriesId={seriesId} />`.

### Features (`apps/web/src/features/`)

- `features/series-list/ChannelSeriesSection.tsx`:
  - Queries `series.list({ channelId })`.
  - Renders series cards (title link to `/channels/$channelId/series/$seriesId`, plan status badge, planned episode count, failed task badge if failed) and a "New series" form (`title`, `topic`, `episodeCount`) wrapped in `useActionToast`.
- `features/series-detail/SeriesDetailPage.tsx`:
  - Queries `series.get({ seriesId })` and `channels.get({ channelId })` (for channel plan readiness & refusal reason).
  - Subscribes to `series.planEvents({ seriesId })` over SSE whenever `planStatus === 'drafting'` (updating live step log and invalidating `series.get` on `awaiting_approval`, `completed`, `failed`, or `cancelled`).
  - Layered cards:
    1. **Header**: series title, breadcrumb to channel, plan status badge, Edit/Delete actions (`useActionToast`).
    2. **Live Progress / Failure Banner**: shown when `drafting` (current task + round + live step list) or `failed` (names `failedTask` + `failedError` + **Retry** button calling `series.retryPlanTask`, disabled only while retry is in flight).
    3. **Series Plan Card**: premise, promise, Generate Plan button (disabled with channel `planValidation.refusal` if channel output plan is invalid), Approve button (only when `planStatus === 'proposed'` and `reviewRun.passed`), and Rework form (owner notes + submit).
    4. **Checklist Card**: displays **only** this series' `series-plan` checklist items and tick/fail results from `reviewRun` (never any other item's checklist).
    5. **Planned Episodes Card**: ordered list `#1..N` with title, question, pitch, and `Planned` badge (no production triggers).
    6. **Series Custom Fields Card**: displays and saves active `series`-level custom field values via `channels.setFieldValues` + `useActionToast`.

### Root-fix additions to the frontend

- The page follows `series.activeRunId`: when it changes (retry, rework) it drops the old run's events and opens a new stream without `afterSeq`; when a stream closes before a terminal event it reconnects for the same run with `afterSeq` = the last seq shown (`REQ-series-015` M3, M4).
- **Rework** is offered in `drafting`, `proposed`, `approved` and `failed` (`REQ-series-015` M5). Every action control is disabled while any action is pending (M6).
- After a confirmed action the page shows server state; when the re-read fails the toast says `<success>, but refresh failed: <reason>` (M7), as Channel's rule 11.

---

## Repository port (`apps/api/src/domain/ports.ts`, `REQ-series-019`)

Every write method is required, implemented by `DrizzleSeriesRepository` and by the in-memory double `apps/api/src/test/in-memory-series.ts` with the same semantics. Each write is one transaction that first locks the series row (`SELECT … FOR UPDATE`) and decides only from what it read under that lock. Each takes the caller's _intent_, never a series read earlier. `SeriesNotFoundError` when the locked read finds no row; `SeriesPlanConflictError` (oRPC `CONFLICT`) when the locked state does not allow the action; `SeriesPlanNotReadyError` (`BAD_REQUEST`) when the channel plan (read `FOR SHARE` in the same transaction) fails `validateOutputPlan`.

| Method                                                                         | Intent                                          | Under the lock                                                                                                                                                                                                                                                                                                                                                                             | Returns                                                                                  |
| ------------------------------------------------------------------------------ | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| `create(series)`                                                               | the new row                                     | inserts                                                                                                                                                                                                                                                                                                                                                                                    | —                                                                                        |
| `updateMetadata(seriesId, patch, now)`                                         | `{ title?, topic?, episodeCount? }` (validated) | writes the named fields and `updated_at` only                                                                                                                                                                                                                                                                                                                                              | the stored `Series`                                                                      |
| `beginPlanRun(seriesId, { mode: 'initial' \| 'rework', runId, traceId }, now)` | start or rework                                 | checks the allowed states (`REQ-series-003` M2, `REQ-series-009` M1) and the channel plan; cancels a non-terminal active run (run `cancelled`, appends `cancelled` with the next seq and that run's trace id); inserts the new run (`queued`) and its `queued` event (seq 1); sets `drafting`, `active_run_id`, `plan_thread_id = runId`, `plan_review_run = NULL`, failure columns `NULL` | `{ series, channel, previousPlan, lockedEpisodes, queuedEvent, cancelledEvent \| null }` |
| `approve(seriesId, now)`                                                       | approve                                         | `proposed`, `reviewRun.passed`, active run `awaiting_approval`; sets `drafting`                                                                                                                                                                                                                                                                                                            | `{ series, runId, threadId }`                                                            |
| `beginRetry(seriesId, { runId, traceId }, now)`                                | retry                                           | `failed` by a _task failure_; inserts the new run and its `queued` event; sets `drafting`, `active_run_id`, failure columns `NULL`; keeps `plan_thread_id`                                                                                                                                                                                                                                 | `{ series, failedTask, threadId, queuedEvent }`                                          |
| `failQueuedRun(seriesId, runId, failedTask, failedError, now)`                 | the enqueue failed                              | only when `active_run_id = runId` and `drafting`: run `failed` + `failed` event, series `failed` with the given task and error                                                                                                                                                                                                                                                             | the `failed` event or `null`                                                             |
| `revertApprove(seriesId, runId, now)`                                          | the resume enqueue failed                       | only when `active_run_id = runId` and `drafting`: back to `proposed`                                                                                                                                                                                                                                                                                                                       | —                                                                                        |
| `delete(seriesId, now)`                                                        | delete                                          | cancels a non-terminal active run as `beginPlanRun` does (`reason: "Series deleted"`); deletes the value rows of the series and its episodes and the series (episodes cascade)                                                                                                                                                                                                             | `{ cancelledEvent \| null }`                                                             |

Read methods (`findById`, `listByChannel`, `listEpisodes`, `countPlannedEpisodesBySeriesIds`, `getChannelActivity`, `listChannelActivities`) are unchanged. There is no `update(series)`.

The worker's `SeriesPlanStore` is the job-side port: every method is the compare-and-set of `REQ-series-016` M1 for the run the job serves and reports 0 rows as _superseded_; `RunEventStore.emit` is the event append of M2. `clearFailure` is removed.

---

## Definitions

Every rule in the specs that depends on one of these terms means exactly this.

- **Plan status** (`series.plan_status`): `none` (no plan run yet, or the last one was rejected at the gate with no episodes), `drafting` (a plan run of the series is queued or running: drafting, reviewing, revising, or materializing after approval), `proposed` (the checklist passed and the run waits at `approval_gate`), `approved` (the plan was materialized), `failed` (the active run ended `failed`).
- **Approving**: `plan_status = 'drafting'` after a confirmed approve, on the same run, until materialize commits. The page shows `Drafting` with the live step (`series.plan.materialize`); it is never shown as `Proposed` or `Approved`.
- **Active run**: `series.active_run_id`. One series has at most one run that is not terminal, and it is the active run.
- **Plan thread**: `series.plan_thread_id`, the LangGraph `thread_id` holding the checkpoints. `beginPlanRun` sets it to the new run id; `beginRetry` keeps it; resume and retry jobs carry it as `threadId`.
- **Terminal status / terminal event**: a run's status `completed`, `failed` or `cancelled`, and the event that set it. A run has at most one terminal event and it is its last event.
- **Superseded**: run `r` of series `s` is superseded when `r` is terminal, or `s.active_run_id ≠ r`, or `s` no longer exists. An owner rework or delete supersedes the active run and cancels it in the same transaction, so a superseded run is always terminal.
- **Job series write**: any `UPDATE series` or `episodes` write a plan job makes: draft save, proposed, materialize, failed, rejected reset.
- **Event append**: `RunEventStore.emit` — insert into `run_events` and update `runs.status` under the `runs` row lock.
- **Held at its lock** (tests): write A runs until it is about to send its first write or locking statement (`INSERT` / `UPDATE` / `DELETE` / `SELECT … FOR UPDATE|SHARE`) and is held there; B runs and commits (or blocks on A's lock); then A goes on. The shared helper fails the test when A finished without reaching its gate (`apps/api/src/test/pg-test-db.ts → interleave`, `apps/worker/src/test/pg-test-db.ts`).
- **Locked row**: the series row as read by `SELECT … FOR UPDATE` in the transaction that writes.
- **Task failure**: a `failed` series whose run ended because a node threw. **Checklist-exhausted failure**: `plan_status = 'failed'` and `failed_task = 'series.plan.review'` and `plan_review_run` is not null with `passed = false`. Because every new run starts with `plan_review_run = NULL` and only the checklist-exhausted path stores a failing review run, this never depends on `failed_error` text or on an earlier run.
- **Metadata**: `title`, `topic`, `episodeCount`. **Plan columns**: `plan_status`, `plan`, `plan_review_run`, `active_run_id`, `plan_thread_id`, `failed_task`, `failed_error`.
- **Kept episode**: an episode whose `status` is not `planned`; it is never deleted or changed by a plan run.
- **Episode order**: unique per series. Materialize numbers the new slate `k + 1, k + 2, …` where `k` is the highest order of a kept episode (0 when there is none).
- **Committed effect** (tests that race across processes): a worker test applies an owner action as the SQL that `beginPlanRun` / `delete` commit (cancel the run row + append `cancelled`; set the series to the new run, or delete it); an API test applies a job write as the SQL of the `REQ-series-016` M1 statement. Each side's own write is the real code.

---

## State × action tables

Each cell is the resulting state (or the error), followed by the scenarios that prove it. `n/a` means the action cannot apply in that state, with the reason.

### Series plan (API + worker)

| State                                | update                                                          | startPlan                                                                                        | approvePlan                   | reworkPlan                                                         | retryPlanTask                                                | delete                                         | job: draft save / proposed write                   | job: materialize                              | job: task fails                                             | job: checklist exhausted                   | late write of a superseded run                   | enqueue fails after the action           |
| ------------------------------------ | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ----------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------ | ---------------------------------------------- | -------------------------------------------------- | --------------------------------------------- | ----------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------ | ---------------------------------------- |
| `none`                               | `none`, metadata written REQ-series-001.S1                      | `drafting`, new run REQ-series-002.S2; plan invalid → `BAD_REQUEST`, unchanged REQ-series-003.S1 | `CONFLICT` REQ-series-008.S6  | `CONFLICT` REQ-series-009.S4                                       | `CONFLICT` REQ-series-011.S2                                 | gone REQ-series-001.S3                         | n/a: no active run                                 | n/a: no active run                            | n/a: no active run                                          | n/a: no active run                         | unchanged (0 rows) REQ-series-016.S7             | n/a: nothing was enqueued in `none`      |
| `drafting` (run queued / running)    | `drafting`, metadata only REQ-series-001.S5, REQ-series-017.S11 | `CONFLICT` REQ-series-003.S2                                                                     | `CONFLICT` REQ-series-008.S6  | `drafting` on a new run, old run `cancelled` REQ-series-009.S3     | `CONFLICT` REQ-series-011.S2                                 | gone, run `cancelled` REQ-series-018.S1        | draft stored, then `proposed` REQ-series-005.S1    | `approved` (agent approver) REQ-series-005.S2 | `failed` (task) REQ-series-011.S1                           | `failed` (checklist) REQ-series-007.S1     | unchanged (0 rows) REQ-series-016.S1             | `failed`, run `failed` REQ-series-017.S8 |
| approving (`drafting`, run resumed)  | approving, metadata only REQ-series-017.S11                     | `CONFLICT` REQ-series-003.S2                                                                     | `CONFLICT` REQ-series-008.S3  | `drafting` on a new run, resumed run `cancelled` REQ-series-017.S7 | `CONFLICT` REQ-series-011.S2                                 | gone, run `cancelled` REQ-series-017.S12       | n/a: after approve the graph runs only materialize | `approved`, episodes REQ-series-008.S2        | `failed` (task `series.plan.materialize`) REQ-series-011.S1 | n/a: the review already passed             | unchanged (0 rows) REQ-series-016.S3             | back to `proposed` REQ-series-017.S8     |
| `proposed` (run `awaiting_approval`) | `proposed`, metadata written REQ-series-001.S1                  | `CONFLICT` (use Rework) REQ-series-003.S3                                                        | approving REQ-series-008.S1   | `drafting` on a new run, paused run `cancelled` REQ-series-009.S2  | `CONFLICT` REQ-series-011.S2                                 | gone, paused run `cancelled` REQ-series-018.S2 | n/a: the run is paused                             | n/a: the run is paused                        | n/a: the run is paused                                      | n/a: the run is paused                     | unchanged (active run differs) REQ-series-016.S1 | n/a: nothing is enqueued while proposed  |
| `approved`                           | `approved`, metadata written REQ-series-001.S1                  | `CONFLICT` (use Rework) REQ-series-003.S3                                                        | `CONFLICT` REQ-series-008.S6  | `drafting` on a rework run REQ-series-009.S1                       | `CONFLICT` REQ-series-011.S2                                 | gone with its episodes REQ-series-001.S3       | n/a: the run completed                             | n/a: the run completed                        | n/a: the run completed                                      | n/a: the run completed                     | unchanged (0 rows) REQ-series-016.S1             | n/a: nothing is enqueued while approved  |
| `failed` (task failure)              | `failed`, metadata written REQ-series-001.S1                    | `drafting`, fresh run REQ-series-003.S4                                                          | `CONFLICT` REQ-series-008.S6  | `drafting` on a rework run REQ-series-007.S4                       | `drafting` on a new run, same plan thread REQ-series-011.S3  | gone REQ-series-001.S3                         | n/a: the run is terminal                           | n/a: the run is terminal                      | n/a: the run is terminal                                    | n/a: the run is terminal                   | unchanged (0 rows) REQ-series-016.S8             | n/a: nothing is enqueued while failed    |
| `failed` (checklist exhausted)       | `failed`, metadata written REQ-series-001.S1                    | `drafting`, fresh run REQ-series-003.S4                                                          | `CONFLICT` REQ-series-007.S2  | `drafting` on a rework run REQ-series-007.S4                       | `CONFLICT` (use Rework) REQ-series-007.S3, REQ-series-007.S5 | gone REQ-series-001.S3                         | n/a: the run is terminal                           | n/a: the run is terminal                      | n/a: the run is terminal                                    | n/a: the run is terminal                   | unchanged (0 rows) REQ-series-016.S8             | n/a: nothing is enqueued while failed    |
| deleted (no row)                     | `NOT_FOUND` REQ-series-017.S13                                  | `NOT_FOUND` REQ-series-017.S3                                                                    | `NOT_FOUND` REQ-series-017.S3 | `NOT_FOUND` REQ-series-017.S3                                      | `NOT_FOUND` REQ-series-017.S3                                | `NOT_FOUND` REQ-series-017.S13                 | 0 rows, job stops REQ-series-016.S2                | 0 rows, job stops REQ-series-016.S4           | nothing recorded REQ-series-018.S3                          | 0 rows, nothing recorded REQ-series-016.S2 | 0 rows REQ-series-016.S2                         | n/a: no series                           |

### Plan run (`runs` row)

| State               | worker picks up the job                        | node step                                 | pause at `approval_gate`              | approve (resume job)                                       | node fails / checklist exhausted / enqueue fails | run completes                                    | owner rework                                                                       | owner delete                                                                       | owner retry                          | event append after terminal                  |
| ------------------- | ---------------------------------------------- | ----------------------------------------- | ------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------ | ------------------------------------------------ | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------ | -------------------------------------------- |
| `queued`            | `running` REQ-series-005.S1                    | n/a: steps follow the pickup              | n/a: steps follow the pickup          | n/a: needs `awaiting_approval`                             | `failed` (enqueue failed) REQ-series-017.S8      | n/a: steps follow the pickup                     | `cancelled` REQ-series-016.S7                                                      | `cancelled` REQ-series-018.S3                                                      | n/a: retry needs a failed series     | n/a: not terminal                            |
| `running`           | n/a: one job per run id (deterministic job id) | `running`, `step` event REQ-series-010.S1 | `awaiting_approval` REQ-series-005.S1 | n/a: needs `awaiting_approval`                             | `failed` REQ-series-011.S1, REQ-series-007.S1    | `completed` REQ-series-005.S2, REQ-series-008.S2 | `cancelled`, the job stops REQ-series-009.S3, REQ-series-016.S1, REQ-series-016.S5 | `cancelled`, the job stops REQ-series-018.S1, REQ-series-016.S2, REQ-series-016.S6 | n/a: retry needs a failed series     | n/a: not terminal                            |
| `awaiting_approval` | n/a: a paused run has no job until approve     | n/a: paused                               | n/a: already paused                   | `running` (`resumed`) REQ-series-008.S1, REQ-series-008.S2 | n/a: paused                                      | n/a: paused                                      | `cancelled` REQ-series-009.S2                                                      | `cancelled` REQ-series-018.S2                                                      | n/a: retry needs a failed series     | n/a: not terminal                            |
| `completed`         | nothing (redelivered resume) REQ-series-012.S2 | n/a: terminal                             | n/a: terminal                         | `CONFLICT` (series approved) REQ-series-008.S6             | n/a: terminal                                    | n/a: terminal                                    | unchanged, new run REQ-series-009.S1                                               | unchanged REQ-series-001.S3                                                        | n/a: retry needs a failed series     | refused REQ-series-012.S2                    |
| `failed`            | nothing (late job) REQ-series-016.S7           | n/a: terminal                             | n/a: terminal                         | n/a: the series is failed                                  | n/a: terminal                                    | n/a: terminal                                    | unchanged, new run REQ-series-007.S4                                               | unchanged REQ-series-001.S3                                                        | unchanged, new run REQ-series-011.S3 | refused REQ-series-011.S3                    |
| `cancelled`         | nothing REQ-series-016.S7, REQ-series-016.S8   | n/a: terminal                             | n/a: terminal                         | `CONFLICT` REQ-series-008.S5                               | n/a: terminal                                    | n/a: terminal                                    | unchanged REQ-series-017.S7                                                        | unchanged REQ-series-018.S3                                                        | n/a: retry needs a failed series     | refused REQ-series-016.S5, REQ-series-016.S6 |

### Episode

| State                     | materialize of the active run                                  | materialize of a superseded run | series delete             |
| ------------------------- | -------------------------------------------------------------- | ------------------------------- | ------------------------- |
| `planned`                 | replaced by the new slate REQ-series-008.S2, REQ-series-009.S5 | unchanged REQ-series-016.S3     | deleted REQ-series-001.S3 |
| kept (status ≠ `planned`) | unchanged, order kept REQ-series-009.S5, REQ-series-009.S6     | unchanged REQ-series-016.S3     | deleted REQ-series-001.S3 |

### Series detail page (web)

| State                        | Generate Plan                              | Approve Plan                               | Rework Plan                | Retry                                      | Edit / Delete              | live stream                                                                    |
| ---------------------------- | ------------------------------------------ | ------------------------------------------ | -------------------------- | ------------------------------------------ | -------------------------- | ------------------------------------------------------------------------------ |
| `none`                       | shown, calls `startPlan` REQ-series-014.S4 | hidden REQ-series-014.S4                   | hidden REQ-series-014.S4   | hidden REQ-series-014.S4                   | shown REQ-series-014.S4    | none REQ-series-014.S4                                                         |
| `drafting` (also approving)  | hidden REQ-series-015.S6                   | hidden REQ-series-014.S3                   | shown REQ-series-015.S6    | hidden REQ-series-015.S1                   | shown REQ-series-015.S6    | active run; reconnects after the last seq REQ-series-015.S1, REQ-series-015.S5 |
| `proposed`                   | hidden REQ-series-014.S1                   | shown (checklist passed) REQ-series-014.S1 | shown REQ-series-014.S1    | hidden REQ-series-014.S1                   | shown REQ-series-014.S1    | none REQ-series-014.S1                                                         |
| `approved`                   | hidden REQ-series-014.S3                   | hidden REQ-series-014.S3                   | shown REQ-series-014.S3    | hidden REQ-series-014.S3                   | shown REQ-series-014.S3    | none REQ-series-014.S3                                                         |
| `failed` (task)              | shown REQ-series-015.S2                    | hidden REQ-series-015.S2                   | shown REQ-series-015.S2    | shown REQ-series-015.S2                    | shown REQ-series-015.S2    | none; after Retry the new run REQ-series-015.S4                                |
| `failed` (checklist)         | shown REQ-series-015.S3                    | hidden REQ-series-014.S2                   | shown REQ-series-015.S3    | hidden, points to Rework REQ-series-015.S3 | shown REQ-series-015.S3    | none REQ-series-015.S3                                                         |
| any state, an action pending | disabled REQ-series-015.S7                 | disabled REQ-series-015.S7                 | disabled REQ-series-015.S7 | disabled REQ-series-015.S7                 | disabled REQ-series-015.S7 | unchanged REQ-series-015.S7                                                    |

---

## Concurrency

**Baseline (binding, from Channel design): the owner's action always wins.** Every job-side write is a compare-and-set on the expected state and the current run id. If it updates 0 rows, the run was superseded: it ends `cancelled` and writes nothing more. Stage 2 is the first stage where a job writes, so this section owns those rules (Channel design → "Binding on Stage 2+").

Rules the implementation must follow (they are what the scenarios check, not a choice of mechanism):

1. **Intent only, decided under the lock** (`REQ-series-017` M1). Every owner write is one repository method of design → Repository port. The service passes the caller's intent; the repository locks the series row, reads, validates, derives and writes. The service makes no decision from a read taken before the lock; reads after the write only build the response.
2. **Job writes are compare-and-set** (`REQ-series-016` M1, M4): `WHERE id = $s AND active_run_id = $r AND plan_status = 'drafting'`. Materialize takes that lock before it touches `episodes`. 0 rows = superseded.
3. **Event appends are compare-and-set** (`REQ-series-016` M2): append only when the run is not terminal, under the `runs` row lock. 0 rows = superseded. So a run never gets an event after its terminal event.
4. **A superseded job stops quietly** (`REQ-series-016` M3): no further node, no write, no event, no `failed`, and the BullMQ job completes (no retry). A job whose run is terminal at pickup does nothing (M5).
5. **Owner supersede = cancel in the same transaction** (`REQ-series-009` M3, `REQ-series-018` M1): rework and delete set the old run `cancelled` and append its `cancelled` event in their own transaction, so the UI is true the moment they answer. The `cancel` control on Redis only makes a running worker stop sooner; correctness never depends on it.
6. **Side effects after commit** (`REQ-series-017` M2): enqueue, event publish and cancel control happen after the commit. A failed enqueue is closed by `failQueuedRun` / `revertApprove` (M4), never left drafting.
7. **One run per attempt** (`REQ-series-011` M2): start, rework and retry each create a new run id; approve resumes the same run. Deterministic job ids (`REQ-series-017` M3) make a redelivered job the same job.
8. **The page shows the server** (`REQ-series-014` M3, `REQ-series-015` M3, M7).

### Concurrency matrix

Every ordered pair of series writes, for the case where write **A** is _held at its lock_ and write **B** runs and commits in that time; then A goes on. Writes on the same series:

- U = `update` (metadata) · S = `startPlan` · A = `approvePlan` · W = `reworkPlan` · T = `retryPlanTask` · X = `delete`
- J = a job series write of the active run `r` (draft save, proposed, failed, rejected reset) · M = materialize of `r` · E = an event append of `r`

What each write decides from and writes, all on the locked row:

| Write | Allowed when (locked row)                          | Writes                                                                  |
| ----- | -------------------------------------------------- | ----------------------------------------------------------------------- |
| U     | the row exists                                     | metadata, `updated_at`                                                  |
| S     | `none` or `failed`; channel plan valid             | new run + `queued`; plan columns (drafting, new run, new thread)        |
| A     | `proposed`, review passed, run `awaiting_approval` | `plan_status = drafting`                                                |
| W     | `proposed`, `approved`, `failed`, `drafting`       | cancels the active run (row + event); new run + `queued`; plan columns  |
| T     | `failed` by a task failure                         | new run + `queued`; plan columns (keeps thread)                         |
| X     | the row exists                                     | cancels the active run; deletes the series, its episodes and value rows |
| J     | `active_run_id = r`, `drafting`                    | plan columns of the job's result                                        |
| M     | `active_run_id = r`, `drafting`                    | `planned` episodes; `approved`                                          |
| E     | run `r` not terminal                               | one `run_events` row; `runs.status`                                     |

A cell is **safe** when B writes nothing A decides from and the two write disjoint data (`updated_at` excepted). `n/a` cells have no state in which both writes are allowed. Every other cell names its scenario (Postgres, controlled interleaving).

| A held ↓ \ B commits → | U                                                                | S                                       | A                                                | W                                              | T                                       | X                                            | J                                                                           | M                                                                       | E                                                                   |
| ---------------------- | ---------------------------------------------------------------- | --------------------------------------- | ------------------------------------------------ | ---------------------------------------------- | --------------------------------------- | -------------------------------------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------- |
| **U**                  | each field: A's value; other fields both kept REQ-series-017.S10 | safe: disjoint columns                  | safe: disjoint columns                           | safe: disjoint columns                         | safe: disjoint columns                  | A `NOT_FOUND` REQ-series-017.S13             | A writes metadata only; J's state kept REQ-series-017.S11                   | same: M's state and episodes kept REQ-series-017.S11                    | safe: different table                                               |
| **S**                  | A's payload has B's metadata REQ-series-017.S4                   | A `CONFLICT`, one run REQ-series-017.S1 | n/a: S needs `none`/`failed`, A needs `proposed` | A `CONFLICT` REQ-series-017.S2                 | A `CONFLICT` REQ-series-017.S2          | A `NOT_FOUND`, no run REQ-series-017.S3      | n/a: J needs `drafting`, which S refuses                                    | n/a: same                                                               | n/a: no run of the series is live while S is allowed                |
| **A**                  | safe: disjoint columns                                           | n/a: S not allowed in `proposed`        | A `CONFLICT`, one resume REQ-series-008.S4       | A `CONFLICT`, no resume REQ-series-017.S5      | n/a: T needs `failed`                   | A `NOT_FOUND` REQ-series-017.S3              | n/a: the run is paused; J of an older run fails its own check               | n/a: same                                                               | n/a: the paused run appends nothing                                 |
| **W**                  | A's payload has B's metadata REQ-series-017.S4                   | A supersedes B's run REQ-series-017.S7  | A supersedes the resumed run REQ-series-017.S7   | A supersedes B's run REQ-series-017.S7         | A supersedes B's run REQ-series-017.S7  | A `NOT_FOUND`, no run REQ-series-017.S3      | A's `previousPlan` is J's plan REQ-series-017.S4                            | A's `previousPlan` / `lockedEpisodes` from M's commit REQ-series-017.S4 | safe: A's `cancelled` takes the next seq under the same `runs` lock |
| **T**                  | safe: the retry payload has no metadata                          | A `CONFLICT` REQ-series-017.S6          | n/a: A needs `proposed`                          | A `CONFLICT` REQ-series-017.S6                 | A `CONFLICT`, one run REQ-series-011.S4 | A `NOT_FOUND` REQ-series-017.S3              | n/a: no live run while `failed`                                             | n/a: same                                                               | n/a: same                                                           |
| **X**                  | safe: the delete removes the row with B's change                 | A cancels B's run REQ-series-017.S12    | A cancels the resumed run REQ-series-017.S12     | A cancels B's run REQ-series-017.S12           | A cancels B's run REQ-series-017.S12    | A `NOT_FOUND` REQ-series-017.S13             | safe: J does not change the active run; A cancels it and deletes            | safe: the cascade removes M's episodes; A cancels the run               | safe: A's `cancelled` takes the next seq                            |
| **J**                  | safe: J writes plan columns only                                 | n/a: S refuses `drafting`               | n/a: A needs `proposed`                          | J 0 rows, job stops REQ-series-016.S1          | n/a: T needs `failed`                   | J 0 rows, job stops REQ-series-016.S2        | n/a: one worker runs a run's tasks in order; an older run's J is the W cell | n/a: same                                                               | safe: different table                                               |
| **M**                  | safe: disjoint columns                                           | n/a: S refuses `drafting`               | n/a: A needs `proposed`                          | M 0 rows, episodes unchanged REQ-series-016.S3 | n/a: T needs `failed`                   | M 0 rows, nothing inserted REQ-series-016.S4 | n/a: sequential within a run                                                | n/a: sequential within a run                                            | safe: different table                                               |
| **E**                  | safe: different table                                            | n/a: S refuses a live run               | n/a: the paused run appends nothing              | E refused, job stops REQ-series-016.S5         | n/a: no live run while `failed`         | E refused REQ-series-016.S6                  | n/a: sequential within a run                                                | n/a: sequential within a run                                            | n/a: one appender per run                                           |

The matrix has 81 ordered pairs: 35 have an owner-visible outcome and name a scenario; 17 are safe for the reason given; 29 are `n/a`. Pairs across two series never interact (different rows). Channel writes racing a plan action: `beginPlanRun` reads the channel `FOR SHARE`, so a channel plan save waits for it or is waited for (Channel's `REQ-channel-025` applies to the channel side).

---

## Cross-cutting v3 requirements

| v3 requirement                                                                                                                  | In scope here     | Satisfied by                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `[REQ-no-lost-work]` — concurrent work, the owner's edits included, never overwrites or loses another's                         | yes               | REQ-series-016 (job writes are compare-and-set; superseded runs write nothing), REQ-series-017 (owner actions decide under the lock; the Concurrency matrix covers every pair), REQ-series-001 N2 (update writes metadata only), REQ-series-009 M4/N2 (kept episodes), REQ-series-019 (one port, same semantics)                                                       |
| `[REQ-proposed-approved]` — everything produced is proposed until approved; later steps build on proposed work                  | yes (series plan) | REQ-series-005 (proposed / agent-approved), REQ-series-008 (approve, approving, one resume), REQ-series-007 (no approval without a passed checklist)                                                                                                                                                                                                                   |
| `[RULE-steps-shown]` / `[REQ-no-dead-items]` — every step and its state is shown; nothing shows as running when nothing runs it | yes               | REQ-series-011 (exact failed task; Retry re-runs only it on a new run), REQ-series-010 / REQ-series-015 (live steps of the active run, reconnect), REQ-series-009 M3 and REQ-series-018 (rework and delete close the active run, running or paused), REQ-series-017 M4 (a failed enqueue never leaves `drafting`), REQ-series-016 N2 (no event after the terminal one) |
| `[REQ-action-feedback]` — every action answers at once, then says whether it worked                                             | yes               | REQ-series-013, REQ-series-014 M3, REQ-series-015 M6, M7 (pending → success / error; `saved, but refresh failed`)                                                                                                                                                                                                                                                      |
| `[REQ-easy-ui]` — what it shows is always true                                                                                  | yes               | REQ-series-014 N2 (no optimistic approve), REQ-series-015 N1–N4 (no Retry for checklist failures, no old run's events, no duplicates, no false failure), REQ-series-007 N2 (no stale review run), REQ-series-008 N3                                                                                                                                                    |
| `[RULE-checklist-gate]` — a hand-off waits for an approved review                                                               | yes               | REQ-series-007 (exhausted checklist: no approval, no episodes, no Retry), REQ-series-005 N2, REQ-series-014 (only the series' own checklist)                                                                                                                                                                                                                           |
| `[REQ-review-anytime]` — from any step the owner can review and rework                                                          | yes (series plan) | REQ-series-009 (rework from `proposed`, `approved`, `failed` and `drafting`), REQ-series-015 M5                                                                                                                                                                                                                                                                        |
