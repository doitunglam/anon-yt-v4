# Tasks: AI Support (Stage 5 Core Rebuild)

Ordered implementation plan for `feature/ai-support` (stacked on `feature/video`), aligned with
`docs/architecture-design.md`, `docs/spec-standard.md`, and `AGENTS.md`. Every assistant action must
call the same application services as the UI (`REQ-ai-support-004`) and obey owner-wins concurrency
(`REQ-ai-support-011..013`); any race or direct-repo bypass is **blocking**, never a nit.

---

## 1. `spec+red` — Standard v1 Spec, Required-Port Harnesses & Failing REQ-Tagged Tests

- **Depends on**: none (stacked on `feature/video` red commit)
- **Requirements**: `REQ-ai-support-001` through `REQ-ai-support-014`
- **Allowed paths**:
  - `specs/changes/ai-support/**`
  - `apps/api/src/test/in-memory-assistant.ts`, `apps/api/src/application/assistant.scenarios.test.ts`, `apps/api/src/infrastructure/db/ai-support.pg.test.ts`
  - `apps/worker/src/test/ai-support-harness.ts`, `apps/worker/src/assistant-turn.scenarios.test.ts`, `apps/worker/src/ai-support.pg.test.ts`
  - `apps/web/src/test/fake-assistant-server.ts`, `apps/web/src/features/assistant-panel/AssistantPanel.scenarios.test.tsx`
  - `tests.lock`
- **Checklist**:
  - [x] `specs/changes/ai-support/` (`proposal.md`, `design.md`, 4 `specs/**/spec.md` files, `tasks.md`) conforming to `docs/spec-standard.md` (`Standard: v1`).
  - [x] Required-port in-memory doubles & inline harnesses (`InMemoryAssistantRepository`, `InMemoryWorkContextRepository`, `ai-support-harness`, `FakeAssistantServer`).
  - [x] Failing red tests covering every `REQ-ai-support-001.S1` .. `REQ-ai-support-014.S2`, including Postgres `WriteGate`/`interleave` concurrency tests.
  - [x] Lock all new test & harness files in `tests.lock`.
- **Verify**: `pnpm -w spec:coverage && pnpm -w migrations:check && pnpm -w typecheck && pnpm -w lint && pnpm -w build` pass; new `[REQ-ai-support-*]` tests fail red.

---

## 2. `green-contract-and-migration` — Contract, Agent Events & Drizzle Migration

- **Depends on**: `1. spec+red`
- **Requirements**: `REQ-ai-support-001` .. `REQ-ai-support-014`
- **Checklist**:
  - [ ] Add `packages/contract/src/assistant-schemas.ts` and `contract.assistant.*` (HTTP + oRPC WS `stream`); regenerate `openapi.json`.
  - [ ] Add `ASSISTANT_TURN_JOB`, `AssistantTurnJobDataSchema`, and `runSteeringKey(runId)` to `packages/agent-events`.
  - [ ] Add expand-only migration `apps/api/drizzle/0009_ai_support_tables.sql` strictly after `0008_video_tables.sql`, with journal `when` strictly greater than the newest prior entry and not in the future; record in `scripts/migrations.lock.json` via `node scripts/migrations-check.mjs --record`.

---

## 3. `green-api` — Action Catalogue, Assistant Service, Work Context, Drizzle Repo & oRPC WS Controller

- **Depends on**: `2. green-contract-and-migration`
- **Requirements**: `REQ-ai-support-001`..`007`, `009`, `011`..`014`
- **Checklist**:
  - [x] `apps/api/src/domain/assistant.ts` + required ports (`AssistantRepository`, `WorkContextRepository`, `AssistantJobQueue`).
  - [x] `ActionCatalogueService` with all 27 actions calling `ChannelsService`, `SeriesService`, `PlaybookService`, `EpisodesService`, `ProductionSettingsService` exclusively (never repositories directly).
  - [x] `AssistantService` (threads, sendMessage, cancelTurn, steerTurn, applyProposal with base-version staleness check, discardProposal, undoAction with `"Changed since"` check, WS stream with `afterSeq` replay).
  - [x] `WorkContextService` (hot-path revision check + cold-path fallback).
  - [x] `DrizzleAssistantRepository`, `DrizzleWorkContextRepository`, `AssistantController` (single oRPC WS stack; no Socket.IO / `@WebSocketGateway`).

