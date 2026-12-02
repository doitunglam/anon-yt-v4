# UI & UX Style Guide (`anon-yt-v4`)

Prescriptive design, layout, component, copy, accessibility, and testing standard for `apps/web` (`@aio/web`). Built on **Mantine UI** (`@mantine/core` 9.x, `@mantine/hooks`, `@mantine/notifications`, React 19) with mobile-first responsiveness and light/dark colour scheme support.

Every page and component change MUST satisfy the rules in [AGENTS.md](../AGENTS.md#ui-rules) and pass [docs/ui-checklist.md](ui-checklist.md) on the rendered page.

---

## 1. Principles

1. **One job per page, one primary action per view.** Every route answers a single owner question. At most one `Button` in a view uses `variant="filled"` (primary); peer actions use `variant="default"`, `variant="light"`, or `variant="subtle"`. More than three secondary actions collapse into a `Menu`.
2. **Order by importance.** What the owner scans first sits top and leading; entity identity leads a row, while status, counts, and actions trail. Visual order matches DOM order (never reorder with CSS `order` or `flex-row-reverse`).
3. **Group with space, not lines.** The gap between distinct groups MUST be at least 2× the gap within a group (for example `gap="xs"` inside a group and `gap="md"` or `gap="lg"` between groups). Use `Divider` only where space alone cannot separate sections. Never nest a `Card` inside another `Card`.
4. **Detail one layer down.** Main pages display scannable summary cards (each ≤ 1 viewport tall on desktop). Detailed editors, forms, and inspections open in a height-constrained `Modal` overlay or a `Tabs` / `Collapse` / `Popover` layer on that page.
5. **Every state says what's true and what's next.** Empty states name what is missing and offer the single action that fills it. Failures name what failed and how to recover. Pending writes disable conflicting controls (`REQ-channel-018`) and show live progress.
6. **No explainer paragraphs; every control says what happens** (`RULE-explain`, §12.5). Labels name things and no helper paragraph sits in the page flow. A control whose effect is not obvious from its label states its consequence through the §12.5 ladder: a label that names the effect, a sentence control, a consequence `Tooltip`, or an info `Popover` beside a section title. If a format needs explaining, use a structured control (for example `Select`, `SegmentedControl`, or add/remove rows) instead of free-text instructions. _(Amended 2026-12-02, owner review round 3: "what happens when I change order?")_
7. **One name per thing.** Use one noun per entity and one verb per action across navigation, page headings, buttons, badges, and toasts. If a button says `Approve`, its badge says `Approved` and its toast says `Approved`.
8. **Nothing hidden without a cue.** Collapsed content shows a trigger with a count; truncated text exposes its full value via `title`, `HoverCard`, or its detail overlay.

---

## 2. Theme & Tokens

All visual tokens live in **one** file: `apps/web/src/shared/ui/theme.ts`, exported as `theme = createTheme({ ... })` and passed to `<MantineProvider theme={theme} defaultColorScheme="auto">`.

- **Never** hard-code hex colours, `rgb()`, or pixel colour values in components, `style={{}}`, or CSS modules. Use Mantine colour props (`color="blue"`, `c="dimmed"`) or Mantine CSS variables (`var(--mantine-color-*)`, `var(--mantine-spacing-*)`, `var(--mantine-radius-*)`).
- **Light and dark schemes:** Mantine handles both schemes automatically via `data-mantine-color-scheme` when components use theme tokens and `var(--mantine-color-*)`. Never write separate manual `.dark` overrides.

### Colour Scheme (light & dark)

Light and dark are both first-class (`RULE-color-scheme`). The scheme belongs to Mantine alone; no stylesheet may declare its own:

1. **Provider:** `<MantineProvider theme={theme} defaultColorScheme="auto">` in `apps/web/src/main.tsx` (and `.storybook/preview.tsx`). `auto` follows the OS through `data-mantine-color-scheme` on `<html>`; the choice is persisted by Mantine's stock localStorage manager under `mantine-color-scheme-value`.
2. **Pre-paint:** `apps/web/index.html` carries the inline equivalent of `<ColorSchemeScript defaultColorScheme="auto" />` in `<head>`, before the module script: it reads `mantine-color-scheme-value` (or the OS preference) and sets `data-mantine-color-scheme` on `<html>`. Keep that script's key and logic in step with Mantine's `ColorSchemeScript`; remove it and the first paint flashes the wrong scheme.
3. **Toggle:** the `AppShell` header holds one `ActionIcon` (`variant="default"`, 44×44 below `sm`) on the right. It reads `useComputedColorScheme('light')` for the current _computed_ scheme and calls `setColorScheme(...)` from `useMantineColorScheme()`; `auto` can mean light or dark, so never branch on `colorScheme` alone. The icon is Tabler `IconSun`/`IconMoon`; the accessible name is the fixed `Toggle colour scheme` (`UI.colorSchemeToggle`), so state is shown by the icon only, never by renaming the control.

**Allowed values in `apps/web/src/**/*.css`, `style={{}}`, `c=`, `bg=` and `color=`:**

| Use                         | Value                                                                                                   |
| --------------------------- | ------------------------------------------------------------------------------------------------------- |
| Page / card surfaces        | `var(--mantine-color-body)`, `var(--mantine-color-default-hover)`                                       |
| Text                        | `var(--mantine-color-text)`, `var(--mantine-color-dimmed)`                                              |
| Borders                     | `var(--mantine-color-default-border)`                                                                   |
| Status tints                | `var(--mantine-color-blue-light)` / `-light-hover`, `teal`, `yellow`, `red`, `gray` (palette roles, §2) |
| Filled controls             | `var(--mantine-color-<c>-8)` / `-9` (hover), with `var(--mantine-color-white)` as the foreground        |
| Mixed scheme (icon/opacity) | `light-dark(<light>, <dark>)`, both sides a Mantine variable                                            |
| Mantine props (preferred)   | `c="dimmed"`, `bg="var(--mantine-color-body)"`, `variant="light"` / `"default"`                         |

- **Never** `c="black"` / `c="white"` / `bg="white"`, and never a hex, `rgb()`, `hsl()` or named colour: `scripts/css-colors-check.mjs` (in `pnpm verify`) and the ESLint colour-literal rule both refuse them.
- **Never** set `color-scheme` in app CSS: `@mantine/core/styles.css` already derives it from `--mantine-color-scheme`, so a second declaration pins the page to one scheme while Mantine paints the other (light text on light surfaces).
- **`light-dark()` needs a `data-mantine-color-scheme` ancestor:** `postcss-preset-mantine` compiles it to an attribute selector, so declare it on `body` (or any descendant), never on `:root` — at `:root` it compiles to `[data-mantine-color-scheme='dark'] :root`, which can never match and silently keeps the light value.
- Status colours come from palette roles only (`blue` primary, `teal` success, `yellow` warning, `red` danger, `gray` neutral), so a status tint and its text flip together with the scheme.
- **Contrast in both schemes:** every text/tint pair holds at least 4.5:1 in light **and** dark. A tinted surface carries `var(--mantine-color-text)` — never the palette's `-light-color`, which is only AA against its own light tint — and a filled control carries `var(--mantine-color-white)` on a palette step of at least `-8` (`-filled` is `-6` in light, which puts a white label at ~3.5:1).

### Palette Roles

| Role        | Mantine Colour                  | Usage                                                                                      |
| ----------- | ------------------------------- | ------------------------------------------------------------------------------------------ |
| **Primary** | `blue` (`primaryColor: 'blue'`) | Primary `filled` action button, active nav links, focus ring                               |
| **Success** | `teal`                          | Ready / valid / completed status `Badge`, success toast                                    |
| **Warning** | `yellow`                        | Queued / awaiting approval / dirty-conflict notice                                         |
| **Danger**  | `red`                           | Destructive confirm button, failed / invalid status `Badge`, error `Alert` and error toast |
| **Neutral** | `gray`                          | Idle / cancelled / muted metadata (`c="dimmed"`), borders, subtle surfaces                 |

### Typography Scale

Set `fontFamily` and `fontFamilyMonospace` in `theme.ts` (system sans stack and system monospace stack). Use Mantine `Title` and `Text` exclusively:

| Element                | Mantine Component & Props     | Role                                                                                                                                      |
| ---------------------- | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Page title             | `<Title order={1} size="h2">` | One `<h1>` per page, naming the entity or view                                                                                            |
| Section / card heading | `<Title order={2} size="h4">` | Card and section headers                                                                                                                  |
| Sub-section heading    | `<Title order={3} size="h5">` | Modal or tab sub-sections                                                                                                                 |
| Body copy              | `<Text size="sm">`            | Primary content, descriptions, form labels                                                                                                |
| Metadata & timestamps  | `<Text size="xs" c="dimmed">` | Counts, secondary facts; add `ff="monospace"` (or a `*.module.css` class with `font-variant-numeric: tabular-nums`) for numbers/durations |

### Spacing, Radius, Shadows & Default Props

- **Spacing:** use Mantine scale tokens (`xs` = 10px, `sm` = 12px, `md` = 16px, `lg` = 20px, `xl` = 32px) via `gap`, `p`, `m`, `px`, `py`, `mt`, `mb`.
- **Radius & Shadows:** set `defaultRadius: 'md'` in `createTheme`; use `shadow="xs"` on `Card` or `withBorder` without heavy drop shadows.
- **Component defaults in `theme.ts`:**
  - `Button`: `defaultProps: { size: 'sm' }` (override to `size="md"` or `mih={44}` on mobile touch actions where needed)
  - `Card`: `defaultProps: { withBorder: true, padding: 'md', radius: 'md' }`
  - `TextInput`, `Textarea`, `Select`: `defaultProps: { size: 'sm' }`
  - `Badge`: `defaultProps: { variant: 'light', radius: 'sm' }`

---

## 3. Layout & Responsive Design

Design **mobile-first** (base styles target `320px–575px`; scale up with Mantine breakpoint objects `{ base, sm, md, lg }`).

### Breakpoints (Mantine Defaults)

| Token  | Min Width (`em`) | Approx. px  | Layout Behaviour                                                                       |
| ------ | ---------------- | ----------- | -------------------------------------------------------------------------------------- |
| `base` | `0`              | `< 576px`   | Single column, `Burger` nav, full-screen `Modal`, stacked forms & cards                |
| `xs`   | `36em`           | `>= 576px`  | Wide phone / small landscape; 2-up compact meta rows                                   |
| `sm`   | `48em`           | `>= 768px`  | Tablet; `AppShell.Navbar` expands, multi-column forms (`SimpleGrid`), centered `Modal` |
| `md`   | `62em`           | `>= 992px`  | Desktop; 2-column card grids/masonry                                                   |
| `lg`   | `75em`           | `>= 1200px` | Wide desktop; 2–3 column masonry, capped prose width                                   |
| `xl`   | `88em`           | `>= 1408px` | Max container width (`Container size="xl"` = 1320px)                                   |

### Application Shell (`AppShell`)

`apps/web/src/routes/__root.tsx` renders Mantine `AppShell`:

- `header={{ height: 56 }}` containing `<Burger opened={opened} onClick={toggle} hiddenFrom="sm" size="sm" aria-label="Toggle navigation" />` and the app title link (`All-in-One Studio`).
- `navbar={{ width: 240, breakpoint: 'sm', collapsed: { mobile: !opened } }}` containing `NavLink` items (`Channels`, `Jobs`) that close the mobile drawer on click.
- `AppShell.Main` wraps `<Container size="lg" px={{ base: 'sm', sm: 'md' }} py={{ base: 'sm', sm: 'md' }}>`.

### Main & Detail Pages = Summary Cards, Detail & Edit in an Overlay

Ported from v3 `RULE-one-view` and `RULE-edit-in-modal`:

- **Main / overview and entity detail pages** present **read-only summary cards** in a responsive `SimpleGrid cols={{ base: 1, md: 2 }}` (or CSS multi-column masonry via a `*.module.css` class with `columns: 1` at `base` and `columns: 2` at `$mantine-breakpoint-md`, `break-inside: avoid` on each card so uneven cards leave no blank holes).
- Each summary card shows only its title, status `Badge`, key counts, and at most 3 short identifying lines, plus the trigger that opens its detail. Entity properties are read-only on the page; no inline edit zones.
- **Overlays:** Detailed editors, entity property edits (`Edit <entity>`), and forms open in a Mantine `Modal`:
  - Desktop (`>= sm`): `size="lg"` or `size="xl"`, centered, body scrolls inside `Modal` (`mah="75dvh"`), page behind never scrolls.
  - Mobile (`< sm`): `const isMobile = useMediaQuery('(max-width: 47.99em)');` → `fullScreen={isMobile}`.
  - Multi-aspect groups inside an overlay use `Tabs` at the top of the modal body.

### Responsive Rules (Mandatory)

1. **Zero horizontal scroll at 320px:** `document.documentElement.scrollWidth <= window.innerWidth` at `320px` and `200%` zoom. Set `miw={0}` (`min-width: 0`) on `Flex` / `Group` children that hold long titles or URLs so text wraps or truncates cleanly.
2. **Forms stack to 1 column below `sm`:** Wrap multi-field form rows in `<SimpleGrid cols={{ base: 1, sm: 2, md: 3 }}>` — never fixed horizontal grids.
3. **Tables below `sm`:** Wrap data tables in `<Table.ScrollContainer minWidth={500}>` or switch to stacked summary `Card` items below `sm` using `hiddenFrom="sm"` / `visibleFrom="sm"`.
4. **Touch targets ≥ 44×44px on mobile:** Interactive buttons, `NavLink`, `ActionIcon`, and `Burger` on `< sm` MUST have at least `44px` hit height/width (`mih={44}` or `size="lg"` on mobile `ActionIcon`) and adequate spacing (`gap="xs"`) so targets never overlap.

---

## 4. Component Map

Use stock Mantine components for every UI job. Never build custom CSS primitives for buttons, badges, tabs, modals, or toasts.

| Job                           | Mantine Component                                                            | Rules & Variants                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Entity page header**        | `EntityHeader` (`Group` + `Title order={1}` + `EntityStatusBadge` + actions) | Name, type `Badge`, one derived `EntityStatusBadge`, `Edit <entity>` (`Modal`), `Delete <entity>` (in-place confirm), overflow `Menu` (`> 3` actions)                                                                                                                                                                                                                                                                               |
| **Summary card**              | `Card withBorder padding="md"`                                               | Header with `Title order={2}` + status `Badge` + action trigger                                                                                                                                                                                                                                                                                                                                                                     |
| **Status badge**              | `EntityStatusBadge` (`Badge variant="light"`)                                | Always carries text label (never colour alone); colour mapped by shared status→colour map                                                                                                                                                                                                                                                                                                                                           |
| **Ordered pipeline**          | `Timeline` + `Timeline.Item` + `@hello-pangea/dnd`                           | Vertical `Timeline` with Tabler `bullet` icon; step controls in `title`; DnD handle (`IconGripVertical`) + keyboard + `Move up`/`Move down` in row `Menu`                                                                                                                                                                                                                                                                           |
| **Aspect switcher**           | `Tabs` (`Tabs.List`, `Tabs.Tab`, `Tabs.Panel`)                               | One tab per entity level or aspect (e.g. `Channel`, `Series`, `Episode`)                                                                                                                                                                                                                                                                                                                                                            |
| **Detail / editor overlay**   | `Modal` (`fullScreen={isMobile}`)                                            | One shared `EditorModal` frame (labelled header, named close control, reserved toast band, body); long forms and entity edits stay one `<form>` inside `Modal`; dirty close confirms in place (`Discard changes` / `Keep editing`); never use `Modal` for delete confirmation                                                                                                                                                       |
| **Side inspector**            | `Drawer`                                                                     | Only for non-modal supplementary lists/logs if `Modal` is unsuitable                                                                                                                                                                                                                                                                                                                                                                |
| **Inline detail / checklist** | `Popover` / `HoverCard`                                                      | `Popover` for interactive criteria/actions; `HoverCard` for read-only truncation/preview                                                                                                                                                                                                                                                                                                                                            |
| **Expandable list**           | `Collapse` + `Button variant="subtle"`                                       | Trigger shows item count (`Show 4 more`)                                                                                                                                                                                                                                                                                                                                                                                            |
| **Overflow actions**          | `Menu` (`Menu.Target`, `Menu.Dropdown`, `Menu.Item`)                         | Required when secondary actions > 3                                                                                                                                                                                                                                                                                                                                                                                                 |
| **Form inputs**               | `TextInput`, `Textarea`, `Select`, `SegmentedControl`, `Switch`              | Always provide visible `label` prop; `placeholder` is never a substitute for `label`                                                                                                                                                                                                                                                                                                                                                |
| **Buttons**                   | `Button` / `ActionIcon`                                                      | Primary: `variant="filled"`; Secondary: `variant="default"` or `variant="light"`; Subtle: `variant="subtle"`; Destructive confirm: `color="red" variant="filled"`                                                                                                                                                                                                                                                                   |
| **Confirm in place**          | Two-step `Button` swap (`Delete channel` → `Confirm delete` + `Cancel`)      | Button-over-button in place, never a confirmation `Modal`. Keep `Confirm delete` immediately clickable (no artificial timer lock) so fast keyboard/automated flows work                                                                                                                                                                                                                                                             |
| **Empty state**               | `Paper withBorder p="lg"` + `Stack align="center" gap="xs"`                  | Title naming the empty state + single action `Button`; no explainer paragraph                                                                                                                                                                                                                                                                                                                                                       |
| **Loading state**             | `Skeleton` (for layout shape) or `Loader size="sm"` (inline)                 | Preserve card/row dimensions so arriving data causes no layout shift                                                                                                                                                                                                                                                                                                                                                                |
| **Error state**               | `Alert color="red" variant="light"`                                          | Names what failed and offers recovery (`Retry` button when applicable)                                                                                                                                                                                                                                                                                                                                                              |
| **Toasts**                    | `@mantine/notifications` (`Notifications` + `notifications.show`/`update`)   | Wrapped behind `apps/web/src/shared/ui/useActionToast.ts`; a page-level toast renders top-right, and a toast raised from inside an editor `Modal` renders in that dialog's reserved status band directly under its header (`ToastSlot` inside `EditorModal`, so it takes layout space and never covers a control); pending toast updates in place to success (auto-dismiss 5s) or error (`autoClose: false`, stays until dismissed) |

Every clickable element answers the pointer and keyboard via `ClickableCard`, `BadgeButton`, `IconAction`, or stock Mantine interactive components (`Button`, `NavLink`, `Tabs.Tab`) — see [§8 Interaction States](#8-interaction-states-hover-focus-pressed-disabled) and [§9 Layers](#9-layers-progressive-disclosure). Do not invent custom hover animations or per-page hover CSS.

---

## 5. Styling Rules

1. **Mantine components + style props first.** Use `Stack`, `Group`, `SimpleGrid`, `Flex`, `Box`, and Mantine spacing/layout props (`gap`, `p`, `m`, `w`, `maw`, `miw`) for 95% of layout.
2. **CSS Modules (`*.module.css`) only when props cannot express the layout** (for example, CSS multi-column masonry `columns: 2` or sticky headers). Use `postcss-preset-mantine` and `postcss-simple-vars` (`$mantine-breakpoint-sm`, `$mantine-breakpoint-md`) inside `*.module.css`.
3. **No global CSS.** `apps/web/src/main.tsx` and `apps/web/.storybook/preview.tsx` import `@mantine/core/styles.css` first, then `@mantine/notifications/styles.css`, and nothing else except a minimal box-sizing/body reset if needed. Remove `apps/web/src/shared/styles/global.css`.
4. **No inline `style={{}}` objects.** Use Mantine style props (`p`, `m`, `w`, `maw`, `miw`, `c`, `bg`, `fz`, `fw`, `ta`), Styles API (`classNames`/`styles`), or `*.module.css` (`font-variant-numeric: tabular-nums`).
5. **Icons:** Import exclusively from `@tabler/icons-react` at standard sizes (`size={16}` inside buttons/badges, `size={18}` in `NavLink`, `size={20}` in standalone `ActionIcon`). Any icon-only `ActionIcon` or `Button` MUST have an explicit `aria-label` naming the action (e.g. `aria-label="Remove Script output"`).

---

## 6. Voice, Copy, Accessibility & States

### Voice & Copy

- **Sentence case** everywhere: headings, tabs, buttons, badges, and toasts (`New channel`, `Save description`, `Step Script set to Auto`).
- **Verb-first buttons:** Start action buttons with a verb and name the object when ambiguous (`Create channel`, `Save fields`, `Delete channel`, never `OK` or `Submit`).
- **Parallel status copy:** Pending uses `…` (`Saving…`, `Creating channel…`, `Deleting channel…`); settled states drop it (`Saved`, `Channel created`, `Channel deleted`). Never use `"successfully"`, `"Please"`, `"Oops"`, or `"!"`.
- **Errors are specific:** Show `<prefix>: <server reason>` in the toast or `Alert`. Never `"Something went wrong"`.
- **Typographic accuracy:** Use `…` (U+2026) for ellipsis, `–` for ranges, `—` for em-dash. Use `Intl.DateTimeFormat` / `Intl.NumberFormat` and a plural helper (never `"1 items"`).
- **No raw markup:** Render stored Markdown as formatted text, or strip markup in plain-text summaries.

### Accessibility

- **Visible labels:** Every form input (`TextInput`, `Textarea`, `Select`) uses its `label` prop.
- **Keyboard & focus:** Every control is a native `<button>`, `<a href>` / `<Link>`, or Mantine interactive component. Never use `<div onClick>`. Keep Mantine's stock `:focus-visible` ring; never set `outline: none`. `Escape` closes `Modal`, `Drawer`, `Popover`, and `Menu` and returns focus to the trigger.
- **Colour never alone:** Every `Badge` includes a word (`Ready`, `Idle`, `Owner`, `Auto`, `Failed`); every status icon pairs with text or `aria-label`.
- **Heading hierarchy:** Exactly one `<h1>` (`Title order={1}`) per page; `<h2>` and `<h3>` descend without skipping levels.

### Required States

Every page and async workflow MUST handle:

- **Loading:** `Skeleton` matching the content shape.
- **Empty:** Named empty state + primary creation action.
- **Error:** `Alert color="red"` with server reason and recovery action.
- **Pending write (`REQ-channel-018`):** Conflicting write triggers disabled and form inputs read-only while a mutation is in flight.
- **Action toast (`REQ-channel-015`):** Every mutation runs through `useActionToast().runWithToast(...)`, showing a live pending toast in the `role="status"` region and settling to success or persistent error.

---

## 7. Testing the UI

- **Predefined element identities only (`ui-ids.md` → `test-ids.ts`):** Every element a test locates has a predefined identity in [`specs/changes/channel/ui-ids.md`](../specs/changes/channel/ui-ids.md) and is mirrored in `apps/web/src/shared/ui/test-ids.ts` (`UI` for `role + name`, `TID` for `data-testid`). Prefer `role + accessible name` (`getByRole`, `getByLabel`, `getByText`); use `data-testid` only when no unique accessible name exists (cards, repeated rows, step rows, toast items). **Never** locate by CSS class names (`.card`, `.btn--primary`, `.toast--error`), `#id`, `:nth-child`, or tag structure (`.locator('h2')`), and never invent an identity in code or tests that is not in the registry. `scripts/spec-coverage.mjs` enforces this in `pnpm verify`.
- **Vitest + jsdom setup:** `apps/web/src/test/setup.ts` mocks `window.matchMedia` and `ResizeObserver` (required by Mantine), and test renders wrap components in `<MantineProvider theme={theme} env="test">` so portals and transitions are deterministic.
- **Storybook (`<Component>.stories.tsx`):** One story per reachable state (empty, loading, populated, error, pending write, modal open, confirm delete), each with a `play` function verifying interaction. Preview wraps stories in `MantineProvider` + `Notifications`.
- **Colour scheme in the UI layer:** `.storybook/preview.tsx` declares a `colorScheme` toolbar global (`light` default, `dark`) and passes it as `forceColorScheme` to the preview's `MantineProvider`, so every story is one click from both schemes and its `play` assertions run against a forced scheme instead of the machine's OS.
- **BackstopJS (`apps/web/visual/`):** Captures every story (excluding `no-visual`):
  - **light:** `phone` `375×667`, `tablet` `768×1024`, `desktop` `1440×900`;
  - **dark:** `phone` `375×667` and `desktop` `1440×900`, through the story global (`&globals=colorScheme:dark`).

- **Checklist verification:** Any PR touching `apps/web` routes, features, or shared UI MUST verify the rendered page in light and dark schemes across `320px`/`375px`, `768px`, and `1440px` against [docs/ui-checklist.md](ui-checklist.md).

---

## 8. Interaction states (hover, focus, pressed, disabled)

Every interactive control must communicate affordance and state through consistent, token-backed visual feedback (`[RULE-hover-feedback]`).

- **Why:** Clear signifiers and state layers reduce guesswork and error rates (NN/g _Affordance & Signifiers_; Material 3 _State layers_; Apple HIG _Feedback_); visible focus and adequate targets satisfy WCAG 2.2 SC 2.4.7 (_Focus Visible_), 2.4.11 (_Focus Not Obscured_), and 2.5.8 (_Target Size Minimum_ ≥ 24×24px, with ≥ 44×44px on `< sm`).

### State requirements

| State        | Requirement                                                                                                                | Tokens / Mechanism                                                                                                  |
| ------------ | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| **Hover**    | `cursor: pointer` + visible surface/border/elevation change on `@media (hover: hover)` only (never sticky on touchscreens) | PostCSS `@mixin hover` (`postcss-preset-mantine`); `var(--mantine-color-default-hover)`, `var(--mantine-shadow-xs)` |
| **Focus**    | High-contrast `:focus-visible` ring on keyboard navigation; never obscured by sticky headers (WCAG 2.4.11)                 | Mantine stock `:focus-visible` (`outline: 2px solid var(--mantine-color-blue-filled)`); never `outline: none`       |
| **Pressed**  | Immediate tactile feedback on `:active` (and on `@media (hover: none)` via `@mixin hover`)                                 | Subtle surface shift or `transform: translateY(1px)` (disabled under `prefers-reduced-motion: reduce`)              |
| **Disabled** | `cursor: not-allowed` / `default`, reduced opacity, no hover or pressed response (`disabled` attribute)                    | Mantine `disabled` prop and `&:disabled` / `&[data-disabled]` tokens                                                |

### Motion & reduced motion

- Mantine's `respectReducedMotion: true` (default in `MantineProvider`) disables component transitions when `prefers-reduced-motion: reduce` is active.
- CSS modules MAY transition only `background-color`, `border-color`, and `box-shadow` (duration `120ms ease`), **never** `transition: all`, and MUST wrap any transform/transition in `@media (prefers-reduced-motion: reduce) { transition: none; transform: none; }`.

### Shared clickable components (`apps/web/src/shared/ui/`)

Pages never write per-page hover CSS. Use these shared wrappers alongside stock `Button`, `NavLink`, and `Tabs.Tab`:

1. **`ClickableCard`** (`apps/web/src/shared/ui/ClickableCard.tsx` + `ClickableCard.module.css`):
   - Renders a Mantine `Card` whose entire surface answers the pointer (`cursor: pointer`) when hovered (`@mixin hover`: `background-color: var(--mantine-color-default-hover)`, `border-color: light-dark(var(--mantine-color-gray-5), var(--mantine-color-dark-3))`, `box-shadow: var(--mantine-shadow-xs)`), presses on `:active`, and shows a `:focus-visible` ring (`:has(:focus-visible)` or polymorphic trigger).
   - Holds the card's primary trigger (`UnstyledButton` or `<Link>`) so keyboard users navigate with `Enter`/`Space` and screen readers see one clear interactive element.
2. **`BadgeButton`** (`apps/web/src/shared/ui/BadgeButton.tsx` + `BadgeButton.module.css`):
   - Renders a Mantine `Badge` as a native `<button type="button">` with `cursor: pointer`, `@mixin hover` background (`var(--mantine-color-<role>-light-hover)` or `var(--mantine-color-default-hover)`), `:active` pressed state, `:focus-visible` ring, and ≥ 24×24px hit area (`44px` min-height on `< sm` via `TOUCH`).
   - Use whenever a status or count badge opens a `Popover`, toggles a mode, or triggers an action. Read-only badges stay plain `<Badge>`.
3. **`IconAction`** (`apps/web/src/shared/ui/IconAction.tsx`):
   - Composes Mantine `Tooltip` around `ActionIcon` with `events={{ hover: true, focus: true, touch: false }}`, `withArrow`, `openDelay={300}`, and a required `label` prop forwarded to both `Tooltip` and `ActionIcon`'s `aria-label`.
   - Ensures every icon-only button reveals its action name on both pointer hover and keyboard focus (WCAG 1.4.13) and keeps `44×44px` on `< sm`.

---

## 9. Layers (progressive disclosure)

Keep overview and detail cards scannable by moving secondary, overflow, and long-list content into Mantine's progressive-disclosure layers (`[RULE-layers]`).

- **Why:** Deferring secondary detail reduces cognitive load and error rates (NN/g _Progressive Disclosure_). Every hover/focus layer must be **dismissible** (`Escape`), **hoverable** (pointer can move onto the dropdown), and **persistent** until dismissed (WCAG 2.2 SC 1.4.13), and **must have a focus or tap equivalent** because touch devices have no hover.

### Layer map

| Content kind                                         | Mantine Layer                | Rules & Keyboard / Touch Equivalent                                                                                                  |
| ---------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| **Icon-only button label**                           | `Tooltip` (via `IconAction`) | `events={{ hover: true, focus: true, touch: false }}`, `openDelay={300}`; `aria-label` always set on `ActionIcon`                    |
| **Read-only preview / full value of truncated text** | `HoverCard`                  | `events={{ hover: true, focus: true, touch: false }}`, `closeOnEscape`, hoverable dropdown; touch opens full detail route/modal      |
| **Interactive or structured detail on demand**       | `Popover`                    | Triggered by click/tap (`BadgeButton` or `Button`), `withArrow`, `closeOnEscape`, `returnFocus`, `trapFocus` if interactive          |
| **Long lists (> 3 items) or optional inline groups** | `Collapse` + `useDisclosure` | Trigger `Button variant="subtle"` shows exact count (`Show N more` / `Show less`)                                                    |
| **Overflow actions (> 3 secondary actions)**         | `Menu`                       | `Menu.Target` + `Menu.Dropdown`; arrow-key navigation, `Escape` closes and returns focus                                             |
| **Alternative views within one card or overlay**     | `Tabs`                       | `Tabs.List`, `Tabs.Tab`, `Tabs.Panel`; arrow-key tab switching                                                                       |
| **Ordered pipeline**                                 | `Timeline`                   | Vertical `Timeline` with Tabler `bullet` icon, step controls in `title`; never numbered `1. 2. 3.` lists                             |
| **Detailed editor, entity edit, or form**            | `Modal`                      | `fullScreen={isMobile}` below `sm`, `mah="75dvh"` scrollable body; **one `Modal` at a time** unless `Modal.Stack` (`useModalsStack`) |
| **Non-modal supplementary logs or side inspector**   | `Drawer`                     | Only when `Modal` is unsuitable (never for forms or delete confirmation)                                                             |
| **Destructive confirmation**                         | In-place `Button` swap       | Button-over-button (`Delete …` → `Confirm delete` + `Cancel`); **never** a `Modal`                                                   |

### Depth & stacking limits

- **Max depth = 2:** Page → one layer (`Modal`, `Popover`, `HoverCard`, `Menu`, or `Collapse`). Never nest a `Modal` inside another `Modal` without `Modal.Stack` + `useModalsStack`, and never open a `Popover` from inside a `HoverCard`.
- **Hover layers on touch:** Because touchscreens have no hover, never put essential actions or irreplaceable text solely inside `HoverCard` or `Tooltip`. Either provide a click/tap `Popover`, a `Collapse` trigger, or navigation to the detail view/modal.

---

## 10. Use the whole library

Use the full Mantine toolkit before hand-rolling any form, hook, markup, style, or shared component (`[RULE-mantine-full]`). Keep every registered element identity (`role + accessible name` / `data-testid` in `specs/changes/channel/ui-ids.md` and `apps/web/src/shared/ui/test-ids.ts`) unchanged.

### Job → Mantine API

| Job                    | Mantine API                                                                                                              | Notes                                                                                           |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| **Forms**              | `@mantine/form`: `useForm`, `createFormContext`, `form.onSubmit`, `form.getInputProps`, `form.key`, `form.setFieldError` | Uncontrolled mode with `validate` rules; `<form onSubmit={form.onSubmit(...)}>` stays allowed   |
| **Disclosure state**   | `@mantine/hooks`: `useDisclosure`                                                                                        | Replaces manual `useState(false)` + `open`/`close`/`toggle` for modals, drawers, and `Collapse` |
| **Media queries**      | `@mantine/hooks`: `useMediaQuery`                                                                                        | Responsive checks such as `fullScreen={isMobile}` on `Modal`                                    |
| **Debounce**           | `@mantine/hooks`: `useDebouncedValue`, `useDebouncedCallback`                                                            | Search, filter, and resize/input throttling instead of manual `setTimeout`                      |
| **Lists**              | `@mantine/hooks`: `useListState`; `@mantine/core`: `List`, `Table`, `Collapse`                                           | Use `useListState` for dynamic item arrays; `List` / `Table` / `Collapse` for display           |
| **Async / loading**    | `@mantine/core`: `Skeleton`, `Loader`, `LoadingOverlay`, `Button` (`loading`)                                            | Preserve layout shape while loading; disable conflicting actions during mutations               |
| **Text truncation**    | `@mantine/core`: `Text` (`truncate`, `lineClamp`), `Spoiler`, `HoverCard`                                                | Pair truncated text with `HoverCard` (or `title`/detail view) so full text stays reachable      |
| **Timeline / history** | `@mantine/core`: `Timeline`, `ThemeIcon`                                                                                 | Chronological runs, steps, and audit events                                                     |
| **Keyboard hints**     | `@mantine/core`: `Kbd`, `Code`, `Highlight`                                                                              | Shortcuts, inline code/IDs, and search match highlighting                                       |
| **Overlays**           | `@mantine/core`: `Modal`, `Modal.Stack` (`useModalsStack`), `Drawer`, `Popover`, `HoverCard`, `Tooltip`, `Menu`          | Assign by the layer map in §9; max 2 layers deep                                                |
| **Notifications**      | `@mantine/notifications`: `Notifications`, `notifications.show`, `notifications.update`                                  | Wrapped behind `apps/web/src/shared/ui/useActionToast.ts`                                       |
| **Theming / defaults** | `@mantine/core`: `createTheme`, `Component.extend({ defaultProps, classNames, styles, vars })`                           | Configured once in `apps/web/src/shared/ui/theme.ts`                                            |
| **Custom components**  | `@mantine/core`: `factory`, `polymorphicFactory`, `useProps`, `useStyles`, `createVarsResolver`                          | Follow `mantine-custom-components` with `BoxProps`, `StylesApiProps`, and `ElementProps`        |

### What is forbidden

Enforced by `eslint.config.mjs` on `apps/web/src/**/*.tsx` (excluding `*.stories.tsx` and `*.test.tsx`):

- **Raw HTML elements in UI code:** `div`, `span`, `p`, `button`, `input`, `textarea`, `select`, `ul`, `ol`, `li`, `table`, `h1`–`h6`, `a`. Use Mantine equivalents (`Box`, `Stack`, `Group`, `Flex`, `SimpleGrid`, `Text`, `Title`, `Anchor`, `UnstyledButton`, `Button`, `ActionIcon`, `List`, `Table`, `TextInput`, `Textarea`, `Select`). `<form>` stays allowed for `<form onSubmit={form.onSubmit(...)}>`.
- **Inline `style={{}}` objects:** Forbidden on both DOM elements and Mantine components. Use Mantine style props (`p`, `m`, `w`, `maw`, `miw`, `c`, `bg`, `fz`, `fw`, `ta`, `lineClamp`, `truncate`, `visibleFrom`/`hiddenFrom`, responsive objects), Styles API (`classNames`/`styles` with theme tokens), or `*.module.css` with `@mixin hover`.
- **Hand-rolled hooks that Mantine has:** Never re-implement `useDisclosure`, `useMediaQuery`, `useDebouncedValue`, `useClickOutside`, `useHover`, `useFocusTrap`, `useIntersection`, `useListState`, or manual form state/validation (`useForm`).

### How agents look it up

1. **Mantine MCP server first:** Query `mantine` MCP tools (`search_docs`, `get_item_doc`, `get_item_props`, `list_items`, `get_api`) before writing any UI code.
2. **Official Mantine skills:** Load `mantine-form` for forms, `mantine-custom-components` for shared/custom components, and `mantine-combobox` for custom selects/autocomplete.
3. **Fallback:** Consult `https://mantine.dev/llms.txt` if the MCP server is unavailable or for cross-referencing.

### Mantine packages worth adopting later

Do **not** install these until a feature needs them:

- `@mantine/dates` — when scheduling, date/time range filters, or calendar pickers are needed.
- `@mantine/charts` — when analytics, metrics dashboards, or time-series/bar/donut visualisations are needed.
- `@mantine/modals` — when imperative modal managers or multi-step modal flows outgrow local `useDisclosure` / `Modal.Stack`.
- `@mantine/spotlight` — when global command-palette (`⌘K` / `Ctrl+K`) navigation or quick-jump search across channels and jobs is needed.

---

## 11. Entity Pages, Status, Pipelines & Presets

### Entity page template (`RULE-entity-header`, `RULE-activity-zone`, `RULE-edit-in-modal`)

Every entity detail page (`/channels/$id`, `/series/$id`, `/episodes/$id`) renders three bands in DOM order:

1. **Header (`EntityHeader`):** `<Title order={1}>`, type `Badge`, one derived `EntityStatusBadge`, metadata line, and actions (`Edit <entity>` → `Modal`, `Delete <entity>` → in-place confirm, overflow `Menu` if `> 3` actions).
2. **Activity zone:** directly under the header; shows live running, queued, waiting-for-you, or failed work with task name, step, and recovery action. **Omitted completely when idle** (never render a `"Nothing in production"` placeholder).
3. **Read-only summary cards:** responsive `SimpleGrid cols={{ base: 1, md: 2 }}` / masonry; all edits open in a `Modal` (`fullScreen` below `sm`). Closing an edit `Modal` with a dirty draft confirms in place (`Discard changes` / `Keep editing`).

```text
375px (mobile)                          1440px (desktop)
+----------------------------------+    +---------------------------------------------------------------+
| Name   [Type] [Status]           |    | Name  [Type] [Status]         [Edit <entity>] [Delete] [...]  |
| meta · meta                      |    | meta · meta                                                   |
| [Edit <entity>] [Delete]         |    +---------------------------------------------------------------+
+----------------------------------+    | Activity zone (only when running / waiting / failed)          |
| Activity zone (omitted if idle)  |    +---------------------------------------------------------------+
+----------------------------------+    | Summary Card A                | Summary Card B                |
| Summary Card A                   |    | (Timeline / read-only)        | (Counts / read-only values)   |
| Summary Card B                   |    +-------------------------------+-------------------------------+
+----------------------------------+
```

### Status vocabulary (`RULE-entity-header`)

Each entity spec defines its derived status vocabulary (no new storage). One shared `EntityStatusBadge` and one status→colour map in `apps/web/src/shared/ui/EntityStatusBadge.tsx` serve both detail headers and list cards (`EntityStatusBadge` uses `BadgeButton` + `HoverCard`/`Popover` with focus/tap equivalent when details such as a plan refusal must stay reachable):

| Semantic state    | Colour   | Channel label | Usage                                                         |
| ----------------- | -------- | ------------- | ------------------------------------------------------------- |
| Waiting for owner | `yellow` | `Needs you`   | `waitingCount > 0` (wins over all other states)               |
| Active work       | `blue`   | `Producing`   | `activity.producing` is `true`                                |
| Valid & idle      | `teal`   | `Ready`       | `planValid === true` and idle                                 |
| Incomplete setup  | `red`    | `Setup`       | `planValid === false` (refusal text in `HoverCard`/`Popover`) |

### Pipelines and reordering (`RULE-pipeline-steps`)

- Render ordered pipelines as a vertical Mantine `Timeline` (`bullet` = Tabler icon per step, `title` = step name + step controls such as the Review Map `Owner`/`Auto` toggle; never a numbered `1. 2. 3.` list).
- Reorder items inside a step (or cross-step for `'any'`-step kinds such as `document`) with `@hello-pangea/dnd`:
  - Each item has an `IconAction` drag handle (`IconGripVertical`, `aria-label="Reorder <name>"`), keyboard DnD (`Space` + arrows), **and** a non-drag alternative (`Move up` / `Move down` in the row's `Menu`, WCAG 2.5.7).
  - Fixed-step kinds drop only within their own step; `'any'`-step kinds may move between steps.
  - Every reorder saves through the CAS write (`basePlan`), shows the pending toast, and rolls back to server order on error or `CONFLICT`.

### Presets per type (`RULE-type-presets`)

- Every typed entity (`channel` niche, later `series`/`episode` types) seeds its initial configuration and custom fields from a per-type preset on `create`.
- The custom-fields `Modal` provides `Add preset fields` to add/restore the type's preset definitions not currently active on the entity (matched by `key`, never duplicating existing definitions) via the CAS definitions write.

---

## 12. Taste, Alignment, Explanation & Token Forms (draft, owner review round 3)

> **Status: DRAFT for owner steering (2026-12-02).** Generalised from owner review round 3 (“bland”, misaligned step icons, channel fields belong at the top, unexplained controls, badges that read as the same thing). The viewable proposal is `docs/ui-proposals/studio-desk.html` (open it in a browser; it is a static prototype, not app code). Nothing in §12 is implemented yet. When the owner approves, the spec (ui-ids registry, REQ-channel-0xx) and the locked tests are changed first, then the code.

### 12.1 Taste: “Studio desk” (`RULE-taste`)

The app is a production desk for faceless YouTube channels. It should look like a calm, precise production tool, not a generic admin template. Source of method: [tasteskill.dev](https://www.tasteskill.dev/) (90–95% neutral UI, one accent, two typefaces, sentence case, no slop patterns), adapted from landing pages to an app screen.

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| Ground | cool paper `gray-0`-ish | near-black, blue bias | page background (`AppShell.Main`) |
| Surface | white | raised graphite | cards, modals, menus |
| Ink | graphite (not `#000`) | off-white | body text, the “You” actor chip |
| Accent | cobalt (`primaryColor`, hue ≈ 232°) | light cobalt | the one primary button, focus ring, links, live work (`Producing`) |
| Status | `teal` ok · `yellow` waiting · `red` setup/danger | same roles | status dots only (§12.4), never fills of whole controls except danger confirm |

- **Type:** display face **Bricolage Grotesque** (page titles `h1`, card titles `h2`, step titles `h3`) + UI face **Instrument Sans** (everything else) + **JetBrains Mono** only for keys and code. Self-host with `@fontsource` so the first paint is not blocked; set them as `headings.fontFamily`, `fontFamily`, `fontFamilyMonospace` in `theme.ts`.
- **Scale:** `h1` 32/1.1 weight 750 tracking −0.025em; `h2` 19/1.25 weight 650; `h3` 16 weight 650; body 15/1.5; meta 13. Nothing under 12.5px. Sentence case everywhere (“Production plan”, not “Outputs & Review Map”).
- **Radius family “soft”:** 6 (controls), 10 (rows, inputs), 14 (cards), 18 (modals).
- **Subject details as content:** each channel has an avatar tile (initials); each output kind has its own Tabler icon (`IconMicrophone` voice-over, `IconMovie` video, `IconScissors` cut renders, `IconPhoto` thumbnail, …); counts speak the domain (“14 outputs per episode”, “3 review pauses”).
- **Banned (slop list):** grey pills for everything; all-caps micro-badges; a card per paragraph; resting drop shadows on cards; decorative gradients (the avatar tile is the only gradient); three or more icon buttons in a row (use a row `Menu`); emoji; violet/lavender accents.

### 12.2 One grid per list, one line box per icon (`RULE-align`)

- **Icon + label pairs:** the icon box height equals the label's line box and both centre on it (`Group align="center" gap="xs"`, icon `size` = line height − 4px). Never align an icon to the top of a multi-line block or to a container that also holds controls.
- **Timeline:** the step `bullet` and the step title share one line box (bullet 32px, title `line-height: 32px`); step controls sit on the same line, right-aligned. The rail starts below the bullet.
- **Repeated rows share one column template** (CSS grid via a `*.module.css` class): handle · kind icon · name · kind · actor · menu. Every column lines up down the whole card, whatever the name length. A column that is empty in one row keeps its width.
- **Edges:** card content, legend, and timeline share the card's inner padding; nothing indents by its own ad-hoc margin.
- **Check:** overlay a 4px grid on a 1440 screenshot; any edge off the shared columns is a bug (checklist H2).

### 12.3 Identity at the top; attributes edited as a table (`RULE-entity-profile`, `RULE-attribute-table`)

**Profile header.** The entity header is the entity's identity card: avatar, name (`h1`), status, category and meta line, description, then a definition list of every **entity-level** custom field with its value (channel fields on a channel). This replaces the separate “Description & channel values” and “Custom fields” cards. An empty value reads `Not set · Add value`; `Add value` opens the editor focused on that row. Each field label carries an info `Popover`/`Tooltip` with the field's description.

**Attribute table.** A key–value collection the owner maintains (custom fields, channel values, later series/episode fields) is edited inline as a table, inside the entity's edit `Modal`:

| Column | Content |
| --- | --- |
| Name | the field label (inline `TextInput`, borderless until hover/focus) |
| Description | what the field means, written for the agents (`Textarea autosize`) |
| Value | this entity's value (`Textarea autosize`; `lines` kinds stay multi-line) — or, for definitions that are filled later, `Asked when` + `Filled by` |
| ☰ | row `Menu`: `Expand` (kind, key, long value), `Move up`, `Move down`, `Duplicate`, `Remove` |

- `+ Add field` is the table's last row; `Enter` in the last value cell adds a row and focuses its name.
- Remove is soft: the row collapses to “<name> will be removed when you save · Undo”.
- A changed row shows an accent edge; the modal footer counts unsaved changes; closing with changes confirms in place (`RULE-edit-in-modal`).
- Presets are one-click suggestion chips under the table (“Suggested for Finance channels: + House tone”), replacing the separate `Add preset fields` button.
- Below `sm` each row stacks (name, then description, then value) with the menu top-right; no horizontal scroll.
- Technical keys (slugs) appear only in `Expand`, in mono.

### 12.4 One look per meaning (`RULE-token-forms`)

Every pill-, chip- or tag-like element encodes exactly one dimension, and each dimension has one visual form across the app:

| Dimension | Examples | Form (Mantine) |
| --- | --- | --- |
| **Status** (state of an entity) | Ready, Producing, Needs you, Setup | `EntityStatusBadge`: neutral pill with a coloured dot + word. Only status uses a coloured dot. `Producing` pulses (off under reduced motion). |
| **Category** (what kind of thing) | Finance niche, Fact sheet, Voice-over | Tabler icon + plain `Text` (`c="dimmed"`), no fill, no border |
| **Actor** (who does or approves) | You, Agent | round chip with an avatar (`Avatar` + label): You = filled ink, Agent = outlined. Clickable when it is a toggle. |
| **Gate / flow** (what the pipeline does next) | Pause for me, Keep going | `SegmentedControl` in the step header + a full-width band after the step (“Pipeline pauses here until you review Script”) |
| **Key** (ids, slugs) | `target-audience` | mono `Code`, only in expanded editors |
| **Count** | 14 outputs, 3 review pauses | plain tabular number in the meta line |

- Two dimensions never share a form on one screen. The old `finance` grey pill next to the `Agent` pill is the failure this rule prevents.
- A card that uses more than one form shows a one-line legend under its title.
- `Badge` is reserved for status; it is no longer the default for anything “small and labelled”.

### 12.5 Every control says what happens (`RULE-explain`)

Climb this ladder until the consequence is clear; stop at the first rung that works:

1. **Label states the effect.** `Pause for me` / `Keep going`, not `Owner` / `Auto`; `Production plan`, not `Outputs & review map`.
2. **Sentence control.** Put the choice inside the sentence that explains it: “If an output fails its checks [AI repairs it | I fix it]”, not `Salvage: AI salvage`.
3. **Consequence tooltip.** On hover and focus (`Tooltip openDelay={350}`, `events={{ hover: true, focus: true, touch: true }}`), one sentence on what happens if you use it. Never repeat the label. Drag handles, actor toggles, gate options and every icon-only button get one.
4. **Info popover** next to a section title or column header (`IconInfoCircle`, 22px, `Popover` on tap) for what the whole section means.
5. **Consequence toast.** Every change confirms in domain terms: “Clippings is now made first in Investigation. Applies to episodes that have not reached Investigation yet.” — not “Saved”.

Paragraphs of helper text in the page flow stay banned (§1.6). Tooltips never hold information that is needed to complete a task with touch only; that goes in the label or the toast.

### 12.6 Mapping to today's Channel detail (for the spec change)

| Today | Proposed |
| --- | --- |
| `EntityHeader` + niche `Badge` + status `Badge` | profile header: avatar, status dot pill, `Finance niche` category text, description, channel field definition list |
| “Custom fields” card (counts) + “Description & channel values” card | removed; channel fields in the header, series/episode fields in “Asked for each series and episode” |
| `Edit channel` modal + separate `Custom fields` modal with tabs | `Edit channel` modal = Basics + Channel fields attribute table; series/episode fields edited with the same table |
| Output row: grip, name, kind pill, approver pill, ⋮, (i), 🗑 | grip, kind icon, name, kind text, actor chip, one `⋯` menu (Edit brief and checks, Move up/down, Remove) |
| Step `Owner` / `Auto` pill | `Pause for me` / `Keep going` segmented + gate band |
| `Salvage` select | sentence control with consequence tooltips |
| `Delete channel` button in the header | `⋯` menu in the header (one visible header action) |

Open questions for the owner are listed in the proposal page and the hand-back message.
