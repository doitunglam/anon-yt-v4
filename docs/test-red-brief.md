# Red-Phase Test Brief Template (`anon-yt-v4`)

Reusable dispatch brief for any stage's **red phase** (e.g. `series`, `episode`, `channel`). Encodes steps 1–4 of the owner-approved test method ([docs/spec-standard.md](spec-standard.md), [docs/testing-guide.md](testing-guide.md) §9–§14, [docs/ui-checklist.md](ui-checklist.md)).

Copy this template, replace every `<placeholder>`, and hand it to the tester agent.

---

## Context & Ownership

- **Stage / Change:** `<change>` (`specs/changes/<change>/`)
- **Worktree / Branch:** `<worktree-path>`, branch `test/<change>-red`
- **Role:** Tester — owns `specs/changes/<change>/test-list.md`, tests, test doubles, fixtures, profiles, and oracles. Green-phase coders will **never** edit locked tests (`tests.lock`).
- **Required reading first:**
  1. [docs/spec-standard.md](spec-standard.md)
  2. [docs/testing-guide.md](testing-guide.md) (especially §3, §6–§14)
  3. [docs/ui-checklist.md](ui-checklist.md) and [docs/ui-guide.md](ui-guide.md)
  4. `specs/changes/<change>/proposal.md`, `design.md`, `specs/**/spec.md`, and `ui-ids.md`
  5. Load the `test-writing` skill (and `ui-ux` skill for any web tests). Look up library APIs via Context7 / Mantine MCP before writing code.

---

## Step 1 — Spec Readiness Check (Example Map & UI Checklist)

Before designing any test, verify the stage spec is red-ready:

1. Every `REQ-<change>-NNN` has an **Example map**:
   - Numbered `MUST` (`M1…`) and `MUST NOT` (`N1…`) rules.
   - Concrete **Examples** under each rule (nominal, boundary, and negative/error cases).
   - **Open Questions** list is empty or every question has a recorded coordinator answer.
2. Every UI REQ lists its applicable [docs/ui-checklist.md](ui-checklist.md) item IDs and cites `passes docs/ui-checklist.md on <route>`.
3. Every UI element tests will locate is predefined in `specs/changes/<change>/ui-ids.md` and mirrored in `apps/web/src/shared/ui/test-ids.ts` (`UI` for `role + accessible name` preferred; `TID` for `data-testid` only where no unique accessible name exists). Never invent an identity or use CSS class / `#id` / `:nth-child` / bare tag locators.
4. **Copy audit against `RULE-no-explainer` / `D4–D5`:** Audit every user-visible string in the Example Map, scenarios, `ui-ids.md`, and `test-plan.md` (empty states, headings, dialog titles, subheadings, buttons, labels) against `RULE-no-explainer` and `docs/ui-checklist.md` `D4`–`D5` — zero explainer sentences, strict sentence case, verb-first buttons. Do not lock tests against explainer or Title Case copy.

If any question is unanswered, any state-table cell is blank, any UI copy violates `D4–D5`, or a UI identity is missing, **stop and ask the coordinator** before writing tests.

---

## Step 2 — Author `specs/changes/<change>/test-list.md` (Pre-Green Review Gate)

Create `specs/changes/<change>/test-list.md` **before writing any test file**, and pause for pre-green review approval (which includes the copy audit against `RULE-no-explainer` / `D4–D5` for all strings pinned by tests).

Generate rows systematically using all five sources ([docs/testing-guide.md](testing-guide.md) §9–§10):

1. **Example map:** every `M`/`N` rule and concrete example across all scenarios and `design.md` state × action cells.
2. **SFDIPOT prompts:** walk **S**tructure, **F**unction, **D**ata, **I**nterfaces, **P**latform, **O**perations, **T**ime for every changed route, API, and worker path.
3. **EP / BVA:** enumerate partitions and boundaries for every data dimension — text lengths (empty, nominal, 120-char name, long unbroken URL), list sizes (`0 / 1 / 3 / 4 / many` around every `Collapse` or display limit), per-level field counts, soft-removed/restored items.
4. **State tables (per interactive component):** enumerate every reachable state (`closed`, `open`, `hover-open`, `pinned`, `dirty`, `pending`, `error`, `conflict`, …) × every input (`hover`, `pointer-to-dropdown`, `click/tap`, `Tab`/`Enter`/`Space`/`Escape`, network settle/fail).
5. **Pairwise context matrix:** cover all 2-way pairs of `viewport (320 / 375 / 768 / 1440)` × `scheme (light / dark)` × `input (mouse / keyboard / touch)` × `data profile (nominal / stress)`.