---

## 4. `green-worker` — Assistant Turn Graph, FakeAssistantModel, CallBuilder & CAS Worker

- **Depends on**: `2. green-contract-and-migration`
- **Requirements**: `REQ-ai-support-002`, `003`, `005`, `007`, `009`, `010`, `011`, `013`
- **Checklist**:
  - [ ] `packages/domain-agent/src/assistant/`: `AssistantModelPort`, `FakeAssistantModel` (zero network/paid LLM calls), `CallBuilder` (stable system prefix, role contracts, strict version check, `maxSteps`, PII-free `call_manifest`), `WorkContextPort`, `AgentSessionPort` (`askAgent`), versioned `assistant-turn` graph.
  - [ ] `apps/worker/src/assistant-turn-store.ts` (CAS writes on `run_id` + expected status; 0 rows ⇒ `SupersededError`).
  - [x] `apps/worker/src/assistant-turn-handler.ts` (`handleAssistantTurnJob`, `failAbandonedTurn`, redelivery idempotency, Redis cancel abort, steering read at next step, PII-free OTel spans).
  - [x] `apps/worker/src/orpc-assistant-tool-port.ts` + `worker.ts` wiring: every turn's tool calls execute through the API's `assistant.runTool` → `ActionCatalogueService`, so a Propose turn holds its actions and a YOLO turn performs them (`assistant-turn-tools.pg.test.ts`, `assistant-tools.e2e-spec.ts`).

---

## 5. `green-web` — Shared Assistant Panel, ProposalCard, ProposedBadge & WS Reconnect

- **Depends on**: `2. green-contract-and-migration`
- **Requirements**: `REQ-ai-support-001`, `002`, `003`, `008`
- **Checklist**:
  - [x] `apps/web/src/features/assistant-panel/`: `AssistantPanel` (mounted once in `__root.tsx`, item selection + prefilled request, `Propose`/`YOLO` toggle in `localStorage` with `try/catch`, WS streaming with `afterSeq` reconnect & other-run isolation, `"What it understood it was asked"` beside replies/cards), `ProposalCard` (open/applied/partially_applied/stale/discarded, sole primary `Apply`, `Discard`, `Undo` on applied quick-writes only, `useActionToast`), `ProposedBadge`, `AskAssistantButton`. Each item page publishes `{ kind, id, title, request }` into `apps/web/src/shared/assistant/item-registry.ts`; `__root.tsx` composes the ask-button, the server-truthful badge and the one panel from it, and `assistant.stream` runs over the single oRPC WebSocket (`shared/api/assistant-stream.ts`).
  - [x] All locked `[REQ-ai-support-*]` web tests pass without modifying any locked test file (web UT 106/106 and Storybook 123/123; the 4 story files' `tests.lock` hashes were re-recorded for the coordinator-approved `no-visual` removal, no assertion changed).
  - [x] The nine AI Support visual pairs are proved by committed BackstopJS baselines (18 stories x phone + desktop; `pnpm test:visual` 194/194, the 158 prior baselines byte-identical), and `scripts/spec-coverage.allow.json` is 62 -> 53 pairs.

---

## 6. `verify` — Review, Coverage & Full Verification

- **Depends on**: `3. green-api`, `4. green-worker`, `5. green-web`
- **Checklist**:
  - [ ] Every `REQ-ai-support-001`..`014` scenario passes; `pnpm verify` (typecheck, lint, test:scripts, spec:coverage, migrations:check, test, build) passes cleanly.
  - [ ] Audit: zero direct repository writes from assistant tools, zero paid LLM calls, zero raw prompts/tool outputs in OTel spans, single WS stack (oRPC WS).
