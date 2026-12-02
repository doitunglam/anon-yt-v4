# UI & UX Checklist (`anon-yt-v4`)

Tick every item on the **rendered page** with real or fake-server data (never from source code alone), across light and dark colour schemes and `320px` / `375px` / `768px` / `1440px` viewports.

- `[x]` passed · `[ ]` failed (blocking if ⛔) · `n/a` not applicable · `?` not verified
- **⛔** = `HIGH` severity on sight; any failed ⛔ item blocks approval.

## A. Task & Hierarchy

- [ ] **A1** ⛔ The owner's job on this page fits one sentence, and the eye lands on the primary control within five seconds.
- [ ] **A2** One `<h1>` (`Title order={1}`) names the page/entity; the header holds one row of actions and no form.
- [ ] **A3** What the owner scans first is top and leading; detail sits one layer down (`Modal`, `Tabs`, `Collapse`, `Popover`, `HoverCard`, `Menu`).
- [ ] **A4** Each row/card leads with what identifies it; status, counts, and actions trail.
- [ ] **A5** Visual order matches DOM order (no CSS `order` or `flex-row-reverse` reshuffling).
- [ ] **A6** ⛔ Main/overview cards fit within one desktop viewport (`<= 900px` at `1440×900`); detail editors open in a `Modal` (`fullScreen` below `sm`) whose body scrolls without scrolling the page behind; at most one `Modal` open at a time unless `Modal.Stack` is used.
- [ ] **A7** ⛔ **Layer map:** every secondary, overflow (> 3 actions → `Menu`), truncated (`HoverCard`), long-list (> 3 items → `Collapse` with count), and icon-label (`Tooltip`) element uses its assigned layer (`docs/ui-guide.md` §9); no flat page where the map assigns a layer; max depth = 2.

## B. Layout, Grouping & Responsive

- [ ] **B1** Groups are separated by space (gap between groups ≥ 2× gap within a group); no `Card` inside a `Card`.
- [ ] **B2** ⛔ Collapsed or off-screen content has a visible cue with a count; truncated text exposes its full value (`title`, `HoverCard`, or detail overlay).
- [ ] **B3** Long unbroken text (120-char names, URLs) wraps or truncates without escaping its box (`miw={0}` on flex children).
- [ ] **B4** ⛔ **320px / 375px & 200% zoom:** zero horizontal scroll (`scrollWidth <= innerWidth`), no clipped text, no overlapping controls.
- [ ] **B5** ⛔ **Mobile nav:** below `sm` (`768px`), `AppShell.Navbar` collapses behind `Burger` and closes on route selection.
- [ ] **B6** Forms stack to 1 column below `sm`; tables scroll inside `Table.ScrollContainer` or stack as cards below `sm`.
- [ ] **B7** ⛔ **Touch targets:** interactive controls on `< sm` are at least `44×44px` and do not overlap.

## C. Actions & Feedback

- [ ] **C1** ⛔ At most one primary (`variant="filled"`) `Button` per view; peers use `default`, `light`, or `subtle`.
- [ ] **C2** More than 3 secondary actions collapse into a `Menu`.
- [ ] **C3** ⛔ Destructive actions confirm in place (button-over-button, e.g. `Delete channel` → `Confirm delete` + `Cancel`), never in a confirmation `Modal`. `color="red"` is used only on destructive/error states.
- [ ] **C4** ⛔ Every async mutation runs through `useActionToast`: immediate pending toast in `role="status"`, settling to success (auto-dismiss) or error (`autoClose: false`, stays until dismissed) (`REQ-channel-015`).
- [ ] **C5** While a detail-page write is pending, conflicting write buttons are disabled and form inputs are read-only (`REQ-channel-018`).
- [ ] **C6** ⛔ **Hover & pressed feedback:** every clickable element (`ClickableCard`, `BadgeButton`, `IconAction`, `Button`, `NavLink`, `Tabs.Tab`) answers the pointer with `cursor: pointer`, a visible theme-token hover state (`@media (hover: hover)`), and a pressed `:active` state (`RULE-hover-feedback`).

## D. States & Copy

- [ ] **D1** ⛔ Empty state names what is missing and offers the single creation action; never a blank box.
- [ ] **D2** Loading preserves layout shape (`Skeleton` or stable container) without layout shift.
- [ ] **D3** ⛔ Error states (`Alert color="red"` and error toasts) state what failed and the server reason; no `"Something went wrong"`.
- [ ] **D4** ⛔ No explainer sentences; labels name things (`RULE-no-explainer`).
- [ ] **D5** Sentence case everywhere; buttons start with a verb; one noun per entity and one verb per action.
- [ ] **D6** Typographic `…` / `–` / `—`, plural helper (no `"1 items"`), `tabular-nums` on counters/durations.

## E. Accessibility & Keyboard