Use the standard table format:

```markdown
| id       | source/technique               | layer     | auto/manual | test or charter                                  |
| -------- | ------------------------------ | --------- | ----------- | ------------------------------------------------ |
| `TL-001` | Example map `REQ-<change>-001` | `ut`      | `auto`      | `<path>` — `[REQ-<change>-001.S1]`               |
| `TL-002` | State table `<Component>`      | `web-e2e` | `auto`      | `<path>` — `[UIC-E6]` `expectHoverLayerPersists` |
| `TL-003` | Checklist `A1`                 | `manual`  | `manual`    | `CH-A1`                                          |
```

- Assign every row to the **cheapest layer** that can catch the defect (`ut` < `ui` < `api-e2e` < `web-e2e` / `visual`).
- Every `manual` row must reference a charter (`CH-*`) in [docs/ui-checklist.md](ui-checklist.md) or define a stage-specific charter using the template in [docs/testing-guide.md](testing-guide.md) §12.

---

## Step 3 — Shared Assets, Oracles in Every State, and Red Tests

Once `test-list.md` passes pre-green review:

1. **Reuse (and extend only if needed) shared web test assets:**
   - `apps/web/e2e/support/profiles.ts` — `nominal`, `boundary`, and `stress` data profiles (120-char names, long unbroken URLs, 14+ list items, 5+ fields/level, removed presets, refusal & live activity states).
   - `apps/web/e2e/support/contexts.ts` — pairwise context runner.
   - `apps/web/e2e/support/oracles.ts` — run the applicable quality oracles in **every state of every state table**, not just on the page at rest:
     - `expectReflow`
     - `expectNoClippedText`
     - `expectTouchTargets44`
     - `expectLayersInViewport`
     - `expectHoverLayerPersists`
     - `expectAnchorsResolve`
     - `expectFocusNotObscured`
     - `expectToastsClearOfDialog`
     - `expectHeaderAligned`
     - `expectSentenceCase`
     - `expectCardsFitViewport`
     - `expectAxeClean`
2. **Write failing tests in every declared layer** (`ut`, `it`, `api-e2e`, `web-e2e`, `ui`, `visual`):
   - Name files after the target or behaviour (never `*.roundN.*`, `*.fixN.*`, `*.taskN.*`).
   - Start test titles with scenario IDs (`[REQ-<change>-NNN.S<k>]`) and tag automated UI checklist coverage with `[UIC-<id>]` (multiple tags allowed, e.g. `[REQ-<change>-004.S1][UIC-B4][UIC-B7]`).
   - Prove every `Then` and every `MUST NOT` (`N<k>`) with explicit value assertions — never stub-only assertions, never `skip`/`todo`/`only`.
   - Build port-faithful doubles in the red phase so the green phase never edits locked test files.
   - Races use real Postgres + `WriteGate` / `interleave` in IT (`*.pg.test.ts`); checkpoint/resume uses real `PostgresSaver`; LLMs use deterministic fake models only.

---

## Step 4 — Red Gate Checklist & Handoff

Before reporting `worker_done`:

- [ ] `specs/changes/<change>/test-list.md` committed and approved in pre-green review.
- [ ] Every `auto` row in `test-list.md` has a failing test (or passing regression test for existing behaviour) inspected for the **exact expected failure reason**.
- [ ] Every `manual` row in `test-list.md` maps to a complete exploratory charter (`CH-*`).
- [ ] Static & coverage gates pass:
  - `pnpm typecheck`
  - `pnpm lint`
  - `pnpm test:structure`
  - `node scripts/spec-coverage.mjs` (0 spec, layer, `ui-ids`, and `ui-checklist` gaps)
- [ ] New/updated test files and test harnesses are locked in `tests.lock` in a dedicated `chore(lock): ...` commit (Conventional Commits with `Refs: <REF>` trailer).
- [ ] `git status --short` is clean (no scratch files, probes, or logs in the worktree).

> **After green & review (escape loop):** If any defect escapes tests during review or owner testing, classify it in [docs/testing-guide.md](testing-guide.md) §13 (`test` / `process` / `tooling` / `requirement` gap), fix the generator (technique, profile, oracle, or checklist mapping), record a seeded fault (§14), and land a red regression test **before** any coder fix.
