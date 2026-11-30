# Testing guide (anon-yt-v4)

Source of truth for writing tests and test stubs (in-memory doubles, fakes, and harnesses) in this repository.
Specs and scenario coverage follow [docs/spec-standard.md](spec-standard.md); this guide covers how tests and doubles are structured and written.
Official references: [Vitest](https://vitest.dev/guide/) and [NestJS Testing](https://docs.nestjs.com/fundamentals/testing).

## 0. Context7 first — look up the API before writing tests

Before using any library API you are not certain of (Vitest, NestJS testing, LangGraph.js, BullMQ, Drizzle, Testing Library), look it up through the **context7 MCP tools**:

1. Call `resolve-library-id` to obtain the library ID (for example, `"vitest"` resolves to `/vitest-dev/vitest` and `"nestjs"` resolves to `/nestjs/docs.nestjs.com`).
2. Call `query-docs` against that library ID for the exact API or option you need.

Never guess a testing API name, signature, or option from memory.

## 1. Placement and naming

- **Put every unit, integration, and scenario test in the same folder as the code it tests**, named `<target>.test.ts` next to `<target>.ts`:
  - `apps/api/src/application/channels.service.ts` → `apps/api/src/application/channels.service.test.ts`, with scenario tests in `apps/api/src/application/channels.scenarios.test.ts` (or `<feature>.scenarios.test.ts` in that folder);
  - `apps/api/src/infrastructure/db/drizzle-channel.repository.ts` → `apps/api/src/infrastructure/db/drizzle-channel.repository.pg.test.ts` or `channels.pg.test.ts` (Postgres-backed tests use `*.pg.test.ts`);
  - `apps/web/src/features/channel-detail/ChannelDetailPage.tsx` → `apps/web/src/features/channel-detail/ChannelDetailPage.test.tsx` and `ChannelDetailPage.scenarios.test.tsx`;
  - `packages/contract/src/channel-schemas.ts` → `packages/contract/src/channel-schemas.test.ts`.
- **NestJS end-to-end tests** (the full HTTP application) are the one exception: they live in the app's `test/` folder as `*.e2e-spec.ts` (for example, `apps/api/test/*.e2e-spec.ts`).
- **Shared doubles and harnesses** live in each package's `src/test/` folder (for example, `apps/api/src/test/in-memory-channels.ts`, `apps/api/src/test/channel-saves.ts`, `apps/api/src/test/pg-test-db.ts`, `apps/web/src/test/fake-channel-server.ts`). They are test support modules, not test files themselves.
- **Test titles start with the scenario IDs they prove:** `it('[REQ-channel-005.S2] concurrent saves do not overwrite the owner', …)`.

## 2. Vitest rules

- Import explicitly from `vitest`: `import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'`.
- **Every test proves its scenario's `Then` AND `MUST NOT` lines with value assertions.**
  - Forbidden as a test's only assertion: `toBeTypeOf`, `toBeDefined()`, `expect(true)`, or an empty/meaningless snapshot.
  - Forbidden anywhere in committed tests: `it.skip`, `it.todo`, `it.only`, `test.skip`, `test.todo`, `test.only`, or an empty test body.
- **Async assertions:**
  - Always `await expect(promise).resolves…` and `await expect(promise).rejects.toThrow(…)`.
  - Wrap synchronous code under test when asserting throws: `expect(() => fn()).toThrow(…)`.
  - Use `expect.assertions(n)` or `expect.hasAssertions()` when assertions run inside callbacks.
- **Matchers:** use `toBe` for primitives and reference identity, `toEqual` or `toStrictEqual` for structural equality, and `toBeCloseTo` for floating-point numbers.
- **Mocks:**
  - Use `vi.fn()` and `vi.spyOn()`.
  - `vi.mock()` is hoisted, so use `vi.hoisted()` for any values or mock functions its factory references.
  - Clean up in `afterEach` with `vi.restoreAllMocks()` (or rely on `restoreMocks: true` in Vitest config) so mocks never leak between tests.
- **Timers:** use `vi.useFakeTimers()` with `await vi.advanceTimersByTimeAsync(ms)`, and restore with `vi.useRealTimers()` in `afterEach`. Attach `.rejects` handlers before advancing timers.
- **Concurrency:** use `test.concurrent` (or `it.concurrent`) only for tests that share no mutable state, and use `expect` from the local test context (`async ({ expect }) => { … }`).
- **Cleanup:** never leave an unawaited promise, an open handle, or a running server. Close databases, pools, queues, and servers in `afterEach` or `afterAll`.

## 3. NestJS testing

- Build testing modules with `await Test.createTestingModule({ imports, controllers, providers }).compile()`.
- Replace collaborators with `.overrideProvider(X).useValue(…)`, `.useClass(…)`, or `.useFactory({ factory, inject })`, and use `.overrideGuard(…)`, `.overridePipe(…)`, `.overrideInterceptor(…)`, `.overrideFilter(…)`, and `.overrideModule(…).useModule(…)` for those building blocks. Chain `.useMocker(token => …)` to supply mocks for remaining unprovided dependencies.
- Retrieve singleton instances with `moduleRef.get(X)`; use `await moduleRef.resolve(X)` for request-scoped or transient providers.
- **End-to-end (`*.e2e-spec.ts`):**
  - Create and initialize the app with `const app = moduleRef.createNestApplication(); await app.init();`.
  - Send HTTP requests with Supertest: `request(app.getHttpServer())`.
  - Always call `await app.close()` in `afterAll`.
- Prefer testing application services directly through their domain ports with doubles. Reach for `Test.createTestingModule` only when NestJS wiring itself (DI, guards, pipes, interceptors, filters, controllers) is what is being proved.

## 4. Scenario and red-phase rules

- **Fail for the stated reason:** a red-phase test must fail on today's code for the exact missing behaviour or defect described by its scenario — inspect the failure output to verify. One scenario ID may map to multiple tests, and every scenario has at least one.
- **Real Postgres for races:** concurrency scenarios run step by step against real Postgres using `WriteGate` / `createTestDatabase` (`apps/api/src/test/pg-test-db.ts`) and the `interleave` helper, which asserts that operation A really was held at its gate before operation B ran. Never rely on `setTimeout`, sleeps, or wall-clock timing.
- **Real checkpointer:** LangGraph checkpoint and resume behaviour is tested against the real `PostgresSaver`, never `MemorySaver`.
- **Fake models only:** use deterministic fake chat models and providers only. Never call a paid LLM or external network service.
- **Isolated test data:** each test sets up its own data. Throwaway Postgres databases come from `createTestDatabase()` in `apps/api/src/test/pg-test-db.ts`, and isolated Redis databases and local ports come from the coordinator's isolation slot.
- **Locked red tests (`tests.lock`):** tests listed in `tests.lock` at the repository root are locked once the red phase is committed. The green phase never edits them. If a locked test contradicts the spec, stop and report it rather than weakening the test.

## 5. Architecture stubs (doubles, fakes, harnesses)

- **Port-faithful semantics:** a double implements the **required domain port with the same semantics** as the real adapter:
  - atomic intent-plus-base writes, compare-and-set checks, and refused stale writes;
  - `null` deletes and returning the stored state after a write;
  - the exact same domain errors.
  Without faithful semantics, tests pass on a code path production never takes.
- **No optional methods or fallbacks:** do not add optional port methods or silent fallback branches in doubles or in production code.
- **Build doubles in the red phase:** write and wire the doubles during the red phase so the green phase never needs to edit a locked file in `tests.lock`.
- **Scope of canned stubs:** a stub that returns canned values is fine for a collaborator that is not under test. It is never a substitute for the behaviour a scenario is meant to prove.
- **Share domain logic:** prefer importing shared domain helpers over duplicating business rules inside a test double.
