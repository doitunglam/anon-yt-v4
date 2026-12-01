# UI & UX Checklist (`anon-yt-v4`)

Tick every item on the **rendered page** with real or fake-server data (never from source code alone), across light and dark colour schemes and `320px` / `375px` / `768px` / `1440px` viewports.

- `[x]` passed · `[ ]` failed (blocking if ⛔) · `n/a` not applicable · `?` not verified
- **⛔** = `HIGH` severity on sight; any failed ⛔ item blocks approval.

## A. Task & Hierarchy

- [x] **A1** ⛔ The owner's job on this page fits one sentence, and the eye lands on the primary control within five seconds.
- [x] **A2** One `<h1>` (`Title order={1}`) names the page/entity; the header holds one row of actions and no form.
- [x] **A3** What the owner scans first is top and leading; detail sits one layer down (`Modal`, `Tabs`, `Collapse`, `Popover`).
- [x] **A4** Each row/card leads with what identifies it; status, counts, and actions trail.
- [x] **A5** Visual order matches DOM order (no CSS `order` or `flex-row-reverse` reshuffling).
- [x] **A6** ⛔ Main/overview cards fit within one desktop viewport (`<= 900px` at `1440×900`); detail editors open in a `Modal` (`fullScreen` below `sm`) whose body scrolls without scrolling the page behind.

## B. Layout, Grouping & Responsive

- [x] **B1** Groups are separated by space (gap between groups ≥ 2× gap within a group); no `Card` inside a `Card`.
- [x] **B2** ⛔ Collapsed or off-screen content has a visible cue with a count; truncated text exposes its full value (`title`, `HoverCard`, or detail overlay).
- [x] **B3** Long unbroken text (120-char names, URLs) wraps or truncates without escaping its box (`miw={0}` on flex children).
- [x] **B4** ⛔ **320px / 375px & 200% zoom:** zero horizontal scroll (`scrollWidth <= innerWidth`), no clipped text, no overlapping controls.
- [x] **B5** ⛔ **Mobile nav:** below `sm` (`768px`), `AppShell.Navbar` collapses behind `Burger` and closes on route selection.
- [x] **B6** Forms stack to 1 column below `sm`; tables scroll inside `Table.ScrollContainer` or stack as cards below `sm`.
- [x] **B7** ⛔ **Touch targets:** interactive controls on `< sm` are at least `44×44px` and do not overlap.

## C. Actions & Feedback

- [x] **C1** ⛔ At most one primary (`variant="filled"`) `Button` per view; peers use `default`, `light`, or `subtle`.
- [x] **C2** More than 3 secondary actions collapse into a `Menu`.
- [x] **C3** ⛔ Destructive actions confirm in place (button-over-button, e.g. `Delete channel` → `Confirm delete` + `Cancel`), never in a confirmation `Modal`. `color="red"` is used only on destructive/error states.
- [x] **C4** ⛔ Every async mutation runs through `useActionToast`: immediate pending toast in `role="status"`, settling to success (auto-dismiss) or error (`autoClose: false`, stays until dismissed) (`REQ-channel-015`).
- [x] **C5** While a detail-page write is pending, conflicting write buttons are disabled and form inputs are read-only (`REQ-channel-018`).

## D. States & Copy

- [x] **D1** ⛔ Empty state names what is missing and offers the single creation action; never a blank box.
- [x] **D2** Loading preserves layout shape (`Skeleton` or stable container) without layout shift.
- [x] **D3** ⛔ Error states (`Alert color="red"` and error toasts) state what failed and the server reason; no `"Something went wrong"`.
- [x] **D4** ⛔ No explainer sentences; labels name things (`RULE-no-explainer`).
- [x] **D5** Sentence case everywhere; buttons start with a verb; one noun per entity and one verb per action.
- [x] **D6** Typographic `…` / `–` / `—`, plural helper (no `"1 items"`), `tabular-nums` on counters/durations.

## E. Accessibility & Keyboard

- [x] **E1** ⛔ All controls reachable and operable by keyboard alone; `Escape` closes `Modal`/`Drawer`/`Popover`/`Menu` and returns focus to trigger.
- [x] **E2** ⛔ Stock Mantine `:focus-visible` ring is visible on every focused control.
- [x] **E3** ⛔ Every icon-only `ActionIcon`/`Button` has an `aria-label` naming the action; every input has a visible `label`.
- [x] **E4** ⛔ Colour is never the sole indicator: every status `Badge` carries text.
- [x] **E5** Native `<button>` / `<a href>` / Mantine interactive elements only (no `<div onClick>`).

## F. Consistency & Mantine Hygiene

- [x] **F1** ⛔ Stock Mantine components + theme tokens (`apps/web/src/shared/ui/theme.ts`) only; zero raw hex/rgb colours in components or CSS modules.
- [x] **F2** Icons from `@tabler/icons-react` only; no custom global CSS classes beyond Mantine styles.
- [x] **F3** ⛔ Both `light` and `dark` colour schemes render with readable contrast in every state: no light-on-light or dark-on-dark text, no white boxes on a dark surface.
- [x] **F4** Idle 10s: zero console errors, zero reload loops, zero layout flicker.
- [x] **F5** ⛔ The `Toggle colour scheme` control switches the page instantly and the choice survives a reload, with no flash of the wrong scheme on load.
- [x] **F6** ⛔ With no saved choice the OS preference is respected: an OS that prefers dark loads the page dark.

## Result

- **Failed:** none
- **Not verified:** none on `/channels/$channelId`
- **Verdict:** `Approve`

Verified on `/channels/$channelId` against the real API and worker on isolation slot D: light and dark
schemes at `320×640`, `375×667`, `768×1024` and `1440×900`, plus `200%` zoom at `320` and `375`, a
keyboard-only pass (`Tab` through every control, `Escape` out of both overlays, focus returned to the
trigger), a 10-second idle console check, and a 120-character unbroken channel name. `A6` was measured
after the fix: the `Outputs & Review Map` card is 767px tall at `1440×900` with all 14 finance outputs
shown.
