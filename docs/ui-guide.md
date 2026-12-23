# UI & UX Style Guide (`anon-yt-v4`)

Place feature pages in `page/<Page>/`, components in `components/`, editors in `modals/`, hooks in `hooks/`, pure logic in `model/`, and page-level visual stories in `stories/`. A unit with companion files has its own folder and `index.ts` entry point; component tests, stories and CSS stay beside the target. Shared UI groups are `primitives/`, `status/`, `feedback/`, `overlays/`, `theme/` and `lib/`; features import only from `shared/ui/index.ts`.

Prescriptive design, layout, component, copy, accessibility, and testing standard for `apps/web` (`@aio/web`). Built on **Mantine UI** (`@mantine/core` 9.x, `@mantine/hooks`, `@mantine/notifications`, React 19) with mobile-first responsiveness and light/dark colour scheme support.

Every page and component change MUST satisfy the rules in [AGENTS.md](../AGENTS.md#ui-rules) and pass [docs/ui-checklist.md](ui-checklist.md) on the rendered page.

---

## 1. Principles

1. **One job per page, one primary action per view.** Every route answers a single owner question. At most one `Button` in a view uses `variant="filled"` (primary); peer actions use `variant="default"`, `variant="light"`, or `variant="subtle"`. More than three secondary actions collapse into a `Menu`.
2. **Order by importance.** What the owner scans first sits top and leading; entity identity leads a row, while status, counts, and actions trail. Visual order matches DOM order (never reorder with CSS `order` or `flex-row-reverse`).
3. **Group with space, not lines.** The gap between distinct groups MUST be at least 2× the gap within a group (for example `gap="xs"` inside a group and `gap="md"` or `gap="lg"` between groups). Use `Divider` only where space alone cannot separate sections. Never nest a `Card` inside another `Card`.
4. **Detail one layer down.** Main pages display scannable summary cards (each ≤ 1 viewport tall on desktop); the primary workspace card may be up to 1.2 × the viewport height. Bound long content with a fade and an expansion control; detailed editors open in a `Drawer` overlay.
5. **Every state says what's true and what's next.** Empty states name what is missing and offer the single action that fills it. Failures name what failed and how to recover. Pending writes disable conflicting controls (`REQ-channel-018`) and show live progress.
6. **No explainer paragraphs; every control says what happens** (`RULE-explain`, §12.5). Use an effect label, sentence control, `(i)` click Popover or Drawer, and short toast; explain each concept once.
7. **One name per thing.** Use one noun per entity and one verb per action across navigation, page headings, buttons, badges, and toasts. If a button says `Approve`, its badge says `Approved` and its toast says `Approved`.
8. **Nothing hidden without a cue.** Truncated text has a fade and click/Enter expansion or an `(i)` for full text. Long lists use a fade and `Show all` / `Show less`; never reveal a layer on hover.

---

## 2. Theme & Tokens

All visual tokens live in **one** file: `apps/web/src/shared/ui/theme/theme.ts`, exported as `theme = createTheme({ ... })` and passed to `<MantineProvider theme={theme} defaultColorScheme="auto">`.

- **Never** hard-code hex colours, `rgb()`, or pixel colour values in components, `style={{}}`, or CSS modules. Use Mantine colour props (`color="blue"`, `c="dimmed"`) or Mantine CSS variables (`var(--mantine-color-*)`, `var(--mantine-spacing-*)`, `var(--mantine-radius-*)`).
- **Light and dark schemes:** Mantine handles both schemes automatically via `data-mantine-color-scheme` when components use theme tokens and `var(--mantine-color-*)`. Never write separate manual `.dark` overrides.

### Colour Scheme (light & dark)

Light and dark are both first-class (`RULE-color-scheme`). The scheme belongs to Mantine alone; no stylesheet may declare its own:

1. **Provider:** `<MantineProvider theme={theme} defaultColorScheme="auto">` in `apps/web/src/main.tsx` (and `.storybook/preview.tsx`). `auto` follows the OS through `data-mantine-color-scheme` on `<html>`; the choice is persisted by Mantine's stock localStorage manager under `mantine-color-scheme-value`.
2. **Pre-paint:** `apps/web/index.html` carries the inline equivalent of `<ColorSchemeScript defaultColorScheme="auto" />` in `<head>`, before the module script: it reads `mantine-color-scheme-value` (or the OS preference) and sets `data-mantine-color-scheme` on `<html>`. Keep that script's key and logic in step with Mantine's `ColorSchemeScript`; remove it and the first paint flashes the wrong scheme.
3. **Toggle:** the `AppShell` header holds one `ActionIcon` (`variant="default"`, 44×44 below `sm`) on the right. It reads `useComputedColorScheme('light')` for the current _computed_ scheme and calls `setColorScheme(...)` from `useMantineColorScheme()`; `auto` can mean light or dark, so never branch on `colorScheme` alone. The icon is Phosphor `SunIcon`/`MoonIcon`; the accessible name is the fixed `Toggle colour scheme` (`UI.colorSchemeToggle`), so state is shown by the icon only, never by renaming the control.

**Allowed values in `apps/web/src/**/*.css`, `style={{}}`, `c=`, `bg=` and `color=`:**

| Use                         | Value                                                                                                     |
| --------------------------- | --------------------------------------------------------------------------------------------------------- |
| Page / card surfaces        | `var(--mantine-color-body)`, `var(--mantine-color-default-hover)`                                         |
| Text                        | `var(--mantine-color-text)`, `var(--mantine-color-dimmed)`                                                |
| Borders                     | `var(--mantine-color-default-border)`                                                                     |
| Status tints                | `var(--mantine-color-cobalt-light)` / `-light-hover`, `teal`, `yellow`, `red`, `gray` (palette roles, §2) |
| Filled controls             | `var(--mantine-color-<c>-8)` / `-9` (hover), with `var(--mantine-color-white)` as the foreground          |
| Mixed scheme (icon/opacity) | `light-dark(<light>, <dark>)`, both sides a Mantine variable                                              |
| Mantine props (preferred)   | `c="dimmed"`, `bg="var(--mantine-color-body)"`, `variant="light"` / `"default"`                           |

- **Never** `c="black"` / `c="white"` / `bg="white"`, and never a hex, `rgb()`, `hsl()` or named colour: `scripts/css-colors-check.mjs` (in `pnpm verify`) and the ESLint colour-literal rule both refuse them.
- **Never** set `color-scheme` in app CSS: `@mantine/core/styles.css` already derives it from `--mantine-color-scheme`, so a second declaration pins the page to one scheme while Mantine paints the other (light text on light surfaces).
- **`light-dark()` needs a `data-mantine-color-scheme` ancestor:** `postcss-preset-mantine` compiles it to an attribute selector, so declare it on `body` (or any descendant), never on `:root` — at `:root` it compiles to `[data-mantine-color-scheme='dark'] :root`, which can never match and silently keeps the light value.
- Status colours come from palette roles only (`cobalt` primary, `teal` success, `yellow` warning, `red` danger, `gray` neutral), so a status dot/tint and its text flip together with the scheme.
- **Contrast in both schemes:** every text/tint pair holds at least 4.5:1 in light **and** dark. A tinted surface carries `var(--mantine-color-text)` — never the palette's `-light-color`, which is only AA against its own light tint — and a filled control carries `var(--mantine-color-white)` on a palette step of at least `-8` (`-filled` is `-6` in light, which puts a white label at ~3.5:1).

### Palette Roles

| Role        | Mantine Colour                      | Usage                                                                                                                      |
| ----------- | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| **Primary** | `cobalt` (`primaryColor: 'cobalt'`) | Custom cobalt tuple (hue ≈ 232°), contrast-derived in `theme.ts`; primary `filled` CTA, focus ring, links, `Producing` dot |
| **Success** | `teal`                              | `Ready` status dot, success toast                                                                                          |
| **Warning** | `yellow`                            | `Needs you` status dot, review pause indicator, dirty-conflict notice (`Changed elsewhere`)                                |
| **Danger**  | `red`                               | Destructive confirm button (`Confirm delete`, `Discard changes`), `Setup` status dot, error `Alert` and error toast        |
| **Neutral** | `gray` / `dark`                     | Page ground (`AppShell.Main`), card surfaces, ink (`You` actor chip), borders, muted metadata (`c="dimmed"`)               |

### Typography Scale

Self-host the three Studio desk typefaces via `@fontsource` (pinned to exact versions ≥ 2 weeks old in `apps/web/package.json`) so first paint never depends on external CDNs:

- **Display (`headings.fontFamily`):** `@fontsource-variable/bricolage-grotesque` (`5.3.0`) — `"Bricolage Grotesque", "Instrument Sans", system-ui, sans-serif` (`h1`, `h2`, `h3`).
- **UI (`fontFamily`):** `@fontsource/instrument-sans` (`5.3.0`) — `"Instrument Sans", system-ui, -apple-system, "Segoe UI", sans-serif` (body, labels, controls, meta).
- **Mono (`fontFamilyMonospace`):** `@fontsource/jetbrains-mono` (`5.3.0`) — `"JetBrains Mono", ui-monospace, Menlo, monospace` (technical keys and code only, shown in expanded attribute rows).

Use Mantine `Title` and `Text` exclusively (nothing under `12.5px`):

| Element                    | Mantine Component & Props                                           | Role                                                                                       |
| -------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Page title                 | `<Title order={1}>` (`32px / 1.1`, `fw={750}`, tracking `-0.025em`) | One `<h1>` per page, naming the entity or view                                             |
| Section / card heading     | `<Title order={2}>` (`19px / 1.25`, `fw={650}`)                     | Card and section headers                                                                   |
| Step / sub-section heading | `<Title order={3}>` (`16px / 32px` in `Timeline`, `fw={650}`)       | Pipeline step titles (sharing a 32px line box with the step bullet) and modal sub-sections |
| Body copy                  | `<Text size="sm">` (`15px / 1.5`)                                   | Primary content, descriptions, form labels                                                 |
| Metadata & counts          | `<Text size="xs" c="dimmed">` (`13px`)                              | Counts, secondary facts; add `tabular-nums` (`*.module.css`) for numbers/durations         |

### Spacing, Radius, Ground & Default Props

- **Spacing:** use Mantine scale tokens (`xs` = 10px, `sm` = 12px, `md` = 16px, `lg` = 20px, `xl` = 32px) via `gap`, `p`, `m`, `px`, `py`, `mt`, `mb`.
- **Page ground vs surface:** `AppShell.Main` sits on a dedicated theme-token page ground (cool paper in light, blue-biased near-black in dark) while `Card`, `Modal`, and `Menu` sit on the raised surface token with `withBorder` and **no resting drop shadow** (only floating overlays — `Menu`, `Popover`, `Modal`, `Toast` — carry elevation).
- **Radius family ("soft"):** `6px` (`xs` / controls & buttons), `10px` (`sm` / rows & inputs), `14px` (`md` / cards, `defaultRadius: 'md'`), `18px` (`lg` / modals & large avatar tiles).
- **No touching or mismatched radii (`RULE-no-touching-radii`):**
  - **Adjacent:** two visible rounded surfaces at rest (cards, rows, pills, badges, buttons, inputs, code chips, bordered boxes, focus/hit circles) never touch or nearly touch. Keep at least the spacing token `xs` between them, or join them as one group (`Button.Group`, `SegmentedControl`, `Input` sections) with square inner corners at the seam and rounded outer ends only. Subtle `IconAction`s have no visible surface at rest, so they are exempt at rest (hover/focus backgrounds show on one control at a time); use `gap="xs"` from `sm` up and keep the 44px invisible hit tracks below `sm`.
  - **Nested:** a rounded element inside a rounded container either has visible padding with inner radius = `max(0, outer radius − padding)` (concentric), or sits flush and takes the outer radius on the shared corners. Never use equal radii at a padding offset, and never place a rounded child flush against a different-radius parent edge. Full circles (status dots, circular `ThemeIcon`s, avatars, `StatusDot`) are exempt from concentricity; require only visible padding (`≥ xs`) between the circle and its container edge.
  - **Edge-flush:** a surface that fills the viewport or its container edge-to-edge (drawer flush edges, full-bleed card below `sm`) has square corners (`radius={0}`) on the flush sides.
  - **Never double-frame** one value: no bordered rounded box around another rounded chip (e.g. a `Code` inside a bordered box). Use one frame.
- **Component defaults in `theme.ts`:**
  - `Button`: `defaultProps: { size: 'sm', radius: 'xs' }` (override to `mih={{ base: 44, sm: 'auto' }}` on mobile touch actions)
  - `Card`: `defaultProps: { withBorder: true, padding: 'md', radius: 'md' }` (no resting `shadow`)
  - `TextInput`, `Textarea`, `Select`: `defaultProps: { size: 'sm', radius: 'sm' }`
  - `Drawer`: `defaultProps: { radius: 0 }` (flush right-edge drawer from `sm` up; bottom sheet overrides top corners to `lg` below `sm`)
  - `Badge`: reserved for status (`EntityStatusBadge` dot pill; see §12.4)

---

## 3. Layout & Responsive Design

Design **mobile-first** (base styles target `320px–575px`; scale up with Mantine breakpoint objects `{ base, sm, md, lg }`).

### Breakpoints (Mantine Defaults)

| Token  | Min Width (`em`) | Approx. px  | Layout Behaviour                                                                          |
| ------ | ---------------- | ----------- | ----------------------------------------------------------------------------------------- |
| `base` | `0`              | `< 576px`   | Single column, `Burger` nav, bottom-sheet drawer, stacked forms & cards                   |
| `xs`   | `36em`           | `>= 576px`  | Wide phone / small landscape; 2-up compact meta rows                                      |
| `sm`   | `48em`           | `>= 768px`  | Tablet; `AppShell.Navbar` expands, multi-column forms (`SimpleGrid`), right-edge `Drawer` |
| `md`   | `62em`           | `>= 992px`  | Desktop; 2-column card grids/masonry                                                      |
| `lg`   | `75em`           | `>= 1200px` | Wide desktop; 2–3 column masonry, capped prose width                                      |
| `xl`   | `88em`           | `>= 1408px` | Max container width (`Container size="xl"` = 1320px)                                      |

### Application Shell (`AppShell`)

`apps/web/src/routes/__root.tsx` renders Mantine `AppShell`:

- `header={{ height: 56 }}` containing a mobile `Burger`, the brand icon without brand text, and a searchable `Channel` dropdown on every route. The route channel takes precedence over the persisted dropdown choice; stale choices show `Select channel`. Selection preserves detail/series page kind, or opens detail from Channels/Jobs. The header has no `h1`; each page owns one, visually hidden on channel detail. Below `sm` the dropdown shrinks and ellipsizes.
- `navbar={{ width: 240, breakpoint: 'sm', collapsed: { mobile: !opened } }}` contains only page links (`Channels`, `Jobs`), never an open-channel sub-item; selecting a page closes mobile navigation. Selected and hover colours in the sidebar run edge to edge, on desktop and in the phone menu: the navbar has no side padding, each row carries `md` side padding (its icon lines up with the header logo) and draws its focus ring inside itself.
- `AppShell.Main` wraps `<Container size="lg" px={{ base: 'sm', sm: 'md' }} py={{ base: 'sm', sm: 'md' }}>`.

### Main & Detail Pages = Summary Cards, Detail & Edit in an Overlay

Ported from v3 `RULE-one-view` and `RULE-edit-in-modal`:

- **Main / overview and entity detail pages** present **read-only summary cards** in a responsive `SimpleGrid cols={{ base: 1, md: 2 }}` (or CSS multi-column masonry via a `*.module.css` class with `columns: 1` at `base` and `columns: 2` at `$mantine-breakpoint-md`, `break-inside: avoid` on each card so uneven cards leave no blank holes).
- Each summary card shows its title, status, and at most 3 short identifying lines, plus the trigger that opens its detail. Omit unrequested counts. Entity properties are read-only on the page.
- **Overlays:** Editors and forms open in a Mantine `Drawer` through `EditorModal`. Multi-aspect groups can use `Tabs` in the body.

### Drawer contract (DR1–DR10, 2026-12-22)

Use a drawer for all editor and creation forms and for long supplementary explanations; use a click-activated `Popover` for a short explanation, a `Modal` only for a short blocking decision, and in-place confirmation for destructive actions. Preserve dialog roles, accessible names, UI/TID identities and existing copy. `EditorModal` and `EditorModalFooter` retain their current names during integration.

From `sm` up, the drawer is full height at the right edge. Below `sm` it is a full-width bottom sheet with `lg` top corners, content height capped at `100dvh` minus a small visible page gap. Short forms use `md`: New series, Add output, Edit output, Rework plan, Rework step, Test scene need, Revise move and Add move use. Field-table or multi-section forms use `xl`: New channel, Edit channel, Series and episode fields, Edit series and Edit episode fields. Neither exceeds the viewport or causes horizontal scrolling at 320px.

The header has a title and one named close button; the footer has the change count, Cancel and primary action and clears the phone safe area. Both stay visible while only the body scrolls; the page behind remains fixed. Clean close by overlay, Escape or close button dismisses. Dirty close asks `Discard changes` / `Keep editing` in the footer. Nothing dismisses while saving. Success, including a failed follow-up refresh, closes with a page toast and restores focus to the opener or existing result target. Errors, conflicts and partial saves preserve the draft and show the specific reason.

All drawers share edge-matched ease-out slide motion: about 240ms in, 180ms out, overlay fading with the panel. Reduced motion makes both immediate. Focus is inside from the first frame; Tab and Escape work during entrance, and rapid close, reopen or double Escape cannot strand an overlay or focus. The assistant uses this motion from the right, without overlay or page movement.

Toasts retain their appearance and top-left placement under the app header, newest first. A right drawer must not cover a toast at 1024px and above; where a wide drawer reaches the corner and on phones, the toast takes a band under the drawer header, with text and close button unobscured.

### Responsive Rules (Mandatory)

1. **Zero horizontal scroll at 320px:** `document.documentElement.scrollWidth <= window.innerWidth` at `320px` and `200%` zoom. Set `miw={0}` (`min-width: 0`) on `Flex` / `Group` children that hold long titles or URLs so text wraps or truncates cleanly.
2. **Forms stack to 1 column below `sm`:** Wrap multi-field form rows in `<SimpleGrid cols={{ base: 1, sm: 2, md: 3 }}>` — never fixed horizontal grids.
3. **Tables below `sm`:** Stack rows or switch to stacked summary cards; never use an inner horizontal scrollbar.
4. **Touch targets ≥ 44×44px on mobile:** Interactive buttons, `NavLink`, `ActionIcon`, and `Burger` on `< sm` MUST have at least `44px` hit height/width (`mih={44}` or `size="lg"` on mobile `ActionIcon`) and adequate spacing (`gap="xs"`) so targets never overlap.

---

## 4. Component Map

Use stock Mantine components for every UI job. Never build custom CSS primitives for buttons, badges, tabs, modals, or toasts.

| Job                         | Mantine Component                                                            | Rules & Variants                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Entity profile header**   | `EntityHeader`                                                               | Avatar, dot status, category, description, entity fields and actions; the switcher displays the channel name and the detail page owns a visually hidden `h1`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **Summary card**            | `Card withBorder`                                                            | Heading, optional info trigger and action; no unrequested counts or resting shadow.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| **Status pill**             | `EntityStatusBadge` / `StatusBadge`                                          | Dot and word; no hover-open explanation.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| **Category item**           | `CategoryText` (Phosphor icon + `Text c="dimmed"`)                           | Encodes entity niche, output kind, language, or meta category — plain icon + text, no pill fill, no border (`RULE-token-forms`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **Actor marker**            | Phosphor `RobotIcon` / `UserIcon`                                            | Icon only with accessible `Agent` / `You` name in rows, selects and legend.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **Info trigger**            | `InfoTip`                                                                    | `(i)` click/tap/Enter opens short Popover or long Drawer; no hover layer.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **Ordered pipeline**        | `Timeline` + `Timeline.Item` + `@hello-pangea/dnd` + `Switch`                | Vertical `Timeline` with 32px Phosphor `bullet` sharing the step title's 32px line box; one bottom gate row per step (`Pause for review` switch centred on a 1px dashed neutral rule when off, 2px solid yellow rule + `HandPalmIcon` when on); shared CSS grid rows (`grip · kind icon · name · kind text · actor chip · edit + remove icons`); DnD + keyboard                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **Attribute table**         | `AttributeTable`                                                             | One-line, vertically centred equal-height cells (ellipsis, no fade); click a row to expand and edit (top-aligned); drag grip; inline row icons, preset suggestions and stacked mobile rows. Reuse for check rows.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **Aspect switcher**         | `Tabs` (`Tabs.List`, `Tabs.Tab`, `Tabs.Panel`)                               | Multi-aspect switcher inside a card or modal when genuine tabs are needed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **Detail / editor overlay** | `EditorModal`                                                                | Responsive drawer with scrollable body and visible header and footer.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **Side inspector**          | `Drawer`                                                                     | Editors and supplementary information; modal or non-modal as appropriate                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| **Inline detail / preview** | `Popover` / `Drawer`                                                         | Activated intentionally; truncated content expands by click or Enter.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **Explanations**            | `InfoTip`                                                                    | One explanation per concept; no hover tooltip.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| **Expandable list**         | shared `FadeClamp`                                                           | Fade with `Show all` / `Show less`; no unrequested count.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **Overflow / row actions**  | `Menu` (`Menu.Target`, `Menu.Dropdown`, `Menu.Item`)                         | `Menu` only for three or more actions. One or two actions — including the header's single `Delete <entity>…` — show as inline `IconAction`s (trash, copy, pencil); reorder is drag only (`RULE-reorder`, `RULE-row-actions`); never ≥ 3 adjacent icon buttons, never a one-item menu                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| **Form inputs**             | `TextInput`, `Textarea` (`autosize`), `Select`, `SegmentedControl`, `Switch` | Always provide visible `label` prop (or column header + `aria-label` inside an attribute table); `placeholder` is never a substitute for `label`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| **Buttons**                 | `Button` / `ActionIcon`                                                      | Primary: `variant="filled"`; Secondary: `variant="default"` or `variant="light"`; Subtle: `variant="subtle"`; Destructive confirm: `color="red" variant="filled"`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **Confirm in place**        | Two-step `Button` swap (`Delete channel…` → `Confirm delete` + `Cancel`)     | Button-over-button in place, never a confirmation `Modal`. Keep `Confirm delete` immediately clickable (no artificial timer lock) so fast keyboard/automated flows work                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| **Empty state**             | `Paper withBorder p="lg"` + `Stack align="center" gap="xs"`                  | Title naming the empty state + single action `Button`; no explainer paragraph                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **Loading state**           | `Skeleton` (for layout shape) or `Loader size="sm"` (inline)                 | Preserve card/row dimensions so arriving data causes no layout shift                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| **Error state**             | `Alert color="red" variant="light"`                                          | Names what failed and offers recovery (`Retry` button when applicable)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **Toasts**                  | `@mantine/notifications` (`Notifications` + `notifications.show`/`update`)   | Wrapped behind `apps/web/src/shared/ui/feedback/useActionToast/useActionToast.ts`; every toast shows in the viewport's **top-left** corner, one `--mantine-spacing-md` under the app header and from the left edge, and below `sm` as a band under the header (`RULE-toast-place`); a toast raised inside an `EditorModal` or the assistant shows in the same corner (`ToastSlot` only keeps its DOM node inside the dialog so assistive technology hears it) and the drawer leaves its text and close control unobscured; when the drawer reaches the corner or on phones it takes a band under the drawer header; the newest toast is nearest the corner, and pending toast updates in place to domain consequence success copy (auto-dismiss 5s with `withAutoCloseProgress`: a 3px role-colour line drains along the bottom edge, pauses on hover/focus and restarts after) or error (`autoClose: false`, stays until dismissed) |

Every clickable element answers the pointer and keyboard via `ClickableCard`, `BadgeButton`, `ActorChip`, `InfoTip`, `IconAction`, or stock Mantine interactive components (`Button`, `NavLink`, `Tabs.Tab`, `SegmentedControl`) — see [§8 Interaction States](#8-interaction-states-hover-focus-pressed-disabled) and [§9 Layers](#9-layers-progressive-disclosure). Do not invent custom hover animations or per-page hover CSS.

---

### Choosing between a text field and a choice (`RULE-choice-select`)

If the owner is picking from a set we can list, use a `Select`: a typo in a `TextInput` reaches an agent as a real value. Make it `searchable` above about ten options, keep `allowDeselect={false}` when a value is required, and keep a stored value outside the list selectable so old data still shows. `LanguageSelect` is the pattern.

### One list page (`RULE-entity-list`)

Channels and Series are the same page with different data: title and filled `New <entity>` button, a one- or two-column grid of `EntityCard`s (avatar tile, title with status pill, two-line description, quiet meta), a dashed `New <entity>` card last, and the shared empty and loading states.

## 5. Styling Rules

1. **Mantine components + style props first.** Use `Stack`, `Group`, `SimpleGrid`, `Flex`, `Box`, and Mantine spacing/layout props (`gap`, `p`, `m`, `w`, `maw`, `miw`) for 95% of layout.
2. **CSS Modules (`*.module.css`) only when props cannot express the layout** (for example, CSS multi-column masonry `columns: 2` or sticky headers). Use `postcss-preset-mantine` and `postcss-simple-vars` (`$mantine-breakpoint-sm`, `$mantine-breakpoint-md`) inside `*.module.css`.
3. **No global CSS.** `apps/web/src/main.tsx` and `apps/web/.storybook/preview.tsx` import `@mantine/core/styles.css` first, then `@mantine/notifications/styles.css`, and nothing else except a minimal box-sizing/body reset if needed. Remove `apps/web/src/shared/styles/global.css`.
4. **No inline `style={{}}` objects.** Use Mantine style props (`p`, `m`, `w`, `maw`, `miw`, `c`, `bg`, `fz`, `fw`, `ta`), Styles API (`classNames`/`styles`), or `*.module.css` (`font-variant-numeric: tabular-nums`).
5. **Icons (`RULE-icons`):** Import exclusively from [Phosphor](https://phosphoricons.com/) (`@phosphor-icons/react`) using the `Icon`-suffixed names (`PlusIcon`, never the deprecated `Plus`), the default `regular` weight (no `bold`/`fill`/`duotone` unless this guide names it), and standard sizes (`size={16}` inside buttons/badges, `size={18}` in `NavLink`, `size={20}` in standalone `ActionIcon`). Any icon-only `ActionIcon` or `Button` MUST have an explicit `aria-label` naming the action (e.g. `aria-label="Remove Script output"`). Find names by searching phosphoricons.com; common picks: add `PlusIcon`, edit `PencilSimpleIcon`, remove `TrashIcon`, duplicate `CopyIcon`, drag grip `DotsSixVerticalIcon`, close `XIcon`, info `InfoIcon`, error `WarningCircleIcon`, success `CheckIcon`, undo `ArrowUUpLeftIcon`, agent `RobotIcon`, you `UserIcon`.

---

## 6. Voice, Copy, Accessibility & States

### Voice & Copy

- **Sentence case** everywhere: headings, tabs, buttons, status pills, and toasts (`New channel`, `Save changes`, `Production plan`, `Episodes no longer wait after Script`).
- **Verb-first buttons:** Start action buttons with a verb and name the object when ambiguous (`Create channel`, `Save changes`, `Save fields`, `Delete channel…`, never `OK` or `Submit`).
- **Concise success copy:** pending uses an ellipsis; settled success reads `<Thing> saved`, `<Thing> created`, `<Thing> deleted` or `<Thing> updated`. Errors remain specific and short.
- **Errors are specific:** Every error message on a page or card, and every failure toast, reads `Could not <verb> <object>: <reason>` (with `<reason>` always present when there is one, naming the real object — e.g. `Could not save channel: …`, `Could not delete channel: …`, `Could not add output: …`, `Could not apply proposal: …`, `Could not save changes: …`). ESLint enforces it on `errorPrefix` and `reportError` literals, and rejects the old `Failed to …` / `Load failed` wording. Never `"Something went wrong"`.
- **Typographic accuracy:** Use `…` (U+2026) for ellipsis, `–` for ranges, `—` for em-dash. Use `Intl.DateTimeFormat` / `Intl.NumberFormat` and a plural helper (never `"1 items"`).
- **No raw markup:** Render stored Markdown as formatted text, or strip markup in plain-text summaries.

### Accessibility

- **Visible labels:** Every form input (`TextInput`, `Textarea`, `Select`) uses its `label` prop (or an explicit column header + `aria-label` in an attribute table).
- **Keyboard & focus:** Every control is a native `<button>`, `<a href>` / `<Link>`, or Mantine interactive component. Never use `<div onClick>`. Keep Mantine's stock `:focus-visible` ring; never set `outline: none`. `Escape` closes `Modal`, `Drawer`, `Popover`, `Tooltip`, and `Menu` and returns focus to the trigger.
- **Colour never alone:** Every status pill (`EntityStatusBadge`) includes a word (`Ready`, `Producing`, `Needs you`, `Setup`) beside its coloured dot; every actor chip carries its icon + word (`You`, `Agent`) or accessible label; every status icon pairs with text or `aria-label`.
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

- **Predefined element identities only (`ui-ids.md` → `test-ids.ts`):** Every element a test locates has a predefined identity in [`specs/changes/channel/ui-ids.md`](../specs/changes/channel/ui-ids.md) and is mirrored in `apps/web/src/shared/ui/lib/test-ids.ts` (`UI` for `role + name`, `TID` for `data-testid`). Prefer `role + accessible name` (`getByRole`, `getByLabel`, `getByText`); use `data-testid` only when no unique accessible name exists (cards, repeated rows, step rows, toast items). **Never** locate by CSS class names (`.card`, `.btn--primary`, `.toast--error`), `#id`, `:nth-child`, or tag structure (`.locator('h2')`), and never invent an identity in code or tests that is not in the registry. `scripts/spec-coverage.mjs` enforces this in `pnpm verify`.
- **Vitest + jsdom setup:** `apps/web/src/test/setup.ts` mocks `window.matchMedia` and `ResizeObserver` (required by Mantine), and test renders wrap components in `<MantineProvider theme={theme} env="test">` so portals and transitions are deterministic.
- **Storybook (`<Component>.stories.tsx`):** One story per reachable state (empty, loading, populated, error, pending write, modal open, confirm delete), each with a `play` function verifying interaction. Preview wraps stories in `MantineProvider` + `Notifications`.
- **Colour scheme in the UI layer:** `.storybook/preview.tsx` declares a `colorScheme` toolbar global (`light` default, `dark`) and passes it as `forceColorScheme` to the preview's `MantineProvider`, so every story is one click from both schemes and its `play` assertions run against a forced scheme instead of the machine's OS.
- **BackstopJS (`apps/web/visual/`):** Captures every story (excluding `no-visual`):
  - **light:** `phone` `375×667`, `tablet` `768×1024`, `desktop` `1440×900`;
  - **dark:** `phone` `375×667` and `desktop` `1440×900`, through the story global (`&globals=colorScheme:dark`).
  - **modal stories** (tagged `visual-viewport`) capture the viewport instead of the full page.

- **Checklist verification:** Any PR touching `apps/web` routes, features, or shared UI MUST verify the rendered page in light and dark schemes across `320px`/`375px`, `768px`, and `1440px` against [docs/ui-checklist.md](ui-checklist.md).

---

## 8. Interaction states (hover, focus, pressed, disabled)

Clickables use a pointer cursor, token-backed foreground/background/border colour feedback on hover, a pressed state and a visible focus ring. Hover must not apply transitions, animations, transforms, scaling, translation or shadow changes. An independently pulsing production status dot is unaffected. Icon-only controls keep their accessible names, but do not open a tooltip on hover or focus. Actor markers are the robot/user icons with accessible names, not text chips.

## 9. Layers (progressive disclosure)

- Short explanations open from an `(i)` by click, tap or Enter in a `Popover`; explanations longer than one short sentence open in a `Drawer`. Close on Escape and return focus. Never duplicate a concept's explanation.
- Production plan's actor legend, review-gate legend and failure explanation live together in its info Drawer, not in the page flow. Actor markers do not open an explanation.
- A shared `FadeClamp` exposes overflowing text through a fade cue and click/Enter expansion. Long lists have a bounded fade and `Show all` / `Show less` control; existing step and field disclosures use `Show more` / `Show less`. Never show unrequested counts.
- The drawer body scrolls; its header and footer remain visible and the page behind remains fixed. Lists and cells do not scroll independently.
- Use `Menu` for overflow and row actions, `Tabs` for aspects, `Timeline` for pipelines and `Drawer` for editors. Maximum layer depth is two; only one Modal unless using Modal.Stack. Destructive actions confirm in place.
- **Inside press keeps open (`RULE-inside-press-keeps-open`):** An open or editing region (edit-mode row, expanded row/disclosure, popover, dropdown, inline editor) closes only on an explicit action: a pointer press outside the region, focus moving by keyboard to outside the region, `Escape`, or its own close/collapse control. A press anywhere inside the region — including read-only text, labels, previews, padding, and non-focusable children — never closes it. Decide "inside" by the pointer target or focus containment (`contains`), never by `blur` / `relatedTarget` alone, because pressing non-focusable content yields `relatedTarget: null`.
- A toast is the one floating overlay the owner does not open. It always signs in at the viewport's top-left corner under the header, whichever page, dialog or assistant raised it (`RULE-toast-place`, ui-checklist C4). It never covers the header or a dialog's controls, and it takes the pointer rather than passing clicks through. It may cover the first sidebar rows until it closes or is dismissed.
- The assistant is a non-modal layer docked to the right edge under the header (`RULE-assistant-layer`): `z-index` just above the shell and below every menu, dialog and toast. The page under it keeps its exact layout; only the assistant's own conversation scrolls.

---

## 10. Use the whole library

Use the full Mantine toolkit before hand-rolling any form, hook, markup, style, or shared component (`[RULE-mantine-full]`). Keep every registered element identity (`role + accessible name` / `data-testid` in `specs/changes/channel/ui-ids.md` and `apps/web/src/shared/ui/lib/test-ids.ts`) unchanged.

### Job → Mantine API

| Job                    | Mantine API                                                                                                              | Notes                                                                                                 |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| **Forms**              | `@mantine/form`: `useForm`, `createFormContext`, `form.onSubmit`, `form.getInputProps`, `form.key`, `form.setFieldError` | Uncontrolled mode with `validate` rules; `<form onSubmit={form.onSubmit(...)}>` stays allowed         |
| **Disclosure state**   | `@mantine/hooks`: `useDisclosure`                                                                                        | Replaces manual `useState(false)` + `open`/`close`/`toggle` for modals, drawers, and `Collapse`       |
| **Media queries**      | `@mantine/hooks`: `useMediaQuery`                                                                                        | Responsive drawer placement using theme breakpoints                                                   |
| **Debounce**           | `@mantine/hooks`: `useDebouncedValue`, `useDebouncedCallback`                                                            | Search, filter, and resize/input throttling instead of manual `setTimeout`                            |
| **Lists**              | `@mantine/hooks`: `useListState`; `@mantine/core`: `List`, `Table`, `Collapse`                                           | Use `useListState` for dynamic item arrays; `List` / `Table` / `Collapse` for display                 |
| **Async / loading**    | `@mantine/core`: `Skeleton`, `Loader`, `LoadingOverlay`, `Button` (`loading`)                                            | Preserve layout shape while loading; disable conflicting actions during mutations                     |
| **Text truncation**    | shared `FadeClamp`                                                                                                       | Fade and click/Enter for full text; no hover preview.                                                 |
| **Timeline / history** | `@mantine/core`: `Timeline`, `ThemeIcon`                                                                                 | Chronological runs, steps, and audit events                                                           |
| **Keyboard hints**     | `@mantine/core`: `Kbd`, `Code`, `Highlight`                                                                              | Shortcuts, inline code/IDs, and search match highlighting                                             |
| **Overlays**           | `@mantine/core`: `Modal`, `Modal.Stack` (`useModalsStack`), `Drawer`, `Popover`, `HoverCard`, `Tooltip`, `Menu`          | Assign by the layer map in §9; max 2 layers deep                                                      |
| **Notifications**      | `@mantine/notifications`: `Notifications`, `notifications.show`, `notifications.update`                                  | Wrapped behind `apps/web/src/shared/ui/feedback/useActionToast/useActionToast.ts`                     |
| **Server state**       | `@orpc/tanstack-query`: `orpc.<router>.<proc>.queryOptions()`, `.mutationOptions()`, `.key()` (via `useApi()`)           | `RULE-orpc-query`: never `client.*` in features/routes, never string query keys                       |
| **Editor dialogs**     | `apps/web/src/shared/ui/overlays/EditorModal/EditorModal.tsx` (wraps `Drawer`)                                           | Owns bottom-sheet placement below `theme.breakpoints.sm`; never repeat a breakpoint literal in a page |
| **Theming / defaults** | `@mantine/core`: `createTheme`, `Component.extend({ defaultProps, classNames, styles, vars })`                           | Configured once in `apps/web/src/shared/ui/theme/theme.ts`                                            |
| **Custom components**  | `@mantine/core`: `factory`, `polymorphicFactory`, `useProps`, `useStyles`, `createVarsResolver`                          | Follow `mantine-custom-components` with `BoxProps`, `StylesApiProps`, and `ElementProps`              |

### What is forbidden

Enforced by `eslint.config.mjs` on `apps/web/src/**/*.tsx` (excluding `*.stories.tsx` and `*.test.tsx`):

- **Raw HTML elements in UI code:** `div`, `span`, `p`, `button`, `input`, `textarea`, `select`, `ul`, `ol`, `li`, `table`, `h1`–`h6`, `a`. Use Mantine equivalents (`Box`, `Stack`, `Group`, `Flex`, `SimpleGrid`, `Text`, `Title`, `Anchor`, `UnstyledButton`, `Button`, `ActionIcon`, `List`, `Table`, `TextInput`, `Textarea`, `Select`). `<form>` stays allowed for `<form onSubmit={form.onSubmit(...)}>`.
- **Inline `style={{}}` objects:** Forbidden on both DOM elements and Mantine components. Use Mantine style props (`p`, `m`, `w`, `maw`, `miw`, `c`, `bg`, `fz`, `fw`, `ta`, `lineClamp`, `truncate`, `visibleFrom`/`hiddenFrom`, responsive objects), Styles API (`classNames`/`styles` with theme tokens), or `*.module.css` with `@mixin hover`.
- **Re-implemented app helpers:** never copy `useActionToast`, a write hook, a status map, a breakpoint query, or a server rule (slug, limits, labels) into a feature; extend the shared module or import from `@aio/contract` (`RULE-extend-shared`).
- **Uneven feature size:** a feature file past ~400 lines or holding state + data access + view together is split by concern (hooks, view, pure helpers) before more is added.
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

### Entity page template (`RULE-entity-header`, `RULE-entity-profile`, `RULE-activity-zone`, `RULE-edit-in-modal`)

Every entity detail page (`/channels/$id`, `/series/$id`, `/episodes/$id`) renders three bands in DOM order:

1. **Profile header (`EntityHeader`):** avatar, dot status, category and language, description, entity fields and edit/delete actions. The channel detail page owns a visually hidden channel-name `h1`.
2. **Activity zone:** directly under the profile header; shows live running, queued, waiting-for-you, or failed work with task name, step, and recovery action (linking `#production-plan` on Channel detail). **Omitted completely when idle** (never render a `"Nothing in production"` placeholder).
3. **Read-only workspace cards:** scannable cards (`Production plan` vertical `Timeline`, and `Asked for each series and episode` read-only table on Channel detail); all edits open in a `Drawer`. Closing an edit `Drawer` with a dirty draft confirms in place (`Discard changes` / `Keep editing`).

### Status vocabulary (`RULE-entity-header`, `RULE-token-forms`)

Each entity spec defines its derived status vocabulary (no new storage). One shared `EntityStatusBadge` (neutral pill + coloured status dot + word) and one status→colour map in `apps/web/src/shared/ui/status/EntityStatusBadge/EntityStatusBadge.tsx` serve both detail profile headers and list cards (refusals are reachable by activating an `(i)` trigger):

| Semantic state    | Dot Colour (`theme`) | Channel label | Usage                                                               |
| ----------------- | -------------------- | ------------- | ------------------------------------------------------------------- |
| Waiting for owner | `yellow`             | `Needs you`   | `waitingCount > 0` (wins over all other states)                     |
| Active work       | `cobalt` (pulses)    | `Producing`   | `activity.producing` is `true` (dot pulse off under reduced motion) |
| Valid & idle      | `teal`               | `Ready`       | `planValid === true` and idle                                       |
| Incomplete setup  | `red`                | `Setup`       | `planValid === false` (refusal text behind activated info trigger)  |

### Pipelines and reordering (`RULE-pipeline-steps`, `RULE-align`)

- Render ordered pipelines as a vertical Mantine `Timeline` (`bullet` = 32px Phosphor icon per step sharing the step title's 32px line box; the step header holds only bullet + title; never a numbered `1. 2. 3.` list).
- Place each step's review gate in a gate row at the bottom of the step (after its last output row, after `Show more` / `Show less`, or after the empty-step box): a horizontal rule across the step's width with one `Switch` labeled `Pause for review` (`Pause after <Step> for review`) vertically centred on the rule, visible on both sides with an `xs` gap, and constant row height across both states and all steps (`RULE-row-rhythm`). Off (`auto`) draws a `1px dashed` neutral border rule with a dimmed label; on (`owner`) draws a `2px solid` yellow rule (≥ 3:1 contrast in light and dark), a `HandPalmIcon` before the weight-600 label, and a yellow switch track. A `Tooltip openDelay={350}` explains the consequence on hover, focus and touch: checked `When <Step> is done, the episode waits until you approve its outputs.`; unchecked `<Next> starts as soon as <Step> passes its checks.` or, on the last step, `The episode finishes without your final review.` Pending writes disable it; errors restore server state.
- Render output rows with one shared CSS grid column template (`grip · kind icon · name · kind text · actor chip · edit + remove icons`); hide kind text when it equals the output name while preserving column width.
- Reorder items inside a step (or cross-step for `'any'`-step kinds such as `document`) with `@hello-pangea/dnd`:
  - Each item has an `IconAction` drag handle (`DotsSixVerticalIcon`, `aria-label="Reorder <name>"`) and keyboard DnD (`Space` + arrows). No `Move up` / `Move down` (`RULE-reorder`). Row actions are two inline icons: pencil `Edit brief and checks of <name>` and trash `Remove <name> from plan` (`RULE-row-actions`).
  - Fixed-step kinds drop only within their own step; `'any'`-step kinds may move between steps.
  - Output order within a step is **production order** (top to bottom) and applies to episodes that have not reached that step yet.
  - Every reorder saves through the CAS write (`basePlan`), shows the pending toast settling to consequence copy, and rolls back to server order on error or `CONFLICT`.

### Presets per type (`RULE-type-presets`, `RULE-attribute-table`)

- Every typed entity (`channel` niche, later `series`/`episode` types) seeds its initial configuration and custom fields from a per-type preset on `create`.
- Each attribute-table editor (`Channel fields` inside `Edit channel` `Drawer`, and `Series & episode fields` inside `Edit fields` `Drawer`) renders one-click **preset suggestion chips** directly under the table (`Suggested for Finance channels: + House tone`, etc.) for any preset definition whose `key` is not currently active on that level. Clicking a chip adds or restores the preset definition by `key` without duplicating existing keys, persisted via `channels.setFieldDefinitions` with `baseDefinitions` CAS on save.

---

## 12. Taste, Alignment, Explanation & Token Forms ("Studio desk")

The Studio desk aesthetic was approved in the 2026-12-02 owner review. [docs/ui-proposals/studio-desk.html](ui-proposals/studio-desk.html) is a visual reference; the later requirements in this guide supersede its copy, structure, and interactions.

### 12.1 Taste: "Studio desk" (`RULE-taste`)

The app is a production desk for faceless YouTube channels. It should look like a calm, precise production tool, not a generic admin template. Source of method: [tasteskill.dev](https://www.tasteskill.dev/) (90–95% neutral UI, one accent, two typefaces, sentence case, no slop patterns), adapted to an operational app screen.

| Token   | Light                                                                                        | Dark                                          | Use                                                                                                |
| ------- | -------------------------------------------------------------------------------------------- | --------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Ground  | cool paper (`#F3F4F7`-class token)                                                           | near-black, blue bias (`#0E1014`-class token) | page background (`AppShell.Main`)                                                                  |
| Surface | white                                                                                        | raised graphite (`#161920`-class token)       | cards, modals, menus                                                                               |
| Ink     | graphite (not `#000`)                                                                        | off-white                                     | body text, the `You` actor chip                                                                    |
| Accent  | custom `cobalt` tuple (`primaryColor: 'cobalt'`, hue ≈ 232°, contrast-derived in `theme.ts`) | light cobalt (AA on dark)                     | the one primary button, focus ring, links, live work (`Producing`)                                 |
| Status  | `teal` ok · `yellow` waiting · `red` setup/danger                                            | same roles                                    | status dots (§12.4) and gate/error tints only; never fills of whole controls except danger confirm |

- **Type:** self-hosted `@fontsource-variable/bricolage-grotesque` (`5.3.0`) for `headings.fontFamily` (`h1`, `h2`, `h3`), `@fontsource/instrument-sans` (`5.3.0`) for `fontFamily`, and `@fontsource/jetbrains-mono` (`5.3.0`) for `fontFamilyMonospace` (keys and code only).
- **Scale:** `h1` `32px/1.1` weight `750` tracking `-0.025em`; `h2` `19px/1.25` weight `650`; `h3` `16px` weight `650`; body `15px/1.5`; meta `13px`. Nothing under `12.5px`: the type floor covers meta lines, legends, step counts, review switch labels, table headers, footer counts and plan-problem badges, and is checked on the rendered page by the oracle `expectMinFontSize(page, label, { minPx: 12.5 })` (`apps/web/e2e/support/oracles.ts`, `REQ-channel-036.S4`). Sentence case everywhere (`Production plan`, not `Outputs & Review Map`).
- **Radius family ("soft"):** `6px` (controls), `10px` (rows, inputs), `14px` (cards), `18px` (modals, large avatar tiles); follow `RULE-no-touching-radii` (§2: no adjacent touching rounded corners, concentric or flush nested radii, square corners on edge-flush surfaces, no double-framed values).
- **Subject details as content:** Each channel has an avatar tile and each output kind has its own Phosphor icon; omit unrequested counts.
- **Banned (slop list):** grey pills for everything; all-caps micro-badges; a card per paragraph; resting drop shadows on cards; decorative gradients (the avatar tile is the only gradient); three or more adjacent icon buttons in a row (use a row `Menu`); a `Menu` holding only one or two items (show them as icons); `Move up` / `Move down` controls (drag instead); emoji; violet/lavender accents.

### 12.2 One grid per list, one line box per icon (`RULE-align`)

- **Icon + label pairs:** the icon box height equals the label's line box and both centre on it (`Group align="center" gap="xs"`, icon `size` = line height − 4px). Never align an icon to the top of a multi-line block or to a container that also holds controls.
- **Timeline:** the step `bullet` and the step title share one `32px` line box (`bulletSize={32}`, title `line-height: 32px`); each step's bottom gate row centres its `Pause for review` switch and `HandPalmIcon` on its horizontal rule (±1px). The vertical rail starts below the bullet.
- **Repeated rows share one column template** (CSS grid via a `*.module.css` class): `grip (24px) · kind icon (28px) · name (1fr) · kind (150px, hidden below sm) · actor (112px) · edit + remove icons`. Every column lines up down the whole card, whatever the name length. A column that is empty in one row (e.g. kind text hidden when equal to output name) keeps its width.
- **Edges:** card header, legend, timeline, and table share the card's inner padding; nothing indents by its own ad-hoc margin.
- **Automated + visual check:** bounding-box oracle `expectAlignment` checks bullet centre-y == title centre-y (`±1px`), icon centre-y == label line-box centre-y (`±1px`), and repeated row column left-edges match (`±1px`) across rows at `1440` and `768` (`docs/ui-checklist.md` H2 + charter `CH-H2`).

#### 12.2.1 Row rhythm (`RULE-row-rhythm`)

Repeated rows in each list have equal height at rest (±1px), including output rows across steps, attribute/check rows, channel card meta lines and step headers. Each row has one line box with text, icons and controls centred; controls never grow a row, and step headers use a 32px line box. At widths ≥320px rows remain single-line: names ellipsize and optional trailing text hides below `sm` before actions wrap. Sibling gaps are equal and use theme spacing tokens; row body text shares one line-height token (`--mantine-line-height-sm` for sm text), without component overrides. `expectRowRhythm` (`apps/web/e2e/support/oracles/`) checks every reachable state, including rest, editing, dragging, pending, 0/1/many rows and long names, at 320/375/768/1440 in light and dark.

### 12.3 Identity at the top; attributes edited as a table (`RULE-entity-profile`, `RULE-attribute-table`)

**Profile header (`RULE-entity-profile`).** The shell shows the channel switcher; the detail page owns a visually hidden channel-name `h1`. The profile card holds avatar, status, category and language, description, entity fields, `Edit channel`, and the delete menu. `Not set · Add value` opens its editor focused on that row; a field description is available through a click-activated `(i)`.

**Attribute table (`RULE-attribute-table`).** Key–value collections (channel fields in `Edit channel`, series/episode fields in `Edit fields`) are edited inline as a structured table inside a `Drawer`:

- **Channel fields mode** (inside `Edit channel` `Drawer`, below `Basics`: `Channel name`, `Language`, `Description`):

| Column            | Content                                                                                                            |
| ----------------- | ------------------------------------------------------------------------------------------------------------------ |
| grip              | `DotsSixVerticalIcon` drag handle (`Reorder <name>`); drag or `Space` + arrows reorders (`RULE-reorder`)           |
| Name              | At rest one line, ellipsis only when it overflows (no fade). Click or focus the row to edit: the full value wraps. |
| Description `(i)` | field `instruction`, written for agents (`Textarea autosize`)                                                      |
| Value `(i)`       | this channel's value (`Textarea autosize`; `lines` keeps multi-line newlines)                                      |
| actions           | two inline `IconAction`s: copy `Duplicate <name>`, trash `Remove <name>` (no menu, `RULE-row-actions`)             |

- **Series & episode fields mode** (opened from the `"Asked for each series and episode"` card's `Edit fields` button, replacing the tabbed `Custom fields` `Modal`): uses the exact same attribute-table component with columns `grip · Name · Description (i) · Asked when (Series / Episode) · Filled by (You / Agent) · actions` (edit mode shows kind and mono `Code` key). Channel fields always stay `filledBy: "owner"` (contract unchanged).
- **Checks mode:** Extend the same `AttributeTable` for one editable row per check; the last row is `Add check`, and each row has a drag grip and one inline trash `Remove check <n>` (no menu). Saving persists the non-empty row values in order.
- **Table mechanics (both modes):**
  - **At rest** every cell is one line at the same height, vertically centred; text that overflows ends in an ellipsis. No fade, no `Show all`, no expand/collapse control.
  - **Edit mode (`RULE-inside-press-keeps-open`):** clicking a row (including any read-only part of a row at rest, such as a label, cell padding, or badge — excluding drag and row-action buttons) or tabbing into one of its fields expands that row: all fields wrap to their full content, every cell aligns to the **top**, and kind + mono key appear underneath. One row is in edit mode at a time; a press inside the editing row (including read-only text, `Key agents see`, labels, padding, and non-focusable children) keeps it in edit mode. The row returns to rest only on a pointer press outside the table (or in another row), keyboard focus moving outside the table, or `Escape`.
  - Reorder rows by dragging the grip (`RULE-reorder`); no `Move up` / `Move down`.
  - `+ Add field` is the table's last row; pressing `Enter` (without `Shift`, on non-`lines` rows) in the last row's `Value` cell appends a new row and focuses its `Name` input.
  - `Remove` is soft: the row collapses to `"<name> will be removed when you save · Undo"` until save (or removes immediately if the row is brand-new and blank).
  - A changed or new row shows a leading cobalt accent bar; the footer indicates unsaved state without a count (or `"No changes"` with `Save changes` disabled); closing with unsaved changes confirms in place (`Discard changes` / `Keep editing`, `RULE-edit-in-modal`).
  - Preset suggestion chips sit directly under the table (`"Suggested for Finance channels: + House tone"`, etc.), replacing the old `Add preset fields` button while preserving restore-by-key without duplicates (`REQ-channel-031`).
  - Below `sm` (`< 768px`), each row stacks vertically (`Name`, `Description`, `Value` / `Asked when` + `Filled by`) with the row actions pinned top-right and zero horizontal scroll.
  - Technical keys (slugs) appear only in edit mode, rendered in mono `Code`.

### 12.4 One look per meaning (`RULE-token-forms`)

Every pill-, chip-, or tag-like element encodes exactly one dimension, and each dimension has one visual form across the app:

| Dimension                                     | Examples                                                                      | Form (Mantine)                                                                                                                                                                                                                                                                                          |
| --------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status** (state of an entity)               | `Ready`, `Producing`, `Needs you`, `Setup`; `Queued`, `Running`, `Completed`… | `StatusPill` (one shape for every status vocabulary): neutral pill with a coloured dot + word. `EntityStatusBadge` and the job `StatusBadge` are both thin variants of it. Only status uses a coloured dot. A live status (`Producing`, `Running`) pulses (off under `prefers-reduced-motion: reduce`). |
| **Category** (what kind of thing)             | `Finance niche`, `Custom niche`, `Fact sheet`, `Voice-over`                   | `CategoryText`: Phosphor icon + plain `Text` (`c="dimmed"`), no fill, no border                                                                                                                                                                                                                         |
| **Actor** (who does or approves)              | `You`, `Agent`                                                                | Phosphor user / robot icon only, with accessible name; no visible actor text pill.                                                                                                                                                                                                                      |
| **Gate / flow** (what the pipeline does next) | `Pause for review`                                                            | Bottom gate row per step: `Switch` centred on a `1px dashed` neutral rule when off or `2px solid` yellow rule + `HandPalmIcon` when on; its tooltip explains the consequence.                                                                                                                           |
| **Key** (ids, slugs)                          | `target-audience`                                                             | mono `Code`, only inside expanded attribute rows                                                                                                                                                                                                                                                        |

- Two dimensions never share a form on one screen (for example, a niche category is never a `Badge` pill beside a status pill or actor chip).
- The Production plan info Drawer contains the actor and gate legend; no legend sits in the page flow.
- `Badge` is reserved for status (`StatusPill`, which `EntityStatusBadge` and the job `StatusBadge` both render, and plan problem indicators); it is not the default for arbitrary small labels.

### 12.5 Every control says what happens (`RULE-explain`)

Use the first suitable step: effect-naming label, sentence control, `(i)` click/tap/Enter Popover for a short explanation or Drawer for a longer explanation, then short success toast. Never add helper paragraphs to the page flow or explain a concept twice. Never reveal a layer on casual hover. A tooltip or full-text layer is appropriate only for actually truncated content and must be deliberately activated.

---

### 12.6 Channels overview & Channel detail structure

- **Channels overview (`/channels`):**
  - Page header: `Channels` heading, `New channel` action and niche picker; omit unrequested counts and explanatory copy.
  - Channel card: avatar, name, dot status, faded expandable description and niche; omit counts.
  - Empty state: `"No channels yet"` + single `"New channel"` primary button opening the modal.
- **Channel detail (`/channels/$channelId`):**
  - Profile header (`EntityHeader`) with channel fields definition list (`Not set · Add value`), `Edit channel` button, and one inline trash `Delete channel…` icon → in-place confirm.
  - Conditional `ActivityZone` (omitted when idle; anchor links point to `#production-plan`).
  - `Production plan`: info Drawer, `Add output`, vertical Timeline, review switches and shared-grid output rows; no inline legend or unrequested counts.
  - `Asked for each series and episode` card: read-only table (`Field | Asked when a… | Filled by | Description`) + `Edit fields` button opening the series/episode attribute-table `Drawer`.
- **Preserved Stage 1 invariants:** CAS writes (`basePlan`, `baseDefinitions`) + rollback on error/`CONFLICT`, pending-to-settled action toasts for explicit writes (`useActionToast`; passive submits follow §13), draft survival across refetches + `Changed elsewhere` (`REQ-channel-019`), editor drawers close on success (DR8 supersedes round-2 arbitration A, 2026-12-22), `44px` mobile touch floor, keyboard DnD (`RULE-reorder`), zero horizontal scroll at `320px`, and both light/dark schemes at WCAG AA contrast.

## 13. Passive submit: debounce and batch (`RULE-passive-submit`)

A **passive submit** is any control whose change is saved without a submit button. The owner expects it to feel instant: no flicker, no disabled control, no toast after every click.

### Which controls are passive

| Control                            | Example (Channel detail)         | Passive?                                |
| ---------------------------------- | -------------------------------- | --------------------------------------- |
| `Switch`                           | `Pause for review` gate per step | Yes                                     |
| `SegmentedControl`                 | `AI repairs it` / `I fix it`     | Yes                                     |
| Actor toggle (`ActorChip`)         | Output row `Agent` / `You`       | Yes                                     |
| Drag / keyboard reorder            | Output rows (`RULE-reorder`)     | Yes                                     |
| Modal form `Save`, `Add`, `Create` | `Edit channel`, `Add output`     | No: explicit write, `RULE-action-toast` |
| Delete / remove with `Undo`        | Remove output, delete channel    | No: explicit write with its own toast   |

### The behaviour

1. **Optimistic now.** The control and everything derived from it (rule line, label, icon, row order, step mode) change in the same frame as the input. Its state animation (§ `D17`) plays; nothing else moves.
2. **Debounce 250 ms.** Each passive change restarts one shared timer per entity. While the owner keeps clicking, nothing is sent.
3. **One call.** When the timer fires, the write hook sends **one** request carrying the whole resulting intent (for a channel: `channels.updateOutputPlan` with every `types` approver/order change and `salvage`, plus `basePlan` = the last server-confirmed plan). Several step gates, approvers, a salvage change and a reorder made together become one write.
4. **Never blocked.** Passive controls stay enabled while a batch is in flight. A change made meanwhile is kept in the view and joins the next batch, sent after the current one settles, based on the plan that batch returned.
5. **Quiet success.** No pending toast and no success toast. The control's own state is the confirmation.
6. **Loud failure.** A failed batch (including `CONFLICT`) drops the optimistic view, shows the server's state, and raises **one** persistent error toast naming what failed (`Could not save changes: <reason>`).
7. **Flush before explicit writes.** An explicit write first sends any waiting batch and waits for it, then builds its own request from the confirmed result, so an explicit save never overwrites or conflicts with the owner's own unsent toggles. Deleting the channel discards a waiting batch instead.
8. **Flush on leave.** Unmounting the page, switching channel or hiding the tab (`visibilitychange`) sends the waiting batch at once.
9. **Reduced motion** keeps the same timing; only the visual transitions are removed.

### Implementation

- The batch lives in the feature write hook (`RULE-single-writer`): for a channel, `usePassivePlanCommit` beside `useChannelWrites`. Components call `edit(plan => nextPlan)`; they never call a mutation or set a timer themselves.
- The page renders the **view** state (server state with the pending draft applied, plus anything derived from it such as the review map), never the raw cache, while a draft exists.
- Tests drive the timer with fake timers: N passive changes inside 250 ms → exactly one request whose body has all N changes; a change during an in-flight request → a second request after the first settles; an explicit save with a waiting draft → the draft request first; a failure → server state restored plus one error toast; no toast on success.

## 14. Video dialog classifications, preview readiness & non-applicable rules (`P4-R1`–`P4-R7`)

Extends Studio desk rules for Stage 4 Video (`/channels/$channelId/series/$seriesId` `PlannedEpisodesCard`, `/episodes/$episodeId`, and `/settings`).

### Video dialog classifications (`RULE-dialog-save`)

| Dialog      | Job                       | On success                                                                                                           |
| ----------- | ------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Rework step | Trigger / creation        | Close; page toast `Rework started`; refresh `episodes.get` / `episodes.composition` and focus `EpisodeActivityZone`. |
| Edit fields | Multi-section entity edit | Close; page toast `Episode fields saved`; refresh episode fields and return focus.                                   |

- **No confirmation modal for `Cancel`:** `Cancel` on `waiting`, `producing`, or `held` episodes is reversible (`Produce` remains available on `cancelled` episodes), so it executes directly via `useActionToast` (`Cancelling episode…` → `Episode cancelled`).
- **No delete action on Episode detail:** Stage 4 has no `episodes.delete` endpoint; `EntityHeader` omits `Delete episode…`.
- **Failure behaviour:** On any failure (`CONFLICT`, validation, network), both `Rework step` and `Edit fields` stay open with the user's draft preserved, show a persistent specific error in `ToastSlot`, and re-read server state (`episodes.get` / `channels.getFieldValues`). Untouched rows in `Edit fields` follow server refreshes while dirty rows keep the owner's input (`P2-R8`).

### Preview readiness contract (`data-preview-painted`)

Extends the Playbook PR #9 readiness contract (`MovePreviewComposition` + `apps/web/visual/engine_scripts/onReady.cjs`) to `@aio/video` (`packages/video`) and `EpisodePlayer`:

1. **`EpisodePlayer` frame wrapper:** sets `data-preview-frame` and `data-preview-buffering="true|false"` (driven by `@remotion/player`'s `waiting` and `resume` events) and passes `spaceKeyToPlayOrPause={false}` so mounting the player never steals keyboard focus.
2. **`EpisodeComposition` (`@aio/video`):** root `<AbsoluteFill>` carries `data-preview-composition` and `data-preview-content`, and sets `data-preview-painted="true"` inside `useLayoutEffect` after `document.fonts?.ready` resolves once visible content and at least one `[data-beat]` marker have painted in the active frame (supporting both frame `0` and non-zero `initialFrame` stories such as `MidCutWithFillAndBeatMarker`).
3. **Shared `MovePreviewComposition` (`@aio/video`):** moving `MovePreviewComposition` into `packages/video` MUST preserve `data-preview-composition`, `data-preview-content`, and `data-preview-painted="true"` so Stage 3 Playbook visual captures continue to pass `onReady.cjs`.

### Non-applicable Studio desk patterns on Episode routes

- **No pipeline review switch (`D17`/`D18`) and no `RULE-passive-submit`:** An episode's steps and output approvers are snapshotted from the channel's output plan when each step starts (`REQ-video-005` M1); there are no per-episode pipeline gate switches, no output drag-reorder handles, and no 250 ms debounced passive writes on `/episodes/$episodeId` or `/settings`. (Reconfiguring review gates lives on `/channels/$channelId` `Production plan`.)
- **No row overflow `Menu` (`RULE-row-actions`):** `PlannedEpisodesCard` (at most `Produce` + pitch toggle), `Steps` output rows (at most `Approve` + expand toggle), and `Cuts` rows (expand toggle + `Move` link) each have ≤ 2 actions and never render a 3-item `Menu`.
- **Route & status decisions (`P4-R1`–`P4-R7`):** `/episodes/$episodeId` syncs `UI.channelSwitcher` and `UI.seriesNav` after `episodes.get` resolves (`P4-R1`); `PlannedEpisodesCard` and `EpisodeDetailPage` share one dot-form status pill (`Planned`, `Waiting · Nth in line` / `Waiting`, `Producing`, `Waiting for review`, `Failed`, `Cancelled`, `Done`; `P4-R2`); `PlannedEpisodesCard` rows use a flat sibling grid (`P4-R3`); `Download draft` shows when `content.draft.path` exists and `status` is `proposed` or `approved` (`P4-R6`); `episode` runs use `runs.kind = 'episode'` + `episodeId` and are refused with `CONFLICT` on `jobs.approve`/`jobs.cancel`, with `JobDetailPage` showing `Open episode` (`P4-R7`).
