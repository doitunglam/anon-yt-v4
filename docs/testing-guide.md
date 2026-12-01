# Testing guide (anon-yt-v4)

Source of truth for test layers, structure, TDD gates, and test stubs (in-memory doubles, fakes, and harnesses) in this repository.
Specs and scenario coverage follow [docs/spec-standard.md](spec-standard.md); this guide covers how tests and doubles are structured and written.
Official references: [Vitest](https://vitest.dev/guide/), [NestJS Testing](https://docs.nestjs.com/fundamentals/testing), [Supertest](https://github.com/forwardemail/supertest), [Playwright](https://playwright.dev/docs/intro), [Storybook](https://storybook.js.org/docs/writing-tests), [BackstopJS](https://github.com/garris/BackstopJS), and [GitHub Actions](https://docs.github.com/en/actions).

## 0. Context7 first — look up the API before writing tests

Before using any library API you are not certain of (Vitest, NestJS testing, Supertest, Playwright, Storybook, BackstopJS, GitHub Actions, LangGraph.js, BullMQ, Drizzle, Testing Library), look it up through the **context7 MCP tools**:

1. Call `resolve-library-id` to obtain the library ID (for example, `"vitest"` → `/vitest-dev/vitest`, `"nestjs"` → `/nestjs/docs.nestjs.com`, `"supertest"` → `/forwardemail/supertest`, `"playwright"` → `/websites/playwright_dev`, `"storybook"` → `/storybookjs/storybook`, `"backstopjs"` → `/garris/backstopjs`, `"github actions"` → `/websites/github_en_actions`).
2. Call `query-docs` against that library ID for the exact API, CLI flag, or option you need.

Never guess a testing API name, signature, CLI flag, or option from memory.

## 1. Test layers and when to use each

Every scenario declares which layers prove it (see [docs/spec-standard.md](spec-standard.md)). The repository uses six distinct test layers:

| Layer       | Key       | Runner / Tool                      | Location & Naming                               | What it tests                                                                                                                             |
| ----------- | --------- | ---------------------------------- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| **UT**      | `ut`      | Vitest                             | `<target>.test.ts` (`.tsx`) next to the target  | Pure domain logic, schemas, and application services through port-faithful doubles.                                                       |
| **IT**      | `it`      | Vitest                             | `<target>.pg.test.ts` next to the target        | Real Postgres and Redis, concurrency races via `WriteGate` / `interleave`, and the real LangGraph `PostgresSaver`.                        |
| **API e2e** | `api-e2e` | Vitest + Supertest                 | `apps/api/test/<area>.e2e-spec.ts`              | Booted Nest app via `Test.createTestingModule().createNestApplication()` against a throwaway DB: HTTP contract, status codes, and errors. |
| **Web e2e** | `web-e2e` | Playwright (`@playwright/test`)    | `apps/web/e2e/<journey>.spec.ts`                | Real API, worker, and web on isolation-slot ports with the deterministic fake model: end-to-end owner journeys.                           |
| **UI**      | `ui`      | Storybook + Storybook Vitest addon | `<Component>.stories.tsx` next to the component | Every component state plus interaction tests via `play` functions run by `@storybook/addon-vitest`.                                       |
| **Visual**  | `visual`  | BackstopJS (Docker engine)         | `apps/web/visual/`                              | Scenarios generated from the Storybook story index (`index.json`), rendered via Docker for consistency; baselines live in git.            |

### When to use each layer

- **Races and data rules** go in **IT** (`*.pg.test.ts`), against real Postgres and Redis with deterministic interleaving.
- **HTTP contract, status codes, headers, and error responses** go in **API e2e** (`apps/api/test/<area>.e2e-spec.ts`).
- **Owner journeys** go in **Web e2e** (`apps/web/e2e/<journey>.spec.ts`). Every stage includes at least **one race / stale-tab journey** and **one live-update journey**.
- **Every component state** (empty, loading, populated, editing, error, disabled, conflict, etc.) goes in **UI** (`<Component>.stories.tsx`) and **Visual** (`apps/web/visual/`).
- **Backfill depth**: when backfilling existing stages, cover **owner flows plus every component state**.

## 2. TDD flow, gates, and CI

All feature and bug-fix work follows strict TDD across every declared layer:

```text
spec → red (failing tests in EVERY layer the scenario declares) → green → verify (all layers)
```

### Verification gates

- **`pnpm verify`**: static checks (`typecheck`, `lint`, `test:scripts`, `test:structure`, `spec:coverage`, `tests:lock`, `build`) + **UT** + **IT**.
- **`pnpm verify:e2e`**: **API e2e** + **Playwright** (Web e2e) + **Storybook tests** (UI) + **BackstopJS** (Visual), run as `test:e2e:api && test:e2e:web && test:storybook && test:visual`.
- **`test:structure`** (`node scripts/test-structure-check.mjs`) enforces §3: file naming, allowed suffixes and locations, no skipped/focused/empty tests, and no stub-only assertions.
- **`tests:lock`** (`node scripts/tests-lock-check.mjs`) hashes every file in `tests.lock` and fails on any edit, so a green phase cannot weaken a locked red test (§7).
- **`spec:coverage`** (`node scripts/spec-coverage.mjs`) checks every `Standard: v1` spec, including layer coverage (§3 here and §3 of [spec-standard.md](spec-standard.md)).

Both `green` and `verify` phases **must pass both `pnpm verify` and `pnpm verify:e2e`**.
**Every e2e script builds the workspace packages it imports before running** (`pnpm build:packages`, i.e. `turbo run build --filter='./packages/*'`), so a stale `packages/contract/dist` can never make a layer pass or fail wrongly. `turbo.json` repeats this as `dependsOn: ["^build"]` on `test:e2e`, `test:storybook` and `visual:test`.

**CI (GitHub Actions)** runs both `pnpm verify` and `pnpm verify:e2e` on every pull request and on every push to `develop` or a `feature/**` branch ([`.github/workflows/ci.yml`](../.github/workflows/ci.yml)):

- both jobs start Postgres 17 and Redis 7 as service containers on the `.env.example` ports, then apply `docker/postgres/init.sql` (the `langgraph` schema) and run `pnpm db:migrate`;
- **`verify`** runs `pnpm verify` (static checks + UT + IT);
- **`e2e`** installs Playwright's Chromium, runs `pnpm verify:e2e` (API e2e → Playwright → Storybook → BackstopJS in Docker), and on failure uploads the Playwright HTML report/traces and the BackstopJS `html_report`/`ci_report` (JUnit);
- one concurrency group per ref cancels a superseded run of the same branch.

### Pre-commit hook

A `pre-commit` hook runs the two structural gates on what is staged, so a bad commit is refused before it reaches CI:

| Check          | Script                                           | What it refuses                                                                                                         |
| -------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| Test structure | `node scripts/test-structure-check.mjs --staged` | round/fix/task file names, a disallowed suffix or location, `*.skip`/`*.todo`/`*.only`, an empty test, a stub-only test |
| Locked tests   | `node scripts/tests-lock-check.mjs --staged`     | staging any edit to a file listed in `tests.lock`                                                                       |

The hook is [simple-git-hooks](https://github.com/toplenboren/simple-git-hooks) (zero dependencies, configured in the root `package.json`), and it runs `scripts/pre-commit-hook.mjs`, which runs both checks and reports every violation at once.

The installed command is
`test ! -f scripts/pre-commit-hook.mjs && echo 'pre-commit: no checks on this branch yet' || node scripts/pre-commit-hook.mjs`,
so the hook itself is branch-safe: when the worktree of the branch being committed has no `scripts/pre-commit-hook.mjs`, it prints that line and exits 0 instead of failing every commit on that branch.

**Installing it:**

```bash
pnpm install        # the root `prepare` script runs `simple-git-hooks` and writes the hook
pnpm hooks:install  # or re-install after editing the `simple-git-hooks` config by hand
```

Because hooks live in the shared `.git` directory, every worktree of this repository runs the hook from its own root. A worktree on a branch that predates this tooling has neither script nor `tests.lock`; the hook then prints `nothing to check` and lets the commit through. Never bypass it with `git commit --no-verify` in this repository (AGENTS.md); if a locked test conflicts with the spec, stop and report it instead of weakening the test.

## 3. Structure, placement, and naming

### Folder per layer

- **UT**: same folder as the code it tests (`<target>.test.ts` / `<target>.test.tsx`, or `<feature>.scenarios.test.ts` / `.tsx`).
- **IT**: same folder as the code it tests (`<target>.pg.test.ts`; `<target>.concurrency.pg.test.ts` for big areas only).
- **API e2e**: `apps/api/test/<area>.e2e-spec.ts`.
- **Web e2e**: `apps/web/e2e/<journey>.spec.ts`.
- **UI**: same folder as the component (`<Component>.stories.tsx`).
- **Visual**: `apps/web/visual/`.
- **Shared doubles and harnesses**: each package's `src/test/` folder (for example, `apps/api/src/test/in-memory-channels.ts`, `apps/api/src/test/pg-test-db.ts`, `apps/web/src/test/fake-channel-server.ts`). They are test support modules, not test files.
- **E2E fixtures and helpers**: `apps/api/test/support/` (API e2e) and `apps/web/e2e/support/` (Web e2e).

### Naming rules

- **Name files after the target or the behaviour, NEVER after a round, fix, or task.** Forbidden patterns: `*.roundN.*`, `*.fixN.*`, `*.rN.*`, `*.taskN.*`, `*.newN.*`. Add new scenarios to the target's existing test file, or to a file named after the behaviour it covers (for example, `drizzle-series.repository.concurrency.pg.test.ts`). Round and task IDs belong in commit messages, never in file names.
- **One target maps to one test file per layer.** Do not split one module's UT or IT tests across multiple ad-hoc files.
- **Allowed suffixes:**
  - `.test` (`.test.ts` / `.test.tsx`) — UT
  - `.pg.test` (`.pg.test.ts`) — IT (Postgres/Redis-backed)
  - `.scenarios.test` (`.scenarios.test.ts` / `.scenarios.test.tsx`) — UT scenario suites
  - `.concurrency.pg.test` (`.concurrency.pg.test.ts`) — IT concurrency suites (big areas only)
  - `.e2e-spec` (`apps/api/test/<area>.e2e-spec.ts`) — API e2e
  - `.spec` (`apps/web/e2e/<journey>.spec.ts`) — Playwright Web e2e (under `e2e/` only)
  - `.stories` (`<Component>.stories.tsx`) — Storybook UI stories and interaction tests
- **Titles start with scenario IDs:** every scenario test starts its title with the scenario IDs it proves, e.g. `it('[REQ-channel-005.S2] concurrent saves do not overwrite the owner', …)` or `test('[REQ-channel-005.S2] …', …)`.
- **Predefined UI element identities:** web tests (`apps/web/e2e/*.spec.ts`, `*.test.tsx`, `*.stories.tsx`) import element identities from `apps/web/src/shared/ui/test-ids.ts` (mirrored from `specs/changes/channel/ui-ids.md`). Prefer `role + accessible name` (`UI.*`); use `data-testid` (`TID.*`) only where no unique accessible name exists. Never locate by CSS class, `#id`, `:nth-child`, or tag structure. `scripts/spec-coverage.mjs` enforces registry sync, key usage, and no class/structure locators.

### The structure check and its allowlist

`scripts/test-structure-check.mjs` enforces the rules above (it runs in `pnpm verify` and in the pre-commit hook):

- a test file is never named after a round, fix or task (`*.round3.*`, `*.fix1.*`, `*.r2.*`, `*.task7.*`, `*.new.*`);
- a test file uses an allowed suffix, in its documented location: UT/IT/UI next to the target under `src/`, API e2e in `apps/api/test/`, Web e2e in `apps/web/e2e/`, and test checkers in `scripts/`. A `*.test.ts` inside a `src/test/` support folder is a double or harness, not a test;
- no test is `skip`/`todo`/`only`, none has an empty body, and none has only a stub assertion (`toBeTypeOf`, `toBeDefined`, `toBeTruthy`, `toBeFalsy`, or `expect(true)` as its only assertion).

**The two allowlists may only shrink.**

- `scripts/test-structure.allow.json` lists the round-named test files that still exist (they are consolidated into target-named files by the cleanup task in `specs/changes/channel/test-plan.md` §5). The check fails when a round-named file is missing from the list, and also when an entry is stale — its file is gone, or it is no longer round-named.
- `scripts/spec-coverage.allow.json` lists the `(scenario id, layer)` pairs that declare a `Layers:` line but have no scenario-titled test in that layer yet. The check fails when an entry is stale: the scenario no longer exists, the layer is no longer declared, or the pair is now proved (so the entry must be deleted as the backfill lands).

### Worktree and artifact hygiene

- **No scratch files in a worktree.** Probes, debug tests (`zz-*`), logs, screenshots, and browser profiles go in your scratchpad or `$TMPDIR`, never in the worktree. `git status --short` must be clean of scratch files before reporting completion.
- **Backstop output other than baselines is gitignored.** Only reference baselines (`bitmaps_reference`) and configuration live in git; generated test captures (`bitmaps_test`), HTML/JSON/CI reports (`html_report`, `json_report`, `ci_report`) are gitignored.

## 4. Vitest rules

- Import explicitly from `vitest`: `import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'`.
- **Every test proves its scenario's `Then` AND `MUST NOT` lines with value assertions.**
  - **No stub-only assertions:** forbidden as a test's only assertion: `toBeTypeOf`, `toBeDefined()`, `expect(true)`, or an empty/meaningless snapshot.
  - **No skipped or focused tests:** forbidden anywhere in committed tests: `it.skip`, `it.todo`, `it.only`, `test.skip`, `test.todo`, `test.only`, or an empty test body.
- **Async assertions:**
  - Always `await expect(promise).resolves…` and `await expect(promise).rejects.toThrow(…)`.
  - Wrap synchronous code under test when asserting throws: `expect(() => fn()).toThrow(…)`.
  - Use `expect.assertions(n)` or `expect.hasAssertions()` when assertions run inside callbacks.
- **Matchers:** use `toBe` for primitives and reference identity, `toEqual` or `toStrictEqual` for structural equality, and `toBeCloseTo` for floating-point numbers.
- **Mocks:**
  - Use `vi.fn()` and `vi.spyOn()`.
  - `vi.mock()` is hoisted, so use `vi.hoisted()` for any values or mock functions its factory references.
  - Clean up in `afterEach` with `vi.restoreAllMocks()` (or rely on `restoreMocks: true` in Vitest config; note `restoreMocks: true` can interfere with `test.concurrent` spies) so mocks never leak between tests.
- **Timers:** use `vi.useFakeTimers()` with `await vi.advanceTimersByTimeAsync(ms)`, and restore with `vi.useRealTimers()` in `afterEach`. Attach `.rejects` handlers before advancing timers.
- **Concurrency:** use `test.concurrent` (or `it.concurrent`) only for tests that share no mutable state, and use `expect` from the local test context (`async ({ expect }) => { … }`).
- **Cleanup:** never leave an unawaited promise, an open handle, or a running server. Close databases, pools, queues, and servers in `afterEach` or `afterAll`.

## 5. NestJS testing and API e2e (Supertest)

- Build testing modules with `await Test.createTestingModule({ imports, controllers, providers }).compile()`.
- Replace collaborators with `.overrideProvider(X).useValue(…)`, `.useClass(…)`, or `.useFactory({ factory, inject })`, and use `.overrideGuard(…)`, `.overridePipe(…)`, `.overrideInterceptor(…)`, `.overrideFilter(…)`, and `.overrideModule(…).useModule(…)` for those building blocks. Chain `.useMocker(token => …)` to supply mocks for remaining unprovided dependencies.
- Retrieve singleton instances with `moduleRef.get(X)`; use `await moduleRef.resolve(X)` for request-scoped or transient providers.
- **API e2e (`apps/api/test/<area>.e2e-spec.ts`):**
  - Boot the Nest application against a throwaway Postgres database (`createTestDatabase()`):
    ```ts
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    const app = moduleRef.createNestApplication();
    await app.init();
    ```
  - Send HTTP requests with Supertest: `await request(app.getHttpServer()).get(…).expect(200)` (assert status codes, `Content-Type`, response bodies, and error payloads).
  - Always call `await app.close()` (and drop/close the throwaway DB) in `afterAll`.
  - Keep shared API e2e fixtures in `apps/api/test/support/`.
- Prefer testing application services directly through their domain ports with doubles (UT). Reach for `Test.createTestingModule` when NestJS wiring (DI, guards, pipes, interceptors, filters, controllers) or the HTTP contract is what is being proved.

## 6. Web e2e (Playwright), UI (Storybook), and Visual (BackstopJS)

### Web e2e (Playwright)

- Lives in `apps/web/e2e/<journey>.spec.ts` with shared fixtures in `apps/web/e2e/support/`.
- Uses `@playwright/test` (`test`, `expect`) against the **real API, worker, and web** running on isolation-slot ports with the deterministic fake model (never mock away server state transitions).
- Install the browser once per machine with `pnpm --filter @aio/web exec playwright install chromium` (or `pnpm exec playwright install chromium` inside `apps/web`); the suite runs Chromium only. Run the layer with `pnpm test:e2e:web` (or `pnpm --filter @aio/web test:e2e`).
- Configure `playwright.config.ts` with `baseURL` and `webServer` (or slot-managed servers) pointing at the slot's `WEB_PORT` / `API_PORT`.
- Seed test data over the API through the fixtures in `apps/web/e2e/support/`, and start each run from a known state.
- Cover owner journeys, including at least one **race / stale-tab journey** and one **live-update journey** per stage.
- Start each `test(…)` title with its scenario IDs (`test('[REQ-…] …', async ({ page }) => { … })`).

### UI (Storybook + Storybook Vitest addon)

- Lives next to each component as `<Component>.stories.tsx`.
- Define a story for **every component state**.
- Write interaction tests in each story's `play` function using `storybook/test` (`expect`, `userEvent`, `within`, `fn`):
  ```ts
  import { expect, fn, userEvent, within } from 'storybook/test';
  ```
- Stories and their `play` functions run headlessly through the **Storybook Vitest addon** (`@storybook/addon-vitest` / `storybookTest` plugin in Vitest config) as part of `pnpm verify:e2e`.

### Visual (BackstopJS)

- Lives in `apps/web/visual/`.
- Scenarios are generated from the Storybook story index (`index.json`) so every component state is visually checked without hand-maintaining duplicate URL lists.
- A story tagged `no-visual` is left out of the BackstopJS scenario set (interaction-only stories whose visual surface is already captured by another state story). The tag is read by `visual/backstop.config.cjs`, so there is one exclusion mechanism, not two.
- Run with the **Docker engine** (`backstop test --docker`) so fonts and pixels render identically across macOS, Linux, and CI.
- Baselines (`bitmaps_reference`) are committed in git and updated **only** via `backstop approve` in a deliberate, reviewable commit (never silently overwritten).
- All other Backstop output (`bitmaps_test`, `html_report`, `json_report`, `ci_report`) is gitignored.

### Layer coverage: how `spec-coverage` proves a declared layer

Each scenario's `Layers:` line names the layers that must prove it ([spec-standard.md](spec-standard.md) §1). `scripts/spec-coverage.mjs` looks for a test whose title starts with the scenario id, in the location that layer uses:

| Layer     | Where the scenario id must start a test title                                                                   |
| --------- | --------------------------------------------------------------------------------------------------------------- |
| `ut`      | `*.test.ts(x)` or `*.scenarios.test.ts(x)` under `src/`, next to the target                                     |
| `it`      | `*.pg.test.ts` or `*.concurrency.pg.test.ts` under `src/`                                                       |
| `api-e2e` | `apps/api/test/*.e2e-spec.ts`                                                                                   |
| `web-e2e` | `apps/web/e2e/*.spec.ts`                                                                                        |
| `ui`      | a `*.stories.tsx` story whose `name` (or the component `title`) contains the scenario id                        |
| `visual`  | the same, **and** that story is part of the BackstopJS scenario set — a story tagged `no-visual` does not count |

- A scenario **without** a `Layers:` line keeps the older any-layer check, so nothing breaks before the backfill tags it.
- An unknown layer name is a gap, and so is a `Layers:` line with no known layer at all.
- A pair listed in `scripts/spec-coverage.allow.json` is not reported, and becomes a failure once it is proved (see §3).
- `node scripts/spec-coverage.mjs` prints the layer checks and the allowlist count for each stage, e.g. `ok (25 REQs, …, 235 layer checks, 46 allowlisted)`.

## 7. Scenario and red-phase rules

- **Fail for the stated reason in every declared layer:** a red-phase test must fail on today's code for the exact missing behaviour or defect described by its scenario in **every** layer declared in the spec — inspect the failure output to verify. One scenario ID may map to multiple tests, and every scenario has at least one test per declared layer.
- **Real Postgres for races:** concurrency scenarios run step by step against real Postgres using `WriteGate` / `createTestDatabase` (`apps/api/src/test/pg-test-db.ts`) and the `interleave` helper, which asserts that operation A really was held at its gate before operation B ran. Never rely on `setTimeout`, sleeps, or wall-clock timing.
- **Real checkpointer:** LangGraph checkpoint and resume behaviour is tested against the real `PostgresSaver`, never `MemorySaver`.
- **Fake models only:** use deterministic fake chat models and providers only. Never call a paid LLM or external network service.
- **Isolated test data:** each test sets up its own data. Throwaway Postgres databases come from `createTestDatabase()` in `apps/api/src/test/pg-test-db.ts`, and isolated Redis databases and local ports come from the coordinator's isolation slot.
  - Throwaway databases are named `<E2E_DB_PREFIX><pid>_<hex>` and are created and dropped only under that prefix, so a run can never touch another slot's database or the `app` database. Set the prefix from the isolation slot (for example `E2E_DB_PREFIX=zz_c_`); the default is `zz_e2e_`.
  - The API e2e harness drops its throwaway database even when boot fails, and `createTestDatabase()` drops the database it created when migrating or wiring the pools throws.
  - The API e2e app is booted with a `ControllableClock` (overriding the `CLOCK` provider), so a test that asserts an `updatedAt` order advances the clock (`e2e.clock.advance(ms)`) instead of sleeping.
  - **Queues are emptied before a run.** All e2e suites of one isolation slot share one Redis database, so a job a previous suite left queued would be drained by the next suite's worker into ITS throwaway database, and its counts and states would depend on what ran before it. Both entry points therefore obliterate every queue the app uses on the slot's Redis before any test runs — `apps/api/test/support/global-setup.ts` (Vitest `globalSetup` in `apps/api/vitest.e2e.config.ts`) and `apps/web/e2e/support/global-setup.ts` (Playwright `globalSetup`, plus `apps/web/e2e/support/start-api.ts`, which clears before it creates the database because Playwright starts its web servers before global setup). The queue list lives in each layer's `support/queue-reset.ts`, and both refuse a `REDIS_URL` / `E2E_REDIS_URL` that points at db 0 — the owner's own `pnpm dev` stack.
  - **A test that reads a whole shared queue runs alone.** The queue itself is the one thing an e2e file cannot isolate: a throwaway database is per file, but every file of a run shares the slot's Redis. So a test asserting on the queue as a whole (that a leftover job is still waiting, then that the entry point cleared it) cannot run beside another file that enqueues into, or clears, the same queue — the sibling wins the race and the assertion fails for a reason the code under test never had. Prove queue-level behaviour in its own sequential project instead of loosening the assertion: the API e2e layer's `vitest.e2e.config.ts` runs `test/queue-isolation.e2e-spec.ts` in project `queue-isolation` (`fileParallelism: false`, `sequence.groupOrder: 1`) after the parallel `e2e` project, and the web e2e layer's `playwright.config.ts` runs `e2e/queue-isolation.spec.ts` in project `queue-isolation` (one worker) before the `chromium` journeys, which `dependencies` makes wait for it. Identify a seeded job by its own job id, not by a total `waiting` count, so a leftover of another run cannot be mistaken for it.
- **Locked red tests (`tests.lock`):** tests listed in `tests.lock` at the repository root are locked once the red phase is committed. The green phase never edits them. If a locked test contradicts the spec, stop and report it rather than weakening the test.

## 8. Architecture stubs (doubles, fakes, harnesses)

- **Port-faithful semantics:** a double implements the **required domain port with the same semantics** as the real adapter:
  - atomic intent-plus-base writes, compare-and-set checks, and refused stale writes;
  - `null` deletes and returning the stored state after a write;
  - the exact same domain errors.
    Without faithful semantics, tests pass on a code path production never takes.
- **No optional methods or fallbacks:** do not add optional port methods or silent fallback branches in doubles or in production code.
- **Build doubles in the red phase:** write and wire the doubles during the red phase so the green phase never needs to edit a locked file in `tests.lock`.
- **Scope of canned stubs:** a stub that returns canned values is fine for a collaborator that is not under test. It is never a substitute for the behaviour a scenario is meant to prove.
- **Share domain logic:** prefer importing shared domain helpers over duplicating business rules inside a test double.
