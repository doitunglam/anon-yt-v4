# UI & UX Style Guide (`anon-yt-v4`)

Place feature pages in `page/<Page>/`, components in `components/`, editors in `modals/`, hooks in `hooks/`, pure logic in `model/`, and page-level visual stories in `stories/`. A unit with companion files has its own folder and `index.ts` entry point; component tests, stories and CSS stay beside the target. Shared UI groups are `primitives/`, `status/`, `feedback/`, `overlays/`, `theme/` and `lib/`; features import only from `shared/ui/index.ts`.

Prescriptive design, layout, component, copy, accessibility, and testing standard for `apps/web` (`@aio/web`). Built on **Mantine UI** (`@mantine/core` 9.x, `@mantine/hooks`, `@mantine/notifications`, React 19) with mobile-first responsiveness and light/dark colour scheme support.

Every page and component change MUST satisfy the rules in [AGENTS.md](../AGENTS.md#ui-rules) and pass [docs/ui-checklist.md](ui-checklist.md) on the rendered page.

---

## 1. Principles

1. **One job per page, one primary action per view.** Every route answers a single owner question. At most one `Button` in a view uses `variant="filled"` (primary); peer actions use `variant="default"`, `variant="light"`, or `variant="subtle"`. More than three secondary actions collapse into a `Menu`.
2. **Order by importance.** What the owner scans first sits top and leading; entity identity leads a row, while status, counts, and actions trail. Visual order matches DOM order (never reorder with CSS `order` or `flex-row-reverse`).
3. **Group with space, not lines.** The gap between distinct groups MUST be at least 2× the gap within a group (for example `gap="xs"` inside a group and `gap="md"` or `gap="lg"` between groups). Use `Divider` only where space alone cannot separate sections. Never nest a `Card` inside another `Card`.
4. **Detail one layer down.** Main pages display scannable summary cards (each ≤ 1 viewport tall on desktop). The page's one **primary workspace card** — the card where the owner does the page's job, e.g. `Production plan` on `/channels/$channelId` — may be up to 1.2 × the viewport height (`<= 1080px` at `1440×900`, `stress` profile included); it keeps itself in that bound by collapsing long lists (a step with more than 3 outputs shows 3 rows + `Show N more in <Step>`, `REQ-channel-030` M7). _(Amended 2026-12-03, coordinator decision: Production plan is the primary workspace.)_ Detailed editors, forms, and inspections open in a height-constrained `Modal` overlay or a `Tabs` / `Collapse` / `Popover` layer on that page.
5. **Every state says what's true and what's next.** Empty states name what is missing and offer the single action that fills it. Failures name what failed and how to recover. Pending writes disable conflicting controls (`REQ-channel-018`) and show live progress.
6. **No explainer paragraphs; every control says what happens** (`RULE-explain`, §12.5). Labels name things and no helper paragraph sits in the page flow. A control whose effect is not obvious from its label states its consequence through the §12.5 ladder: a label that names the effect, a sentence control, a consequence `Tooltip`, or an info `Popover` beside a section title. If a format needs explaining, use a structured control (for example `Select`, `SegmentedControl`, or add/remove rows) instead of free-text instructions. _(Amended 2026-12-02, owner review round 3: "what happens when I change order?")_
7. **One name per thing.** Use one noun per entity and one verb per action across navigation, page headings, buttons, badges, and toasts. If a button says `Approve`, its badge says `Approved` and its toast says `Approved`.
8. **Nothing hidden without a cue.** Collapsed content shows a trigger with a count; truncated text exposes its full value via `title`, `HoverCard`, or its detail overlay.

---

## 2. Theme & Tokens

All visual tokens live in **one** file: `apps/web/src/shared/ui/theme/theme.ts`, exported as `theme = createTheme({ ... })` and passed to `<MantineProvider theme={theme} defaultColorScheme="auto">`.

- **Never** hard-code hex colours, `rgb()`, or pixel colour values in components, `style={{}}`, or CSS modules. Use Mantine colour props (`color="blue"`, `c="dimmed"`) or Mantine CSS variables (`var(--mantine-color-*)`, `var(--mantine-spacing-*)`, `var(--mantine-radius-*)`).
- **Light and dark schemes:** Mantine handles both schemes automatically via `data-mantine-color-scheme` when components use theme tokens and `var(--mantine-color-*)`. Never write separate manual `.dark` overrides.

### Colour Scheme (light & dark)

Light and dark are both first-class (`RULE-color-scheme`). The scheme belongs to Mantine alone; no stylesheet may declare its own:

1. **Provider:** `<MantineProvider theme={theme} defaultColorScheme="auto">` in `apps/web/src/main.tsx` (and `.storybook/preview.tsx`). `auto` follows the OS through `data-mantine-color-scheme` on `<html>`; the choice is persisted by Mantine's stock localStorage manager under `mantine-color-scheme-value`.
2. **Pre-paint:** `apps/web/index.html` carries the inline equivalent of `<ColorSchemeScript defaultColorScheme="auto" />` in `<head>`, before the module script: it reads `mantine-color-scheme-value` (or the OS preference) and sets `data-mantine-color-scheme` on `<html>`. Keep that script's key and logic in step with Mantine's `ColorSchemeScript`; remove it and the first paint flashes the wrong scheme.
3. **Toggle:** the `AppShell` header holds one `ActionIcon` (`variant="default"`, 44×44 below `sm`) on the right. It reads `useComputedColorScheme('light')` for the current _computed_ scheme and calls `setColorScheme(...)` from `useMantineColorScheme()`; `auto` can mean light or dark, so never branch on `colorScheme` alone. The icon is Tabler `IconSun`/`IconMoon`; the accessible name is the fixed `Toggle colour scheme` (`UI.colorSchemeToggle`), so state is shown by the icon only, never by renaming the control.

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
| **Warning** | `yellow`                            | `Needs you` status dot, review pause gate band, dirty-conflict notice (`Changed elsewhere`)                                |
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
- **Component defaults in `theme.ts`:**
  - `Button`: `defaultProps: { size: 'sm', radius: 'xs' }` (override to `mih={{ base: 44, sm: 'auto' }}` on mobile touch actions)
  - `Card`: `defaultProps: { withBorder: true, padding: 'md', radius: 'md' }` (no resting `shadow`)
  - `TextInput`, `Textarea`, `Select`: `defaultProps: { size: 'sm', radius: 'sm' }`
  - `Modal`: `defaultProps: { radius: 'lg' }`
  - `Badge`: reserved for status (`EntityStatusBadge` dot pill; see §12.4)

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

| Job                         | Mantine Component                                                                                                    | Rules & Variants                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Entity profile header**   | `EntityHeader` (`Card` + `Avatar` + `Title order={1}` + `EntityStatusBadge` + `CategoryText` + field list + actions) | Avatar tile (initials), `<h1>`, dot-form `EntityStatusBadge`, category/meta line, description, read-only definition list of entity-level custom fields (`Not set · Add value` opens edit `Modal` focused on that row), one visible `Edit <entity>` button (`Modal`), and a `⋯` `Menu` holding `Delete <entity>…` (which triggers in-place confirm `Confirm delete` + `Cancel`)                                                                                                                              |
| **Summary card**            | `Card withBorder padding="md"`                                                                                       | Header with `Title order={2}` + optional `InfoTip` `(i)` + tabular meta counts + action trigger; no resting drop shadow                                                                                                                                                                                                                                                                                                                                                                                     |
| **Status pill**             | `StatusPill` (neutral pill + coloured dot + word)                                                                    | Reserved form for status (`EntityStatusBadge` for entities, `StatusBadge` for job runs — both render `StatusPill`); always carries a visible word + coloured dot (a live status pulses, off under reduced motion); `Setup` opens refusal `Popover` on hover/focus/tap                                                                                                                                                                                                                                        |
| **Category item**           | `CategoryText` (Tabler icon + `Text c="dimmed"`)                                                                     | Encodes entity niche, output kind, language, or meta category — plain icon + text, no pill fill, no border (`RULE-token-forms`)                                                                                                                                                                                                                                                                                                                                                                             |
| **Actor chip**              | `ActorChip` (round `Avatar` + label, button when interactive)                                                        | Encodes who acts or signs off (`You` = filled ink avatar; `Agent` = outlined/neutral avatar); clickable toggle carries consequence `Tooltip` (`RULE-token-forms`, `RULE-explain`)                                                                                                                                                                                                                                                                                                                           |
| **Info trigger**            | `InfoTip` (`ActionIcon` `IconInfoCircle` + `Tooltip`/`Popover`)                                                      | 22px (`44×44px` hit target on `< sm`) `(i)` beside section titles, attribute column headers, and profile field labels (`RULE-explain`)                                                                                                                                                                                                                                                                                                                                                                      |
| **Ordered pipeline**        | `Timeline` + `Timeline.Item` + `@hello-pangea/dnd` + `SegmentedControl`                                              | Vertical `Timeline` with 32px Tabler `bullet` sharing the step title's 32px line box; `SegmentedControl` (`Pause for me` / `Keep going`) in step header; full-width gate band after each step; shared CSS grid rows (`grip · kind icon · name · kind text · actor chip · ⋯ menu`); DnD + keyboard + `Move up`/`Move down` in row `Menu`                                                                                                                                                                     |
| **Attribute table**         | `AttributeTable` (`Box` CSS grid + inline `TextInput` / `Textarea autosize` + row `Menu`)                            | Inline table inside edit `Modal` (`Name · Description · Value · ☰` for channel fields; `Name · Description · Asked when · Filled by · ☰` for series/episode fields); `+ Add field` last row, `Enter`-to-add, soft `Remove` with `Undo`, `Expand`/`Collapse` (kind, mono `Code` key, long value), changed-row accent edge, unsaved footer count, and preset suggestion chips underneath; stacks below `sm`                                                                                                 |
| **Aspect switcher**         | `Tabs` (`Tabs.List`, `Tabs.Tab`, `Tabs.Panel`)                                                                       | Multi-aspect switcher inside a card or modal when genuine tabs are needed                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **Detail / editor overlay** | `Modal` (`fullScreen={isMobile}`)                                                                                    | One shared `EditorModal` frame (labelled header, named close control, reserved toast band, scrollable body, footer); long forms and entity edits stay one `<form>` inside `Modal`; dirty close confirms in place (`Discard changes` / `Keep editing`); never use `Modal` for delete confirmation                                                                                                                                                                                                            |
| **Side inspector**          | `Drawer`                                                                                                             | Only for non-modal supplementary lists/logs if `Modal` is unsuitable                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **Inline detail / preview** | `Popover` / `HoverCard`                                                                                              | `Popover` for interactive/structured detail & tap-safe `(i)` info; `HoverCard` for read-only truncation/preview                                                                                                                                                                                                                                                                                                                                                                                             |
| **Consequence tooltip**     | `Tooltip` (`openDelay={350}`, `events={{ hover: true, focus: true, touch: true }}`)                                  | One-sentence consequence tip on drag handles, actor toggles, gate options, salvage options, and every icon-only button; never repeats the label (`RULE-explain`)                                                                                                                                                                                                                                                                                                                                            |
| **Expandable list**         | `Collapse` + `Button variant="subtle"`                                                                               | Trigger shows item count (`Show N more`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **Overflow / row actions**  | `Menu` (`Menu.Target`, `Menu.Dropdown`, `Menu.Item`)                                                                 | Single `⋯` `Menu` for header secondary actions (`Delete <entity>…`), pipeline row actions (`Edit brief and checks`, `Move up`, `Move down`, `Remove from plan`), and attribute row actions (`☰`); never ≥ 3 icon buttons in a row                                                                                                                                                                                                                                                                          |
| **Form inputs**             | `TextInput`, `Textarea` (`autosize`), `Select`, `SegmentedControl`, `Switch`                                         | Always provide visible `label` prop (or column header + `aria-label` inside an attribute table); `placeholder` is never a substitute for `label`                                                                                                                                                                                                                                                                                                                                                            |
| **Buttons**                 | `Button` / `ActionIcon`                                                                                              | Primary: `variant="filled"`; Secondary: `variant="default"` or `variant="light"`; Subtle: `variant="subtle"`; Destructive confirm: `color="red" variant="filled"`                                                                                                                                                                                                                                                                                                                                           |
| **Confirm in place**        | Two-step `Button` swap (`Delete channel…` → `Confirm delete` + `Cancel`)                                             | Button-over-button in place, never a confirmation `Modal`. Keep `Confirm delete` immediately clickable (no artificial timer lock) so fast keyboard/automated flows work                                                                                                                                                                                                                                                                                                                                     |
| **Empty state**             | `Paper withBorder p="lg"` + `Stack align="center" gap="xs"`                                                          | Title naming the empty state + single action `Button`; no explainer paragraph                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **Loading state**           | `Skeleton` (for layout shape) or `Loader size="sm"` (inline)                                                         | Preserve card/row dimensions so arriving data causes no layout shift                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **Error state**             | `Alert color="red" variant="light"`                                                                                  | Names what failed and offers recovery (`Retry` button when applicable)                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **Toasts**                  | `@mantine/notifications` (`Notifications` + `notifications.show`/`update`)                                           | Wrapped behind `apps/web/src/shared/ui/feedback/useActionToast/useActionToast.ts`; a page-level toast renders top-right below `AppShell.Header`, and a toast raised from inside an editor `Modal` renders in that dialog's reserved status band directly under its header (`ToastSlot` inside `EditorModal`, so it takes layout space and never covers a control); pending toast updates in place to domain consequence success copy (auto-dismiss 5s) or error (`autoClose: false`, stays until dismissed) |

Every clickable element answers the pointer and keyboard via `ClickableCard`, `BadgeButton`, `ActorChip`, `InfoTip`, `IconAction`, or stock Mantine interactive components (`Button`, `NavLink`, `Tabs.Tab`, `SegmentedControl`) — see [§8 Interaction States](#8-interaction-states-hover-focus-pressed-disabled) and [§9 Layers](#9-layers-progressive-disclosure). Do not invent custom hover animations or per-page hover CSS.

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

- **Sentence case** everywhere: headings, tabs, buttons, status pills, and toasts (`New channel`, `Save changes`, `Production plan`, `Episodes no longer wait after Script`).
- **Verb-first buttons:** Start action buttons with a verb and name the object when ambiguous (`Create channel`, `Save changes`, `Save fields`, `Delete channel…`, never `OK` or `Submit`).
- **Parallel status copy & domain consequences (`RULE-explain`):** Pending uses `…` (`Saving…`, `Creating channel…`, `Deleting channel…`); settled states drop it and state the domain consequence (`Channel saved`, `<name> created`, `Episodes now wait for you after <Step>`, `Channel deleted`) rather than bare `"Saved"`. Never use `"successfully"`, `"Please"`, `"Oops"`, or `"!"`.
- **Errors are specific:** Show `<prefix>: <server reason>` in the toast or `Alert`. Never `"Something went wrong"`.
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

Every interactive control must communicate affordance and state through consistent, token-backed visual feedback (`[RULE-hover-feedback]`).

- **Why:** Clear signifiers and state layers reduce guesswork and error rates (NN/g _Affordance & Signifiers_; Material 3 _State layers_; Apple HIG _Feedback_); visible focus and adequate targets satisfy WCAG 2.2 SC 2.4.7 (_Focus Visible_), 2.4.11 (_Focus Not Obscured_), and 2.5.8 (_Target Size Minimum_ ≥ 24×24px, with ≥ 44×44px on `< sm`).

### State requirements

| State        | Requirement                                                                                                                | Tokens / Mechanism                                                                                                  |
| ------------ | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| **Hover**    | `cursor: pointer` + visible surface/border/elevation change on `@media (hover: hover)` only (never sticky on touchscreens) | PostCSS `@mixin hover` (`postcss-preset-mantine`); `var(--mantine-color-default-hover)`, `var(--mantine-shadow-xs)` |
| **Focus**    | High-contrast `:focus-visible` ring on keyboard navigation; never obscured by sticky headers (WCAG 2.4.11)                 | Mantine stock `:focus-visible` (`outline: 2px solid var(--mantine-color-cobalt-filled)`); never `outline: none`     |
| **Pressed**  | Immediate tactile feedback on `:active` (and on `@media (hover: none)` via `@mixin hover`)                                 | Subtle surface shift or `transform: translateY(1px)` (disabled under `prefers-reduced-motion: reduce`)              |
| **Disabled** | `cursor: not-allowed` / `default`, reduced opacity, no hover or pressed response (`disabled` attribute)                    | Mantine `disabled` prop and `&:disabled` / `&[data-disabled]` tokens                                                |

### Motion & reduced motion

- Mantine's `respectReducedMotion: true` (default in `MantineProvider`) disables component transitions when `prefers-reduced-motion: reduce` is active.
- CSS modules MAY transition only `background-color`, `border-color`, and `box-shadow` (duration `120ms ease`), **never** `transition: all`, and MUST wrap any transform/transition in `@media (prefers-reduced-motion: reduce) { transition: none; transform: none; }`.

### Shared clickable components (`apps/web/src/shared/ui/`)

The full list of shared exports (components, hooks, API utilities) is the catalog in [`apps/web/src/shared/README.md`](../apps/web/src/shared/README.md); read it before writing any helper.
Channel detail cache changes and refreshes go through `useChannelWrites`, and both field editors share `useAttributeTableDraft` for their row state and actions.

Pages never write per-page hover CSS. Use these shared wrappers alongside stock `Button`, `NavLink`, and `Tabs.Tab`:

1. **`ClickableCard`** (`apps/web/src/shared/ui/primitives/ClickableCard/ClickableCard.tsx` + `ClickableCard.module.css`):
   - Renders a Mantine `Card` whose entire surface answers the pointer (`cursor: pointer`) when hovered (`@mixin hover`: `background-color: var(--mantine-color-default-hover)`, `border-color: light-dark(var(--mantine-color-gray-5), var(--mantine-color-dark-3))`, `box-shadow: var(--mantine-shadow-xs)`), presses on `:active`, and shows a `:focus-visible` ring (`:has(:focus-visible)` or polymorphic trigger).
   - Holds the card's primary trigger (`UnstyledButton` or `<Link>`) so keyboard users navigate with `Enter`/`Space` and screen readers see one clear interactive element.
2. **`BadgeButton`** (`apps/web/src/shared/ui/primitives/BadgeButton/BadgeButton.tsx` + `BadgeButton.module.css`):
   - Renders a clickable status pill (`EntityStatusBadge` when detail/refusal is attached) as a native `<button type="button">` with `cursor: pointer`, `@mixin hover` background (`var(--mantine-color-default-hover)`), `:active` pressed state, `:focus-visible` ring, and ≥ 24×24px hit area (`44px` min-height on `< sm`).
   - Under `RULE-token-forms`, `Badge` / `BadgeButton` is reserved for entity status; use `ActorChip` for actor toggles and `CategoryText` for non-interactive categories.
3. **`IconAction`** (`apps/web/src/shared/ui/primitives/IconAction/IconAction.tsx`):
   - Composes Mantine `Tooltip` around `ActionIcon` with `events={{ hover: true, focus: true, touch: true }}`, `withArrow`, `multiline`, `maw={280}`, `openDelay={350}`, an explicit `aria-label` naming the action, and a `tooltip` (or `label`) carrying the consequence tip (`RULE-explain`).
   - Ensures every icon-only button reveals its consequence or action name on pointer hover, keyboard focus, and touch (WCAG 1.4.13) and keeps `44×44px` on `< sm`.
4. **`ActorChip`** (`apps/web/src/shared/ui/primitives/ActorChip/ActorChip.tsx` + `ActorChip.module.css`):
   - Renders the round `Avatar` + word token for `You` (filled ink avatar) or `Agent` (outlined/neutral avatar) (`RULE-token-forms`). When `onClick` is supplied (such as an output approver toggle), renders as a `<button type="button">` wrapped in a consequence `Tooltip` (`openDelay={350}`, hover/focus/touch) with `cursor: pointer`, `@mixin hover`, `:active`, `:focus-visible`, and `44px` mobile touch floor.
5. **`CategoryText`** & **`InfoTip`** (`apps/web/src/shared/ui/primitives/CategoryText/CategoryText.tsx`, `apps/web/src/shared/ui/primitives/InfoTip/InfoTip.tsx`):
   - `CategoryText` renders a Tabler icon + plain dimmed `Text` (`Group align="center" gap={6}`) with no pill fill or border (`RULE-token-forms`, `RULE-align`).
   - `InfoTip` renders a 22px (`44×44px` touch target on `< sm`) `IconInfoCircle` trigger opening a `Popover` on click/tap and a `Tooltip` on hover/focus (`openDelay={350}`) beside section titles, attribute column headers, and profile field labels (`RULE-explain`).

---

## 9. Layers (progressive disclosure)

Keep overview and detail cards scannable by moving secondary, overflow, and long-list content into Mantine's progressive-disclosure layers (`[RULE-layers]`).

- **Why:** Deferring secondary detail reduces cognitive load and error rates (NN/g _Progressive Disclosure_). Every hover/focus layer must be **dismissible** (`Escape`), **hoverable** (pointer can move onto the dropdown), and **persistent** until dismissed (WCAG 2.2 SC 1.4.13), and **must have a focus or tap equivalent** because touch devices have no hover.

### Layer map

| Content kind                                         | Mantine Layer                        | Rules & Keyboard / Touch Equivalent                                                                                                         |
| ---------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| **Icon-only labels & control consequence tips**      | `Tooltip` (`IconAction` / `Tooltip`) | `openDelay={350}`, `events={{ hover: true, focus: true, touch: true }}`, `multiline`, `maw={280}`; never repeats the label (`RULE-explain`) |
| **Section, column, or profile field explanation**    | `InfoTip` (`Popover` + `Tooltip`)    | `IconInfoCircle` trigger beside section titles, table column headers, and profile field labels; tap opens `Popover`, `Escape` closes        |
| **Read-only preview / full value of truncated text** | `HoverCard`                          | `events={{ hover: true, focus: true, touch: false }}`, `closeOnEscape`, hoverable dropdown; touch opens full detail route/modal             |
| **Interactive or structured detail on demand**       | `Popover`                            | Triggered by click/tap (`BadgeButton` for `Setup` refusal, `InfoTip`), `withArrow`, `closeOnEscape`, `returnFocus`                          |
| **Long lists (> 3 items) or optional inline groups** | `Collapse` + `useDisclosure`         | Trigger `Button variant="subtle"` shows exact count (`Show N more` / `Show less`)                                                           |
| **Overflow & row actions**                           | `Menu`                               | Single `⋯` (header, pipeline row) or `☰` (attribute row) `Menu`; never ≥ 3 icon buttons in a row; arrow-key nav, `Escape` returns focus    |
| **Alternative views within one card or overlay**     | `Tabs`                               | `Tabs.List`, `Tabs.Tab`, `Tabs.Panel`; arrow-key tab switching when a surface has genuine multi-aspect tabs                                 |
| **Ordered pipeline**                                 | `Timeline`                           | Vertical `Timeline` with 32px Tabler `bullet` sharing step title line box, `SegmentedControl` in header, gate band after each step          |
| **Detailed editor, entity edit, or creation form**   | `Modal`                              | `fullScreen={isMobile}` below `sm`, `mah="75dvh"` scrollable body; **one `Modal` at a time** unless `Modal.Stack` (`useModalsStack`)        |
| **Non-modal supplementary logs or side inspector**   | `Drawer`                             | Only when `Modal` is unsuitable (never for forms or delete confirmation)                                                                    |
| **Destructive confirmation**                         | In-place `Button` swap               | Button-over-button (`Delete channel…` in header `⋯` `Menu` → `Confirm delete` + `Cancel` in header); **never** a `Modal`                    |

### Depth & stacking limits

- **Max depth = 2:** Page → one layer (`Modal`, `Popover`, `HoverCard`, `Menu`, or `Collapse`). Never nest a `Modal` inside another `Modal` without `Modal.Stack` + `useModalsStack`, and never open a `Popover` from inside a `HoverCard`.
- **Hover layers on touch:** Because touchscreens have no hover, never put essential actions or irreplaceable text solely inside `HoverCard` or `Tooltip`. Either provide a click/tap `Popover`, a `Collapse` trigger, or navigation to the detail view/modal.

---

## 10. Use the whole library

Use the full Mantine toolkit before hand-rolling any form, hook, markup, style, or shared component (`[RULE-mantine-full]`). Keep every registered element identity (`role + accessible name` / `data-testid` in `specs/changes/channel/ui-ids.md` and `apps/web/src/shared/ui/lib/test-ids.ts`) unchanged.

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
| **Notifications**      | `@mantine/notifications`: `Notifications`, `notifications.show`, `notifications.update`                                  | Wrapped behind `apps/web/src/shared/ui/feedback/useActionToast/useActionToast.ts`               |
| **Server state**       | `@orpc/tanstack-query`: `orpc.<router>.<proc>.queryOptions()`, `.mutationOptions()`, `.key()` (via `useApi()`)           | `RULE-orpc-query`: never `client.*` in features/routes, never string query keys                 |
| **Editor dialogs**     | `apps/web/src/shared/ui/overlays/EditorModal/EditorModal.tsx` (wraps `Modal`)                                            | Owns `fullScreen` below `theme.breakpoints.sm`; never repeat a breakpoint literal in a page     |
| **Theming / defaults** | `@mantine/core`: `createTheme`, `Component.extend({ defaultProps, classNames, styles, vars })`                           | Configured once in `apps/web/src/shared/ui/theme/theme.ts`                                      |
| **Custom components**  | `@mantine/core`: `factory`, `polymorphicFactory`, `useProps`, `useStyles`, `createVarsResolver`                          | Follow `mantine-custom-components` with `BoxProps`, `StylesApiProps`, and `ElementProps`        |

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

1. **Profile header (`EntityHeader`):** avatar tile (initials), `<Title order={1}>`, one derived dot-form `EntityStatusBadge`, category/meta line (`CategoryText` items: e.g. `Finance niche`, language, `14 outputs per episode`), read-only description, a read-only definition list of every entity-level custom field with its value (`Not set · Add value` opens `Edit <entity>` focused on that row's `Value` cell; `(i)` `InfoTip` shows the field description), one visible `Edit <entity>` button (`Modal`), and a `⋯` `Menu` holding `Delete <entity>…` (which triggers in-place `Confirm delete` + `Cancel` in the header).
2. **Activity zone:** directly under the profile header; shows live running, queued, waiting-for-you, or failed work with task name, step, and recovery action (linking `#production-plan` on Channel detail). **Omitted completely when idle** (never render a `"Nothing in production"` placeholder).
3. **Read-only workspace cards:** scannable cards (`Production plan` vertical `Timeline`, and `Asked for each series and episode` read-only table on Channel detail); all edits open in a `Modal` (`fullScreen` below `sm`). Closing an edit `Modal` with a dirty draft confirms in place (`Discard changes` / `Keep editing`).

```text
375px (mobile)                             1440px (desktop)
+-------------------------------------+    +---------------------------------------------------------------------+
| [AA] Anon Analyst   (● Ready)       |    | [AA] Anon Analyst  (● Ready)                  [Edit channel] [⋯]    |
|  [chart] Finance niche · English    |    |      [chart] Finance niche · [lang] English · [stack] 14 outputs    |
|  [stack] 14 outputs per episode     |    |      Plain-English breakdowns of public filings...                  |
|  Plain-English breakdowns...        |    |      -------------------------------------------------------------  |
| [Edit channel] [⋯]                  |    |      Target audience (i)    Disclaimer tagline (i)  Sponsor... (i)  |
| ----------------------------------- |    |      Retail investors...    Not financial advice.   Not set · Add   |
| Target audience (i)                 |    +---------------------------------------------------------------------+
| Retail investors, 25–40...          |    | Activity zone (omitted completely when idle)                        |
| Sponsor policy (i)                  |    +---------------------------------------------------------------------+
| Not set · Add value                 |    | Production plan (i)   14 outputs · 3 review pauses                  |
+-------------------------------------+    |   If an output fails its checks [AI repairs it | I fix it] [+ Add]  |
| Activity zone (omitted if idle)     |    |   Legend: (You) (Agent) = who signs off · [||] = pipeline pauses    |
+-------------------------------------+    |   [icon] Topic 1 output             [Pause for me | Keep going]     |
| Production plan (i)                 |    |     :: [icon] Series plan                 (You) [⋯]               |
|  14 outputs · 3 review pauses       |    |     [|| Pipeline pauses here until you review Topic --------]     |
|  [AI repairs it | I fix it] [+ Add] |    +---------------------------------------------------------------------+
|  [icon] Topic  [Pause | Keep going] |    | Asked for each series and episode (i)               [Edit fields]   |
|    :: [icon] Series plan (Y) [⋯]    |    |   Field       | Asked when a…     | Filled by | Description         |
+-------------------------------------+    +---------------------------------------------------------------------+
| Asked for each series and episode   |
|  [Edit fields]                      |
|  Field | Asked when | Filled by     |
+-------------------------------------+
```

### Status vocabulary (`RULE-entity-header`, `RULE-token-forms`)

Each entity spec defines its derived status vocabulary (no new storage). One shared `EntityStatusBadge` (neutral pill + coloured status dot + word) and one status→colour map in `apps/web/src/shared/ui/status/EntityStatusBadge/EntityStatusBadge.tsx` serve both detail profile headers and list cards (`EntityStatusBadge` uses `BadgeButton` + `Popover` with hover/focus/tap parity when details such as a plan refusal must stay reachable):

| Semantic state    | Dot Colour (`theme`) | Channel label | Usage                                                               |
| ----------------- | -------------------- | ------------- | ------------------------------------------------------------------- |
| Waiting for owner | `yellow`             | `Needs you`   | `waitingCount > 0` (wins over all other states)                     |
| Active work       | `cobalt` (pulses)    | `Producing`   | `activity.producing` is `true` (dot pulse off under reduced motion) |
| Valid & idle      | `teal`               | `Ready`       | `planValid === true` and idle                                       |
| Incomplete setup  | `red`                | `Setup`       | `planValid === false` (refusal text in hover/focus/tap `Popover`)   |

### Pipelines and reordering (`RULE-pipeline-steps`, `RULE-align`)

- Render ordered pipelines as a vertical Mantine `Timeline` (`bullet` = 32px Tabler icon per step sharing the step title's 32px line box; step header right-aligns a `SegmentedControl` `Pause for me` / `Keep going`; never a numbered `1. 2. 3.` list).
- Render a full-width gate band after each step:
  - paused: `Pipeline pauses here until you review <Step>`
  - flowing (non-final): `Continues to <Next> automatically`
  - flowing (final step): `Episode is published without a final review`
- Render output rows with one shared CSS grid column template (`grip · kind icon · name · kind text · actor chip · ⋯ menu`); hide kind text when it equals the output name while preserving column width.
- Reorder items inside a step (or cross-step for `'any'`-step kinds such as `document`) with `@hello-pangea/dnd`:
  - Each item has an `IconAction` drag handle (`IconGripVertical`, `aria-label="Reorder <name>"`), keyboard DnD (`Space` + arrows), **and** a non-drag alternative (`Move up` / `Move down` inside the single `⋯` row `Menu`, WCAG 2.5.7, alongside `Edit brief and checks` and `Remove from plan`).
  - Fixed-step kinds drop only within their own step; `'any'`-step kinds may move between steps.
  - Output order within a step is **production order** (top to bottom) and applies to episodes that have not reached that step yet.
  - Every reorder saves through the CAS write (`basePlan`), shows the pending toast settling to consequence copy, and rolls back to server order on error or `CONFLICT`.

### Presets per type (`RULE-type-presets`, `RULE-attribute-table`)

- Every typed entity (`channel` niche, later `series`/`episode` types) seeds its initial configuration and custom fields from a per-type preset on `create`.
- Each attribute-table editor (`Channel fields` inside `Edit channel` `Modal`, and `Series & episode fields` inside `Edit fields` `Modal`) renders one-click **preset suggestion chips** directly under the table (`Suggested for Finance channels: + House tone`, etc.) for any preset definition whose `key` is not currently active on that level. Clicking a chip adds or restores the preset definition by `key` without duplicating existing keys, persisted via `channels.setFieldDefinitions` with `baseDefinitions` CAS on save.

---

## 12. Taste, Alignment, Explanation & Token Forms ("Studio desk")

Approved from owner review round 3 (2026-12-02). Visual and interaction reference: [docs/ui-proposals/studio-desk.html](ui-proposals/studio-desk.html) (static prototype; its copy, structure, and interactions are the target UX implemented with stock Mantine 9 components and theme tokens).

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
- **Scale:** `h1` `32px/1.1` weight `750` tracking `-0.025em`; `h2` `19px/1.25` weight `650`; `h3` `16px` weight `650`; body `15px/1.5`; meta `13px`. Nothing under `12.5px`: the type floor covers meta lines, legends, step counts, gate bands, `SegmentedControl` labels, table headers, footer counts and plan-problem badges, and is checked on the rendered page by the oracle `expectMinFontSize(page, label, { minPx: 12.5 })` (`apps/web/e2e/support/oracles.ts`, `REQ-channel-036.S4`). Sentence case everywhere (`Production plan`, not `Outputs & Review Map`).
- **Radius family ("soft"):** `6px` (controls), `10px` (rows, inputs), `14px` (cards), `18px` (modals, large avatar tiles).
- **Subject details as content:** each channel has an avatar tile (initials); each output kind has its own Tabler icon (`IconMicrophone` voice-over, `IconMovie` video, `IconScissors` cut renders, `IconPhoto` thumbnail, `IconFileText` script/document, `IconFileSearch` fact sheet, `IconPaperclip` clippings, `IconList` series plan / shot list, `IconRoute` moves, `IconBox` package, `IconDeviceMobile` shorts); counts speak the domain (`14 outputs per episode`, `3 review pauses`).
- **Banned (slop list):** grey pills for everything; all-caps micro-badges; a card per paragraph; resting drop shadows on cards; decorative gradients (the avatar tile is the only gradient); three or more icon buttons in a row (use a row `Menu`); emoji; violet/lavender accents.

### 12.2 One grid per list, one line box per icon (`RULE-align`)

- **Icon + label pairs:** the icon box height equals the label's line box and both centre on it (`Group align="center" gap="xs"`, icon `size` = line height − 4px). Never align an icon to the top of a multi-line block or to a container that also holds controls.
- **Timeline:** the step `bullet` and the step title share one `32px` line box (`bulletSize={32}`, title `line-height: 32px`); step controls sit on the same line, right-aligned. The vertical rail starts below the bullet.
- **Repeated rows share one column template** (CSS grid via a `*.module.css` class): `grip (24px) · kind icon (28px) · name (1fr) · kind (150px, hidden below sm) · actor (112px) · menu (34px)`. Every column lines up down the whole card, whatever the name length. A column that is empty in one row (e.g. kind text hidden when equal to output name) keeps its width.
- **Edges:** card header, legend, timeline, and table share the card's inner padding; nothing indents by its own ad-hoc margin.
- **Automated + visual check:** bounding-box oracle `expectAlignment` checks bullet centre-y == title centre-y (`±1px`), icon centre-y == label line-box centre-y (`±1px`), and repeated row column left-edges match (`±1px`) across rows at `1440` and `768` (`docs/ui-checklist.md` H2 + charter `CH-H2`).

### 12.3 Identity at the top; attributes edited as a table (`RULE-entity-profile`, `RULE-attribute-table`)

**Profile header (`RULE-entity-profile`).** The entity header is the entity's identity card: avatar tile (initials), name (`<h1>`), dot-form status pill (`EntityStatusBadge`), category/meta line (`Finance niche` / `Custom niche`, language, `N outputs per episode`), description, then a definition list of every **entity-level** custom field with its value (channel fields on a channel). This replaces the separate "Description & channel values" and "Custom fields" cards. An empty value reads `Not set · Add value`; clicking `Add value` opens `Edit channel` focused on that row's `Value` input. Each field label carries an `(i)` `InfoTip` (`Popover`/`Tooltip`) with the field's description (`instruction`). `Edit channel` is the one visible header action; `Delete channel…` lives inside the header `⋯` `Menu` and triggers the in-place `Confirm delete` + `Cancel` swap in the header.

**Attribute table (`RULE-attribute-table`).** Key–value collections (channel fields in `Edit channel`, series/episode fields in `Edit fields`) are edited inline as a structured table inside a `Modal`:

- **Channel fields mode** (inside `Edit channel` `Modal`, below `Basics`: `Channel name`, `Language`, `Description`):

| Column            | Content                                                                                                                                                                                    |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `#`               | row index (`tabular-nums`)                                                                                                                                                                 |
| Name              | field label (`Textarea autosize`, borderless until hover/focus; auto-growing multi-line input like `Description` and `Value` so the full field name wraps and stays visible while editing) |
| Description `(i)` | field `instruction`, written for agents (`Textarea autosize`)                                                                                                                              |
| Value `(i)`       | this channel's value (`Textarea autosize`; `lines` keeps multi-line newlines)                                                                                                              |
| `☰`              | row `Menu`: `Expand` / `Collapse` (kind `Short text`/`List, one item per line`, read-only mono `Code` key, full multi-line value), `Move up`, `Move down`, `Duplicate`, `Remove`           |

- **Series & episode fields mode** (opened from the `"Asked for each series and episode"` card's `Edit fields` button, replacing the tabbed `Custom fields` `Modal`): uses the exact same attribute-table component with columns `# · Name · Description (i) · Asked when (Series / Episode) · Filled by (You / Agent) · ☰` (with `Expand` exposing kind and mono `Code` key). Channel fields always stay `filledBy: "owner"` (contract unchanged).
- **Table mechanics (both modes):**
  - `Name` uses `Textarea autosize` (just like `Description` and `Value`), wrapping across lines so the full field name is always readable while editing at both mobile (`375px`) and desktop (`1440px`) widths — never single-line clipped or replaced by a hover/tooltip substitute.
  - `+ Add field` is the table's last row; pressing `Enter` (without `Shift`, on non-`lines` rows) in the last row's `Value` cell appends a new row and focuses its `Name` input.
  - `Remove` is soft: the row collapses to `"<name> will be removed when you save · Undo"` until save (or removes immediately if the row is brand-new and blank).
  - A changed or new row shows a leading cobalt accent bar; the modal footer shows `"N unsaved changes"` (or `"No changes"` with `Save changes` disabled); closing with unsaved changes confirms in place (`Discard changes` / `Keep editing`, `RULE-edit-in-modal`).
  - Preset suggestion chips sit directly under the table (`"Suggested for Finance channels: + House tone"`, etc.), replacing the old `Add preset fields` button while preserving restore-by-key without duplicates (`REQ-channel-031`).
  - Below `sm` (`< 768px`), each row stacks vertically (`Name`, `Description`, `Value` / `Asked when` + `Filled by`) with the `☰` menu pinned top-right and zero horizontal scroll.
  - Technical keys (slugs) appear only inside `Expand`, rendered in mono `Code`.

### 12.4 One look per meaning (`RULE-token-forms`)

Every pill-, chip-, or tag-like element encodes exactly one dimension, and each dimension has one visual form across the app:

| Dimension                                     | Examples                                                    | Form (Mantine)                                                                                                                                                                                                     |
| --------------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Status** (state of an entity)               | `Ready`, `Producing`, `Needs you`, `Setup`; `Queued`, `Running`, `Completed`… | `StatusPill` (one shape for every status vocabulary): neutral pill with a coloured dot + word. `EntityStatusBadge` and the job `StatusBadge` are both thin variants of it. Only status uses a coloured dot. A live status (`Producing`, `Running`) pulses (off under `prefers-reduced-motion: reduce`).                                                    |
| **Category** (what kind of thing)             | `Finance niche`, `Custom niche`, `Fact sheet`, `Voice-over` | `CategoryText`: Tabler icon + plain `Text` (`c="dimmed"`), no fill, no border                                                                                                                                      |
| **Actor** (who does or approves)              | `You`, `Agent`                                              | `ActorChip`: round chip with an `Avatar` + label (`You` = filled ink avatar; `Agent` = outlined/neutral avatar). Button with consequence `Tooltip` when interactive; static chip in read-only tables/legends.      |
| **Gate / flow** (what the pipeline does next) | `Pause for me`, `Keep going`                                | `SegmentedControl` in the step header + full-width gate band after the step (`Pipeline pauses here until you review <Step>` / `Continues to <Next> automatically` / `Episode is published without a final review`) |
| **Key** (ids, slugs)                          | `target-audience`                                           | mono `Code`, only inside expanded attribute rows                                                                                                                                                                   |
| **Count**                                     | `14 outputs`, `3 review pauses`, `3 channel fields`         | plain `tabular-nums` text in the meta line                                                                                                                                                                         |

- Two dimensions never share a form on one screen (for example, a niche category is never a `Badge` pill beside a status pill or actor chip).
- A card that uses more than one token form shows a one-line legend directly under its header (for example, on `Production plan`: `You` / `Agent` = who signs off on the output; pause band icon = pipeline waits for your review).
- `Badge` is reserved for status (`StatusPill`, which `EntityStatusBadge` and the job `StatusBadge` both render, and plan problem indicators); it is not the default for arbitrary small labels.

### 12.5 Every control says what happens (`RULE-explain`)

Climb this ladder until the consequence is clear; stop at the first rung that works:

1. **Label states the effect.** `Pause for me` / `Keep going` (not `Owner` / `Auto`); `Production plan` (not `Outputs & review map`); `N review pauses` / `No review pauses` (not `N owner gates` / `Full vibe`).
2. **Sentence control.** Put the choice inside the sentence that explains it: `"If an output fails its checks"` + `SegmentedControl` `[AI repairs it | I fix it]` (not `Salvage: AI salvage`).
3. **Consequence tooltip.** On hover, focus, and touch (`Tooltip openDelay={350}`, `events={{ hover: true, focus: true, touch: true }}`, `multiline`, `maw={280}`), one sentence stating what happens if you use it. Never repeat the label. Every drag handle, actor toggle, gate option, salvage option, and icon-only button carries one.
   - **On touch** there is no hover, so the rung depends on what a tap does:
     - A control whose tap **commits a change** (step gate option, salvage option, actor chip) explains itself through its **consequence toast** (rung 5): the tap commits, and the toast states the consequence (`"Episodes no longer wait after Script"`). A tooltip that opens on the same tap would arrive after the action, so it is not the explanation on touch.
     - A **non-committing** icon control (the drag handle) shows its consequence tooltip on **long-press** (press and hold without moving); a long-press never starts a reorder by itself.
4. **Info popover (`InfoTip`).** Next to a section title, attribute column header, or profile field label (`IconInfoCircle`, `Popover` on tap + `Tooltip` on hover/focus) explaining what the section/column/field means.
5. **Consequence toast.** Every mutation settles to domain consequence copy — e.g. `"Clippings is now made first in Investigation. Before Research. Applies to episodes that have not reached Investigation yet."`, `"Episodes now wait for you after Script"`, `"Failed outputs are repaired by an agent"`, `"Channel saved"` — never bare `"Saved"`.

Paragraphs of helper text in the page flow remain banned (§1.6). Tooltips never hold information required solely on touch to complete a task; that lives in the label, the `Popover`, or the toast.

### 12.6 Channels overview & Channel detail structure

- **Channels overview (`/channels`):**
  - Page header: `<h1>` `"Channels"` + primary `variant="filled"` `"New channel"` button (opens the `New channel` `Modal` with `Channel name` required, `Language`, optional 2-row `Description`, and `"Start from"` niche picker of two cards: `Finance` `"14 outputs across all five steps and 8 suggested fields. Edit anything later."` / `Custom` `"An empty plan and 4 starter fields. You add every output yourself."`). The always-open create card is removed; a dashed `"New channel"` card ends the channel grid.
  - Channel card (`ClickableCard`): avatar tile (initials), channel name, dot-form `EntityStatusBadge`, 2-line clamped description (with `HoverCard` preview), and footer facts (`CategoryText` niche + tabular counts: `N outputs`, `N review pauses` / `No review pauses`, `N channel fields`).
  - Empty state: `"No channels yet"` + single `"New channel"` primary button opening the modal.
- **Channel detail (`/channels/$channelId`):**
  - Profile header (`EntityHeader`) with channel fields definition list (`Not set · Add value`), `Edit channel` button, and `⋯` `Menu` (`Delete channel…` → in-place confirm).
  - Conditional `ActivityZone` (omitted when idle; anchor links point to `#production-plan`).
  - `Production plan` card (`id="production-plan"`): meta `"N outputs · N review pauses"`, salvage sentence control, `Add output` button, token legend, 5-step vertical `Timeline` (`Pause for me` / `Keep going` + gate band), shared-grid output rows (`grip · kind icon · name · kind text · actor chip · ⋯ menu` with `Edit brief and checks`, `Move up`, `Move down`, `Remove from plan` with Undo toast). Separate per-row `(i)` details button and standalone trash button are removed.
  - `Asked for each series and episode` card: read-only table (`Field | Asked when a… | Filled by | Description`) + `Edit fields` button opening the series/episode attribute-table `Modal`.
- **Preserved Stage 1 invariants:** CAS writes (`basePlan`, `baseDefinitions`) + rollback on error/`CONFLICT`, pending-to-settled action toasts (`useActionToast`), draft survival across refetches + `Changed elsewhere` (`REQ-channel-019`), `Edit channel` stays open after save (round-2 arbitration A), `44px` mobile touch floor, keyboard DnD + `Move up`/`Move down`, zero horizontal scroll at `320px`, and both light/dark schemes at WCAG AA contrast.
