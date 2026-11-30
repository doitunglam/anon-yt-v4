# Tasks: Series (Stage 2 Core Rebuild)

Ordered implementation plan for `feature/series` (stacked on `feature/channel`), aligned with `docs/architecture-design.md` (Delivery plane) and `AGENTS.md`.

---

## 1. `contract+red` — Contract, Migration & Failing REQ-Tagged Tests

- **Depends on**: none (spec frozen)
- **Requirements**: `REQ-series-001` through `REQ-series-015`
- **Allowed paths**:
  - `packages/contract/src/**`
  - `packages/contract/openapi.json`
  - `packages/agent-events/src/**`
  - `apps/api/src/infrastructure/db/schema.ts`
  - `apps/api/drizzle/**`
  - `apps/api/src/domain/**/*.test.ts`
  - `apps/api/src/application/**/*.test.ts`
  - `apps/api/src/interface/**/*.test.ts`
  - `packages/domain-agent/src/**/*.test.ts`
  - `apps/worker/src/**/*.test.ts`
  - `apps/web/src/test/**`
  - `apps/web/src/features/series-list/**/*.test.tsx`
  - `apps/web/src/features/series-detail/**/*.test.tsx`
- **Checklist**:
  - [ ] Add Series, SeriesPlan, PlanEpisodeIdea, ChecklistItemResult, ReviewRound, PlanReviewRun, PlannedEpisode, and `series.*` input/output Zod schemas to `packages/contract/src/series-schemas.ts` (re-exported from `packages/contract/src/index.ts`).
  - [ ] Add optional `failedTask: z.string().optional()` to `FailedEventSchema` in `packages/contract/src/events.ts`.
  - [ ] Add `contract.series` procedures (`list`, `create`, `get`, `update`, `delete`, `startPlan`, `approvePlan`, `reworkPlan`, `retryPlanTask`, `planEvents`) to `packages/contract/src/contract.ts`.
  - [ ] Regenerate `packages/contract/openapi.json` and add `[REQ-series-*]` contract schema tests in `packages/contract/src/series-schemas.test.ts`.
  - [ ] Add `series-plan:start`, `series-plan:resume`, and `series-plan:retry` BullMQ job payload schemas and constants in `packages/agent-events/src/channels.ts` (re-exported from `index.ts`).
  - [ ] Add `seriesTable` and `episodesTable` (with cascade FKs and indexes) to `apps/api/src/infrastructure/db/schema.ts` and generate the Drizzle migration under `apps/api/drizzle/`.
  - [ ] Write failing tests tagged `[REQ-series-001]`..`[REQ-series-004]`, `[REQ-series-008]`..`[REQ-series-011]` for `SeriesService`, `ChannelsService` (real activity summary), and `SeriesController` (failing on assertions or `NotImplemented` stubs, never syntax/import errors).
  - [ ] Write failing tests tagged `[REQ-series-005]`..`[REQ-series-009]`, `[REQ-series-011]`, `[REQ-series-012]` for the `series-plan` LangGraph (`packages/domain-agent`) and worker dispatch/retry/restart (`apps/worker`).
  - [ ] Update `apps/web/src/test/mock-api.ts` with `series` mock handlers (including async-iterable `planEvents`) and write failing component tests tagged `[REQ-series-013]`, `[REQ-series-014]`, `[REQ-series-015]` for `ChannelSeriesSection` and `SeriesDetailPage`.
- **Verify**:
  - `pnpm --filter @aio/contract test && pnpm --filter @aio/contract build && pnpm --filter @aio/agent-events test && pnpm --filter @aio/agent-events build` passes.
  - New API, domain-agent, worker, and web `[REQ-series-*]` tests fail on assertions (red phase verified).

---

## 2. `green-api` — NestJS API, Series Domain & Drizzle Repository

