# Tasks: Playbook (Stage 3 Core Rebuild)

Ordered implementation plan for `feature/playbook` (stacked on `feature/series`), aligned with `docs/architecture-design.md` (Delivery plane) and `AGENTS.md`.

---

## 1. `contract+red` — Contract, Migration, Remotion Dependency & Failing REQ-Tagged Tests

- **Depends on**: none (spec frozen)
- **Requirements**: `REQ-playbook-001` through `REQ-playbook-015`
- **Allowed paths**:
  - `packages/contract/src/**`
  - `packages/contract/openapi.json`
  - `packages/agent-events/src/**`
  - `apps/api/src/infrastructure/db/schema.ts`
  - `apps/api/drizzle/**`
  - `apps/api/src/domain/**/*.test.ts`
  - `apps/api/src/application/**/*.test.ts`
  - `apps/api/src/infrastructure/**/*.test.ts`
  - `apps/api/src/interface/**/*.test.ts`
  - `packages/domain-agent/src/**/*.test.ts`
  - `apps/worker/src/**/*.test.ts`
  - `apps/web/package.json`
  - `pnpm-lock.yaml`
  - `apps/web/src/test/**`
  - `apps/web/src/features/playbook-list/**/*.test.tsx`
  - `apps/web/src/features/playbook-detail/**/*.test.tsx`
- **Checklist**:
  - [ ] Add Playbook Zod schemas (`EvidenceTypeSchema`, `MoveCarriesSchema`, `MoveFamilySchema`, `MaterialKindSchema`, `BeatAnchorKindSchema`, `TimingTokenSchema`, `MoveVersionStatusSchema`, `MoveBuildStatusSchema`, `PlaybookMoveTaskNameSchema`, `MoveSlotSchema`, `MoveBeatSchema`, `MoveSlotFillSchema`, `BeatAnchorSchema`, `MoveSampleSchema`, `MoveReviewRunSchema`, `MoveCardSchema`, `MoveVersionDetailSchema`, `MoveDetailSchema`, `SceneNeedInputSchema`, `ResolveSceneNeedOutputSchema`, `MoveUseSchema`, and all `playbook.*` input/output schemas) to `packages/contract/src/playbook-schemas.ts` and re-export from `packages/contract/src/index.ts`.
  - [ ] Add `contract.playbook` procedures (`listMoves`, `createMove`, `getMove`, `resolveSceneNeed`, `buildVersion`, `approveVersion`, `rejectVersion`, `reviseMove`, `retryMoveBuild`, `moveEvents`, `createMoveUse`, `listMoveUses`) to `packages/contract/src/contract.ts`.
  - [ ] Regenerate `packages/contract/openapi.json` and add `[REQ-playbook-001]`..`[REQ-playbook-004]` contract schema tests in `packages/contract/src/playbook-schemas.test.ts`.
  - [ ] Add `PLAYBOOK_MOVE_START_JOB`, `PLAYBOOK_MOVE_RESUME_JOB`, `PLAYBOOK_MOVE_RETRY_JOB`, and discriminated union `PlaybookMoveJobDataSchema` to `packages/agent-events/src/channels.ts` (re-exported from `index.ts`) with unit tests in `packages/agent-events/src/playbook-move-jobs.test.ts`.
  - [ ] Add `playbookMovesTable`, `playbookMoveVersionsTable`, and `playbookMoveUsesTable` (with FKs, unique indexes, and status/version indexes) to `apps/api/src/infrastructure/db/schema.ts` and generate the Drizzle migration under `apps/api/drizzle/`.
  - [ ] Add `remotion` and `@remotion/player` (pinned 4.x Free License) to `apps/web/package.json` and update `pnpm-lock.yaml`.
  - [ ] Write failing tests tagged `[REQ-playbook-001]`..`[REQ-playbook-006]`, `[REQ-playbook-008]`..`[REQ-playbook-012]` for `apps/api` (`playbook` domain rules, `PlaybookService`, `BullMqJobQueue` deterministic `jobId`s, and `PlaybookController`).
  - [ ] Write failing tests tagged `[REQ-playbook-007]`..`[REQ-playbook-012]` for `packages/domain-agent` (`playbook-move` LangGraph) and `apps/worker` (`playbook-move-handler` dispatch, targeted retry, durable restart, and PII-safe OTel spans).
  - [ ] Update `apps/web/src/test/mock-api.ts` with `playbook` mock handlers (including async-iterable `moveEvents`) and write failing component tests tagged `[REQ-playbook-013]`, `[REQ-playbook-014]`, `[REQ-playbook-015]` for `PlaybookListPage`, `PlaybookDetailPage`, and `MovePreviewPlayer` / `MovePreviewComposition`.
- **Verify**:
  - `pnpm --filter @aio/contract test && pnpm --filter @aio/contract build && pnpm --filter @aio/agent-events test && pnpm --filter @aio/agent-events build` passes.
  - New API, domain-agent, worker, and web `[REQ-playbook-*]` tests fail on assertions (red phase verified).

---

