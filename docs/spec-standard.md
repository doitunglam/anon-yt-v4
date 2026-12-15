# Spec & test standard (anon-yt-v4)

Code defects come from what the spec did not say and what the tests did not check. This standard closes both.

## 1. Spec: every requirement states DO, DO NOT, and its Example Map

Each `### REQ-<stage>-NNN` in `specs/changes/<stage>/specs/**/spec.md` has:

- **v3 sources**: the v3 REQ/DEF/RULE ids it comes from.
- **Example map** (per REQ, before writing scenarios):
  - **Rules**: the numbered `MUST` (`M1, M2, …`) and `MUST NOT` (`N1, N2, …`) statements below. Each `MUST` is a single observable behaviour; each `MUST NOT` is a forbidden outcome (data loss, overwriting the owner, duplicates, a stale or false UI, a silent failure, leaking PII).
  - **Examples**: concrete input/state/outcome examples under each rule (including edge/stress cases) that feed scenarios and the red-phase test list.
  - **Questions**: open ambiguities surfaced during mapping. Every open question MUST be answered by the coordinator before the red phase begins.
- **Scenarios** with ids `REQ-<stage>-NNN.S<k>` (`#### Scenario REQ-series-005.S2: <title>`), Given/When/Then. Each scenario states:
  - **`Proves:`** the M/N items it proves (`Proves: M1, N2`). **Every M and every N is proved by at least one scenario.**
  - **`Layers:`** the test layers that must prove it, chosen from `ut`, `it`, `api-e2e`, `web-e2e`, `ui`, `visual` (for example, `Layers: it, api-e2e, web-e2e, ui`). See [docs/testing-guide.md](testing-guide.md) for what belongs in each layer.
- **Non-functional acceptance criteria (UI REQs):** Any requirement or scenario that adds or changes a page or interactive surface in `apps/web` MUST list its applicable [docs/ui-checklist.md](ui-checklist.md) item IDs (e.g. `Checklist: A6, B2, B4, B5, B7, C4, E1, E2, E3, E4, E6, F3, G1, G5`) and cite `passes docs/ui-checklist.md on <route>`. Auto-tagged ⛔ checklist items are proved by automated web tests/oracles; manual-tagged ⛔ items are proved by exploratory charters during review.
- **Copy audit against `RULE-no-explainer` / `D4–D5`:** Before a UI spec enters the red phase, audit every user-visible string named in its Example Map, scenarios, `ui-ids.md`, and `test-plan.md` (headings, empty states, section subheadings, dialog titles, buttons, labels, toasts) against `RULE-no-explainer` and `docs/ui-checklist.md` `D4`–`D5`: zero explainer or instructional filler sentences (labels name things), strict sentence case (except allowlisted proper nouns/acronyms), and verb-first button labels. Record exact final copy before locking tests.

## 2. Spec: required sections in `design.md`

- **State × action table**: one table per entity that has a lifecycle (channel, series plan, move version, episode, step, run…). Rows are states, including transient ones like `queued`, `running`, `awaiting_approval`, `failed` and `cancelled`. Columns are every owner action, every job event, and every retry or resume. Each cell holds the resulting state, `CONFLICT`, or `n/a`. No cell is left empty. Every cell that is not `n/a` maps to a scenario id.
- **Concurrency**: for every owner action that can happen while a job runs on the same item, a scenario states the outcome. The baseline is fixed: **the owner's action always wins**. Every job-side write is compare-and-set on the expected state and the current run id. If 0 rows are updated, the run was superseded: the job stops, writes nothing more and leaves the run as the owner's action left it (`cancelled`); it never rejects for it.
- **Cross-cutting v3 requirements**: each one in scope gets a line saying which REQ satisfies it. The list: [REQ-no-lost-work], [REQ-proposed-approved], [RULE-steps-shown] / [REQ-no-dead-items], [REQ-action-feedback], [REQ-easy-ui] ("what it shows is always true"), [RULE-checklist-gate].
- **Cross-cutting checks (all stages)**: see §5; a stage that adds a migration names it in its cross-cutting table.
- **Definitions**: every term a rule depends on is defined precisely, for example what counts as a "sentence" or a "duplicate".

## 3. Tests: TDD flow, layers, and coverage

See [docs/testing-guide.md](testing-guide.md) for the six test layers (`ut`, `it`, `api-e2e`, `web-e2e`, `ui`, `visual`), placement, allowed suffixes, Vitest/NestJS/Playwright/Storybook/BackstopJS rules, red-phase requirements, and how to build architecture stubs.