- **Depends on**: `1. contract+red`
- **Requirements**: `REQ-series-001`, `REQ-series-002`, `REQ-series-003`, `REQ-series-004`, `REQ-series-008`, `REQ-series-009`, `REQ-series-010`, `REQ-series-011`
- **Allowed paths**:
  - `apps/api/src/domain/**` (excluding `*.test.ts`)
  - `apps/api/src/application/**` (excluding `*.test.ts`)
  - `apps/api/src/infrastructure/**` (excluding `schema.ts` and `drizzle/**`)
  - `apps/api/src/interface/**` (excluding `*.test.ts`)
- **Checklist**:
  - [ ] Add `SERIES_PLAN_DEFAULT_CHECKLIST` to `series-plan` in `apps/api/src/domain/output-kinds.ts` (without breaking any Stage 1 tests).
  - [ ] Implement pure domain module `apps/api/src/domain/series.ts` (entities, status transition guards, domain errors: `SeriesNotFoundError`, `InvalidSeriesInputError`, `SeriesPlanNotReadyError`, `SeriesPlanConflictError`) and extend `apps/api/src/domain/ports.ts` with `SeriesRepository` and `JobQueue` methods (`enqueueSeriesPlanStart`, `enqueueSeriesPlanResume`, `enqueueSeriesPlanRetry`).
  - [ ] Implement `DrizzleSeriesRepository` in `apps/api/src/infrastructure/db/drizzle-series.repository.ts` (CRUD, cascade cleanup of `custom_field_values` on series delete, channel activity aggregation) and extend `BullMqJobQueue` in `apps/api/src/infrastructure/queue/`.
  - [ ] Implement `SeriesService` in `apps/api/src/application/series.service.ts` (CRUD, Stage 1 output-plan validation gate, lean channel brief + `givenTo` series custom-field projection, `startPlan`, `approvePlan`, `reworkPlan`, `retryPlanTask`, and resumable SSE `streamPlanEvents`).
  - [ ] Update `ChannelsService` in `apps/api/src/application/channels.service.ts` so `ChannelActivitySummary` reflects real `drafting` / `proposed` series counts per channel.
  - [ ] Implement `SeriesController` in `apps/api/src/interface/series.controller.ts` using `@Implement(contract.series.*)`, map new domain errors in `errors.ts`, and wire providers/tokens in `tokens.ts` and `app.module.ts`.
  - [ ] Ensure every locked `[REQ-series-*]` API test and all Stage 1 `[REQ-channel-*]` tests pass without editing any test file.
- **Verify**:
  - `pnpm --filter @aio/api typecheck && pnpm --filter @aio/api test && pnpm --filter @aio/api build`

---

## 3. `green-worker` — LangGraph Series-Plan Review Loop & BullMQ Worker

- **Depends on**: `1. contract+red`
- **Requirements**: `REQ-series-005`, `REQ-series-006`, `REQ-series-007`, `REQ-series-008`, `REQ-series-009`, `REQ-series-010`, `REQ-series-011`, `REQ-series-012`
- **Allowed paths**:
  - `packages/domain-agent/src/**` (excluding `*.test.ts`)
  - `apps/worker/src/**` (excluding `*.test.ts`)
- **Checklist**:
  - [ ] Implement `SeriesPlannerModelPort`, `SeriesPlanPersistencePort`, `SERIES_PLAN_DEFAULT_CHECKLIST`, and deterministic `FakeSeriesPlannerModel` in `packages/domain-agent/src/series-plan/` (never calling any paid LLM).
  - [ ] Implement versioned `buildSeriesPlanGraph` (`SERIES_PLAN_GRAPH_VERSION = '1.0.0'`) in `packages/domain-agent/src/series-plan/graph.ts` with nodes `draft` (`series.plan.draft`), `measure` (`series.plan.measure`), `review` (`series.plan.review`), `revise` (`series.plan.revise`), `approval_gate` (`series.plan.approval_gate` using `interrupt()`), and `materialize` (`series.plan.materialize`).
  - [ ] Export `series-plan` graph, ports, fake model, and constants from `packages/domain-agent/src/index.ts`.
  - [ ] Implement `SeriesPlanStore` in `apps/worker/src/series-plan-store.ts` (persisting drafted plan, `plan_status`, `plan_review_run`, `failed_task`, `failed_error`, and transactional episode materialization replacing only `status = 'planned'` rows).
  - [ ] Extend `apps/worker/src/worker.ts` to handle `series-plan:start`, `series-plan:resume`, and `series-plan:retry` (resuming from `PostgresSaver` checkpoint on `thread_id: runId`), emitting `AgentEvent`s with `failedTask` on failure and PII-safe OTel spans.
  - [ ] Ensure all locked `[REQ-series-*]` domain-agent & worker tests and existing skeleton tests pass without editing any test file.
