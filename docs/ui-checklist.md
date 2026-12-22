# UI & UX Checklist (`anon-yt-v4`)

Tick every item on the **rendered page** with real or fake-server data (never from source code alone), across light and dark colour schemes and `320px` / `375px` / `768px` / `1440px` viewports.

- `[x]` passed · `[ ]` failed (blocking if ⛔) · `n/a` not applicable · `?` not verified
- **⛔** = `HIGH` severity on sight; any failed ⛔ item blocks approval.
- Every **⛔** item is tagged either:
  - ``(`auto: <oracle or test>`)`` — proved automatically by a web test/story whose title includes `[UIC-<id>]` (enforced by `scripts/spec-coverage.mjs`; oracle names match `apps/web/e2e/support/oracles.ts`, documented in [docs/testing-guide.md](testing-guide.md) §11); or
  - ``(`manual: CH-<id>`)`` — verified by the independent reviewer using the exploratory charter in [Manual Charters](#manual-charters).

## A. Task & Hierarchy

- [ ] **A1** ⛔ The owner's job on this page fits one sentence, and the eye lands on the primary control within five seconds. (`manual: CH-A1`)
- [ ] **A2** One `<h1>` (`Title order={1}`) names the page/entity; the header has no `h1` and holds the Channel switcher on every route; channel detail has a visually hidden channel-name `h1`.
- [ ] **A3** What the owner scans first is top and leading; detail sits one layer down (`Modal`, `Drawer`, `Tabs`, `Popover`, `Menu`).
- [ ] **A4** Each row/card leads with what identifies it; status, counts, and actions trail.
- [ ] **A5** Visual order matches DOM order (no CSS `order` or `flex-row-reverse` reshuffling).
- [ ] **A6** ⛔ Main/overview cards fit a viewport (primary workspace ≤ 1.2); drawer body scrolls while its header and footer remain visible; the page behind stays fixed. (`auto: expectNoInnerScrollbars, expectModalFooterVisible`)
- [ ] **A7** ⛔ Use click/tap/Enter `(i)` Popovers for short and Drawers for long explanations; fade-clamp truncated values and long lists; no hover-open layer or duplicate explanation. Maximum depth two. (`manual: CH-A7`)

## B. Layout, Grouping & Responsive

- [ ] **B1** Groups are separated by space (gap between groups ≥ 2× gap within a group); no `Card` inside a `Card` (visual spacing audited in `CH-D4` / `CH-A1`).
- [ ] **B2** ⛔ Truncated values and bounded lists show a fade and accessible click/Enter expansion; no counts in disclosure copy. (`auto: expectNoInnerScrollbars`)
- [ ] **B3** Long unbroken names and URLs remain reachable without horizontal overflow; Series profile URLs use one-line ellipsis and a full-value tooltip (P2-R10).
- [ ] **B4** ⛔ **320px / 375px & 200% zoom:** zero horizontal scroll (`scrollWidth <= innerWidth`), no clipped text, no overlapping controls. (`auto: expectReflow, expectNoClippedText, expectLayersInViewport`)
- [ ] **B5** ⛔ **Mobile nav:** below `sm` (`768px`), `AppShell.Navbar` collapses behind `Burger` and closes on route selection. (`auto: mobile-nav-collapse`)
- [ ] **B6** Forms and attribute rows stack below sm; no inner table scrollbar.
- [ ] **B7** ⛔ **Touch targets:** interactive controls on `< sm` are at least `44×44px` and do not overlap. (`auto: expectTouchTargets44`)

## C. Actions & Feedback

- [ ] **C1** ⛔ At most one primary (`variant="filled"`) `Button` per view; peers use `default`, `light`, or `subtle`. (`manual: CH-C1`)
- [ ] **C2** Three or more secondary actions collapse into a `Menu`; one or two show as inline icons (no one/two-item menus). Reorder is drag and drop only, never `Move up` / `Move down`.
- [ ] **C3** ⛔ Destructive actions confirm in place (button-over-button, e.g. the header's inline trash `Delete channel…` → `Confirm delete` + `Cancel`), never in a confirmation `Modal` and never behind a one-item `⋯` menu (D12). `color="red"` is used only on destructive/error states. (`auto: in-place-destructive-confirm`)
- [ ] **C4** ⛔ Every async mutation uses immediate pending toast then concise `<Thing> saved/created/deleted/updated` success or persistent specific error; toasts clear dialog controls; every toast shows in the viewport's top-left corner under the header (a band under it below `sm`), never over the header, a dialog control or a focused page control (`RULE-toast-place`). (`auto: expectToastsClearOfDialog, expectToastsTopLeft`)
- [ ] **C5** While a detail-page write is pending, conflicting write buttons are disabled and form inputs are read-only (`REQ-channel-018`).
- [ ] **C6** ⛔ Clickables and status pills provide pointer, focus and pressed feedback; hover changes foreground/background/border colour only and opens no layer. (`auto: expectHoverColourOnly, expectNoHoverOnlyLayers`)
- [ ] **C7** The assistant opens from the header button on every page as a layer; nothing on the page moves or resizes when it opens (`RULE-assistant-layer`).
- [ ] **C8** A field with a known set of values is a `Select`, not a `TextInput` (`RULE-choice-select`).

## D. States & Copy

- [ ] **D1** ⛔ Empty state names what is missing and offers the single creation action; never a blank box. (`auto: named-empty-state`)
- [ ] **D2** Loading preserves layout shape (`Skeleton` or stable container) without layout shift.
- [ ] **D3** ⛔ Error states (`Alert color="red"` and error toasts) state what failed and the server reason; no `"Something went wrong"`. (`auto: specific-error-copy`)
- [ ] **D4** ⛔ No explainer paragraphs in the flow; labels name things, and every control whose effect is not obvious states its consequence via the `RULE-explain` ladder (ui-guide §12.5). (`manual: CH-D4`)
- [ ] **D5** Sentence case everywhere; buttons start with a verb; one noun per entity and one verb per action. (`auto: expectSentenceCase`)
- [ ] **D6** Omit unrequested counts; use `Show more` / `Show less`, short gate copy, and concise success toasts. (`auto: expectNoCounts`)
- [ ] **D7** No raw id, internal prompt key, enum value or node path as a title or label; no status word is cut (`RULE-human-titles`).
- [ ] **D8** A checklist shows every criterion and note in full (`RULE-checklist`).

## E. Accessibility & Keyboard

- [ ] **E1** ⛔ All controls reachable and operable by keyboard alone; in-page anchors resolve clearly; `Escape` closes `Modal`/`Drawer`/`Popover`/`Menu`/`HoverCard`/`Tooltip` and returns focus to trigger. (`auto: expectAnchorsResolve`)
- [ ] **E2** ⛔ Stock Mantine `:focus-visible` ring is visible on every focused control and never obscured by sticky headers (WCAG 2.4.11). Pending editor saves retain Save focus; conflict recovery receives focus, and a newly focused field clears the sticky footer (`auto: expectFocusNotObscured, expectFocusNotLost`) — manual ring-visibility charter `CH-E2`
- [ ] **E3** ⛔ Icon-only controls have accessible action names; inputs have labels; actor icons have accessible You/Agent names. (`auto: expectAxeClean`)
- [ ] **E4** ⛔ Colour is never the sole indicator: every status `Badge` carries text. (`auto: expectAxeClean`)
- [ ] **E5** Native `<button>` / `<a href>` / Mantine interactive elements only (no `<div onClick>`).
- [ ] **E6** ⛔ Hover or focus alone opens no tooltip/popover; explicitly activated `(i)` explanations dismiss on Escape and return focus. (`auto: expectNoHoverOnlyLayers, expectLayersInViewport`)
- [ ] **E7** **Inside press keeps open (`RULE-inside-press-keeps-open`):** An open or editing region (edit-mode row, expanded row/disclosure, popover, dropdown, inline editor) closes only on a pointer press outside the region, keyboard focus moving outside the region, `Escape`, or its own close/collapse control — never on a press on read-only text, labels, previews, padding, or non-focusable children inside it (decided by pointer target / `contains`, never `blur`/`relatedTarget` alone).

## F. Consistency & Mantine Hygiene

- [ ] **F1** ⛔ Stock Mantine components + theme tokens (`apps/web/src/shared/ui/theme.ts`) only; zero raw hex/rgb colours in components or CSS modules. (`manual: CH-F1`)
- [ ] **F2** Icons from Phosphor (`@phosphor-icons/react`, `Icon`-suffixed names, `regular` weight) only (`RULE-icons`, enforced by ESLint); no custom global CSS classes beyond Mantine styles.
- [ ] **F3** ⛔ Both `light` and `dark` colour schemes render with readable contrast in every state: no light-on-light or dark-on-dark text, no white boxes on a dark surface. (`auto: expectAxeClean`)
- [ ] **F4** Idle 10s: zero console errors (including asset/favicon 404s), zero reload loops, zero layout flicker; every route sets its `All-in-One Studio` `<title>` (verified by `expectDocumentTitleAndNo404s`).
- [ ] **F5** ⛔ The `Toggle colour scheme` control switches the page instantly and the choice survives a reload, with no flash of the wrong scheme on load. (`auto: color-scheme-toggle`)
- [ ] **F6** ⛔ With no saved choice the OS preference is respected: an OS that prefers dark loads the page dark. (`auto: color-scheme-os`)
- [ ] **F7** Forms use `@mantine/form` (`useForm`, `getInputProps`/`key`, `form.onSubmit`, `form.setFieldError`) with `<form onSubmit={form.onSubmit(...)}>` instead of manual field/validation state.
- [ ] **F8** No raw HTML elements (`div`, `span`, `p`, `button`, `input`, `textarea`, `select`, `ul`, `ol`, `li`, `table`, `h1`–`h6`, `a`) or inline `style={{...}}` objects in feature/shared UI code; `@mantine/hooks` (`useDisclosure`, `useMediaQuery`, `useDebouncedValue`, etc.) used instead of hand-rolled equivalents.
- [ ] **F9** Shared components (`ClickableCard`, `BadgeButton`, `IconAction`, etc.) are built with Mantine `factory` / `polymorphicFactory` + `useProps` / `useStyles` and support `Component.extend` in `theme.ts`.

## G. Entity Pages, Status, Pipelines & Presets

- [ ] **G1** ⛔ Channel identity appears in the shell switcher and the detail page has one visually hidden channel-name h1; the profile shows avatar, status, metadata, description, fields and edit/delete actions. Long profile values have bounded disclosure, Series titles use at most two lines, and Series URL values stay on one accessible ellipsized line (`auto: entity-profile-header`)
- [ ] **G2** ⛔ **Activity zone (`RULE-activity-zone`):** Live work (running/queued/waiting/failed with task name, step, recovery action linking `#production-plan`) renders directly under `EntityHeader`; when idle, the zone is **not rendered** (no `"Nothing in production"` placeholder). (`auto: activity-zone-visibility`)
- [ ] **G3** ⛔ **Pipeline Timeline & DnD (`RULE-pipeline-steps`):** Ordered pipelines render as vertical Mantine `Timeline` (32px Phosphor `bullet` sharing step title line box, one `Pause for review` switch in each step's bottom gate row on a dashed-off / solid-yellow-on horizontal rule, no numbered `1. 2. 3.` list); pointer drag (`DotsSixVerticalIcon`), keyboard (`Space`/arrows), all reorder and persist via CAS, and errors/CONFLICT roll back to server order. (`auto: pipeline-timeline-dnd`)
- [ ] **G4** **Type presets (`RULE-type-presets`):** Every entity type has a preset seeding configuration and custom fields on create; each attribute-table editor offers one-click preset suggestion chips under the table to add/restore missing preset keys without duplicates.
- [ ] **G5** ⛔ **Edit in modal (`RULE-edit-in-modal`):** Entity properties and entity-level custom fields are read-only in the profile header (no inline edit zone on the page); `Edit <entity>` (or `Add value`) opens a responsive `Drawer`, and closing with a dirty draft confirms in place (`Discard changes` / `Keep editing`). (`auto: edit-in-modal`)

## H. Taste, Alignment, Explanation & Token Forms (`docs/ui-guide.md` §12)

- [ ] **H1** **Taste (`RULE-taste`):** Studio desk display + UI + mono typefaces from `theme.ts` (`@fontsource`), cobalt accent used only for the primary action, focus, links and live work; nothing renders under the `12.5px` type floor (checked by `expectMinFontSize`); none of the §12.1 slop patterns on the page.
- [ ] **H2** ⛔ Timeline/icon alignment and output grids are within ±1px; at rest every attribute row cell is equal height and content centre-lines differ by at most 1px. (`auto: expectAlignment, expectRowCellsCentred`)
- [ ] **H3** ⛔ Status uses dot and word, category icon and text, actor robot/user icon only with accessible name, one review switch per step; the plan legend is in the info Drawer. (`auto: expectTokenForms`)
- [ ] **H4** ⛔ Use effect label, sentence control, click-activated `(i)` Popover/Drawer and short toast; explain each concept once, never on hover. (`auto: expectNoHoverOnlyLayers`)
- [ ] **H5** ⛔ **Identity at the top (`RULE-entity-profile`):** the entity profile header shows avatar tile, description, and every entity-level field with its value (or `Not set · Add value` opening `Edit <entity>` focused on that row) plus `(i)` field description trigger. Long profile values have bounded disclosure, Series titles use at most two lines, and Series URL values stay on one accessible ellipsized line (`auto: entity-profile-header`)
- [ ] **H6** Attribute tables have one-line equal-height cells at rest (ellipsis only on overflow, no fade, no expand control); clicking a row (including any read-only part at rest) expands it into edit mode with top-aligned cells and a press inside the editing row keeps it open (`RULE-inside-press-keeps-open`); drag grip, inline Duplicate/Remove icons, preset chips and mobile stacking. Edit checks as rows with drag, a trash icon and Add check.

- [ ] **H7** ⛔ **Row rhythm (`RULE-row-rhythm`):** Repeated rows have equal height at rest (±1px), one centred line box, single-line layout at ≥320px, equal token-based sibling gaps and a shared line-height token; controls never grow rows. Check all reachable states at 320/375/768/1440 in light and dark. (`auto: expectRowRhythm`)
- [ ] **H8** ⛔ **No touching or mismatched radii (`RULE-no-touching-radii`):** Visible rounded surfaces at rest keep at least `xs` spacing or join seamlessly with square inner corners (subtle `IconAction`s with no surface at rest are exempt below `sm` and use `gap="xs"` from `sm` up); nested rounded surfaces use concentric radii (`max(0, outer − padding)`) or matching flush corners (full circles are exempt from concentricity and keep `≥ xs` padding from the container edge); edge-flush surfaces (e.g. drawer flush sides) use square corners on flush sides; no value is double-framed. (`auto: expectNoTouchingRadii`)

## Manual Charters

Reviewer exploratory charters for every `manual:` ⛔ item above (template in [docs/testing-guide.md](testing-guide.md) §12):

### `CH-A1` — 5-second hierarchy and primary action scan

- **Checklist item:** `A1`
- **Explore:** Every changed overview and entity detail route in nominal and stress profiles.
- **With:** `375×667` and `1440×900`, `light` and `dark`.
- **To discover:** Ambiguous page purpose, competing visual focal points, or a primary control buried below the fold.
- **Timebox:** 5 min per route.

### `CH-A7` — Layer map assignment and depth limit

- **Checklist item:** `A7`
- **Explore:** Every card, modal, row menu, click-triggered popover and drawer, and fade-clamp across changed routes.
- **With:** `stress` data profile (`14+` outputs, `5+` fields/level, long description, `> 3` row actions) at `375×667` and `1440×900`.
- **To discover:** Flat dumps where `docs/ui-guide.md` §9 assigns a layer, nested overlays exceeding depth 2, duplicate explanations, or essential content trapped behind hover.
- **Timebox:** 10 min.

### `CH-C1` — Primary vs peer action visual weight

- **Checklist item:** `C1`
- **Explore:** Every page view and open modal footer across changed routes.
- **With:** `nominal` and `stress` profiles in `light` and `dark` at `375×667` and `1440×900`.
- **To discover:** More than one `variant="filled"` primary button competing in the same view, or peer/destructive buttons misusing primary or danger weight.
- **Timebox:** 5 min.

### `CH-D4` — Zero explainer paragraphs & consequence copy audit

- **Checklist item:** `D4` (and subjective copy clarity for `H4`)
- **Explore:** Every heading, card body, empty state, modal header, form field, popover, tooltip, and toast on changed routes.
- **With:** `empty`, `nominal`, and `error` states.
- **To discover:** Helper paragraphs or filler sentences in the page flow (`RULE-no-explainer`), tooltips that repeat the label instead of stating consequences (`RULE-explain`), or bare `"Saved"` toasts missing domain consequences.
- **Timebox:** 5 min.

### `CH-H2` — Alignment sweep

- **Checklist item:** `H2` (bounding-box alignment is proved automatically by `expectAlignment`; this charter covers visual 4px-grid alignment and edge consistency)
- **Explore:** Every list, Timeline and header on changed routes, with a 4px grid overlay on 1440 and 768 screenshots.
- **With:** short and long names, empty steps, both schemes.
- **To discover:** icons off their label's centre line, columns that drift between rows, ad-hoc indents.
- **Timebox:** 5 min.

### `CH-H3` — Token form audit

- **Checklist item:** `H3` (structural token separation is proved automatically by `expectTokenForms`; this charter covers visual token grammar clarity)
- **Explore:** Every pill, chip, badge and tag on changed routes; name the dimension each one encodes.
- **With:** `nominal`, `producing` and `needs you` states.
- **To discover:** two dimensions drawn the same way, one dimension drawn two ways, visible actor labels, or a duplicated plan legend outside its drawer.
- **Timebox:** 5 min.

### `CH-E2` — Visible focus ring contrast and rendering

- **Checklist item:** `E2` (sticky-header focus obstruction is proved automatically by `expectFocusNotObscured`; this charter covers visual `:focus-visible` ring visibility and contrast)
- **Explore:** Full `Tab` / `Shift+Tab` walk through header, navbar, cards, timeline controls, and modal bodies.
- **With:** Keyboard only, `320×640` and `1440×900`, `light` and `dark`.
- **To discover:** Suppressed, clipped, or low-contrast `:focus-visible` outlines on any interactive control.
- **Timebox:** 10 min.

### `CH-F1` — Stock Mantine and token hygiene review

- **Checklist item:** `F1`
- **Explore:** Rendered surfaces and component diff alongside `pnpm css:colors` and `pnpm lint`.
- **With:** `light` and `dark` rendered pages + Storybook stories.
- **To discover:** Hand-rolled CSS primitives masquerading as Mantine controls, off-token borders/surfaces/shadows, or inconsistent styling across shared wrappers.
- **Timebox:** 5 min.

## Result

- **Failed:** `<item IDs>` → ranked findings table
- **Not verified:** `<item IDs and why>`
- **Verdict:** `Block` while any ⛔ or `HIGH` item fails, else `Approve`

### Drawer review (DR1–DR10, 2026-12-22)

- [ ] Verify right-edge full-height drawers from `sm`, bottom sheets below `sm`, `md`/`xl` sizing, visible header/footer, scrollable body, safe area and 320px reflow.
- [ ] Verify entrance/exit motion and overlay fade, reduced motion, first-frame focus/Tab/Escape, rapid close/reopen, clean and dirty dismissal, saving lock, success close and failure draft retention.
- [ ] Verify toast text and close button remain visible at 320, 375, 768, 1024 and 1440 in both schemes, including a toast raised inside the drawer.