- [ ] **E1** ⛔ All controls reachable and operable by keyboard alone; `Escape` closes `Modal`/`Drawer`/`Popover`/`Menu`/`HoverCard`/`Tooltip` and returns focus to trigger.
- [ ] **E2** ⛔ Stock Mantine `:focus-visible` ring is visible on every focused control and never obscured by sticky headers (WCAG 2.4.11).
- [ ] **E3** ⛔ Every icon-only `ActionIcon`/`Button` uses `IconAction` (`Tooltip` on hover + focus + `aria-label` naming the action); every input has a visible `label`.
- [ ] **E4** ⛔ Colour is never the sole indicator: every status `Badge` carries text.
- [ ] **E5** Native `<button>` / `<a href>` / Mantine interactive elements only (no `<div onClick>`).
- [ ] **E6** ⛔ **Hover/focus layer parity (WCAG 1.4.13):** every `Tooltip` and `HoverCard` opens on keyboard focus (or has a tap/click `Popover`/route equivalent on touch), stays hoverable and persistent while hovered/focused, and dismisses on `Escape`.

## F. Consistency & Mantine Hygiene

- [ ] **F1** ⛔ Stock Mantine components + theme tokens (`apps/web/src/shared/ui/theme.ts`) only; zero raw hex/rgb colours in components or CSS modules.
- [ ] **F2** Icons from `@tabler/icons-react` only; no custom global CSS classes beyond Mantine styles.
- [ ] **F3** ⛔ Both `light` and `dark` colour schemes render with readable contrast in every state: no light-on-light or dark-on-dark text, no white boxes on a dark surface.
- [ ] **F4** Idle 10s: zero console errors, zero reload loops, zero layout flicker.
- [ ] **F5** ⛔ The `Toggle colour scheme` control switches the page instantly and the choice survives a reload, with no flash of the wrong scheme on load.
- [ ] **F6** ⛔ With no saved choice the OS preference is respected: an OS that prefers dark loads the page dark.
- [ ] **F7** Forms use `@mantine/form` (`useForm`, `getInputProps`/`key`, `form.onSubmit`, `form.setFieldError`) with `<form onSubmit={form.onSubmit(...)}>` instead of manual field/validation state.
- [ ] **F8** No raw HTML elements (`div`, `span`, `p`, `button`, `input`, `textarea`, `select`, `ul`, `ol`, `li`, `table`, `h1`–`h6`, `a`) or inline `style={{...}}` objects in feature/shared UI code; `@mantine/hooks` (`useDisclosure`, `useMediaQuery`, `useDebouncedValue`, etc.) used instead of hand-rolled equivalents.
- [ ] **F9** Shared components (`ClickableCard`, `BadgeButton`, `IconAction`, etc.) are built with Mantine `factory` / `polymorphicFactory` + `useProps` / `useStyles` and support `Component.extend` in `theme.ts`.

## G. Entity Pages, Status, Pipelines & Presets

- [ ] **G1** ⛔ **Entity header (`RULE-entity-header`):** `EntityHeader` shows name, type badge, **one** derived `EntityStatusBadge` (shared status→colour map reused on list cards), `Edit <entity>` → `Modal`, and `Delete <entity>` → in-place confirm; any refusal/detail on the badge is reachable via `HoverCard`/`Popover` with focus/tap parity.
- [ ] **G2** ⛔ **Activity zone (`RULE-activity-zone`):** Live work (running/queued/waiting/failed with task name, step, recovery action) renders directly under `EntityHeader`; when idle, the zone is **not rendered** (no `"Nothing in production"` placeholder).
- [ ] **G3** ⛔ **Pipeline Timeline & DnD (`RULE-pipeline-steps`):** Ordered pipelines render as vertical Mantine `Timeline` (Tabler `bullet` icon, step controls in `title`, no numbered `1. 2. 3.` list); pointer drag (`IconGripVertical`), keyboard (`Space`/arrows), and `Move up`/`Move down` in row `Menu` all reorder and persist via CAS, and errors/CONFLICT roll back to server order.
- [ ] **G4** **Type presets (`RULE-type-presets`):** Every entity type has a preset seeding configuration and custom fields on create; the custom-fields `Modal` offers `Add preset fields` to add/restore missing preset keys without duplicates.
- [ ] **G5** ⛔ **Edit in modal (`RULE-edit-in-modal`):** Entity properties are read-only on the detail page (no inline edit zone); `Edit <entity>` opens a `Modal` (`fullScreen` below `sm`), and closing with a dirty draft confirms in place (`Discard changes` / `Keep editing`).

## Result

- **Failed:** `<item IDs>` → ranked findings table
- **Not verified:** `<item IDs and why>`
- **Verdict:** `Block` while any ⛔ or `HIGH` item fails, else `Approve`