- **Verify**:
  - `pnpm --filter @aio/domain-agent typecheck && pnpm --filter @aio/domain-agent test && pnpm --filter @aio/domain-agent build && pnpm --filter @aio/worker typecheck && pnpm --filter @aio/worker test && pnpm --filter @aio/worker build`

---

## 4. `green-web` — Series List, Detail UI, Scoped Checklist & Live SSE Progress

- **Depends on**: `1. contract+red`
- **Requirements**: `REQ-series-013`, `REQ-series-014`, `REQ-series-015`
- **Allowed paths**:
  - `apps/web/src/features/series-list/**` (excluding `*.test.tsx`)
  - `apps/web/src/features/series-detail/**` (excluding `*.test.tsx`)
  - `apps/web/src/routes/**`
  - `apps/web/src/routeTree.gen.ts`
  - `apps/web/src/shared/styles/**`
- **Checklist**:
  - [ ] Implement `features/series-list/ChannelSeriesSection.tsx` (+ `index.ts`): queries `series.list({ channelId })`, renders series cards (title link, plan status badge, planned episode count, failed task indicator) and "New series" form using `useActionToast`.
  - [ ] Implement `features/series-detail/SeriesDetailPage.tsx` (+ `index.ts`): queries `series.get` and `channels.get`, subscribes to `series.planEvents` over SSE while `drafting`, renders Header (edit/delete), Live Progress / Failure Banner (exact `failedTask` + `failedError` + targeted **Retry** button), Series Plan Card (Generate / Approve / Rework with channel readiness refusal when invalid), Scoped Checklist Card (only this series' checklist), Planned Episodes Card (ordered `#1..N`, `Planned` badge, no production triggers), and Series Custom Fields Card (`channels.setFieldValues` + `useActionToast`).
  - [ ] Update `apps/web/src/routes/channels/$channelId.tsx` to compose `<ChannelDetailPage />` and `<ChannelSeriesSection />` without cross-feature imports; add `apps/web/src/routes/channels/$channelId_.series.$seriesId.tsx` rendering `<SeriesDetailPage />`; regenerate `apps/web/src/routeTree.gen.ts`.
  - [ ] Ensure every locked `[REQ-series-013]`..`[REQ-series-015]` web test and all Stage 1 `[REQ-channel-*]` web tests pass without editing any test file.
- **Verify**:
  - `pnpm --filter @aio/web typecheck && pnpm --filter @aio/web test && pnpm --filter @aio/web build`

---

## 5. `verify` — Review, Coverage Check & Full Monorepo Verification

- **Depends on**: `2. green-api`, `3. green-worker`, `4. green-web`
- **Requirements**: `REQ-series-001` through `REQ-series-015`
- **Allowed paths**: read-only review (no product code edits)
- **Checklist**:
  - [ ] Verify every requirement `REQ-series-001` through `REQ-series-015` has at least one passing `[REQ-series-NNN]`-tagged test.
  - [ ] Verify layer boundaries (`AGENTS.md`): `packages/contract` imports only `zod` / `@orpc/*`, `apps/api/src/domain` imports no NestJS/Drizzle/LangChain, `packages/domain-agent` nodes call tools/models only through domain ports, `apps/web/src/features/*` do not import each other, and only `apps/web/src/shared/api` imports the oRPC client.
  - [ ] Verify no paid LLM calls, no hard-coded ports, and no raw prompts/plan text in OTel spans.
  - [ ] Run full verification suite (`pnpm verify` and `pnpm lint` / `pnpm format:check`).
  - [ ] Open PR `feature/series` → `develop` (or stacked on `feature/channel`) with requirement coverage evidence bundle referencing `doitunglam/anon-yt-v4#2`.
- **Verify**:
  - `pnpm verify && pnpm lint && pnpm format:check`

---

## ROOT-FIX round 2 (verify findings B1–B7)

- **Requirements**: `REQ-series-011` M5, M6, N5 (B5), `REQ-series-015` M4, M6, M8–M11, N5, N6 (B1, B6, B7), `REQ-series-016` M3, M6, N5 (B2), `REQ-series-020` (B3), `REQ-series-021` (B4, stalled jobs); docs/spec-standard.md §5 (migrations)
- **Red (done in the spec + red commit)**: scenarios `REQ-series-011.S5`–`S7`, `REQ-series-015.S9`–`S13`, `REQ-series-016.S9`, `S10`, `REQ-series-020.S1`–`S4`, `REQ-series-021.S1`–`S4`; `scripts/migrations-check.mjs` with its tests; journal `when` of 0004–0006 corrected (SQL byte-identical).
- **Green checklist**:
  - [ ] Worker: one transaction (series row lock, then runs row lock, compare-and-set on both) for failed + `failed`, proposed + `awaiting_approval`, materialize + `completed`, rejected reset + `cancelled` (`REQ-series-020`).
  - [ ] Worker: claim = first append is compare-and-set on the expected run status; `ensureRunRow` inserts only; redelivered jobs are no-ops (`REQ-series-021` M1–M3).
  - [ ] Worker: swallow refused appends / 0-row writes in every `catch` and abort path (`REQ-series-016` M6).
  - [ ] Worker: `seriesPlanWorkerOptions(config)` with `maxStalledCount: 0`; `QueueEvents` `failed` → `SeriesPlanStore.failAbandonedRun` (`REQ-series-021` M4, M5).
  - [ ] API + agent-events + worker: store the start input with each run; retry payload `startInput`; a retry job on an empty plan thread runs from it (`REQ-series-011` M5, M6).
  - [ ] Web: per-run highest seq kept across approve; drop seq ≤ seen; `awaiting_approval` ends live updates only when the re-read says so; reconnect with backoff and `Reconnecting to live updates…`; every action control disabled while any action is pending (`REQ-series-015`).
- **Verify**: `pnpm verify` (includes `migrations-check`).

---

## ROOT-FIX round 3 (round-2 verify findings D1–D3, N-1–N-3, all blocking)

- **Requirements**: `REQ-series-021` M7–M11, N2–N7 (D1, N-1, N-3), `REQ-series-011` M5, N6 and `REQ-series-019` M3, N1 and `REQ-series-017` M6, N4 (D2), `REQ-series-015` M4, M12, N6, N7 (D3, N-2); design.md → Definitions (Agreement tightened, Owner's decision, Stall reason, Start input, Claim failure), state tables and Concurrency rules 11–13
- **Red (done in the spec + red commit)**: scenarios `REQ-series-011.S8`, `REQ-series-015.S14`, `S15`, `REQ-series-017.S14`, `REQ-series-019.S2`, `REQ-series-021.S5`–`S8`; the worker test helper `agrees()` now counts `drafting` + `awaiting_approval` only for a run whose Approve committed. The API and worker `WriteGate` gain `failNext` (fail exactly one chosen statement).
- **Green checklist**:
  - [ ] Worker: a retry of `series.plan.materialize` resumes the plan thread with `{ approved: true }` when it is at the `approval_gate` interrupt, or continues from the checkpoint; it never emits `awaiting_approval` (`REQ-series-021` M7, N4).
  - [ ] Worker: `failAbandonedRun` of a resume job also closes an approving run still `awaiting_approval` (M8); `failedError` says "worker stopped" only for the stall reason, else `The job failed while running <task>: <reason>` (M10).
  - [ ] Worker: `loadWorkerConfig` refuses `WORKER_LOCK_DURATION_MS < 10000`; `seriesPlanWorkerOptions` returns `lockRenewTime` (≤ half of `lockDuration`) and `stalledInterval`, and `startAgentWorker` uses them (M9).
  - [ ] Worker: a claim that throws (not superseded) fails the run and the series in one transaction, or rejects without writing (M11).
  - [ ] API: `beginPlanRun` / `beginRetry` write the start input into the seq-1 `queued` event in their transaction on both backends; remove `saveRunStartInput`; any failure after the commit and before a successful enqueue calls `failQueuedRun` (`REQ-series-011` M5, `REQ-series-017` M6, `REQ-series-019` M3).
  - [ ] Web: drop the `opened && received === 0` return; reset the backoff only after a stream delivered an event; ignore events of another run and re-read the series (`REQ-series-015` M4, M12).
- **Verify**: `pnpm verify`.

---

## ROOT-FIX round 4 (round-3 verify findings D4, D5, both blocking)

- **Requirements**: `REQ-series-021` M12, M13, N8, N9 (D4), `REQ-series-017` M7, N5 (D5); design.md → Definitions (Approved run), Concurrency rules 11 and 12, state tables
- **Red (done in the spec + red commit)**: scenarios `REQ-series-021.S9` (worker, Postgres, real handler and store) and `REQ-series-017.S15` (API, real service and Drizzle on Postgres).
- **Green checklist**:
  - [ ] Worker: `SeriesPlanStore.markFailed` derives `failedTask` under the series and `runs` locks: an approved run (approving, or with a `resumed` event) fails on `series.plan.materialize`, whatever the handler passes; the handler no longer falls back to `series.plan.draft` for a resume job (`REQ-series-021` M12, N8).
  - [ ] Worker: a retry of `series.plan.materialize` resumes with `Command({ resume: { approved: true } })` even when the plan thread holds no pending resume value (M13, N9).
  - [ ] API: `publishPlanRun` and `retryPlanTask` keep the first failure's reason; when `failQueuedRun` throws, retry it with that same reason (log the recording failure), and answer the first error (`REQ-series-017` M7, N5).
- **Verify**: `pnpm verify`.

---

## ROOT-FIX round 5 (round-4 verify findings D6, D7, D8, all blocking)

- **Requirements**: `REQ-series-011` M7, N7 (and `REQ-series-021` M13, N9) (D6), `REQ-series-017` M7, M8, N6 (D7), `REQ-series-015` M13, N8 (D8); design.md → Definitions, State × action tables, Concurrency rules 10–12
- **Red (done in the spec + red commit)**: scenarios `REQ-series-011.S9` (worker, Postgres, real handler and store), `REQ-series-017.S16` (API, real service and Drizzle on Postgres with in-process event bus and `streamPlanEvents`), and `REQ-series-015.S16` (web, `SeriesDetailPage` error-path refresh).
- **Green checklist**:
  - [ ] Worker: remove `.catch(() => undefined)` on `deps.checkpointer.getTuple(...)` in `apps/worker/src/series-plan-handler.ts` (and ensure no read error is turned into a default that changes which path the job takes), so a checkpointer read error propagates to `markFailed` and records `failed` on the retried task (`series.plan.materialize` for an approved run) (`REQ-series-011` M7, N7).
  - [ ] API: in `SeriesService.publishPlanRun` and `SeriesService.retryPlanTask`, guard the `finally` cleanup retry with `firstErrorMessage !== null`, capture the returned `failedEvent`, and publish it via `this.deps.eventBus.publishEvent(failedEvent)` (best-effort) so live `streamPlanEvents` subscribers terminate (`REQ-series-017` M7, M8, N6).
  - [ ] Web: after ANY series action returns an error in `SeriesDetailPage.tsx`, call `refreshAfterAction()` so the page shows the server's current state (and report if the re-read also fails) (`REQ-series-015` M13, N8).
- **Verify**: `pnpm verify`.
