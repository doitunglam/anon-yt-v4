# Testing guide (anon-yt-v4)

Web component and hook tests and component stories live beside their target inside its unit folder, for example `features/channel-detail/components/AttributeTable/AttributeTable.test.tsx`. Page tests and stories live in `page/<Page>/`; cross-page visual stories live in the feature's `stories/`. Feature roots contain only `index.ts`. `scripts/test-structure-check.mjs` enforces feature roots and web test/story co-location, and dependency-cruiser enforces unit entry points.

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

All feature and bug-fix work follows strict TDD across every declared layer (Canon TDD: write the test list first, then red → green → verify):

```text
spec (Example map + UI checklist IDs)
  → red (test-list.md reviewed → failing tests in EVERY declared layer + auto checklist tests + manual charters)
  → green (all tests pass, coder runs red → green, full suite once after merge)
  → verify / review (exploratory session on manual charters + confirmation)
```

### Phase gates and roles

| Phase / Role   | Owner       | Gate / responsibility                                                                                                                                                                                               |
| -------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Spec**       | Coordinator | Every REQ has an Example map (Rules, Examples, open Questions answered before red) and UI REQs list their applicable [docs/ui-checklist.md](ui-checklist.md) item IDs.                                              |
| **Red**        | Tester      | `specs/changes/<change>/test-list.md` passes pre-green review; every `auto` item has a failing (or passing-regression) test in its cheapest layer; every `manual` item has a charter; tests locked in `tests.lock`. |
| **Green**      | Coder       | Never edits locked tests (`tests.lock`); runs its layer tests red → green; full suite passes once after merge.                                                                                                      |
| **Review**     | Reviewer    | Independent judge executing exploratory sessions on manual charters + confirmation — **not** bug hunting for invariants that automated oracles cover.                                                               |
| **Governance** | Coordinator | Owns phase gates, the Escape log (§13), and escape-rate metrics (escapes per round per layer).                                                                                                                      |

### Verification gates

- **`pnpm verify`**: static checks (`typecheck`, `lint`, `css:colors`, `test:scripts`, `test:structure`, `spec:coverage`, `tests:lock`, `build`) + **UT** + **IT**.
- **`pnpm verify:e2e`**: **API e2e** + **Playwright** (Web e2e) + **Storybook tests** (UI) + **BackstopJS** (Visual), run as `test:e2e:api && test:e2e:web && test:storybook && test:visual`.
- **`test:structure`** (`node scripts/test-structure-check.mjs`) enforces §3: file naming, allowed suffixes and locations, no skipped/focused/empty tests, and no stub-only assertions.
- **`tests:lock`** (`node scripts/tests-lock-check.mjs`) hashes every file in `tests.lock` and fails on any edit, so a green phase cannot weaken a locked red test (§7).
- **`spec:coverage`** (`node scripts/spec-coverage.mjs`) checks every `Standard: v1` spec (including layer coverage), UI element identity registry parity (`ui-ids.md` ↔ `test-ids.ts`), and that every ⛔ item in [docs/ui-checklist.md](ui-checklist.md) is tagged `auto:` or `manual:` with every `auto:` item proved by a `[UIC-<id>]`-tagged web test (§11).

Both `green` and `verify` phases **must pass both `pnpm verify` and `pnpm verify:e2e`**.
**Every e2e script builds the workspace packages it imports before running** (`pnpm build:packages`, i.e. `turbo run build --filter='./packages/*'`), so a stale `packages/contract/dist` can never make a layer pass or fail wrongly. `turbo.json` repeats this as `dependsOn: ["^build"]` on `test:e2e`, `test:storybook` and `visual:test`.

**CI (GitHub Actions)** runs both `pnpm verify` and `pnpm verify:e2e` on every pull request and on every push to `develop` or `main` (feature branches run through their pull request) ([`.github/workflows/ci.yml`](../.github/workflows/ci.yml)):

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
- **UI**: same folder as the component (`<Component>.stories.tsx`); page-level visual stories live in `features/<feature>/stories/`.
- **Visual**: `apps/web/visual/`.
- **Shared doubles and harnesses**: each package's `src/test/` folder (for example, `apps/api/src/test/in-memory-channels.ts`, `apps/api/src/test/pg-test-db.ts`, `apps/web/src/test/fake-channel-server.ts`). They are test support modules, not test files.
- **E2E fixtures and helpers**: `apps/api/test/support/` (API e2e) and `apps/web/e2e/support/` (Web e2e).

### Naming rules

- **Name files after the target or the behaviour, NEVER after a round, fix, or task.** Forbidden patterns: `*.roundN.*`, `*.fixN.*`, `*.rN.*`, `*.taskN.*`, `*.newN.*`. Add new scenarios to the target's existing test file, or to a file named after the behaviour it covers (for example, `drizzle-series.repository.concurrency.pg.test.ts`). Round and task IDs belong in commit messages, never in file names.
- **One target maps to one test file per layer.** Do not split one module's UT or IT tests across multiple ad-hoc files (`<target>.entity-ui.test.tsx`, `<target>.load-states.test.tsx`, `<topic>-<target>.test.ts` are all violations). The full budget per target is:
  - **UT:** `<target>.test.ts(x)` plus at most one `<target>.scenarios.test.ts(x)`. Shared render/fixture helpers live once in the package's `src/test/` folder, never as local copies in each file.
  - **IT:** `<target>.pg.test.ts` plus at most one `<target>.concurrency.pg.test.ts` (big areas only).
  - **UI:** one `<Component>.stories.tsx` per component.
  - **Web e2e:** one `<journey>.spec.ts` per owner journey. Cross-cutting UI quality (oracles, colour scheme, responsive, hover/layers, checklist tags) runs inside the journeys that reach those states — at most one extra `ui-quality.spec.ts` for states no journey reaches. Never add a spec per slice, round, or checklist section.
  - **Placement by layer, not by flag:** a `.test.ts` never touches real Postgres, Redis, or `PostgresSaver`; a test that needs them is a `.pg.test.ts`, never `describe.skipIf(!reachable)` inside a UT file.
  - **Every app has tests:** no workspace runs `vitest --passWithNoTests`.
  - **Support code is shared and small:** a helper needed by two layers or apps (for example `queue-reset.ts`) lives in one place and is imported; a support module over ~400 lines (for example `oracles.ts`) is split into domain modules behind a barrel.
- **Allowed suffixes:**
  - `.test` (`.test.ts` / `.test.tsx`) — UT
  - `.pg.test` (`.pg.test.ts`) — IT (Postgres/Redis-backed)
  - `.scenarios.test` (`.scenarios.test.ts` / `.scenarios.test.tsx`) — UT scenario suites
  - `.concurrency.pg.test` (`.concurrency.pg.test.ts`) — IT concurrency suites (big areas only)
  - `.e2e-spec` (`apps/api/test/<area>.e2e-spec.ts`) — API e2e
  - `.spec` (`apps/web/e2e/<journey>.spec.ts`) — Playwright Web e2e (under `e2e/` only)
  - `.stories` (`<Component>.stories.tsx`) — Storybook UI stories and interaction tests
- **Titles start with scenario IDs (and UI checklist tags):** every scenario test starts its title with the scenario IDs it proves, e.g. `it('[REQ-channel-005.S2] concurrent saves do not overwrite the owner', …)` or `test('[REQ-channel-005.S2] …', …)`. Web tests and stories that prove automated `docs/ui-checklist.md` ⛔ items include `[UIC-<id>]` tags in their title (for example, `test('[REQ-channel-026.S1][UIC-B4][UIC-B7] …', …)` or `test('[UIC-B4] …', …)`); multiple tags are allowed.
- **Predefined UI element identities:** web tests (`apps/web/e2e/*.spec.ts`, `*.test.tsx`, `*.stories.tsx`) import element identities from `apps/web/src/shared/ui/lib/test-ids.ts` (mirrored from `specs/changes/channel/ui-ids.md`). Prefer `role + accessible name` (`UI.*`); use `data-testid` (`TID.*`) only where no unique accessible name exists. Never locate by CSS class, `#id`, `:nth-child`, or tag structure. `scripts/spec-coverage.mjs` enforces registry sync, key usage, and no class/structure locators.

### The structure check and its allowlist

`scripts/test-structure-check.mjs` enforces the rules above (it runs in `pnpm verify` and in the pre-commit hook):