## 2. `green-api` — NestJS API, Playbook Domain, Drizzle Repository & Deterministic Enqueue

- **Depends on**: `1. contract+red`
- **Requirements**: `REQ-playbook-001`, `REQ-playbook-002`, `REQ-playbook-003`, `REQ-playbook-004`, `REQ-playbook-005`, `REQ-playbook-006`, `REQ-playbook-008`, `REQ-playbook-009`, `REQ-playbook-010`, `REQ-playbook-011`, `REQ-playbook-012`
- **Allowed paths**:
  - `apps/api/src/domain/**` (excluding `*.test.ts`)
  - `apps/api/src/application/**` (excluding `*.test.ts`)
  - `apps/api/src/infrastructure/**` (excluding `schema.ts`, `drizzle/**`, `*.test.ts`)
  - `apps/api/src/interface/**` (excluding `*.test.ts`)
- **Checklist**:
  - [ ] Implement pure domain module `apps/api/src/domain/playbook.ts` (`PLAYBOOK_DEFAULTS`, `moveCards`, `matchMoveCards`, `deriveGeneralMoveIdentity`, `validateMoveUse`, `assertCanApproveVersion`, `assertCanRejectVersion`, `assertCanBuildVersion`, `assertCanReviseMove`, `assertCanRetryMoveBuild` guarding checklist-exhausted failures, and domain errors `MoveNotFoundError`, `MoveVersionNotFoundError`, `InvalidPlaybookInputError`, `PlaybookConflictError`).
  - [ ] Extend `apps/api/src/domain/ports.ts` with `PlaybookRepository` and `PlaybookJobQueue` (`enqueuePlaybookMoveStart`, `enqueuePlaybookMoveResume`, `enqueuePlaybookMoveRetry`).
  - [ ] Implement `DrizzlePlaybookRepository` in `apps/api/src/infrastructure/db/drizzle-playbook.repository.ts` and extend `BullMqJobQueue` in `apps/api/src/infrastructure/queue/bullmq-job.queue.ts` with deterministic `jobId`s (`${runId}-playbook-move-start`, `${runId}-playbook-move-resume`, `${runId}-playbook-move-retry-${retryCount}`).
  - [ ] Implement `PlaybookService` in `apps/api/src/application/playbook.service.ts`: move/version CRUD, `resolveSceneNeed` (pull or create), status transitions at enqueue time (clearing `reviewRun` on new build runs, clearing `failedTask`/`failedError` and incrementing `retryCount` on retry), `approveVersion`, `rejectVersion`, `reviseMove`, `retryMoveBuild`, `createMoveUse`/`listMoveUses`, and retry-resilient `streamMoveEvents` SSE (not terminating on historical `failed` events while `buildStatus === 'building'`).
  - [ ] Implement `PlaybookController` in `apps/api/src/interface/playbook.controller.ts` using `@Implement(contract.playbook.*)`, map new domain errors in `errors.ts`, and wire tokens/providers in `tokens.ts` and `app.module.ts`.
  - [ ] Ensure every locked `[REQ-playbook-*]` API test and all Stage 1–2 tests pass without editing any test file.
- **Verify**:
  - `pnpm --filter @aio/api typecheck && pnpm --filter @aio/api test && pnpm --filter @aio/api build`

---

## 3. `green-worker` — LangGraph Move-Build Loop & BullMQ Worker

- **Depends on**: `1. contract+red`
- **Requirements**: `REQ-playbook-007`, `REQ-playbook-008`, `REQ-playbook-009`, `REQ-playbook-010`, `REQ-playbook-011`, `REQ-playbook-012`
- **Allowed paths**:
  - `packages/domain-agent/src/**` (excluding `*.test.ts`)
  - `apps/worker/src/**` (excluding `*.test.ts`)
- **Checklist**:
  - [ ] Implement `MoveBuilderModelPort`, `PlaybookMovePersistencePort`, `MOVE_DEFAULT_CHECKLIST`, `measureMoveDraft`, and deterministic `FakeMoveBuilderModel` in `packages/domain-agent/src/playbook-move/` (never calling any paid LLM).
  - [ ] Implement versioned `buildPlaybookMoveGraph` (`PLAYBOOK_MOVE_GRAPH_VERSION = '1.0.0'`) in `packages/domain-agent/src/playbook-move/graph.ts` with nodes `draft` (`playbook.move.draft`), `measure` (`playbook.move.measure`), `review` (`playbook.move.review`), `revise` (`playbook.move.revise`), `approval_gate` (`playbook.move.approval_gate` using `interrupt()`), and `finalize` (`playbook.move.finalize`).
  - [ ] Export `playbook-move` graph, ports, fake model, and constants from `packages/domain-agent/src/index.ts`.
  - [ ] Implement `PlaybookMoveStore` in `apps/worker/src/playbook-move-store.ts` (persisting drafted spec/sample, `build_status`, `status`, `review_run`, `failed_task`, `failed_error`).
  - [ ] Implement `playbook-move-handler.ts` and register `playbook-move:start`, `playbook-move:resume`, and `playbook-move:retry` in `apps/worker/src/worker.ts` using `PostgresSaver` (`thread_id: runId`), emitting `AgentEvent`s with `failedTask` on failure and PII-safe OTel spans (`aio.run_id`, `aio.move_id`, `aio.move_version_id`, `aio.task_name`, `aio.round`).
  - [ ] Ensure all locked `[REQ-playbook-*]` domain-agent & worker tests and existing Stage 1–2 tests pass without editing any test file.
