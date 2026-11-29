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
     - If `approver === 'owner'`: the graph persists `planStatus = 'proposed'` and calls `interrupt(approvalRequest)`, emitting `awaiting_approval`. Calling `series.approvePlan` enqueues `series-plan:resume`, which runs `Command({ resume: { approved: true, note } })` → `materialize` node → sets `planStatus = 'approved'` and creates the `episodes` rows.
     - If `approver === 'agent'`: the graph skips `interrupt()` and routes directly to `materialize`, setting `planStatus = 'approved'` and creating the `episodes` rows immediately.

3. **Targeted Task Retry (`[RULE-steps-shown]`)**
   - `[RULE-steps-shown]` requires that a failure names the exact task that failed and Retry re-runs only that task, never the whole pipeline from the start.
   - **Resolution**: Every LangGraph node in `series-plan` has a canonical task name (`series.plan.draft`, `series.plan.measure`, `series.plan.review`, `series.plan.revise`, `series.plan.materialize`).
     - On a runtime error inside any node, the worker catches it, emits `failed` with `{ error, failedTask }`, and writes `plan_status = 'failed'`, `failed_task`, and `failed_error` to `series`. Because LangGraph checkpoints state after each completed node in `PostgresSaver`, `series.retryPlanTask` invokes `graph.invoke(null, { configurable: { thread_id: runId } })`, which resumes from the checkpoint immediately before `failedTask` and re-executes only `failedTask` and downstream nodes.
     - On a checklist-exhausted stop (`maxRounds` reached with unticked items), `failedTask` is `'series.plan.review'`; `series.retryPlanTask` resumes from the checkpoint with one additional review/revise round (`Command({ resume: { retryReview: true } })` or state update via `graph.updateState` before resuming) so it revises the existing draft without redoing the initial `draft` node.

4. **Deterministic Fake Model Behavior for Testing**
   - `AGENTS.md` mandates a deterministic/fake chat model in local dev and tests (never a paid LLM).
   - **Resolution**: `FakeSeriesPlannerModel` implements `SeriesPlannerModelPort` deterministically from `(series.title, series.topic, episodeCount, channelBrief, customFields, ownerNotes, round)`:
     - On round 1, if `topic` (or a test directive / default mode) triggers a revision pass (e.g., default behavior produces a draft with 1 intentional checklist gap on round 1 when `simulateRevision` or a deterministic rule applies, or configurable via constructor options for unit tests), the reviewer marks that item unticked, the `revise` node fixes it on round 2, and round 2 ticks all items — proving the full `draft → review → revise → review` loop deterministically.
     - Special test directives on `SeriesPlannerModelPort` (or mock injection in tests) allow simulating a single-task failure (e.g. failing `series.plan.review` once and succeeding on retry) and an unfixable checklist failure (exhausting `maxRounds`).

5. **Rework While Episodes Exist (`[DES-one-chain]`, `[PRM-series-revise]`)**
   - Reworking a series plan replaces only unstarted (`status = 'planned'`) episodes once the new plan is approved; any episode whose `status !== 'planned'` (for Stage 4 forward compatibility) is passed to the planner as "keep and do not repeat" and left untouched during materialization.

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

