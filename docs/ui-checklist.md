# UI & UX Checklist (`anon-yt-v4`)

Tick every item on the **rendered page** with real or fake-server data (never from source code alone), across light and dark colour schemes and `320px` / `375px` / `768px` / `1440px` viewports.

- `[x]` passed · `[ ]` failed (blocking if ⛔) · `n/a` not applicable · `?` not verified
- **⛔** = `HIGH` severity on sight; any failed ⛔ item blocks approval.
- Every **⛔** item is tagged either:
  - ``(`auto: <oracle or test>`)`` — proved automatically by a web test/story whose title includes `[UIC-<id>]` (enforced by `scripts/spec-coverage.mjs`; oracle names match `apps/web/e2e/support/oracles.ts`, documented in [docs/testing-guide.md](testing-guide.md) §11); or
  - ``(`manual: CH-<id>`)`` — verified by the independent reviewer using the exploratory charter in [Manual Charters](#manual-charters).

## A. Task & Hierarchy

- [ ] **A1** ⛔ The owner's job on this page fits one sentence, and the eye lands on the primary control within five seconds. (`manual: CH-A1`)
- [ ] **A2** One `<h1>` (`Title order={1}`) names the page/entity; the header holds one row of actions and no form.
- [ ] **A3** What the owner scans first is top and leading; detail sits one layer down (`Modal`, `Tabs`, `Collapse`, `Popover`, `HoverCard`, `Menu`).
- [ ] **A4** Each row/card leads with what identifies it; status, counts, and actions trail.
- [ ] **A5** Visual order matches DOM order (no CSS `order` or `flex-row-reverse` reshuffling).
- [ ] **A6** ⛔ Main/overview cards fit within one desktop viewport (`<= 900px` at `1440×900`), except the page's one primary workspace card (`Production plan`), which fits `<= 1.2` viewports (`<= 1080px` at `1440×900`, `stress` included; ui-guide §1.4); detail editors open in a `Modal` (`fullScreen` below `sm`) whose body scrolls without scrolling the page behind and whose footer actions stay visible without scrolling (`expectModalFooterVisible`); at most one `Modal` open at a time unless `Modal.Stack` is used. (`auto: expectCardsFitViewport, expectLayersInViewport, expectModalFooterVisible`)
- [ ] **A7** ⛔ **Layer map:** every secondary, overflow (> 3 actions → `Menu`), truncated (`HoverCard`), long-list (> 3 items → `Collapse` with count), and icon-label (`Tooltip`) element uses its assigned layer (`docs/ui-guide.md` §9); no flat page where the map assigns a layer; max depth = 2. (`manual: CH-A7`)

## B. Layout, Grouping & Responsive

- [ ] **B1** Groups are separated by space (gap between groups ≥ 2× gap within a group); no `Card` inside a `Card` (visual spacing audited in `CH-D4` / `CH-A1`).
- [ ] **B2** ⛔ Collapsed or off-screen content has a visible cue with a count; truncated text exposes its full value (`title`, `HoverCard`, or detail overlay); attribute-table field names wrap or expose full text (`expectAttributeLabelsReadable`). (`auto: expectHoverLayerPersists, expectAttributeLabelsReadable`)
- [ ] **B3** Long unbroken text (120-char names, URLs, long attribute labels) wraps or truncates without escaping its box (`miw={0}` on flex children), also at `768px`/`800px` beside the desktop navbar (no name squeezed to a sliver, no one-word-per-line header; attribute labels checked by `expectAttributeLabelsReadable`).
- [ ] **B4** ⛔ **320px / 375px & 200% zoom:** zero horizontal scroll (`scrollWidth <= innerWidth`), no clipped text, no overlapping controls. (`auto: expectReflow, expectNoClippedText`)
- [ ] **B5** ⛔ **Mobile nav:** below `sm` (`768px`), `AppShell.Navbar` collapses behind `Burger` and closes on route selection. (`auto: mobile-nav-collapse`)
- [ ] **B6** Forms stack to 1 column below `sm`; tables scroll inside `Table.ScrollContainer` or stack as cards below `sm`.
- [ ] **B7** ⛔ **Touch targets:** interactive controls on `< sm` are at least `44×44px` and do not overlap. (`auto: expectTouchTargets44`)

## C. Actions & Feedback

- [ ] **C1** ⛔ At most one primary (`variant="filled"`) `Button` per view; peers use `default`, `light`, or `subtle`. (`manual: CH-C1`)
- [ ] **C2** More than 3 secondary actions collapse into a `Menu`.
- [ ] **C3** ⛔ Destructive actions confirm in place (button-over-button, e.g. `Delete channel…` in header `⋯` `Menu` → `Confirm delete` + `Cancel`), never in a confirmation `Modal`. `color="red"` is used only on destructive/error states. (`auto: in-place-destructive-confirm`)
- [ ] **C4** ⛔ Every async mutation runs through `useActionToast`: immediate pending toast in `role="status"`, settling to success (auto-dismiss, domain consequence copy) or error (`autoClose: false`, stays until dismissed), and toasts never intersect an open dialog's controls (`REQ-channel-015`). (`auto: expectToastsClearOfDialog`)
- [ ] **C5** While a detail-page write is pending, conflicting write buttons are disabled and form inputs are read-only (`REQ-channel-018`).
- [ ] **C6** ⛔ **Hover & pressed feedback:** every clickable element (`ClickableCard`, `BadgeButton`, `ActorChip`, `InfoTip`, `IconAction`, `Button`, `NavLink`, `Tabs.Tab`) answers the pointer with `cursor: pointer`, a visible theme-token hover state (`@media (hover: hover)`), and a pressed `:active` state (`RULE-hover-feedback`). (`auto: hover-pressed-feedback`)

## D. States & Copy

- [ ] **D1** ⛔ Empty state names what is missing and offers the single creation action; never a blank box. (`auto: named-empty-state`)
- [ ] **D2** Loading preserves layout shape (`Skeleton` or stable container) without layout shift.
- [ ] **D3** ⛔ Error states (`Alert color="red"` and error toasts) state what failed and the server reason; no `"Something went wrong"`. (`auto: specific-error-copy`)
- [ ] **D4** ⛔ No explainer paragraphs in the flow; labels name things, and every control whose effect is not obvious states its consequence via the `RULE-explain` ladder (ui-guide §12.5). (`manual: CH-D4`)
- [ ] **D5** Sentence case everywhere; buttons start with a verb; one noun per entity and one verb per action. (`auto: expectSentenceCase`)
- [ ] **D6** Typographic `…` / `–` / `—`, plural helper (no `"1 items"`), `tabular-nums` on counters/durations.

## E. Accessibility & Keyboard

- [ ] **E1** ⛔ All controls reachable and operable by keyboard alone; in-page anchors resolve clearly; `Escape` closes `Modal`/`Drawer`/`Popover`/`Menu`/`HoverCard`/`Tooltip` and returns focus to trigger. (`auto: expectAnchorsResolve`)
- [ ] **E2** ⛔ Stock Mantine `:focus-visible` ring is visible on every focused control and never obscured by sticky headers (WCAG 2.4.11). (`auto: expectFocusNotObscured`) — manual ring-visibility charter `CH-E2`
- [ ] **E3** ⛔ Every icon-only `ActionIcon`/`Button` uses `IconAction` (`Tooltip` on hover + focus + `aria-label` naming the action); every input has a visible `label`. (`auto: expectAxeClean`)
- [ ] **E4** ⛔ Colour is never the sole indicator: every status `Badge` carries text. (`auto: expectAxeClean`)
- [ ] **E5** Native `<button>` / `<a href>` / Mantine interactive elements only (no `<div onClick>`).
- [ ] **E6** ⛔ **Hover/focus layer parity (WCAG 1.4.13):** every `Tooltip` and `HoverCard` opens on keyboard focus (or has a tap/click `Popover`/route equivalent on touch), stays hoverable and persistent while hovered/focused, stays inside the viewport, and dismisses on `Escape`. (`auto: expectHoverLayerPersists, expectLayersInViewport`)

## F. Consistency & Mantine Hygiene

- [ ] **F1** ⛔ Stock Mantine components + theme tokens (`apps/web/src/shared/ui/theme.ts`) only; zero raw hex/rgb colours in components or CSS modules. (`manual: CH-F1`)
- [ ] **F2** Icons from `@tabler/icons-react` only; no custom global CSS classes beyond Mantine styles.
- [ ] **F3** ⛔ Both `light` and `dark` colour schemes render with readable contrast in every state: no light-on-light or dark-on-dark text, no white boxes on a dark surface. (`auto: expectAxeClean`)
- [ ] **F4** Idle 10s: zero console errors (including asset/favicon 404s), zero reload loops, zero layout flicker; every route sets its `All-in-One Studio` `<title>` (verified by `expectDocumentTitleAndNo404s`).
- [ ] **F5** ⛔ The `Toggle colour scheme` control switches the page instantly and the choice survives a reload, with no flash of the wrong scheme on load. (`auto: color-scheme-toggle`)
- [ ] **F6** ⛔ With no saved choice the OS preference is respected: an OS that prefers dark loads the page dark. (`auto: color-scheme-os`)
- [ ] **F7** Forms use `@mantine/form` (`useForm`, `getInputProps`/`key`, `form.onSubmit`, `form.setFieldError`) with `<form onSubmit={form.onSubmit(...)}>` instead of manual field/validation state.
- [ ] **F8** No raw HTML elements (`div`, `span`, `p`, `button`, `input`, `textarea`, `select`, `ul`, `ol`, `li`, `table`, `h1`–`h6`, `a`) or inline `style={{...}}` objects in feature/shared UI code; `@mantine/hooks` (`useDisclosure`, `useMediaQuery`, `useDebouncedValue`, etc.) used instead of hand-rolled equivalents.
- [ ] **F9** Shared components (`ClickableCard`, `BadgeButton`, `IconAction`, etc.) are built with Mantine `factory` / `polymorphicFactory` + `useProps` / `useStyles` and support `Component.extend` in `theme.ts`.

## G. Entity Pages, Status, Pipelines & Presets

- [ ] **G1** ⛔ **Entity header (`RULE-entity-header`, `RULE-entity-profile`):** `EntityHeader` shows avatar tile, `<h1>`, **one** derived dot-form `EntityStatusBadge` (shared status→colour map reused on list cards), category/meta line (`CategoryText`, never a type `Badge`), description, entity-level fields, one visible `Edit <entity>` → `Modal`, and `Delete <entity>…` inside the header `⋯` `Menu` → in-place confirm; any refusal/detail on the status pill is reachable via `Popover` with hover/focus/tap parity. (`auto: expectHoverLayerPersists`)
- [ ] **G2** ⛔ **Activity zone (`RULE-activity-zone`):** Live work (running/queued/waiting/failed with task name, step, recovery action linking `#production-plan`) renders directly under `EntityHeader`; when idle, the zone is **not rendered** (no `"Nothing in production"` placeholder). (`auto: activity-zone-visibility`)
- [ ] **G3** ⛔ **Pipeline Timeline & DnD (`RULE-pipeline-steps`):** Ordered pipelines render as vertical Mantine `Timeline` (32px Tabler `bullet` sharing step title line box, `SegmentedControl` `Pause for me` / `Keep going` in header, gate band after each step, no numbered `1. 2. 3.` list); pointer drag (`IconGripVertical`), keyboard (`Space`/arrows), and `Move up`/`Move down` in row `⋯` `Menu` all reorder and persist via CAS, and errors/CONFLICT roll back to server order. (`auto: pipeline-timeline-dnd`)
- [ ] **G4** **Type presets (`RULE-type-presets`):** Every entity type has a preset seeding configuration and custom fields on create; each attribute-table editor offers one-click preset suggestion chips under the table to add/restore missing preset keys without duplicates.
- [ ] **G5** ⛔ **Edit in modal (`RULE-edit-in-modal`):** Entity properties and entity-level custom fields are read-only in the profile header (no inline edit zone on the page); `Edit <entity>` (or `Add value`) opens a `Modal` (`fullScreen` below `sm`), and closing with a dirty draft confirms in place (`Discard changes` / `Keep editing`). (`auto: edit-in-modal`)

## H. Taste, Alignment, Explanation & Token Forms (`docs/ui-guide.md` §12)

- [ ] **H1** **Taste (`RULE-taste`):** Studio desk display + UI + mono typefaces from `theme.ts` (`@fontsource`), cobalt accent used only for the primary action, focus, links and live work; nothing renders under the `12.5px` type floor (checked by `expectMinFontSize`); none of the §12.1 slop patterns on the page.
- [ ] **H2** ⛔ **Alignment (`RULE-align`):** every icon centres on its label's line box (`±1px`); Timeline bullets share the step title's 32px line box (`±1px`); repeated rows share one column template so each column lines up down the card (`±1px`) at 1440 and 768. (`auto: expectAlignment`) — manual 4px-grid charter `CH-H2`
- [ ] **H3** ⛔ **Token forms (`RULE-token-forms`):** each pill/chip/tag encodes one dimension; status (dot pill), category (icon + text), actor (round avatar chip), gate (`SegmentedControl` + band), key (mono `Code`) and count (tabular text) each use their one form; no two dimensions share a form on a screen, and multi-form cards show a legend. (`auto: expectTokenForms`) — manual token-form charter `CH-H3`
- [ ] **H4** ⛔ **Explanation (`RULE-explain`):** every drag handle, actor toggle, gate option, salvage option, icon-only button, and `(i)` info trigger has a consequence label, sentence control, or `Tooltip`/`Popover` (`openDelay={350}`, hover + focus); on touch, a control whose tap commits a change (gate, salvage, actor) explains itself through its consequence toast, and a non-committing icon control (drag handle) shows its tooltip on long-press (ui-guide §12.5); every change toast states the consequence in domain terms. (`auto: expectExplainTooltips`) — manual copy clarity charter `CH-D4`
- [ ] **H5** ⛔ **Identity at the top (`RULE-entity-profile`):** the entity profile header shows avatar tile, description, and every entity-level field with its value (or `Not set · Add value` opening `Edit <entity>` focused on that row) plus `(i)` field description trigger. (`auto: entity-profile-header`)
- [ ] **H6** **Attribute table (`RULE-attribute-table`):** key–value collections are edited inline in a `Modal` as `Name · Description · Value · ☰` (or `Asked when · Filled by`) rows with `+ Add field`, `Enter`-to-add, soft `Remove` with `Undo`, `Expand`/`Collapse`, changed-row marker, unsaved count, and preset suggestion chips; rows stack below `sm`.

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
- **Explore:** Every card, modal, row menu, popover, hover card, collapse, and tooltip across changed routes.
- **With:** `stress` data profile (`14+` outputs, `5+` fields/level, long description, `> 3` row actions) at `375×667` and `1440×900`.
- **To discover:** Flat dumps where `docs/ui-guide.md` §9 assigns a layer (`Collapse`, `Menu`, `Popover`, `HoverCard`, `Modal`), nested overlays exceeding depth 2, or essential actions trapped inside hover-only layers.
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
- **To discover:** two dimensions drawn the same way, or one dimension drawn two ways, or a multi-form card missing its legend.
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
