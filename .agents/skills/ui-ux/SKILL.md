---
name: ui-ux
description: Load FIRST for any apps/web page or component work, UI design, styling, responsive layout, or UI/UX review. Enforces Mantine UI conventions (docs/ui-guide.md), AGENTS.md UI rules, and verification against docs/ui-checklist.md on the rendered page.
---

# UI/UX Skill (`anon-yt-v4`)

## 1. Load First

Before planning, editing, or reviewing any file under `apps/web/src/`:

1. Read [docs/ui-guide.md](../../../docs/ui-guide.md) for Mantine theme tokens, component mapping, responsive breakpoints, styling rules, copy, and accessibility.
2. Follow all rules in [AGENTS.md](../../../AGENTS.md#ui-rules) (`RULE-mantine-only` through `RULE-edit-in-modal`, including `RULE-entity-header`, `RULE-activity-zone`, `RULE-pipeline-steps`, `RULE-type-presets`, and `RULE-edit-in-modal`).
3. Keep [docs/ui-checklist.md](../../../docs/ui-checklist.md) (sections A–G) open as the acceptance gate.
4. **Element identity rule:** every element located by a test must use a predefined identity from `specs/changes/channel/ui-ids.md` mirrored in `apps/web/src/shared/ui/test-ids.ts` (`UI` for `role + accessible name` preferred; `TID` for `data-testid` only when no unique accessible name exists). Never invent an identity in code or tests, and never locate by CSS class, `#id`, `:nth-child`, or tag structure.
5. **Before writing UI:** query the `mantine` MCP server (`search_docs`, `get_item_doc`, `get_item_props`, `list_items`, `get_api`) for every component you use; load `mantine-form` / `mantine-custom-components` / `mantine-combobox` when relevant.

## 2. Test Method & Verification on the Rendered Page

Never review or sign off from source code alone. Follow [docs/testing-guide.md](../../../docs/testing-guide.md) §9–§14 so measurable UI invariants are enforced automatically in every state rather than caught by manual bug hunting:

1. **Test list first (`specs/changes/<change>/test-list.md`):** Before writing UI tests, build and review the test list from the REQ Example map, SFDIPOT, EP/BVA (boundaries `0/1/3/4/many`, 120-char names, long unbroken URLs), per-component state tables (`closed`/`open`/`pinned`/`dirty`/`pending`/`error`/`conflict`), and the pairwise context matrix (`320`/`375`/`768`/`1440` × `light`/`dark` × `mouse`/`keyboard`/`touch` × `nominal`/`stress`).
2. **Oracles in every state + data profiles:** Reuse `apps/web/e2e/support/profiles.ts` (`nominal`, `boundary`, `stress`), `contexts.ts`, and `oracles.ts` (`expectReflow`, `expectNoClippedText`, `expectTouchTargets44`, `expectLayersInViewport`, `expectHoverLayerPersists`, `expectAnchorsResolve`, `expectToastsClearOfDialog`, `expectCardsFitViewport`, `expectAxeClean`) in **every reachable state** (not only the page at rest). Tag automated `docs/ui-checklist.md` ⛔ tests with `[UIC-<id>]` (checked by `scripts/spec-coverage.mjs`).
3. **Rendered review = manual charters + confirmation:** Render the page with real or fake-server data (`pnpm --filter @aio/web dev` or Storybook) across `320×640`/`375×667`, `768×1024`, and `1440×900`, in both `light` and `dark` (plus 200% zoom and OS-dark first load). Execute the `manual: CH-*` exploratory charters in [docs/ui-checklist.md](../../../docs/ui-checklist.md) and tick every item (`[x]`, `[ ]`, `n/a`, `?`).
4. **Escape loop & seeded faults:** Any review/owner finding that slipped past tests is classified (`test`/`process`/`tooling`/`requirement` gap), logged in `docs/testing-guide.md` §13, fixed at its generator (technique, profile, oracle, or checklist tag), proved by a red regression test before any coder fix, and preserved as a seeded fault.

## 3. Report Format

When reviewing or reporting UI findings, output one table ranked by severity (`HIGH ⛔` first, then `MEDIUM`, then `LOW`) and reach:

| Severity | Item | Location                                                         | Now                        | Fix                                                      | Why                                    |
| -------- | ---- | ---------------------------------------------------------------- | -------------------------- | -------------------------------------------------------- | -------------------------------------- |
| HIGH ⛔  | B4   | `apps/web/src/features/channel-detail/ChannelDetailPage.tsx:605` | Horizontal scroll at 320px | Use `SimpleGrid cols={{ base: 1, sm: 2 }}` and `miw={0}` | Clips content on narrow mobile screens |

Follow the table with:

- **Scope & states inspected** (routes, viewports, light/dark)
- **Not verified** (any `?` items and why)
- **Verdict:** `Block` while any `HIGH ⛔` item fails, else `Approve`.
