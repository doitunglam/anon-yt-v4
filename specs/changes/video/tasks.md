# Tasks: Video (Stage 4 Core Rebuild)

Ordered implementation plan for `feature/video` (stacked on `feature/playbook`), aligned with
`docs/architecture-design.md` (Delivery plane) and `AGENTS.md`. Every job-side write must satisfy
`REQ-video-011` (owner action always wins); a race found in review is **blocking**, never a nit.

---

## 1. `contract+red` — Contract, Events, Migration, Video Package Skeleton & Failing REQ-Tagged Tests

- **Depends on**: none (spec frozen)
- **Requirements**: `REQ-video-001` through `REQ-video-018`
- **Allowed paths**:
  - `packages/contract/src/**`, `packages/contract/openapi.json`
  - `packages/agent-events/src/**`
  - `packages/video/package.json`, `packages/video/tsconfig*.json`, `packages/video/src/index.ts` (stubs that throw `NotImplemented`), `packages/video/src/**/*.test.ts(x)`
  - `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `apps/worker/package.json`, `apps/web/package.json`, `apps/api/package.json` (dependency additions only)
  - `apps/api/src/infrastructure/db/schema.ts`, `apps/api/drizzle/**`
  - `apps/api/src/**/*.test.ts`
  - `packages/domain-agent/src/**/*.test.ts`
  - `apps/worker/src/**/*.test.ts`
  - `apps/web/src/test/**`, `apps/web/src/features/episode-detail/**/*.test.tsx`, `apps/web/src/features/production-settings/**/*.test.tsx`, `apps/web/src/features/series-detail/**/*.video.test.tsx`
- **Checklist**:
  - [ ] Add `packages/contract/src/episode-schemas.ts` (all schemas in design § Contract), extend `EPISODE_STATUSES`, add optional `reason` to `CancelledEventSchema`, add `linePosition` to `PlannedEpisodeSchema`; add `contract.episodes.*` and `contract.production.*`; regenerate `openapi.json`; schema tests `[REQ-video-001]`, `[REQ-video-002]`, `[REQ-video-016]`.
  - [ ] Add `EPISODE_ADMIT_JOB`, `EPISODE_START_JOB`, `EPISODE_RESUME_JOB`, `EPISODE_RETRY_JOB`, `EPISODE_SWEEP_JOB` + `EpisodeJobDataSchema` to `packages/agent-events` with tests.
  - [ ] Drizzle: alter `episodes`; add `episode_steps`, `episode_outputs`, `cuts`, `production_settings` (seeded `default` row, cap 1); one migration.
  - [ ] Scaffold `packages/video` (`@aio/video`, deps `react`, `remotion`, `@aio/contract`) with stub exports; add `@remotion/renderer` to `apps/worker`.
  - [ ] Failing API tests: produce guards & enqueue-time transitions `[REQ-video-001]`, line position & settings `[REQ-video-002]`, approveOutput/gate release `[REQ-video-006]`, SSE `[REQ-video-007]`, retry guards & jobIds `[REQ-video-008]`, rework `[REQ-video-010]`, owner-closes-run + controller cases `[REQ-video-011]`, composition `[REQ-video-016]`, channel activity `[REQ-video-007]`.
  - [ ] Failing domain-agent tests: `selectAdmissions` `[REQ-video-002]`, graph order & plan-driven outputs & skipped kinds `[REQ-video-003]`, checklist loop/exhaustion `[REQ-video-004]`, gates/full vibe `[REQ-video-005]`, `measureScript` + spoken text `[REQ-video-012]`, `FakeTts` timings `[REQ-video-013]`, `measureShotList` `[REQ-video-014]`, moves pull/create/wait/fail `[REQ-video-015]`, `SupersededError` stops the graph `[REQ-video-011]`.
  - [ ] Failing worker tests: admission under the cap `[REQ-video-002]`, durable gate across restart `[REQ-video-005]`, retry from checkpoint `[REQ-video-008]`, sweeper `[REQ-video-009]`, every race scenario of `REQ-video-011` (cancel vs node, rework vs stale resume, approve vs stale retry, retry vs cancel, re-produce vs delayed recheck, series delete vs node, approve vs sweeper), FakeRenderer draft + audit `[REQ-video-017]`, PII-safe spans.
  - [ ] Failing `packages/video` tests: `EpisodeComposition` frames & `data-beat` `[REQ-video-016]`, `buildEpisodeCompositionProps` `[REQ-video-016]`.
  - [ ] Failing web tests (mock API incl. async-iterable `episodes.events`): `[REQ-video-018]` (all scenarios), series cards `[REQ-video-002]`.
- **Verify**:
  - `pnpm --filter @aio/contract test && pnpm --filter @aio/contract build && pnpm --filter @aio/agent-events test && pnpm --filter @aio/agent-events build`
  - New `[REQ-video-*]` tests fail on assertions (red phase verified); existing tests still pass.

---

## 2. `green-api` — Episodes Domain, Service, Repository, Controllers

- **Depends on**: `1. contract+red`
- **Requirements**: `REQ-video-001`, `002`, `006`, `007`, `008`, `010`, `011`, `016`, `017` (media serving)
- **Allowed paths**:
  - `apps/api/src/domain/**`, `apps/api/src/application/**`, `apps/api/src/interface/**`, `apps/api/src/infrastructure/**` (all excluding `*.test.ts`, `schema.ts`, `drizzle/**`)
  - `apps/api/package.json` (static serving dependency only)
- **Checklist**:
  - [ ] `domain/episode.ts`: guards, line position, errors; `EpisodeRepository`, `EpisodeJobQueue`, `ProductionSettingsRepository` ports.
  - [ ] `DrizzleEpisodeRepository` (owner actions close the run in one transaction per design decision 14); `BullMqJobQueue` episode methods with deterministic jobIds; publish the cancel signal.
  - [ ] `EpisodesService` (produce, approveOutput, rework, retry, cancel, get, composition, events SSE surviving retry/resume), `ProductionSettingsService` (update enqueues admit); `ChannelsService`/series repository activity from episodes; `series.get` `linePosition`.
  - [ ] `EpisodesController`, `ProductionController`, error mapping, wiring; serve `MEDIA_DIR` at `/media/*`.
  - [ ] All locked `[REQ-video-*]` API tests and Stage 1–3 tests pass without editing a test file.
- **Verify**: `pnpm --filter @aio/api typecheck && pnpm --filter @aio/api test && pnpm --filter @aio/api build`

---

## 3. `green-worker` — Episode Graph, Ports, Adapters, Video Package & Worker Handlers

- **Depends on**: `1. contract+red`
- **Requirements**: `REQ-video-002`, `003`, `004`, `005`, `008`, `009`, `011`, `012`, `013`, `014`, `015`, `016` (package), `017`
- **Allowed paths**:
  - `packages/domain-agent/src/**` (excluding `*.test.ts`)
  - `packages/video/src/**` (excluding `*.test.ts(x)`)
  - `apps/worker/src/**` (excluding `*.test.ts`)
  - `.env.example` (new worker env keys only)
- **Checklist**:
  - [ ] `packages/video`: move `MovePreviewComposition` + `computeBeatTimeline` unchanged; add `EpisodeComposition`, `buildEpisodeCompositionProps`, `remotion-entry.tsx`.
  - [ ] `packages/domain-agent/src/episode-production/`: ports, `SupersededError`, fakes (`FakeEpisodeWriterModel`, `FakeTts`, `InMemoryPlaybookPort`, `FakeRenderer`), measures, default checklists, `selectAdmissions`, versioned graph (`EPISODE_PRODUCTION_GRAPH_VERSION = '1.0.0'`) with fixed kind topology, conditional entry, gate/outside interrupts.
  - [ ] `apps/worker`: `episode-production-store.ts` (every write CAS on `active_run_id` + expected status; 0 rows ⇒ `SupersededError`), `episode-production-handler.ts` (start/resume/retry, gate & outside interrupts, delayed rechecks, superseded ⇒ `cancelled` with `reason: "superseded"` and nothing else), `episode-admission.ts` (advisory lock), `episode-sweeper.ts` (repeatable), adapters `OrpcPlaybookPort` (`API_URL`), `RemotionRenderer`; register in `worker.ts`; PII-safe spans.
  - [ ] All locked `[REQ-video-*]` domain-agent, video and worker tests and Stage 1–3 tests pass without editing a test file.
- **Verify**: `pnpm --filter @aio/domain-agent test && pnpm --filter @aio/video test && pnpm --filter @aio/worker typecheck && pnpm --filter @aio/worker test && pnpm --filter @aio/worker build`

---

## 4. `green-web` — Episode Page, Player, Settings, Series Cards

- **Depends on**: `1. contract+red` (imports `@aio/video`; may run in parallel with 3 against the stubs, final check after 3)
- **Requirements**: `REQ-video-002` (cards), `REQ-video-016` (player), `REQ-video-018`
- **Allowed paths**:
  - `apps/web/src/features/episode-detail/**`, `apps/web/src/features/production-settings/**`, `apps/web/src/features/series-detail/**` (all excluding tests)
  - `apps/web/src/features/playbook-detail/**` (only to import `MovePreviewComposition` from `@aio/video` and drop the local copy; excluding tests)
  - `apps/web/src/routes/**`, `apps/web/src/routeTree.gen.ts`, `apps/web/src/shared/styles/**`
- **Checklist**:
  - [ ] `EpisodeDetailPage` (header + Cancel, live SSE banner + Retry, five step sections with outputs/badges/Approve/own checklist/Rework, cuts table with move links, `EpisodePlayer`, draft link), all mutations through `useActionToast`.
  - [ ] `ProductionSettingsPage`; series-detail episode cards (status, line position, Produce, link).
  - [ ] Routes `episodes/$episodeId.tsx`, `settings/index.tsx`, nav link; regenerate `routeTree.gen.ts`.
  - [ ] All locked `[REQ-video-*]` web tests and Stage 1–3 web tests (incl. playbook preview) pass without editing a test file.
- **Verify**: `pnpm --filter @aio/web typecheck && pnpm --filter @aio/web test && pnpm --filter @aio/web build`

---

## 5. `verify` — Review, Coverage & Full Verification

- **Depends on**: `2. green-api`, `3. green-worker`, `4. green-web`
- **Requirements**: `REQ-video-001` through `REQ-video-018`
- **Allowed paths**: read-only review (no product code edits)
- **Checklist**:
  - [ ] Every `REQ-video-NNN` has at least one passing `[REQ-video-NNN]` test; every `REQ-video-011` race scenario has its own test.
  - [ ] Audit every job-side `UPDATE`/`INSERT` in `apps/worker` for the CAS predicate (`active_run_id` + expected status) and every owner action in `apps/api` for close-the-run-first; any gap is **blocking**.
  - [ ] Layer rules: `packages/contract` imports only `zod`/`@orpc/*`; `packages/video` imports no `apps/*`; `apps/api/src/domain` framework-free; graph nodes call only ports; no web feature imports another; only `shared/api` imports the oRPC client; the worker imports no `apps/*`.
  - [ ] No paid LLM/TTS call, no hard-coded ports, no agent-written code executed, no raw prompts/script text in spans.
  - [ ] `pnpm verify && pnpm lint && pnpm format:check`.
  - [ ] Open PR `feature/video` → `develop` (stacked) with the REQ coverage evidence bundle, `Refs: #4`.
- **Verify**: `pnpm verify && pnpm lint && pnpm format:check`