- a test file is never named after a round, fix or task (`*.round3.*`, `*.fix1.*`, `*.r2.*`, `*.task7.*`, `*.new.*`);
- a test file uses an allowed suffix, in its documented location: UT/IT/UI next to the target under `src/`, API e2e in `apps/api/test/`, Web e2e in `apps/web/e2e/`, and test checkers in `scripts/`. A `*.test.ts` inside a `src/test/` support folder is a double or harness, not a test;
- no target has more test files per layer than the budget above (UT `.test` + `.scenarios.test`, IT `.pg.test` + `.concurrency.pg.test`, one story file per component); a file's target is the module it is named after, so `<target>.<topic>.test.tsx` and `<topic>-<target>.test.ts` count against `<target>`;
- no `.test.ts` imports a real database or Redis client (`pg`, `postgres`, `ioredis`, `PostgresSaver`) or uses `describe.skipIf` on infrastructure reachability;
- no test is `skip`/`todo`/`only`, none has an empty body, and none has only a stub assertion (`toBeTypeOf`, `toBeDefined`, `toBeTruthy`, `toBeFalsy`, or `expect(true)` as its only assertion);
- every `apps/web/src/features/<feature>/` root contains only `index.ts` (plus group folders);
- every `apps/web/src/` test and component story sits in the same folder as its target module (except page-level visual stories in `features/<feature>/stories/` and `shared/ui/feedback/ToastStatus.stories.tsx`).

**The two allowlists may only shrink.**