- **TDD flow:** `spec → red → green → verify`. The `red` phase **begins with a test list** (`specs/changes/<change>/test-list.md`, generated with the techniques in [docs/testing-guide.md](testing-guide.md) §9–§10 and reviewed in the pre-green review — including a **copy audit against `RULE-no-explainer` / `D4–D5`** of every user-visible string pinned by tests — before tests are written), then writes failing tests in **every** layer each scenario's `Layers:` line declares plus every auto-tagged UI checklist item and exploratory charters for manual items. Both `green` and `verify` must pass **`pnpm verify`** (static checks + UT + IT) and **`pnpm verify:e2e`** (API e2e + Playwright + Storybook tests + BackstopJS); GitHub Actions CI runs both on every PR.
- **Scenario & checklist IDs in titles:** every scenario id has at least one test in each of its declared layers whose title starts with that id (`it('[REQ-series-005.S2] …')` / `test('[REQ-series-005.S2] …')`), and automated UI checklist tests tag the checklist IDs they prove (`[UIC-B4]`, `[UIC-B7]`, …). The test asserts every Then line, every N it proves as an explicit negative check, and runs the shared quality oracles in every reachable component state.
- **Where each rule is proved:**
  - Races and data rules go in **IT** against real Postgres and Redis with controlled interleaving (`WriteGate` / `interleave`), never wall-clock timing; checkpoint/resume uses real `PostgresSaver`.
  - HTTP contract, status codes, and errors go in **API e2e** (booted Nest app + Supertest against a throwaway DB).
  - Owner journeys (including one race/stale-tab journey, one live-update journey, and pairwise context + quality-oracle checks per stage) go in **Web e2e** (Playwright against real API, worker, and web with the fake model; never mock away server state transitions).
  - Every component state goes in **UI** (Storybook `<Component>.stories.tsx` + `play` functions) and **Visual** (BackstopJS against Storybook's story index).
- **`scripts/spec-coverage.mjs`** parses the spec and `docs/ui-checklist.md` and fails if any of these is missing: a scenario id without a test in any declared layer, an M/N without a scenario, a state-table cell without a scenario, an untagged ⛔ checklist item, or an `auto:` ⛔ checklist item without a `[UIC-<id>]`-tagged web test. It runs in `pnpm verify`.

## 4. Review: spec violations are never nits

- Review runs exploratory sessions on the manual charters plus confirmation — **not** manual bug hunting for invariants that automated oracles cover.
- A verify run is blocking when any of these holds: an M is not met; an N can happen; the spec's state table has a gap; a scenario is missing a test in any declared layer; an auto checklist item lacks coverage; `spec-coverage` fails; or either `pnpm verify` or `pnpm verify:e2e` fails.
- Only style, naming, or refactors with no behaviour change may be called nits.
- If the reviewer finds a defect that the spec did not cover, it is a **spec gap**. The verdict is blocking, and the fix order is spec, then test, then code, never code first.
- Every finding that escapes tests enters the **escape loop** ([docs/testing-guide.md](testing-guide.md) §13): classify the gap (`test` / `process` / `tooling` / `requirement`), log it in the escape log, fix the generator (spec, technique, fixture, oracle, or checklist mapping), and write a red regression test **before** any coder fix.

## 5. Cross-cutting checks: migrations

The Drizzle migrator applies a migration only when its journal `when` is greater than the newest `created_at` already applied, so a bad `when` silently skips later migrations. `scripts/migrations-check.mjs` checks `apps/api/drizzle` and runs in `pnpm verify` (its own `node:test` tests in `scripts/migrations-check.test.mjs`). It fails when:

- the journal entries' `idx` are not `0, 1, 2, …` in order, or their `when` values are not strictly increasing;
- any `when` is in the future (later than the time the check runs);
- a journal entry has no `<tag>.sql` file, or a `.sql` file has no journal entry;
- the SQL of an already-committed migration changed: every `.sql` file must match the sha256 recorded in `scripts/migrations.lock.json`, and every `.sql` file that exists at the merge-base with `origin/develop` must be byte-identical to it (when that ref is missing, the check says so and uses the lock only). A new migration is added to the lock with `node scripts/migrations-check.mjs --record`, which never changes a recorded hash.

A migration's SQL is never edited after it is committed; fix forward with a new migration. Journal metadata (`when`) may be corrected only while no real database has applied that migration, and the commit says so.
