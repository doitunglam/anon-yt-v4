---
name: ui-ux
description: Load FIRST for any apps/web page or component work, UI design, styling, responsive layout, or UI/UX review. Enforces Mantine UI conventions (docs/ui-guide.md), AGENTS.md UI rules, and verification against docs/ui-checklist.md on the rendered page.
---

# UI/UX Skill (`anon-yt-v4`)

## 1. Load First

Place feature pages, components, modals, hooks, pure model logic and page-level visual stories in their matching `page/`, `components/`, `modals/`, `hooks/`, `model/` and `stories/` groups. Multi-file units own a folder and `index.ts`; keep tests and component stories beside their target. Shared UI is grouped by `primitives/`, `status/`, `feedback/`, `overlays/`, `theme/` and `lib/`; features import its root barrel.

Before planning, editing, or reviewing any file under `apps/web/src/`:

1. Read [docs/ui-guide.md](../../../docs/ui-guide.md) for Mantine theme tokens, Studio desk taste (§12), component mapping, responsive breakpoints, styling rules, copy, and accessibility.
2. Follow all rules in [AGENTS.md](../../../AGENTS.md#ui-rules) (`RULE-mantine-only` through `RULE-token-forms`, including `RULE-entity-header`, `RULE-activity-zone`, `RULE-pipeline-steps`, `RULE-type-presets`, `RULE-edit-in-modal`, `RULE-taste`, `RULE-align`, `RULE-entity-profile`, `RULE-attribute-table`, `RULE-explain`, and `RULE-token-forms`).
3. Keep [docs/ui-checklist.md](../../../docs/ui-checklist.md) (sections A–H) open as the acceptance gate.
4. **Element identity rule:** every element located by a test must use a predefined identity from `specs/changes/channel/ui-ids.md` mirrored in `apps/web/src/shared/ui/lib/test-ids.ts` (`UI` for `role + accessible name` preferred; `TID` for `data-testid` only when no unique accessible name exists). Never invent an identity in code or tests, and never locate by CSS class, `#id`, `:nth-child`, or tag structure.
5. **Reuse before you write:** read [apps/web/src/shared/README.md](../../../apps/web/src/shared/README.md) and `AGENTS.md` → _Reuse Before You Write_. Data goes through `orpc.*.queryOptions()` / `.mutationOptions()` / `.key()` (`RULE-orpc-query`), writes through the entity's write hook (`RULE-single-writer`), toasts through `useActionToast`, editor dialogs through `EditorModal`; extend a shared module with an option instead of copying it (`RULE-extend-shared`).
6. **Before writing UI:** query the `mantine` MCP server (`search_docs`, `get_item_doc`, `get_item_props`, `list_items`, `get_api`) for every component you use; load `mantine-form` / `mantine-custom-components` / `mantine-combobox` when relevant.
7. **Round-3 ("Studio desk") quick check:**
   - **Taste (`RULE-taste`):** cobalt primary accent, `@fontsource` Bricolage Grotesque / Instrument Sans / JetBrains Mono, soft radii, zero slop (no grey pill soup, resting card shadows, or ≥ 3 icon buttons in a row).
   - **Alignment (`RULE-align`):** icon centres on label line box (`±1px`), 32px Timeline bullet + step title share one line box, repeated rows share one CSS grid column template.
   - **Profile & attribute table (`RULE-entity-profile`, `RULE-attribute-table`):** description + entity-level custom fields live in the profile header (`Not set · Add value` opens `Edit <entity>` focused on that row); key–value editors use the inline attribute table inside a `Modal` with preset suggestion chips underneath.
   - **Explanation (`RULE-explain`):** no explainer paragraphs in the flow; climb the consequence ladder (effect label → sentence control → `Tooltip openDelay={350}` hover/focus/touch → `(i)` `InfoTip` `Popover` → domain consequence toast).
   - **Token forms (`RULE-token-forms`):** status = dot pill (`Badge` reserved for status), category = icon + dimmed text, actor = round `Avatar` chip (`You` filled / `Agent` outlined), gate = one review `Switch` per step, key = mono `Code` (expanded only), count = tabular text.
   - **Row rhythm (`RULE-row-rhythm`):** equal-height single-line rows, centred controls, token-based gaps and line height; verify with `expectRowRhythm`.
   - **Icons (`RULE-icons`):** Phosphor only (`@phosphor-icons/react`, https://phosphoricons.com/), `Icon`-suffixed names (`PlusIcon`), default `regular` weight; ESLint blocks Tabler/Lucide/etc.

## 2. Test Method & Verification on the Rendered Page

Never review or sign off from source code alone. Follow [docs/testing-guide.md](../../../docs/testing-guide.md) §9–§14 so measurable UI invariants are enforced automatically in every state rather than caught by manual bug hunting:

1. **Test list first (`specs/changes/<change>/test-list.md`):** Before writing UI tests, build and review the test list from the REQ Example map, SFDIPOT, EP/BVA (boundaries `0/1/3/4/many`, 120-char names, long unbroken URLs), per-component state tables (`closed`/`open`/`pinned`/`dirty`/`pending`/`error`/`conflict`), and the pairwise context matrix (`320`/`375`/`768`/`1440` × `light`/`dark` × `mouse`/`keyboard`/`touch` × `nominal`/`stress`).
2. **Oracles in every state + data profiles:** Reuse `apps/web/e2e/support/profiles.ts` (`nominal`, `boundary`, `stress`), `contexts.ts`, and `oracles.ts` (`expectReflow`, `expectNoClippedText`, `expectTouchTargets44`, `expectLayersInViewport`, `expectHoverLayerPersists`, `expectAnchorsResolve`, `expectToastsClearOfDialog`, `expectCardsFitViewport`, `expectAxeClean`) in **every reachable state** (not only the page at rest). Tag automated `docs/ui-checklist.md` ⛔ tests with `[UIC-<id>]` (checked by `scripts/spec-coverage.mjs`).
3. **Rendered review = manual charters + confirmation:** Render the page with real or fake-server data (`pnpm --filter @aio/web dev` or Storybook) across `320×640`/`375×667`, `768×1024`, and `1440×900`, in both `light` and `dark` (plus 200% zoom and OS-dark first load). Execute the `manual: CH-*` exploratory charters in [docs/ui-checklist.md](../../../docs/ui-checklist.md) and tick every item (`[x]`, `[ ]`, `n/a`, `?`).
4. **Escape loop & seeded faults:** Any review/owner finding that slipped past tests is classified (`test`/`process`/`tooling`/`requirement` gap), logged in `docs/testing-guide.md` §13, fixed at its generator (technique, profile, oracle, or checklist tag), proved by a red regression test before any coder fix, and preserved as a seeded fault.

## 3. Report Format

When reviewing or reporting UI findings, output one table ranked by severity (`HIGH ⛔` first, then `MEDIUM`, then `LOW`) and reach:

| Severity | Item | Location                                                                                | Now                        | Fix                                                      | Why                                    |
| -------- | ---- | --------------------------------------------------------------------------------------- | -------------------------- | -------------------------------------------------------- | -------------------------------------- |
| HIGH ⛔  | B4   | `apps/web/src/features/channel-detail/page/ChannelDetailPage/ChannelDetailPage.tsx:605` | Horizontal scroll at 320px | Use `SimpleGrid cols={{ base: 1, sm: 2 }}` and `miw={0}` | Clips content on narrow mobile screens |

Follow the table with:

- **Scope & states inspected** (routes, viewports, light/dark)
- **Not verified** (any `?` items and why)
- **Verdict:** `Block` while any `HIGH ⛔` item fails, else `Approve`.