- `scripts/test-structure.allow.json` lists the round-named and over-budget (multi-file-per-target) test files that still exist (they are consolidated into target-named files by the cleanup task in `specs/changes/channel/test-plan.md` §5). The check fails when a round-named file is missing from the list, and also when an entry is stale — its file is gone, or it is no longer round-named.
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
- A story that ends with a modal open is tagged `visual-viewport`: its scenarios capture the `viewport` instead of the full `document`, so a phone full-screen modal keeps its footer and a desktop overlay covers the whole capture. Every other story keeps the `document` capture.
- A visual story's `play` (and mount driver) ends at rest: after hovering or focusing a `Tooltip` trigger it moves the pointer off the trigger and drops focus, unless the open layer is the story's subject.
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
- **Isolated test data:** each test sets up its own data. Throwaway Postgres databases come from `createTestDatabase()` in `apps/api/src/testing/pg-test-db.ts`, and isolated Redis databases and local ports come from the coordinator's isolation slot.
  - **The isolation slot comes from the shell, never from a default.** A slot is the set of values a run owns on a shared machine: `E2E_API_PORT`, `E2E_WEB_PORT`, `E2E_REDIS_URL`, `E2E_DB_PREFIX` (plus `REDIS_URL` for the API e2e layer, whose app reads it) and, for the visual layer, `VISUAL_PORT` and `VISUAL_BASE_URL`. The harness reads them with `requireIsolationEnv()` (`packages/test-support/src/isolation-env.ts`) and **exits before touching a database, queue or port** when one is missing, printing the exact `export …` lines to paste. It never reads a slot from the worktree `.env` (that file is the developer's own `pnpm dev` stack) and never falls back to a default slot: a default would be another worker's slot on the same machine, which is how two e2e runs silently overwrite each other's queued jobs and throwaway databases. Export the slot before every run:
    ```bash
    export E2E_API_PORT=4201 E2E_WEB_PORT=4202 \
      E2E_REDIS_URL=redis://127.0.0.1:16379/8 REDIS_URL=redis://127.0.0.1:16379/8 \
      E2E_DB_PREFIX=zz_a_ VISUAL_PORT=6252 VISUAL_BASE_URL=http://127.0.0.1:6252
    ```
    `VISUAL_BASE_URL` must name `VISUAL_PORT` (the server the visual run starts and the URL the BackstopJS container captures); a mismatch is refused rather than capturing the wrong pages. The refusal and the "nothing was cleared" half are proved by `packages/test-support/src/isolation-env.test.ts` and `src/queue-reset.test.ts` (UT), and the live entry points are proved by each layer's `queue-isolation` test.
  - Throwaway databases are named `<E2E_DB_PREFIX><pid>_<hex>` (web e2e: `<E2E_DB_PREFIX>web_e2e_<pid>_<hex>`) and are created and dropped only under that prefix, so a run can never touch another slot's database or the `app` database. `E2E_DB_PREFIX` has no default: it looks like `zz_a_` and is always part of the slot the shell exports.
  - The API e2e harness drops its throwaway database even when boot fails, and `createTestDatabase()` drops the database it created when migrating or wiring the pools throws.
  - The API e2e app is booted with a `ControllableClock` (overriding the `CLOCK` provider), so a test that asserts an `updatedAt` order advances the clock (`e2e.clock.advance(ms)`) instead of sleeping.
  - **Queues are emptied before a run, by one implementation.** All e2e suites of one isolation slot share one Redis database, so a job a previous suite left queued would be drained by the next suite's worker into ITS throwaway database, and its counts and states would depend on what ran before it. Every entry point calls `resetE2eQueues()` from `packages/test-support` — `apps/api/test/support/global-setup.ts` (Vitest `globalSetup` in `apps/api/vitest.e2e.config.ts`) and `apps/web/e2e/support/global-setup.ts` (Playwright `globalSetup`, plus `apps/web/e2e/support/start-api.ts`, which clears before it creates the database because Playwright starts its web servers before global setup). The two `support/queue-reset.ts` files are thin re-exports that only name their layer's variable, so the queue list (`E2E_QUEUE_NAMES` in `@aio/agent-events`), the batch size and the refusal live once. Every entry point refuses a `REDIS_URL` / `E2E_REDIS_URL` that points at db 0 — the owner's own `pnpm dev` stack — before it builds a client, so a run without a slot clears nothing.
  - **A test that reads a whole shared queue runs alone.** The queue itself is the one thing an e2e file cannot isolate: a throwaway database is per file, but every file of a run shares the slot's Redis. So a test asserting on the queue as a whole (that a leftover job is still waiting, then that the entry point cleared it) cannot run beside another file that enqueues into, or clears, the same queue — the sibling wins the race and the assertion fails for a reason the code under test never had. Prove queue-level behaviour in its own sequential project instead of loosening the assertion: the API e2e layer's `vitest.e2e.config.ts` runs `test/e2e/queue-isolation.e2e-spec.ts` in project `queue-isolation` (`fileParallelism: false`, `sequence.groupOrder: 1`) after the parallel `e2e` project, and the web e2e layer's `playwright.config.ts` runs `e2e/queue-isolation.spec.ts` in project `queue-isolation` (one worker) before the `chromium` journeys, which `dependencies` makes wait for it. Identify a seeded job by its own job id, not by a total `waiting` count, so a leftover of another run cannot be mistaken for it.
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

## 9. Test design techniques

Scenario-only TDD covers happy-path functional behaviour, leaving non-functional invariants, data extremes, and interaction transitions untested. Every red phase generates its test list (§10) using four concrete techniques derived from the spec's Example map, ISTQB BVA, NIST SP 800-142 combinatorial testing, and Bach's Heuristic Test Strategy Model (SFDIPOT).

### 9.1 SFDIPOT prompts (risk & variance brainstorming)

Walk all seven quality-factor categories against every new or changed feature so variance is enumerated before writing tests:

| Factor         | Question to ask                                                                    | Worked Channel example                                                                                                         |
| -------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| **Structure**  | What components, cards, modals, overlays, and routes compose the surface?          | `EntityHeader`, `ActivityZone`, `OutputPlanCard` (`Timeline`), `CustomFieldsModal` (`Tabs`), `EditChannelModal`, `#review-map` |
| **Function**   | What user actions, mutations, validations, and refusal states exist?               | Create channel, reorder outputs (drag/keyboard/menu), toggle review, `Add preset fields`, delete in place, `Setup` refusal     |
| **Data**       | What extremes, empties, duplicates, unicode, or unbroken strings can arrive?       | 120-char name, unbroken 90-char URL in description, 0 vs 14+ outputs (incl. `document`), 5+ fields/level, removed presets      |
| **Interfaces** | What API contracts, anchors, focus flows, toasts, and overlay portals interact?    | In-page `#review-map` anchor vs sticky header, `Notifications` toast vs open `Modal` footer, CAS `CONFLICT` response           |
| **Platform**   | Which viewports, colour schemes, and pointer/keyboard/touch modes apply?           | `320px` / `375px` / `768px` / `1440px`, `light` / `dark`, mouse hover, keyboard `Tab`/`Escape`, coarse touch tap               |
| **Operations** | What happens across tabs, refreshes, interrupted drags, and dirty modal closes?    | Stale-tab conflict (`Changed elsewhere`), reload preserving colour scheme, mouseup racing pointermove, dirty-close confirm     |
| **Time**       | What races, pending writes, hover open/close delays, and live updates can collide? | Double-submit create, pending mutation disabling writes, pointer crossing gap from badge to `HoverCard`/`Popover` dropdown     |

### 9.2 Equivalence partitioning & Boundary Value Analysis (EP / BVA)

Partition every data dimension and test on and immediately across every boundary (especially every `Collapse` threshold, card limit, and viewport breakpoint):

- **Text length & wrapping:** empty (`0`), short nominal (`12` chars), max/long (`120`-char channel name), long unbroken token (`https://example.com/very-long-unbroken-segment-...` with zero spaces).
- **List sizes around limits (`0 / 1 / 3 / 4 / many`):** `0` items (empty state), `1` item, `3` items (exact `Collapse` threshold — no `"Show N more"` trigger), `4` items (`Collapse` appears with `"Show 1 more"`), `14+` outputs (multi-step stress plan including `document` kind).
- **Field counts per level & lifecycle:** `0`, `3`, `4`, `5+` active fields per level (`Channel` / `Series` / `Episode`), plus soft-removed preset fields eligible for `Restore` or `Add preset fields`.

**Worked Channel example (`CustomFieldsModal` active-field list, `Collapse` threshold = 3):**

| Dimension           | Partitions & Boundaries                                      | Expected behaviour                                                                                                          |
| ------------------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| Active fields/level | `0` (empty), `1`, `3` (on threshold), `4` (+1), `6` (stress) | `0` shows empty cue; `1–3` renders all rows with no `Show N more`; `4` shows 3 + `Show 1 more`; `6` shows 3 + `Show 3 more` |
| Removed preset keys | `0` removed, `1` removed, all preset keys removed            | `Add preset fields` restores only missing keys without duplicating active keys                                              |
| Channel description | empty, 1 sentence, 120-char name + unbroken URL              | Wraps cleanly at `320px` (`expectReflow`, `expectNoClippedText`); `HoverCard` stays in viewport                             |

### 9.3 State table (interactive components)

Every interactive component (overlay, modal, toggle, drag handle, confirm-in-place button) gets a state × input table. **Run the quality oracles (§11) in every reachable state, not only on the page at rest.**

**Worked Channel example (`EntityStatusBadge` refusal popover in `Setup` state):**

| State        | Mouse hover trigger | Pointer moves onto dropdown      | Mouse leaves both  | Keyboard blur / `Tab` away | Touch tap trigger | Keyboard `Tab` + `Enter`/`Space` | `Escape` / outside click   |
| ------------ | ------------------- | -------------------------------- | ------------------ | -------------------------- | ----------------- | -------------------------------- | -------------------------- |
| `closed`     | → `hover-open`      | n/a                              | `closed`           | `closed`                   | → `pinned`        | → `pinned` (focus stays usable)  | `closed`                   |
| `hover-open` | stays `hover-open`  | stays `hover-open` (WCAG 1.4.13) | → `closed` (150ms) | → `closed` (immediate)     | → `pinned`        | → `pinned`                       | → `closed` (focus returns) |
| `pinned`     | stays `pinned`      | stays `pinned`                   | stays `pinned`     | stays `pinned`             | → `closed`        | → `closed` (if trigger)          | → `closed` (focus returns) |

Oracles checked in `hover-open` and `pinned`: `expectLayersInViewport`, `expectHoverLayerPersists`, `expectTouchTargets44` (`< sm`), `expectAxeClean`.

### 9.4 Pairwise context matrix

Testing every combination of `4 viewports × 2 schemes × 3 inputs × 2 data profiles` (= 48 cells) is slow; testing only one happy cell (`1440 / light / mouse / nominal`) misses mobile, dark-mode, touch, and stress failures. Use a **pairwise (2-way covering) matrix** from `apps/web/e2e/support/contexts.ts` so every pair of factor values runs at least once in 8 contexts:

**Worked Channel pairwise matrix (8 runs covering all 2-way pairs):**

| Context | Viewport   | Scheme  | Input      | Data profile | Primary checks                                                                               |
| ------- | ---------- | ------- | ---------- | ------------ | -------------------------------------------------------------------------------------------- |
| `C1`    | `320×640`  | `light` | `touch`    | `stress`     | `expectReflow`, `expectNoClippedText`, `expectTouchTargets44`, touch-pin layers              |
| `C2`    | `320×640`  | `dark`  | `keyboard` | `nominal`    | `expectReflow`, `expectAxeClean`, mobile `Burger` nav, `Escape` focus return                 |
| `C3`    | `375×667`  | `dark`  | `touch`    | `stress`     | `expectReflow`, `expectTouchTargets44`, fullScreen `Modal` scroll, toast clearance           |
| `C4`    | `375×667`  | `light` | `mouse`    | `nominal`    | `expectReflow`, `expectLayersInViewport`, in-place delete confirm                            |
| `C5`    | `768×1024` | `light` | `keyboard` | `stress`     | `expectAxeClean`, `expectLayersInViewport`, keyboard pipeline reorder                        |
| `C6`    | `768×1024` | `dark`  | `mouse`    | `nominal`    | `expectHoverLayerPersists`, `expectAnchorsResolve`, `expectAxeClean`                         |
| `C7`    | `1440×900` | `light` | `mouse`    | `stress`     | `expectCardsFitViewport`, `expectHoverLayerPersists`, `expectToastsClearOfDialog`, mouse DnD |
| `C8`    | `1440×900` | `dark`  | `keyboard` | `stress`     | `expectCardsFitViewport`, `expectAxeClean`, `expectAnchorsResolve`, dirty modal close        |

## 10. Test list

Every red phase starts by authoring **`specs/changes/<change>/test-list.md`** before writing any test code. The test list passes **pre-green review** before red tests are written.

Rules for the test list:

- Every row cites its **source/technique** (Example map rule, SFDIPOT, EP/BVA, State table, Pairwise, or UI checklist item).
- Assign each item to the **cheapest layer** that can catch the defect (`ut` < `ui` < `api-e2e` < `web-e2e` / `visual`).
- Mark each item `auto` (maps to a concrete test file + scenario/`[UIC-<id>]` tag) or `manual` (maps to an exploratory charter ID `CH-*` in §12).

### Template (`specs/changes/<change>/test-list.md`)

| id       | source/technique                | layer     | auto/manual | test or charter                                                                                                            |
| -------- | ------------------------------- | --------- | ----------- | -------------------------------------------------------------------------------------------------------------------------- |
| `TL-001` | Example map `REQ-channel-028`   | `ut`      | `auto`      | `apps/web/src/shared/ui/entity-status.test.ts` — `[REQ-channel-028.S1]` priority derivation                                |
| `TL-002` | State table `EntityStatusBadge` | `web-e2e` | `auto`      | `apps/web/e2e/channels-oracles.spec.ts` — `[UIC-E6][UIC-G1]` `expectHoverLayerPersists`                                    |
| `TL-003` | EP/BVA stress URL + `320px`     | `web-e2e` | `auto`      | `apps/web/e2e/channels-oracles.spec.ts` — `[UIC-B4][UIC-B7]` `expectReflow`, `expectNoClippedText`, `expectTouchTargets44` |
| `TL-004` | Pairwise `C7` stress card       | `web-e2e` | `auto`      | `apps/web/e2e/channels-oracles.spec.ts` — `[UIC-A6]` `expectCardsFitViewport`                                              |
| `TL-005` | Checklist `A1` 5s hierarchy     | `manual`  | `manual`    | `CH-A1` (visual hierarchy & single-sentence job scan)                                                                      |

## 11. Quality oracles

Shared web test assets are built once under `apps/web/e2e/support/` and reused by every UI stage so non-functional checklist items are enforced automatically across every state of every component — **not just on the page at rest**:

| Helper module                      | Responsibility                                                                                                                                                                                                                       |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `apps/web/e2e/support/oracles.ts`  | Reusable Playwright quality oracles listed below; invoked in every reachable component state (rest, modal open, popover/hovercard/menu open, toast visible, dirty form, conflict, error).                                            |
| `apps/web/e2e/support/profiles.ts` | Shared data-profile fixtures: `nominal`, `boundary`, and `stress` (120-char name, long unbroken URL description, 14+ outputs incl. `document`, 5+ fields/level, removed preset fields, `Setup` refusal, waiting/producing activity). |
| `apps/web/e2e/support/contexts.ts` | Pairwise context runner iterating the covering array (`viewport` × `scheme` × `input` × `data profile`).                                                                                                                             |

### Standard oracle catalog (`apps/web/e2e/support/oracles.ts`)

| Oracle function                 | Invariant asserted                                                                                                                                                                                                                                                                                                                                                                          | Checklist IDs    |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| `expectReflow`                  | Document reflow: `document.documentElement.scrollWidth <= window.innerWidth` (no horizontal overflow at `320px`/`375px` & zoom).                                                                                                                                                                                                                                                            | `B4`             |
| `expectNoClippedText`           | No clipped text inside text containers (`scrollWidth <= clientWidth + 1` unless deliberately truncated with an accessible cue).                                                                                                                                                                                                                                                             | `B4`             |
| `expectTouchTargets44`          | Every visible interactive control (including `[tabindex="0"]` stops) below `sm` (`< 768px`) has hit box `>= 44×44px` and no overlap.                                                                                                                                                                                                                                                        | `B7`             |
| `expectLayersInViewport`        | Every open layer (`Modal`, `Popover`, `HoverCard`, `Menu`, `Tooltip`, `Drawer` dropdown) fits completely inside the viewport.                                                                                                                                                                                                                                                               | `A6`, `E6`       |
| `expectModalFooterVisible`      | Inside any open `EditorModal` (`[role="dialog"]`), footer action buttons (`Cancel`, `Save changes`, `Save fields`, etc.) stay completely inside the visible dialog rect and viewport without scrolling, including desktop `stress` and conflict states.                                                                                                                                     | `A6`             |
| `expectHoverLayerPersists`      | Moving pointer from trigger onto a hover dropdown keeps it open, and a touch tap pins it open until dismissed (WCAG 1.4.13).                                                                                                                                                                                                                                                                | `B2`, `E6`, `G1` |
| `expectAnchorsResolve`          | Every in-page `#…` anchor resolves to a visible target element and is not obscured by sticky headers after scrolling.                                                                                                                                                                                                                                                                       | `E1`             |
| `expectFocusNotObscured`        | Full `Tab` then `Shift+Tab` walk (whole page from bottom, and inside open modals, including `[tabindex]` non-button stops): every focused control outside the fixed/sticky header sits fully below header bottom and inside viewport, is never clipped by an `overflow: hidden/clip` ancestor, and uses Mantine's design-token ring (never `outline-style: auto`).                          | `E2`             |
| `expectAttributeLabelsReadable` | Every active `AttributeTable` `Field name` input wraps/auto-grows (`scrollWidth <= clientWidth` and no hidden/clipped overflow, checked at `375px` & `1440px`; no tooltip/`title` substitute).                                                                                                                                                                                              | `B2`, `B3`, `H6` |
| `expectDocumentTitleAndNo404s`  | Every route sets the exact em-dash `<title>` (`Jobs — All-in-One Studio`, `<run label, else run id> — All-in-One Studio`, `Channels — All-in-One Studio`, `<channel name> — All-in-One Studio` following renames; never `"All-in-One Jobs"`), reports zero console 404s, and resolves `<link rel="icon">` / `/favicon.ico` without a 404 or HTML fallback.                                  | `F4`, `D5`       |
| `expectToastsClearOfDialog`     | In-dialog toasts never intersect dialog controls and keep `>= 8px` vertical clearance; page-level toasts sit below the fixed `AppShell.Header` and never intersect header controls.                                                                                                                                                                                                         | `C4`             |
| `expectHeaderAligned`           | At mobile viewports (`320px`/`375px`), every visible `AppShell.Header` child (and brand label) has its vertical centre within `2px` of the header's vertical centre and of its peers.                                                                                                                                                                                                       | `B4`             |
| `expectSentenceCase`            | Headings, dialog titles, and UI buttons use sentence case (proper nouns and acronyms listed in one central allowlist; user entity names excluded).                                                                                                                                                                                                                                          | `D5`             |
| `expectCardsFitViewport`        | Summary/overview cards fit within one desktop viewport (`<= 900px` tall at `1440×900`).                                                                                                                                                                                                                                                                                                     | `A6`             |
| `expectAxeClean`                | `@axe-core/playwright` (`wcag22aa` tags) reports zero violations across light and dark colour schemes.                                                                                                                                                                                                                                                                                      | `E3`, `E4`, `F3` |
| `expectAlignment`               | Bounding-box alignment (`RULE-align`): Timeline bullet centre-y == step title centre-y (`±1px`), icon centre-y == label line-box centre-y (`±1px`), and repeated row columns share identical `x` (`±1px`) across rows at `1440` and `768`.                                                                                                                                                  | `H2`             |
| `expectTokenForms`              | Semantic token separation (`RULE-token-forms`): status pills carry dot + word, `CategoryText` has transparent bg & no border, `ActorChip` shows distinct `You`/`Agent` round avatars, steps render one review `Switch` each, multi-form cards show a legend, and cards at rest have no drop shadow or `>= 3` inline icon buttons per row.                                                   | `H3`             |
| `expectExplainTooltips`         | Consequence explanation (`RULE-explain`): drag handles, actor toggles, gate options, salvage options, and icon-only buttons open a consequence `Tooltip` (distinct from label, inside viewport, dismissible on `Escape`; fixed-header `colorSchemeToggle` tooltip never overlaps page buttons); `(i)` `InfoTip` triggers open `info-tip-popover` on click/tap and return focus on `Escape`. | `H4`             |

### UI checklist tag convention (`[UIC-<id>]`)

Every ⛔ item in [docs/ui-checklist.md](ui-checklist.md) is tagged either `auto: <oracle/test>` or `manual: <charter id>`.

- Any web test (`apps/web/e2e/*.spec.ts`, `apps/web/src/**/*.test.tsx`) or Storybook story (`apps/web/src/**/*.stories.tsx`) that proves an automated checklist item tags its title with **`[UIC-<id>]`** — for example:
  ```ts
  test('[REQ-channel-026.S1][UIC-B4][UIC-B7] stress profile holds reflow and 44px targets at 320px', async ({
    page,
  }) => {
    // ...
  });
  ```
- Multiple `[UIC-<id>]` tags per test title are allowed.
- `scripts/spec-coverage.mjs` parses [docs/ui-checklist.md](ui-checklist.md) and **fails** if any ⛔ item lacks an `auto:`/`manual:` tag, if a `manual:` charter ID is missing from the checklist's charter section, or if any `auto:` ⛔ item has no non-skipped web test or story tagged `[UIC-<id>]`.

## 12. Exploratory charters

Automated oracles eliminate repetitive bug hunting for measurable invariants so the reviewer spends review time on judgement-heavy usability, copy, and information-architecture charters (`manual: CH-*` in [docs/ui-checklist.md](ui-checklist.md) and `manual` rows in `test-list.md`).

### Charter template

```markdown
- **Charter ID:** `CH-<id>` (maps to checklist item or test-list row)
- **Explore:** <route / component / workflow and states>
- **With:** <data profile, viewports, light/dark schemes, input modes>
- **To discover:** <specific human-judgement risks or potential oracle blind spots>
- **Timebox:** <e.g., 10 min>
- **Notes & evidence:** <verdict, observations, or filed findings>
```

## 13. Escape log

Every defect discovered in review or by the owner after tests passed enters the **escape loop**:

1. **Classify the gap** into one of four root classes:
   - `test gap` — the technique, fixture, state table, or oracle missed a verifiable behaviour;
   - `process gap` — a gate, review step, or test-list review was skipped or incomplete;
   - `tooling gap` — a checker, harness, or runner failed to catch or run the check;
   - `requirement gap` — the spec/example map did not state the rule or left an open question unanswered.
2. **Log the escape** in the table below at the **cheapest layer** that could have caught it.
3. **Fix the generator** (technique, data profile, oracle, checklist mapping, or spec standard) so the entire defect class is prevented in future stages.
4. **Write a red regression test** (and record a seeded fault in §14) **before** any coder fix lands.

| Date       | Finding                                                                                                                                                                                                                                                    | Gap class         | Cheapest layer  | Generator fix                                                                                                                                                                                                                                                                                                             | Regression test                                                                                                                                                                                                                                                           |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-05 | D13: Owner simplified step review to one switch                                                                                                                                                                                                            | `requirement gap` | `ut`            | Specify switch identity, tooltip, pending and rollback behavior                                                                                                                                                                                                                                                           | `REQ-channel-030.S7/S8`; fault `27-move-up-down-on-output-rows` retargeted onto the Phosphor icon names (`ArrowUpIcon`/`ArrowDownIcon`) and its explicit D11 marker, coordinator-approved 2026-12-05                                                                      |
| 2026-12-05 | D13: the red phase shipped 3 assertions that crashed instead of asserting (`within()` scope object passed to a jest-dom text matcher) and 2 e2e cases that could not pass (focus tooltip after a pointer click; a deliberate 500 left in `session.errors`) | `process gap`     | `ut`, `web-e2e` | Generator fix: a red proof must quote the **intended assertion message** per test, never a crash or a harness error, and the red-phase checklist proves each new case fails on its own assertion                                                                                                                          | repaired in the green phase, coordinator-approved 2026-12-05: the three cases assert on the step's DOM node, the tooltip opens by hover, the S8 filter excludes only the deliberate review-write 500; seeded fault 34 now fails on the D13 assertion, 20/20 each e2e case |
| 2026-12-09 | D16: the page toast sat in the top-right corner over a profile header's own action buttons for its whole lifetime, and no oracle measured where the page region was docked                                                                                 | `test gap`        | `web-e2e`       | `expectPageToastsBottomRight` oracle (region's right/bottom gap against the provider's spacing token within 2px at `>= 768px`, the phone gutter layout below `sm`, clearance from the AppShell header/navbar, newest-nearest-the-corner stack order) + checklist C4 mapped to it + seeded fault `47-page-toast-top-right` | `[UIC-C4]` placement test across `320`/`375`/`768`/`1440` in `apps/web/e2e/ui-quality.spec.ts`                                                                                                                                                                            |
| 2026-12-05 | D14: Stacked two-line rows at 375px passed every check; no oracle measured row height consistency                                                                                                                                                          | `test gap`        | `web-e2e`       | `expectRowRhythm` oracle + checklist H7 + seeded faults 34 and 35                                                                                                                                                                                                                                                         | `[UIC-H7]`                                                                                                                                                                                                                                                                |
| 2026-12-02 | `EntityStatusBadge` refusal popover closed on touch tap or pointer-to-dropdown                                                                                                                                                                             | `test gap`        | `web-e2e`       | State table for hover/popover layers + `expectHoverLayerPersists` oracle (WCAG 1.4.13) + touch pairwise row                                                                                                                                                                                                               | `[UIC-E6][UIC-G1]` `expectHoverLayerPersists` in `apps/web/e2e/channels-oracles.spec.ts` (fix `566ac01`)                                                                                                                                                                  |
| 2026-12-02 | `Edit channel` modal stock close button was `28px` (`< 44px` on `< sm`)                                                                                                                                                                                    | `test gap`        | `web-e2e`       | Run `expectTouchTargets44` in every modal-open state (not only page at rest)                                                                                                                                                                                                                                              | `[UIC-B7]` `expectTouchTargets44` with `EditChannelModal` open (fix `b1790c1`)                                                                                                                                                                                            |
| 2026-12-02 | Long unbroken URL in channel description clipped horizontally at `320px`                                                                                                                                                                                   | `test gap`        | `web-e2e`       | `stress` data profile (unbroken URL) + `expectReflow` & `expectNoClippedText` at `320px`                                                                                                                                                                                                                                  | `[UIC-B4]` stress profile reflow & clip check in `apps/web/e2e/channels-oracles.spec.ts` (fix `8af90e1`)                                                                                                                                                                  |
| 2026-12-02 | `Outputs & Review Map` card rendered ~`1300px` tall at `1440×900`                                                                                                                                                                                          | `test gap`        | `web-e2e`       | `stress` profile (14+ outputs) + `expectCardsFitViewport` oracle at `1440×900`                                                                                                                                                                                                                                            | `[UIC-A6]` `expectCardsFitViewport` on stress channel detail (fix `fa12be4`)                                                                                                                                                                                              |
| 2026-12-02 | Dead `#review-map` anchor (and subsequently obscured beneath sticky header)                                                                                                                                                                                | `test gap`        | `web-e2e`       | SFDIPOT Interfaces check + `expectAnchorsResolve` oracle verifying target presence & sticky-header offset                                                                                                                                                                                                                 | `[UIC-E1]` `expectAnchorsResolve` on channel detail (fixes `fa12be4`, `ef9693c`)                                                                                                                                                                                          |
| 2026-12-02 | Action toast rendered over an open `Modal` footer                                                                                                                                                                                                          | `test gap`        | `web-e2e`       | State table (open `Modal` + mutation toast) + `expectToastsClearOfDialog` oracle                                                                                                                                                                                                                                          | `[UIC-C4]` `expectToastsClearOfDialog` during modal save (fix `e372281`)                                                                                                                                                                                                  |
| 2026-12-02 | `/channels` description `HoverCard` overflowed viewport bounds                                                                                                                                                                                             | `test gap`        | `web-e2e`       | `stress` description profile + `expectLayersInViewport` oracle with `HoverCard` open                                                                                                                                                                                                                                      | `[UIC-E6]` `expectLayersInViewport` on `/channels` `HoverCard` (fix `ef9693c`)                                                                                                                                                                                            |
| 2026-12-02 | Mouse-drag drop race when queued `pointermove` collided with `mouseup`                                                                                                                                                                                     | `test gap`        | `web-e2e`       | SFDIPOT Time/Operations prompt + real mouse pointer drag (not only keyboard/menu reorder) in web-e2e                                                                                                                                                                                                                      | `[UIC-G3]` pointer-drag drop race regression in `OutputPlanCard` (fixes `6da1c39`, `4c3cac3`)                                                                                                                                                                             |
| 2026-12-02 | Fixed 56px `AppShell.Header` obscured focused controls on `Shift+Tab` (`E2`)                                                                                                                                                                               | `test gap`        | `web-e2e`       | New `expectFocusNotObscured` oracle (`Tab` + `Shift+Tab` walk, whole page & modals) + `E2` `auto:` mapping                                                                                                                                                                                                                | `[UIC-E2]` `expectFocusNotObscured` across pairwise contexts in `apps/web/e2e/channels-quality.spec.ts`                                                                                                                                                                   |
| 2026-12-02 | Explainer copy on `/channels` empty state & `CustomFieldsModal` removed header                                                                                                                                                                             | `requirement gap` | `ut`            | Copy audit against `RULE-no-explainer` / `D4–D5` in Example Map & pre-green review (`spec-standard.md`, `test-red-brief.md`)                                                                                                                                                                                              | Exact `"No channels yet"` & `"Removed fields"` assertions in `channels-list-states.test.tsx`, `CustomFieldsModal.test.tsx`, stories & e2e                                                                                                                                 |
| 2026-12-02 | Danger filled buttons rendered pale salmon with black text; hover went lighter                                                                                                                                                                             | `test gap`        | `ut`            | Theme token contrast & hover-direction unit test (`theme.test.ts`: white on filled `>= 4.5:1`, hover `shade + 1`)                                                                                                                                                                                                         | `apps/web/src/shared/ui/theme/theme.test.ts` (light & dark `blue` + `red` filled & hover tokens)                                                                                                                                                                          |
| 2026-12-02 | Action toasts (`pending`/`success`/`error`) rendered visually identical                                                                                                                                                                                    | `test gap`        | `ut`            | Toast status visual contract (color accent + `Loader`/`CheckIcon`/`WarningCircleIcon`) in UT & Storybook (page + dialog slot)                                                                                                                                                                                             | `apps/web/src/shared/ui/feedback/ToastProvider/ToastProvider.test.tsx` & `ToastStatus.stories.tsx`                                                                                                                                                                        |
| 2026-12-02 | `"1 outputs"` on `ChannelCard`; detail numeric counters lacked `tabular-nums`                                                                                                                                                                              | `test gap`        | `ut`            | Complete `0/1/3/4/many` boundary profile (`oneOutput`) + singular/plural & `tabular-nums` checks                                                                                                                                                                                                                          | `apps/web/src/features/channels-list/components/ChannelCard/ChannelCard.test.tsx` & boundary/tabular-nums test in `channels-quality.spec.ts`                                                                                                                              |
| 2026-12-02 | `0px` gap below dialog toast band; page toast covered `Toggle colour scheme`                                                                                                                                                                               | `test gap`        | `web-e2e`       | Extend `expectToastsClearOfDialog` (`>= 8px` dialog gap + page toasts below `AppShell.Header`, clear of header controls)                                                                                                                                                                                                  | `[UIC-C4]` extended `expectToastsClearOfDialog` (modal + page toast) in `apps/web/e2e/channels-quality.spec.ts`                                                                                                                                                           |
| 2026-12-02 | Mobile header brand off-centre (`10px`); `EntityHeader` actions right-aligned                                                                                                                                                                              | `test gap`        | `web-e2e`       | New `expectHeaderAligned` oracle (`<= 2px` at `320`/`375`) + mobile `EntityHeader` left-aligned single-row assertion                                                                                                                                                                                                      | `expectHeaderAligned` & mobile `EntityHeader` layout test in `apps/web/e2e/channels-quality.spec.ts`                                                                                                                                                                      |
| 2026-12-02 | Title Case headings (`Outputs & Review Map`, `Custom Fields`, `Description & Channel Values`)                                                                                                                                                              | `requirement gap` | `web-e2e`       | Sentence-case registry (`test-ids.ts` + `ui-ids.md`) + `expectSentenceCase` oracle (`[UIC-D5]`) + copy audit gate                                                                                                                                                                                                         | `[UIC-D5]` `expectSentenceCase` in `apps/web/e2e/channels-quality.spec.ts`                                                                                                                                                                                                |
| 2026-12-02 | `EntityStatusBadge` blur lingered 150ms; `CustomFieldsModal` error persisted across tabs                                                                                                                                                                   | `test gap`        | `ut`            | State-table rows for keyboard blur (immediate close) & tab-switch error reset in `test-list.md` & `testing-guide.md`                                                                                                                                                                                                      | `apps/web/src/shared/ui/EntityStatusBadge.interaction.test.tsx` & `apps/web/src/features/channel-detail/CustomFieldsModal.test.tsx`                                                                                                                                       |
| 2026-12-02 | Seeded fault `01` was "caught" by a `ReferenceError` crash after `EntityStatusBadge` changed                                                                                                                                                               | `process gap`     | `ut`            | Require every fault guard in `scripts/seeded-faults/run.mjs` to match its expected oracle/assertion marker (`expectMatches`)                                                                                                                                                                                              | `scripts/seeded-faults/run.mjs` expected-marker verification across all 12 faults (`pnpm test:seeded-faults`)                                                                                                                                                             |
| 2026-12-03 | Output row menu `"Edit brief and checks"` `EditorModal` (`EditOutputModal`) added in green without a spec scenario or tests                                                                                                                                | `requirement gap` | `ut`            | Add `REQ-channel-030.S5` (`ut` + `web-e2e`), `editOutputModal` / `outputChecksInput` identities in `ui-ids.md`/`test-ids.ts`, and `TL-048` in `test-list.md`                                                                                                                                                              | `[REQ-channel-030.S5]` in `apps/web/src/features/channel-detail/components/OutputPlanCard/OutputPlanCard.test.tsx` & `apps/web/e2e/channels-output-plan.spec.ts`                                                                                                          |
| 2026-12-03 | `+ Add field` `:focus-visible` ring clipped on left/right/bottom by `.tableFrame` `overflow: hidden` in `AttributeTable`                                                                                                                                   | `test gap`        | `web-e2e`       | Extend `expectFocusNotObscured` to reject focused rings clipped by ancestors with `overflow: hidden`/`clip`                                                                                                                                                                                                               | `[UIC-E2]` `expectFocusNotObscured` on `EditChannelModal` & `EditFieldsModal` in `apps/web/e2e/ui-quality.spec.ts`                                                                                                                                                        |
| 2026-12-03 | Non-detail `EntityStatusBadge` (`Ready`/`Producing`/`Needs you`) renders `<div tabIndex={0}>` with `1px auto` outline & `26px` height `< sm`                                                                                                               | `test gap`        | `web-e2e`       | Extend `expectFocusNotObscured` (`outline-style: auto`, non-token ring, `[tabindex]` stops) and `expectTouchTargets44` (`[tabindex="0"]` stops)                                                                                                                                                                           | `[UIC-E2]` `expectFocusNotObscured` & `[UIC-B7]` `expectTouchTargets44` in `apps/web/e2e/ui-quality.spec.ts`                                                                                                                                                              |
| 2026-12-03 | Desktop `EditChannelModal` (`1440×900`) scrolls `EditorModalFooter` out of dialog in `stress` & conflict states                                                                                                                                            | `test gap`        | `web-e2e`       | New `expectModalFooterVisible` oracle (`[UIC-A6]`) + desktop `stress` + conflict test                                                                                                                                                                                                                                     | `[UIC-A6]` `expectModalFooterVisible` on `EditChannelModal` (`stress` + conflict) in `apps/web/e2e/ui-quality.spec.ts`                                                                                                                                                    |
| 2026-12-03 | Long `AttributeTable` field names clip inside single-line `TextInput` without wrapping                                                                                                                                                                     | `requirement gap` | `web-e2e`       | Owner decision (2026-12-03): WRAP only (`Name` becomes an auto-growing multi-line `Textarea autosize` like `Description`/`Value`, no tooltip/title substitute); `expectAttributeLabelsReadable` enforces `scrollWidth <= clientWidth` and no hidden overflow at `375px` & `1440px` (`[UIC-B2]`/`[UIC-B3]`)                | `[UIC-B2][UIC-B3]` `expectAttributeLabelsReadable` on `EditChannelModal` (`stress`, `375px` + `1440px`) in `apps/web/e2e/ui-quality.spec.ts`                                                                                                                              |
| 2026-12-03 | `Ready` (`26px`) vs `Setup` (`44px`) status pill height mismatch on mobile channel cards (`< sm`)                                                                                                                                                          | `test gap`        | `web-e2e`       | Include `[tabindex="0"]` stops in `expectTouchTargets44` (`[UIC-B7]`)                                                                                                                                                                                                                                                     | `[UIC-B7]` `expectTouchTargets44` on `/channels` in `apps/web/e2e/ui-quality.spec.ts`                                                                                                                                                                                     |
| 2026-12-03 | `/favicon.ico` returns HTTP `404` and `<title>` reads `"All-in-One Jobs"` instead of per-route `"… — All-in-One Studio"`                                                                                                                                   | `requirement gap` | `web-e2e`       | Owner decision (2026-12-03): exact em-dash `<title>` per route (`Channels — All-in-One Studio`, `<channel name> — All-in-One Studio` following rename, `Jobs — All-in-One Studio`, `<run label, else run id> — All-in-One Studio`); enforced via `expectDocumentTitleAndNo404s`                                           | `[UIC-F4][UIC-D5]` `expectDocumentTitleAndNo404s` across routes + rename in `apps/web/e2e/ui-quality.spec.ts`                                                                                                                                                             |
| 2026-12-03 | Focused `Toggle colour scheme` tooltip covers `+ New channel` below it at `1440×900` / `720×450`                                                                                                                                                           | `test gap`        | `web-e2e`       | Extend `expectExplainTooltips` to reject fixed-header `colorSchemeToggle` tooltip overlapping page buttons                                                                                                                                                                                                                | `[UIC-H4]` `expectExplainTooltips` in `apps/web/e2e/ui-quality.spec.ts`                                                                                                                                                                                                   |
| 2026-12-03 | `Production plan` header meta counts sit with `gap="md"` (`16px` < `2×` inner `10px`) beside `"If an output fails its checks"`                                                                                                                             | `process gap`     | `manual`        | Manual visual spacing audit retained as manual-only under `B1` / `CH-D4`                                                                                                                                                                                                                                                  | Manual charter `CH-D4` (`B1`)                                                                                                                                                                                                                                             |

| 2026-12-04 | Owner review: icon and control hover tooltips repeat labels | `requirement gap` | `web-e2e` | Require click-only `(i)` explanation and run `expectNoHoverOnlyLayers` in reachable states | `[REQ-channel-027.S3]` + `16-hover-only-layer` |
| 2026-12-04 | Owner review: status and clickable hover effects animate or move | `requirement gap` | `web-e2e` | Restrict hover to colours and add `expectHoverColourOnly` | `[REQ-channel-027.S3]` + `17-hover-motion` |
| 2026-12-04 | Owner review: long values use inner scrollbars | `requirement gap` | `web-e2e` | Shared fade-clamp, full-text expansion, stress profile and `expectNoInnerScrollbars` | `[REQ-channel-027.S2]` + `18-inner-scrollbar` |
| 2026-12-04 | Owner review: long lists and modal bodies use inner scrollbars | `requirement gap` | `web-e2e` | Cover collapsed and expanded lists/modal root with `expectNoInnerScrollbars` | `[REQ-channel-027.S2]` modal stress state |
| 2026-12-04 | Owner review: attribute-table cells do not share a centre line | `requirement gap` | `web-e2e` | Stress rows and `expectRowCellsCentred` with ±1px tolerance | `[REQ-channel-034.S5]` + `19-row-cell-alignment` |
| 2026-12-04 | Owner review: attribute cells grow inconsistently at rest | `requirement gap` | `web-e2e` | One-line ellipsis only on overflow at rest, equal-height row assertion and edit-mode state table | `[REQ-channel-034.S5]` cell geometry |
| 2026-12-04 | Owner review: actor markers use text chips and an incorrect glyph | `requirement gap` | `ut` | Require accessible robot/user icons without visible labels in rows and selects | `[REQ-channel-036.S1]` actor and Filled by checks |
| 2026-12-04 | Owner review: counts and long success copy clutter the interface | `requirement gap` | `web-e2e` | `expectNoCounts` plus exact short gate, disclosure and toast assertions | `[REQ-channel-035.S3]` + `20-unrequested-counts` |
| 2026-12-04 | Owner review: duplicated production-plan legend and explanations | `requirement gap` | `web-e2e` | One info Drawer; assert inline legend absent and actor click opens no layer | `[REQ-channel-035.S1]` Drawer and actor checks |
| 2026-12-04 | Owner review: checks edited as multiline text instead of rows | `requirement gap` | `ut` | Checks state table and 0/1/3/4/many boundaries; assert saved rows and inline removal | `[REQ-channel-030.S5]` unit and web-e2e |
| 2026-12-04 | Owner review: channel sub-item occupies sidebar and brand text duplicates identity | `requirement gap` | `web-e2e` | Page-only sidebar and single header entity-name h1 assertions | `[REQ-channel-026.S9]` shell checks |
| 2026-12-04 | Owner review (D10–D12): output rows carried a `⋯` menu for two actions and a `Move up`/`Move down` pair over WCAG 2.5.7 | `requirement gap` | `ut` | D11/D12 example map: two inline row icons, drag/keyboard-only reorder, no row `Menu`; owner decision recorded on `REQ-channel-030` S2 | `[REQ-channel-030.S1]`, `[REQ-channel-030.S2]` row-action assertions + faults 26/27 |
| 2026-12-04 | Visual review: `EntityStatusBadge` `radius="sm"` collapsed entity pills to 10px while job pills stayed fully rounded (22px) | `test gap` | `ut` | Shape parity test comparing the two vocabularies' shared `--badge-radius`, not just the dot | `[REQ-channel-036.S1]` entity/job pill radius in `StatusBadge.test.tsx` + fault 25 |
| 2026-12-04 | Owner review (D6): a self-closing success toast gave no signal of how long it would stay | `requirement gap` | `ut` | `REQ-channel-015` M5/N3 + S5: progress line present only on success, drains over its own `autoClose`, pauses on hover/focus, restarts after | `[REQ-channel-015.S5]` in `ToastProvider.test.tsx` & `ToastStatus.stories.tsx` + fault 28 |

| 2026-12-04 | 21: Field cells displayed fade or mask with no overflow | `requirement gap` | `web-e2e` | Test short cells for absent masks and gradients and long cells for ellipsis | `[REQ-channel-034.S5]` `[attribute:no-fade]`; seeded fault 21 |
| 2026-12-04 | 22: Editing cells remained vertically centred | `requirement gap` | `web-e2e` | Compare edit-mode cell top coordinates within one pixel | `[REQ-channel-034.S5]` `[attribute:edit-top]`; seeded fault 22 |
| 2026-12-04 | 23: One or two row actions were hidden in a menu | `requirement gap` | `ut` | Cover action cardinalities and assert inline icons and absence of menu | `[REQ-channel-034.S2]` and `[REQ-channel-030.S5]`; seeded fault 23 |
| 2026-12-04 | 24: Attribute and check rows exposed Move up/down controls | `requirement gap` | `ut` | Assert no move controls and exercise grip pointer and keyboard reorder | `[REQ-channel-034.S2]` and `[REQ-channel-030.S5]`; seeded fault 24 |
| 2026-12-05 | 25: Check-row reorder was claimed by the test list (D8/D11) but nothing dragged or arrow-keyed a check row | `test gap` | `ut` | Reorder state table now names the check-row actors explicitly (grip arrow keys, mouse drag, saved order) and the fault re-introduces a no-op `handleDragEnd` | `[REQ-channel-030.S5]` ArrowDown/ArrowUp grip reorder in `OutputPlanCard.test.tsx` and keyboard + mouse drag in `channels-output-plan.spec.ts`; seeded fault 29 |
| 2026-12-05 | 26: The no-fade / ellipsis oracle only inspected the Name column, so a fade on Description or Value survived | `test gap` | `web-e2e` | `expectAttributeLabelsReadable` now walks every resting text cell of a row in channel and series/episode modes, and the new case asserts the overflowing Description/Value cell itself | `[REQ-channel-034.S5][UIC-B2][UIC-B3]` every resting attribute cell in `ui-quality.spec.ts`; seeded fault 30 |
| 2026-12-05 | 27: The header `⋯` menu held a single `Delete channel…` item, against RULE-row-actions / D12 | `test gap` | `ut` | D12 example map: one or two actions are inline icons, so the header delete became `UI.deleteEntityButton(entity)` and the test asserts no one-item menu exists | `[REQ-channel-033.S3]` inline trash delete in `ChannelDetailPage.test.tsx` and `expectEntityProfileHeader`; seeded fault 31 |
| 2026-12-05 | 28: A resting attribute cell painted no ellipsis in older engines — the test read the _computed_ `text-overflow` of the `<textarea>`, which Chrome 120 (BackstopJS) never renders, so a hard-cut "Who every episode is writt" passed | `test gap` | `web-e2e` | The evidential fix: D10 now names the painted line, and the resting cell renders its value as a real text element (transparent textarea underneath). `expectPaintedEllipsis` / `expectAttributeLabelsReadable` assert the element that paints (non-form-control tag, `ellipsis` + `hidden` + `nowrap`, visible, overflows, control text transparent) instead of a property | `[REQ-channel-034.S5][UIC-B2][UIC-B3]` `expectPaintedEllipsis` and the every-cell case in `apps/web/e2e/ui-quality.spec.ts`; seeded faults 32 (bare textarea) and re-targeted 14 (hard cut on the painted line) and 30 (fade under the painted line) |
| 2026-12-05 | 29: The two success-toast stories captured an empty page — the ready signal waited out the toast's 5 s autoClose, and no non-visual check noticed the toast was gone at capture time | `test gap` | `ui` | The visual harness now holds the toast: `holdToastForCapture` pauses the auto-close line and `expectHeldForCapture` asserts the toast is mounted with every animation paused at capture time, so the ready signal cannot land after autoClose. Product timings stay 5 s / 6.5 s | `[REQ-channel-015.S1]` success story in `ToastProvider.stories.tsx` and `[REQ-channel-026.S5]`/`[REQ-channel-015.S5]` in `ToastStatus.stories.tsx`; seeded fault 33 |

| 2026-12-05 | D15: owner requested a channel dropdown in the header; D9 delivered static text | `requirement gap` | `web-e2e` | Coordinator restates each owner UI sentence as a concrete control in decisions.md and asks the owner when control type is unstated | Channel switcher regression and seeded fault 36 |
| 2026-12-10 | D18: owner saw a glitch after every passive toggle because each click saved and showed a toast | `requirement gap` | `ut` | Batch passive changes over a 250 ms quiet window without pending or success toasts; test timing and net-zero edits | `REQ-channel-038.S1` in `usePassivePlanCommit.test.tsx` and seeded fault 49 |
| 2026-12-09 | D17: owner found the review control hard to notice at the top of each step; requested a bottom gate row drawn as a dashed (off) or solid yellow (on) horizontal line | `requirement gap` | `ut`, `web-e2e` | Specify gate-row placement (below last output/disclosure, header switch-free), rule centring (±1px), dashed-off / solid-yellow-on contrast, and `expectRowRhythm` on gate rows | `REQ-channel-030.S9` in `OutputPlanCard.test.tsx`, `ChannelDetailPage.stories.tsx`, `RowRhythm.stories.tsx`, `channels-output-plan.spec.ts`, and `row-rhythm.spec.ts` + seeded fault 48 |

## 14. Test strength

Passing tests prove nothing if the assertions are too weak to fail when a bug returns. Measure and defend test strength with two mechanisms:

1. **Seeded faults (escape regression proofing):**
   - Every known escape in §13 is preserved as a documented **seeded fault** — a minimal patch that re-introduces that defect — under `scripts/seeded-faults/` together with its runner `run.mjs`.
   - The fault patches and their runner are **locked in `tests.lock`**, like every other test-strength asset: the **tester owns them**, and a green-phase coder never edits a patch to make its code fit. A patch that no longer applies because production code moved is **re-targeted by the tester**, and re-targeting needs the **coordinator's** approval first — a coder that re-targets a patch itself can weaken the proof without anyone noticing, which is exactly the process gap the lock closes.
   - `pnpm test:seeded-faults` applies each seeded fault one by one in place (backing the touched files up under `$TMPDIR`, never mutating the working branch) and runs the targeted guard(s) for each fault; **every declared guard MUST fail on its seeded fault AND its failure output MUST contain the fault's expected oracle/assertion marker (`expectMatches`)** (all caught). A surviving fault (`exit 0`) OR an unrelated failure/crash (such as a `ReferenceError` after code moves) fails the harness (`SURVIVED` / `WRONG-FAILURE`), so a broken patch can never masquerade as a caught escape. A fault whose escape D16/D17 made structurally impossible is **retired** with a note in this table rather than left to fail to apply.

   **Active charter-escape seeded faults (`scripts/seeded-faults/09-*` and later, locked in `tests.lock`):**

   | Fault ID                                | Escape / Finding                                                                                              | Minimal Fault Patch Re-introduced                                                                                                                                                                                                                                                                                                                                                                                           | Targeted Guard(s) that MUST Fail                                                                                             |
   | --------------------------------------- | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
   | `09-header-focus-obscured`              | #1 (`E2`): sticky 56px `AppShell.Header` obscures focused controls on `Shift+Tab`                             | Remove `scroll-padding-top` on `:global(html)` in `apps/web/src/routes/__root.module.css` so `Shift+Tab` scrolls elements to `top: 0` behind `AppShell.Header`                                                                                                                                                                                                                                                              | `[UIC-E2]` `expectFocusNotObscured` in `apps/web/e2e/channels-quality.spec.ts`                                               |
   | `10-danger-filled-salmon-hover-lighter` | #3: danger filled buttons render pale salmon with black text; hover goes lighter                              | Re-introduce lightening `red[8]` inside `contrastPalette()` and `shade - 1` hover in `readableVariantColors` (`apps/web/src/shared/ui/theme/theme.ts`)                                                                                                                                                                                                                                                                      | `apps/web/src/shared/ui/theme/theme.test.ts` (Vitest UT)                                                                     |
   | `11-toast-no-status-visual`             | #4: `pending`/`success`/`error` toasts render visually identical                                              | Strip `<ToastStatusMark>` (`ThemeIcon` role accent + `CheckIcon` / `WarningCircleIcon`) from `ToastBody` in `apps/web/src/shared/ui/feedback/ToastProvider/ToastProvider.tsx`                                                                                                                                                                                                                                               | `apps/web/src/shared/ui/feedback/ToastProvider/ToastProvider.test.tsx` (Vitest UT) and `ToastStatus.stories.tsx` (Storybook) |
   | `12-page-toast-covers-header`           | **Retired 2026-12-09 by D16.** #6b (`C4`): page-level top-right toast covers `Toggle colour scheme` in header | D16 moved the page region to the bottom-right corner, so the top-right toast with a missing below-header offset this fault patched can no longer exist; `47-page-toast-top-right` replaces it, and the tall-stack clamp is proved directly by the `[UIC-C4]` tall-stack test (`overflow: hidden` keeps the region under the header, and the test fails with the clamp removed: region top `-215px` vs header bottom `56px`) | — (superseded by `47-page-toast-top-right`)                                                                                  |
   | `47-page-toast-top-right`               | D16: the page region back in the top-right corner, over the profile header's actions                          | Change `position="bottom-right"` to `position="top-right"` in `apps/web/src/shared/ui/feedback/ToastProvider/ToastProvider.tsx` (and its `max-height` selector) so the region covers the profile header and sits in the AppShell header band                                                                                                                                                                                | `[UIC-C4]` `expectPageToastsBottomRight` in `apps/web/e2e/ui-quality.spec.ts` (placement test)                               |

| `13-modal-footer-not-sticky` | R6 #3 (`A6`): `EditorModalFooter` scrolls off-screen without sticky positioning | Remove `position: sticky; bottom: 0;` in `apps/web/src/shared/ui/overlays/EditorModal/EditorModal.module.css` (refresh against desktop sticky after Green) | `[UIC-A6]` `expectModalFooterVisible` in `apps/web/e2e/ui-quality.spec.ts` |
| `14-attribute-name-clipped` | R6 #4 (`B2`/`B3`): `AttributeTable` `Name` input clips labels without an ellipsis | Narrow `.channelCols` `Name` column to `90px` and set `text-overflow: clip` on the resting painted line in `apps/web/src/features/channel-detail/components/AttributeTable/AttributeTable.module.css` (re-targeted 2026-12-05 after the resting line moved off the textarea) | `[UIC-B2][UIC-B3]` `expectAttributeLabelsReadable` in `apps/web/e2e/ui-quality.spec.ts` |
| `15-wrong-document-title-and-missing-favicon` | R6 #6 (`F4`/`D5`): stale document title and missing `/favicon.ico` 404 | Inject stale `<title>` in `apps/web/index.html` (refresh context to revert `All-in-One Studio` + `<link rel="icon">` after Green) | `[UIC-F4][UIC-D5]` `expectDocumentTitleAndNo404s` in `apps/web/e2e/ui-quality.spec.ts` |
| `25-entity-status-pill-radius` | R7 #1 (`H3`): `EntityStatusBadge` `radius="sm"` collapses entity pills to 10px while job pills stay fully rounded | Re-add `radius="sm"` to the `Badge` in `apps/web/src/shared/ui/status/EntityStatusBadge/EntityStatusBadge.tsx` | `apps/web/src/shared/ui/status/StatusBadge/StatusBadge.test.tsx` (Vitest UT): shared `--badge-radius` parity |
| `26-output-row-actions-menu` | R7 #2 (`D12`): an output row hides its two actions behind a `⋯` menu | Replace the two inline `IconAction`s with a `Menu` (`Edit brief and checks`, `Remove from plan`) in `apps/web/src/features/channel-detail/components/OutputPlanCard/OutputRow.tsx` | `apps/web/src/features/channel-detail/components/OutputPlanCard/OutputPlanCard.test.tsx` (Vitest UT): the inline pencil is missing |
| `27-move-up-down-on-output-rows` | R7 #3 (`D11`): output rows carry `Move up` / `Move down` controls | Add a `Move <name> up` / `Move <name> down` `IconAction` pair to `OutputRow.tsx` | `OutputPlanCard.test.tsx` (Vitest UT): no move control on an output row |
| `28-success-toast-no-progress` | R7 #4 (D6): a self-closing success toast draws no auto-close progress line | Drop the `TID.toastAutoCloseProgress` `Box` from `apps/web/src/shared/ui/feedback/ToastProvider/ToastProvider.tsx` | `apps/web/src/shared/ui/feedback/ToastProvider/ToastProvider.test.tsx` (Vitest UT): the progress line is absent on success |
| `29-check-row-reorder-noop` | R7 F3 #1 (D8/D11): a check row's grip and drag do nothing, so its order never changes | Early-return in `CheckListTable`'s `handleDragEnd` whenever the list is non-empty (`apps/web/src/features/channel-detail/components/AttributeTable/CheckListTable.tsx`) | `OutputPlanCard.test.tsx` (Vitest UT) grip ArrowDown/ArrowUp reorder + `[REQ-channel-030.S5]` keyboard/mouse reorder in `apps/web/e2e/channels-output-plan.spec.ts` |
| `30-cell-fade-description-value` | R7 F3 #2 (D10): `Description` and `Value` cells fade at rest while `Name` looks correct | Add a `mask-image: linear-gradient(black, transparent)` rule for `.cellDesc .cellInput`/`.cellVal .cellInput` in `AttributeTable.module.css` | `[REQ-channel-034.S5]` every resting attribute cell in `apps/web/e2e/ui-quality.spec.ts` (extended `expectAttributeLabelsReadable` + the cell-level assertions) |
| `31-header-delete-one-item-menu` | R7 F3 #3 (D12): the header's one destructive action hides inside a one-item `⋯` menu | Wrap the inline trash `IconAction` back in a `Menu` with a `More channel actions` trigger in `EntityHeader.tsx` | `[REQ-channel-033.S3]` inline trash delete in `apps/web/src/features/channel-detail/page/ChannelDetailPage/ChannelDetailPage.test.tsx` |
| `32-resting-cell-textarea-ellipsis` | R7 F4 #1 (D10): a resting attribute cell paints no ellipsis in Chrome 120 because the ellipsis rule sits on the `<textarea>` | Drop the painted resting line (`.cellText` `display: none`) and let the textarea's own transparent text-less `text-overflow` stand, in `AttributeTable.module.css` | `[REQ-channel-034.S5]` every resting attribute cell in `apps/web/e2e/ui-quality.spec.ts` (`expectAttributeLabelsReadable` + `expectPaintedEllipsis`) |
| `33-success-toast-ready-after-autoclose` | R7 F4 #2 (visual harness): the success stories capture an empty page because the ready signal resolves after the toast's 5 s autoClose | Stop pausing the auto-close line in `.storybook/capture.ts`, so `waitForAnimations` waits out autoClose before `data-story-ready` | `[REQ-channel-015.S1]` success story (`ToastProvider.stories.tsx`) and `[REQ-channel-026.S5]`/`[REQ-channel-015.S5]` success story (`ToastStatus.stories.tsx`): `expectHeldForCapture` |
| `48-step-gate-in-header` | R8 D17: step review switch sits back in the step header and the off gate rule is solid instead of dashed | Re-add the review `Switch` inside `.stepHeader` in `OutputPlanCard.tsx` and change `.stepGateRule` to `1px solid` in `outputPlan.module.css` | `[REQ-channel-030.S9]` in `OutputPlanCard.test.tsx` (Vitest UT) |

| `49-no-passive-debounce` | D18: passive changes save on every click | Set the quiet window to zero | `usePassivePlanCommit.test.tsx` batching test |
| `50-wrong-channel-cache` | D18 B1: a channel switch writes the outgoing result into the new channel cache | Restore render-time flush ref and page-bound cache write | `usePassivePlanCommit.test.tsx` channel-switch test |
| `51-ignore-failed-flush` | D18 B2: an explicit write proceeds after a failed passive flush | Ignore the flush result in the prepare guard | `usePassivePlanCommit.test.tsx` conflict test |

2. **Mutation testing (StrykerJS):**
   - Run **StrykerJS** against pure logic modules (such as status derivation, niche/type presets, and pipeline reorder/CAS validation rules).
   - Record the minimum mutation-score threshold from the first baseline run and treat drops below that threshold as a strength regression.
3. **Escape-rate tracking:**
   - The coordinator tracks **escapes per round per layer** from the Escape log (§13) to verify that generator fixes drive repeat escapes toward zero.