| Column            | SQL Type      | Constraints                                          | Notes                                                                       |
| ----------------- | ------------- | ---------------------------------------------------- | --------------------------------------------------------------------------- |
| `id`              | `text`        | `PRIMARY KEY`                                        | Generated via `EntityIdGenerator` (e.g. UUID).                              |
| `channel_id`      | `text`        | `NOT NULL REFERENCES channels(id) ON DELETE CASCADE` | Owning channel.                                                             |
| `title`           | `text`        | `NOT NULL`                                           | Trimmed, 1–160 chars.                                                       |
| `topic`           | `text`        | `NOT NULL DEFAULT ''`                                | Seed prompt / topic direction (≤ 2000 chars).                               |
| `episode_count`   | `integer`     | `NOT NULL DEFAULT 5`                                 | Target number of planned episodes (1–20).                                   |
| `plan_status`     | `text`        | `NOT NULL DEFAULT 'none'`                            | `'none' \| 'drafting' \| 'proposed' \| 'approved' \| 'failed'`.             |
| `plan`            | `jsonb`       | `NULL`                                               | `SeriesPlan \| null` (`{ premise, promise, episodes: PlanEpisodeIdea[] }`). |
| `plan_review_run` | `jsonb`       | `NULL`                                               | `PlanReviewRun \| null` (`{ passed, rounds: ReviewRound[] }`).              |
| `active_run_id`   | `text`        | `NULL REFERENCES runs(id) ON DELETE SET NULL`        | Latest `runs.id` for SSE streaming, approve resume, and retry.              |
| `failed_task`     | `text`        | `NULL`                                               | Exact canonical task name when `plan_status = 'failed'`.                    |
| `failed_error`    | `text`        | `NULL`                                               | Human-readable failure reason when `plan_status = 'failed'`.                |
| `created_at`      | `timestamptz` | `NOT NULL DEFAULT now()`                             | —                                                                           |
| `updated_at`      | `timestamptz` | `NOT NULL DEFAULT now()`                             | Updated on every write.                                                     |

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

| Procedure              | Method & Path                          | Input                                         | Output                                          | Purpose                                                                                                  |
| ---------------------- | -------------------------------------- | --------------------------------------------- | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `series.list`          | `GET /channels/{channelId}/series`     | `{ channelId }`                               | `SeriesSummarySchema[]`                         | List all series belonging to a channel.                                                                  |
| `series.create`        | `POST /channels/{channelId}/series`    | `{ channelId, title, topic?, episodeCount? }` | `SeriesDetailSchema`                            | Create a new series under a channel.                                                                     |
| `series.get`           | `GET /series/{seriesId}`               | `{ seriesId }`                                | `SeriesDetailSchema`                            | Full series detail, plan, scoped review run, planned episodes, and series custom fields.                 |
| `series.update`        | `PATCH /series/{seriesId}`             | `{ seriesId, title?, topic?, episodeCount? }` | `SeriesDetailSchema`                            | Update series metadata.                                                                                  |
| `series.delete`        | `DELETE /series/{seriesId}`            | `{ seriesId }`                                | `OkOutputSchema`                                | Delete series, cascading planned episodes and series/episode custom field values.                        |
| `series.startPlan`     | `POST /series/{seriesId}/plan`         | `{ seriesId }`                                | `{ runId: string, series: SeriesDetailSchema }` | Validate channel output plan readiness and enqueue a `series-plan:start` job.                            |
| `series.approvePlan`   | `POST /series/{seriesId}/plan/approve` | `{ seriesId, note? }`                         | `{ ok: boolean, runId: string }`                | Approve a `proposed` plan (enqueues `series-plan:resume` to materialize planned episodes).               |
| `series.reworkPlan`    | `POST /series/{seriesId}/plan/rework`  | `{ seriesId, notes }`                         | `{ runId: string, series: SeriesDetailSchema }` | Cancel any paused run and enqueue a rework `series-plan:start` job with owner notes and locked episodes. |
| `series.retryPlanTask` | `POST /series/{seriesId}/plan/retry`   | `{ seriesId }`                                | `{ runId: string, failedTask: string }`         | Re-enqueue targeted `series-plan:retry` for the exact `failedTask` on the failed run.                    |
| `series.planEvents`    | `GET /series/{seriesId}/plan/events`   | `{ seriesId, afterSeq? }`                     | `eventIterator(AgentEventSchema)`               | Resumable SSE stream of the series' active plan job events.                                              |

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
  - Uses `thread_id: runId` in `PostgresSaver` (`langgraph` schema) for durable pause/resume and checkpointed retry.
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
