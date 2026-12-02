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

## 2. Verify on the Rendered Page

Never review or sign off from source code alone. Always render the page with real or fake-server data (`pnpm --filter @aio/web dev` or Storybook) using Playwright or the Orca browser:

1. **Viewports & schemes:** Inspect `320×640` (or `375×667`), `768×1024`, and `1440×900`, in both **light** and **dark** colour schemes, plus **200% zoom**. Toggle the scheme in the header and, on a fresh profile with no saved choice, re-load under an emulated dark OS: every page and every story is rendered in both schemes before the checklist is ticked.
2. **Automated measurements:**
   - Check horizontal overflow: `document.documentElement.scrollWidth <= window.innerWidth` at `320px`.
   - Check card heights at `1440×900` (main/overview cards ≤ 900px) and modal heights (`<= 90dvh`, page behind does not scroll).
   - Check zero console errors over a 10s idle period.
3. **Interactive walks:**
   - **Mouse:** complete the owner's primary task in every reachable state (empty, loading, populated, error, pending write, toast); **hover every clickable** (cards, buttons, badge buttons, icon actions) to verify pointer cursor and hover state, and **open every layer** (`Tooltip`, `HoverCard`, `Popover`, `Collapse`, `Menu`, `Tabs`, `Modal`) to verify placement, hoverability, and content.
   - **Keyboard:** `Tab` through all controls (visible `:focus-visible` ring), verify hover layers (`Tooltip`, `HoverCard`) also open on focus (or have a tap/focus equivalent), `Escape` closes layers and returns focus to trigger.
4. **Tick the checklist:** Tick every item in [docs/ui-checklist.md](../../../docs/ui-checklist.md) (`[x]` pass, `[ ]` fail, `n/a`, `?` not verified).

## 3. Report Format

When reviewing or reporting UI findings, output one table ranked by severity (`HIGH ⛔` first, then `MEDIUM`, then `LOW`) and reach:

| Severity | Item | Location                                                         | Now                        | Fix                                                      | Why                                    |
| -------- | ---- | ---------------------------------------------------------------- | -------------------------- | -------------------------------------------------------- | -------------------------------------- |
| HIGH ⛔  | B4   | `apps/web/src/features/channel-detail/ChannelDetailPage.tsx:605` | Horizontal scroll at 320px | Use `SimpleGrid cols={{ base: 1, sm: 2 }}` and `miw={0}` | Clips content on narrow mobile screens |

Follow the table with:

- **Scope & states inspected** (routes, viewports, light/dark)
- **Not verified** (any `?` items and why)
- **Verdict:** `Block` while any `HIGH ⛔` item fails, else `Approve`.