- **Verify**:
  - `pnpm --filter @aio/domain-agent typecheck && pnpm --filter @aio/domain-agent test && pnpm --filter @aio/domain-agent build && pnpm --filter @aio/worker typecheck && pnpm --filter @aio/worker test && pnpm --filter @aio/worker build`

---

## 4. `green-web` — Playbook Pages, Live SSE & Remotion `@remotion/player` Preview

- **Depends on**: `1. contract+red`
- **Requirements**: `REQ-playbook-013`, `REQ-playbook-014`, `REQ-playbook-015`
- **Allowed paths**:
  - `apps/web/src/features/playbook-list/**` (excluding `*.test.tsx`)
  - `apps/web/src/features/playbook-detail/**` (excluding `*.test.tsx`)
  - `apps/web/src/routes/**`
  - `apps/web/src/routeTree.gen.ts`
  - `apps/web/src/shared/styles/**`
- **Checklist**:
  - [ ] Implement `features/playbook-list/PlaybookListPage.tsx` (+ `index.ts`): queries `playbook.listMoves()`, renders move cards (name, key, `v<n>`, state badge, intent, evidence badges, carries/family, slot & beat counts, link to `/playbook/$moveId`, or `"No moves yet"`), and renders "Test Scene Need (Pull or Create)" form calling `playbook.resolveSceneNeed` with `useActionToast`.
  - [ ] Implement `features/playbook-detail/MovePreviewComposition.tsx` and `MovePreviewPlayer.tsx`: fixed data-driven Remotion composition + `@remotion/player` `<Player>` rendering the selected `MoveVersion` (or selected `MoveUse`) at 30 fps using `PLAYBOOK_DEFAULTS.timing` (`fast: 0.3s`, `moderate: 0.6s`, `slow: 1.2s`) and `holdSec`, with `data-beat="<name>"` attributes and variant/use switcher — never evaluating agent TSX.
  - [ ] Implement `features/playbook-detail/PlaybookDetailPage.tsx` (+ `index.ts`): queries `playbook.getMove` and `playbook.listMoveUses`, subscribes to `playbook.moveEvents` over SSE while `buildStatus === 'building'`, renders version switcher, `MovePreviewPlayer`, slots/variants/beats spec, scoped **Move Checklist** card, live SSE progress / exact-task failure + **Retry** banner (hidden on checklist-exhausted failures), **Approve** / **Reject** / **Revise** controls (`useActionToast`), and **Move Uses** panel + create form.
  - [ ] Update `apps/web/src/routes/__root.tsx` to add top-level **Playbook** link to `/playbook`; add `apps/web/src/routes/playbook/index.tsx` and `apps/web/src/routes/playbook/$moveId.tsx`; regenerate `apps/web/src/routeTree.gen.ts`.
  - [ ] Ensure every locked `[REQ-playbook-013]`..`[REQ-playbook-015]` web test and all Stage 1–2 web tests pass without editing any test file.
- **Verify**:
  - `pnpm --filter @aio/web typecheck && pnpm --filter @aio/web test && pnpm --filter @aio/web build`

---

## 5. `verify` — Review, Coverage Check & Full Monorepo Verification

- **Depends on**: `2. green-api`, `3. green-worker`, `4. green-web`
- **Requirements**: `REQ-playbook-001` through `REQ-playbook-015`
- **Allowed paths**: read-only review (no product code edits)
- **Checklist**:
  - [ ] Verify every requirement `REQ-playbook-001` through `REQ-playbook-015` has at least one passing `[REQ-playbook-NNN]`-tagged test.
  - [ ] Verify layer boundaries (`AGENTS.md`): `packages/contract` imports only `zod` / `@orpc/*`, `apps/api/src/domain` imports no NestJS/Drizzle/LangChain, `packages/domain-agent` nodes call models/persistence only through domain ports, `apps/web/src/features/*` do not import each other, and only `apps/web/src/shared/api` imports the oRPC client.
  - [ ] Verify no paid LLM calls, no hard-coded ports, no agent-written TSX executed in the browser, and no raw prompts/notes/move text in OTel spans.
  - [ ] Verify Series review lessons are upheld: deterministic BullMQ `jobId`s, status transitions at enqueue time, retry-resilient SSE replay, and checklist-exhausted retry guard.
  - [ ] Run full verification suite (`pnpm verify && pnpm lint && pnpm format:check`).
  - [ ] Open PR `feature/playbook` → `develop` (stacked on `feature/series`) with requirement coverage evidence bundle referencing `doitunglam/anon-yt-v4#3`.
- **Verify**:
  - `pnpm verify && pnpm lint && pnpm format:check`
