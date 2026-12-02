# Channel UI Test List (`specs/changes/channel/test-list.md`)

**Scope:** Stage 1 Channel routes (`/channels` and `/channels/$channelId`) and every interactive layer on them:
`AppShell` mobile nav, colour-scheme toggle, `NewChannelCard`, `ChannelCard` description `HoverCard`, `EntityStatusBadge` refusal `Popover`, `EntityHeader` in-place delete confirmation, `ActivityZone` in-page anchor (`#outputs-review-map`), `EditChannelModal` (+ dirty-close confirm), `AddOutputModal`, `CustomFieldsModal` (+ level `Tabs`, `Collapse`, `Add preset fields`), `CustomFieldsCard` level `Popover`s, `DescriptionCard` read-only summary + `Collapse`, `OutputPlanCard` / `OutputRow` `Timeline` DnD + row `Menu` + output details `Popover` + `Tooltip`s, and `ToastProvider`.

**Method:** Owner-approved structured test design (2026-12-02) combining Example Mapping, SFDIPOT heuristics, Equivalence Partitioning / Boundary Value Analysis (EP/BVA), per-component State Tables, Pairwise Context Matrix, Quality Oracles applied in every state, Seeded Faults, and StrykerJS mutation testing on pure logic.

---

## 1. Example Map Summary (UI REQs & Non-Functional Acceptance Criteria)

| REQ               | Core Rules (MUST / MUST NOT)                                                                                                                                                                                                                                                 | Key Examples                                                                                                                                                     | Applicable `docs/ui-checklist.md` IDs                            |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `REQ-channel-013` | List all channels with derived status, counts, and New channel card; blank name refused; never report refused plan as Ready.                                                                                                                                                 | Empty state offers create action; finance creates 14 outputs; custom creates empty plan (`Setup`); double-click shows `Creating…` once.                          | `A1`, `A2`, `A4`, `C1`, `C4`, `D1`, `D2`, `D3`, `F7`             |
| `REQ-channel-014` | Detail page shows Outputs & Review Map, Custom Fields summary, read-only Description & Channel Values; channel level forbids `AI` filled-by.                                                                                                                                 | Toggle step review updates all step outputs; Custom Fields modal hides `AI` on Channel tab, offers it on Series/Episode.                                         | `A1`, `A2`, `A3`, `A6`, `C4`, `D2`, `D3`, `F7`                   |
| `REQ-channel-015` | Every async write uses `useActionToast`: immediate `pending` toast in `role="status"` settling to `success` (5s auto-dismiss) or `error` (`autoClose: false`); delete confirms in place.                                                                                     | Save description pending -> success; 500 error stays until dismissed; Delete channel -> Confirm delete / Cancel.                                                 | `C3`, `C4`, `D3`                                                 |
| `REQ-channel-018` | While a detail-page write is in flight, conflicting write buttons are disabled and edit-modal inputs are read-only.                                                                                                                                                          | Hold review-map save -> delete/edit/save/reorder buttons disabled and EditChannelModal inputs read-only until settled.                                           | `C5`                                                             |
| `REQ-channel-019` | Draft preservation across live updates: clean fields follow server; dirty fields keep owner edits and show `Changed elsewhere` when server changes; deleted channel shows `Channel not found`.                                                                               | Edit description, update elsewhere, reconnect -> dirty input shows `Changed elsewhere`, clean input updates.                                                     | `C4`, `D3`, `G5`                                                 |
| `REQ-channel-021` | Idempotent channel create per submission (`requestId` reused on unchanged retry, rotated on field edit or success).                                                                                                                                                          | Fail create, retry unchanged -> same `requestId`; edit name -> new `requestId`.                                                                                  | `C4`, `D3`, `F7`                                                 |
| `REQ-channel-026` | Zero horizontal overflow at `320px`; mobile nav collapses behind `Burger` below `sm`; editor modals `fullScreen` below `sm`; touch targets `>= 44px` below `sm`; light/dark persisted + OS auto.                                                                             | 120-char name at 320px; burger opens/closes navbar on nav; Edit/Add/Fields modals full-screen at 375px; OS dark loads dark.                                      | `A6`, `B3`, `B4`, `B5`, `B6`, `B7`, `C4`, `F1`, `F3`, `F5`, `F6` |
| `REQ-channel-027` | Hover feedback (`cursor: pointer`, token hover, `:active`, `:focus-visible`); `HoverCard` for truncated card description; `IconAction` `Tooltip`s; `Popover` for output details & field levels; `Collapse` > 3 items (`Show N more`).                                        | Hover card description at 320px stays inside viewport; Tab focuses icon button -> tooltip opens; Esc closes and restores focus; 5 fields show 3 + `Show 2 more`. | `A7`, `B2`, `C2`, `C6`, `E1`, `E2`, `E3`, `E5`, `E6`             |
| `REQ-channel-028` | One derived `EntityStatusBadge` (`Needs you` > `Producing` > `Ready` > `Setup`) shared on list & header; `Setup` exposes plan refusal on hover, focus, and touch tap (pinned).                                                                                               | Touch tap on `Setup` badge pins popover (`No outputs`); mouse moving from badge to dropdown keeps it open; Esc/outside press closes.                             | `E4`, `E6`, `G1`                                                 |
| `REQ-channel-029` | Conditional `ActivityZone` directly under `EntityHeader`; absent when idle (no placeholder); shows waiting/running items with `#outputs-review-map` anchor when live.                                                                                                        | Idle channel has 0 `activity-zone` elements; active channel renders `Now` card whose `Review`/`Follow` link resolves `#outputs-review-map` below sticky header.  | `A6`, `G2`                                                       |
| `REQ-channel-030` | Five pipeline steps as vertical Mantine `Timeline` without numbering; reorder via pointer drag (incl. fast single-frame drop), keyboard DnD, and row `Menu` (`Move up`/`Move down`); fixed-step kinds stay in step, `document`/`fields` cross steps; CAS failure rolls back. | Fast mouse drag of Thumbnail B onto Thumbnail A persists; Space/Arrow/Space reorders; `CONFLICT` rolls back order and shows error toast.                         | `A6`, `C2`, `E1`, `G3`                                           |
| `REQ-channel-031` | Niche presets seed outputs + custom fields; `Add preset fields` in `CustomFieldsModal` adds missing and restores removed preset keys without duplicates in one toast; disabled when all present.                                                                             | Remove preset field -> `Add preset fields` enabled -> restores key without duplicate -> button disables.                                                         | `C4`, `G4`                                                       |
| `REQ-channel-032` | `DescriptionCard` is read-only; `Edit channel` opens `EditChannelModal`; closing dirty modal confirms in place (`Discard changes` / `Keep editing`); save updates read-only card and never lets toast cover modal footer.                                                    | Dirty close -> `Keep editing` keeps text, `Discard changes` reverts; save keeps modal open with toast at top-right clear of Save/Cancel footer.                  | `A6`, `B7`, `C3`, `C4`, `G5`                                     |

---

## 2. SFDIPOT Heuristic Prompts

| Dimension      | Applied Questions & Concrete Risks for Channel UI                                                                                                                                                                                                                                                                                                                                                                   |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Structure**  | Mantine `AppShell`, `Card`, `Modal.Root` (portal + focus trap), `Popover`, `HoverCard`, `Menu`, `Tooltip`, `Collapse`, `Timeline`, `@hello-pangea/dnd` draggables, `ToastProvider` live region. Risk: portal/dropdown z-index or position colliding with modal footer; missing anchor `id="outputs-review-map"`; non-compact timeline blowing past 900px card height.                                               |
| **Function**   | Create/edit/delete channel, add/remove/reorder/toggle outputs, add/remove/restore custom fields, add preset fields, toggle colour scheme, navigate routes. Risk: fast pointer drag losing final `mousemove` before `mouseup`; dirty-close silently losing edits; preset restore duplicating keys.                                                                                                                   |
| **Data**       | Empty vs populated lists; 1-char vs 120-char unbroken names; empty vs 500-char unbroken URL descriptions; 0/1/3/4/5+ custom fields and summary rows; removed preset fields; 0 vs 14+ outputs (with `document` cross-step kinds); idle vs waiting/producing activity; valid vs refused plans (`Setup`). Risk: unbroken URL breaking layout at 320px or HoverCard fixed 360px overflowing viewport.                   |
| **Interfaces** | oRPC HTTP API, TanStack Query cache & reconnect refetch, keyboard (`Tab`, `Space`, `Enter`, `ArrowUp/Down`, `Escape`), mouse hover/drag, touch tap/scroll, screen-reader ARIA roles & axe-core WCAG 2.2 AA, CSS variables & `data-mantine-color-scheme`. Risk: touch tap synthetic `mouseleave` closing refusal popover; 28px stock `Modal.CloseButton` failing 44px target & duplicating `Cancel` accessible name. |
| **Platform**   | Chromium desktop (`1440×900`, `768×1024`) and mobile (`375×667`, `320×640`) with `hasTouch: true, isMobile: true`; OS `prefers-color-scheme: light                                                                                                                                                                                                                                                                  | dark`; 200% zoom; reduced motion. Risk: mobile viewport horizontal scroll; `< sm` touch targets < 44px; dark mode contrast failures. |
| **Operations** | Fresh empty workspace; stressed multi-channel workspace; concurrent tab edits (`Changed elsewhere` + CAS `CONFLICT` rollback); offline/online reconnect; rapid repeated clicks while write pending.                                                                                                                                                                                                                 |
| **Time**       | 150ms hover open/close delay on `EntityStatusBadge` & `HoverCard`; 5000ms auto-dismiss on success toast vs persistent error toast; single-frame pointer move + `mouseup` rAF race in DnD; in-flight write disabling controls.                                                                                                                                                                                       |

---

## 3. Equivalence Partitioning & Boundary Values (EP / BVA)

| Data Dimension                                         | Partitions & Boundaries                                                                                                                                                                                                                                                                                 | Fixture Profile                                                                     |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Channel `name` length                                  | `0` (invalid: submit disabled) · `1` (min valid) · `~15` (nominal) · `120` unbroken token (max valid, stress wrap)                                                                                                                                                                                      | `boundary` (1), `nominal` (~15), `stress` (120)                                     |
| Channel `description`                                  | `0` empty (no `HoverCard` rendered on card) · `1` sentence short · `3` sentences / `<=500` chars · `1` unbroken URL token (`~260` chars, no spaces) · `4` sentences / `501` chars (rejected)                                                                                                            | `boundary` (0), `nominal` (short), `stress` (unbroken URL)                          |
| Channel `language`                                     | `""` -> defaults to `"English"` · `"English"` (nominal) · long unbroken token (`"English/International-Broadcast-Standard-2026"`)                                                                                                                                                                       | `nominal`, `stress`                                                                 |
| Outputs count & kinds                                  | `0` (`custom` niche -> `Setup` + `"No outputs"` refusal) · `1` · `14` (`finance` preset across 5 steps) · `16` (`finance` + 2 `document` free-step outputs, >=5 items in Assembly)                                                                                                                      | `boundary` (0), `nominal` (14), `stress` (16 incl. `document`)                      |
| Custom fields per level (`channel`/`series`/`episode`) | `0` (`No <level> fields`, plain text count on card) · `1` (BadgeButton popover) · `3` (exact `FIELD_PREVIEW` boundary: **no** `Show N more`) · `4` (`FIELD_PREVIEW + 1`: **`Show 1 more`**) · `5+` (stress: **`Show 2 more`**)                                                                          | `boundary` (0, 3, 4), `nominal` (preset), `stress` (5+ per level + removed presets) |
| Summary rows in `DescriptionCard`                      | `0` (summary box omitted) · `1` · `3` (exact `SUMMARY_PREVIEW`: no toggle) · `4` (`Show 1 more`) · `5+` (`Show 2 more`, long unbroken URL value)                                                                                                                                                        | `boundary` (0, 3, 4), `stress` (5+ with URL value)                                  |
| Removed custom fields                                  | `0` (Removed section hidden) · `1+` active + `1+` removed preset (`Restore` + `Add preset fields` enabled) · all presets active (`Add preset fields` disabled)                                                                                                                                          | `nominal`, `stress`                                                                 |
| Channel `activity`                                     | `idle` (`producing: false, waitingCount: 0, activeItemsCount: 0` -> `ActivityZone` absent) · `producing` (`producing: true, waitingCount: 0, activeItemsCount: 2` -> `Producing` + `Follow`) · `waiting` (`producing: true, waitingCount: 2, activeItemsCount: 3` -> `Needs you` + `Review` + `Follow`) | `nominal` (idle), `stress` (waiting + producing via real API + activity overlay)    |
| Plan validation                                        | `valid: true` (`Ready`) · `valid: false, refusal: "No outputs"` (`Setup` + refusal popover + problem badges)                                                                                                                                                                                            | `nominal` (valid), `boundary`/`stress` (refusal)                                    |

---

## 4. State Tables per Interactive Component

Quality oracles run in **every reachable state** (not just page at rest).

### 4.1 AppShell Mobile Navigation (`Burger` + `AppShell.Navbar`)

| State                | Input                               | Next State       | Expected & Oracles                                    |
| -------------------- | ----------------------------------- | ---------------- | ----------------------------------------------------- |
| `collapsed` (`< sm`) | Click/tap `Toggle navigation`       | `expanded`       | Navbar visible, links `>= 44px`, reflow OK, axe clean |
| `expanded` (`< sm`)  | Click/tap `Channels` or `Jobs` link | `collapsed`      | Route active, navbar hidden                           |
| `expanded` (`< sm`)  | Click/tap `Toggle navigation`       | `collapsed`      | Navbar hidden                                         |
| `desktop` (`>= sm`)  | Resize to `>= 768px`                | `always-visible` | Burger hidden, navbar visible                         |

### 4.2 Colour Scheme Toggle (`Toggle colour scheme`)

| State                     | Input                       | Next State     | Expected & Oracles                                          |
| ------------------------- | --------------------------- | -------------- | ----------------------------------------------------------- |
| `os-auto` (fresh storage) | Load under dark/light media | `matches-os`   | `data-mantine-color-scheme` matches OS; axe contrast clean  |
| `light`                   | Click / `Enter`             | `dark`         | Instant switch, persisted across reload, axe contrast clean |
| `dark`                    | Click / `Enter`             | `light`        | Instant switch, persisted across reload, axe contrast clean |
| `any`                     | Hover / Focus               | `tooltip-open` | `Tooltip` visible inside viewport, `Esc` dismisses          |

### 4.3 New Channel Card (`NewChannelCard` on `/channels`)

| State                | Input                         | Next State   | Expected & Oracles                                                                     |
| -------------------- | ----------------------------- | ------------ | -------------------------------------------------------------------------------------- |
| `empty` (name blank) | View / Attempt submit         | `empty`      | `Create channel` disabled; reflow, 44px `< sm`, axe clean                              |
| `filled`             | Fill name (+ niche/lang/desc) | `ready`      | `Create channel` enabled                                                               |
| `ready`              | Submit (click / `Enter`)      | `submitting` | Button disabled with `Creating…`; pending toast in `role="status"`                     |
| `submitting`         | API 201                       | `navigated`  | Toast settles `success`, navigates to `/channels/$id`                                  |
| `submitting`         | API 500                       | `error`      | Error toast persists (`autoClose: false`), form keeps values, retry reuses `requestId` |

### 4.4 Channel Card Description `HoverCard` (`ChannelCard` on `/channels`)

| State                        | Input                        | Next State   | Expected & Oracles                                                                                                      |
| ---------------------------- | ---------------------------- | ------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `absent` (empty description) | Render                       | `absent`     | No `channel-card-description` trigger rendered                                                                          |
| `closed`                     | Mouse hover trigger          | `open-hover` | `channel-card-preview` visible, **inside viewport** even at 320px with unbroken URL, reflow `scrollWidth <= innerWidth` |
| `open-hover`                 | Move pointer onto dropdown   | `open-hover` | Remains visible (WCAG 1.4.13)                                                                                           |
| `open-hover`                 | Press `Escape`               | `closed`     | Preview hidden                                                                                                          |
| `closed`                     | Keyboard `Tab`/focus trigger | `open-focus` | Preview visible, inside viewport, reflow clean                                                                          |
| `open-focus`                 | Press `Escape`               | `closed`     | Preview hidden                                                                                                          |
| `closed` (touch)             | Tap card                     | `navigated`  | Navigates to `/channels/$id` (full description visible on detail page)                                                  |

### 4.5 Entity Status Badge & Refusal `Popover` (`EntityStatusBadge` on `/channels` & `/channels/$id`)

| State                                                    | Input                                 | Next State   | Expected & Oracles                                                                              |
| -------------------------------------------------------- | ------------------------------------- | ------------ | ----------------------------------------------------------------------------------------------- |
| `plain` (`Ready`/`Producing`/`Needs you` with no detail) | Render                                | `plain`      | Non-button `Badge` with text (`E4`), no popover                                                 |
| `closed` (`Setup` with `planRefusal`)                    | Mouse enter badge (wait >=150ms)      | `open-hover` | `status-refusal-popover` visible inside viewport, reflow clean                                  |
| `open-hover`                                             | Move pointer from badge onto dropdown | `open-hover` | Stays open (WCAG 1.4.13; catches `01-status-popover-mouseleave`)                                |
| `open-hover`                                             | Mouse leave dropdown (>150ms)         | `closed`     | Popover closes                                                                                  |
| `closed`                                                 | Keyboard focus badge                  | `open-focus` | Opens immediately, inside viewport                                                              |
| `open-focus`                                             | Press `Escape`                        | `closed`     | Closes, focus remains on badge                                                                  |
| `closed`                                                 | Click or **touch tap** badge          | `pinned`     | Opens and **stays open** (synthetic mouseleave ignored; catches `01-status-popover-mouseleave`) |
| `pinned`                                                 | Wait >250ms / press inside dropdown   | `pinned`     | Still visible                                                                                   |
| `pinned`                                                 | Press `Escape` or click/tap outside   | `closed`     | Closes and unpins                                                                               |

### 4.6 Entity Header In-Place Delete Confirmation (`EntityHeader` on `/channels/$id`)

| State           | Input                      | Next State              | Expected & Oracles                                                                                      |
| --------------- | -------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------- |
| `idle`          | Click/tap `Delete channel` | `confirming`            | Swaps in place to `Confirm delete` + `Cancel` (no confirmation `Modal`); 44px `< sm`, reflow, axe clean |
| `confirming`    | Click/tap `Cancel`         | `idle`                  | Restores `Delete channel`                                                                               |
| `confirming`    | Click/tap `Confirm delete` | `deleting` -> `deleted` | Pending toast -> navigates to `/channels` + success toast                                               |
| `write-pending` | Another write in flight    | `disabled`              | `Edit channel` & `Delete channel` disabled                                                              |

### 4.7 Activity Zone & In-Page Anchor (`ActivityZone` on `/channels/$id`)

| State                                     | Input  | Next State          | Expected & Oracles                                                                                                                                         |
| ----------------------------------------- | ------ | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `idle` (`producing=false, waiting=0`)     | Render | `absent`            | `activity-zone` has count 0; no `"Nothing in production"` text                                                                                             |
| `producing` (`producing=true, waiting=0`) | Render | `visible-producing` | Renders under `EntityHeader`; `Follow` anchor `#outputs-review-map` resolves in DOM (catches `05-missing-review-map-anchor`)                               |
| `waiting` (`waitingCount > 0`)            | Render | `visible-waiting`   | Shows `Needs you` + `Review` anchor `#outputs-review-map` resolving to `OutputPlanCard`; clicking scrolls card below sticky header (`top >= headerBottom`) |

### 4.8 Edit Channel `Modal` (`EditChannelModal` on `/channels/$id`)

| State             | Input                                    | Next State               | Expected & Oracles                                                                                                                      |
| ----------------- | ---------------------------------------- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| `closed`          | Click/tap `Edit channel`                 | `open-clean`             | `Modal` visible (`fullScreen` `< sm`), close `IconAction` `>= 44×44px` `< sm` (catches `02-modal-close-button-28px`), reflow, axe clean |
| `open-clean`      | Click `Cancel` / close button / `Escape` | `closed`                 | Closes immediately without confirm                                                                                                      |
| `open-clean`      | Edit name/lang/description/custom field  | `open-dirty`             | Dirty state tracked; inputs usable                                                                                                      |
| `open-dirty`      | Click `Cancel` / close button / `Escape` | `confirm-discard`        | Footer swaps in place to `Discard changes` + `Keep editing` (44px `< sm`, reflow, axe clean)                                            |
| `confirm-discard` | Click `Keep editing`                     | `open-dirty`             | Returns to form with unsaved draft intact                                                                                               |
| `confirm-discard` | Click `Discard changes`                  | `closed`                 | Resets draft from server, closes modal, card unchanged                                                                                  |
| `open-dirty`      | Click `Save description`                 | `saving` -> `open-saved` | Pending -> success toast **never intersects modal footer controls** (catches `06-toasts-bottom-right`); card behind updated             |
| `open-dirty`      | Server updates same field + reconnect    | `conflict-marked`        | `Changed elsewhere` badge visible beside dirty field                                                                                    |
| `saving`          | Server 500 error                         | `open-error`             | Error toast persists, does not intersect footer, draft preserved                                                                        |

### 4.9 Add Output `Modal` (`AddOutputModal` on `/channels/$id`)

| State        | Input                                  | Next State          | Expected & Oracles                                                                                                 |
| ------------ | -------------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `closed`     | Click/tap `Add output`                 | `open-empty`        | `Modal` visible (`fullScreen` `< sm`), `Save new output` disabled, no tooltip open at rest, 44px `< sm`, axe clean |
| `open-empty` | Select fixed-step kind (e.g. `script`) | `step-locked`       | `Step` select locked to fixed step                                                                                 |
| `open-empty` | Select `document` + fill name          | `open-valid`        | `Step` select enabled; `Save new output` enabled                                                                   |
| `open-valid` | Submit                                 | `saving` -> `saved` | Toast does not overlap modal controls; new output appears in Timeline                                              |
| `open-empty` | Click `Close editor` / `Escape`        | `closed`            | Modal closes, focus returns                                                                                        |

### 4.10 Custom Fields `Modal` (`CustomFieldsModal` on `/channels/$id`)

| State                                 | Input                             | Next State                     | Expected & Oracles                                                                                                                             |
| ------------------------------------- | --------------------------------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `closed`                              | Click/tap `Edit custom fields`    | `open-channel-tab`             | `Modal` visible (`fullScreen` `< sm`), `Filled by` has `Owner` only, active list `<=3` shown + `Show N more` when `>3`, 44px `< sm`, axe clean |
| `collapsed-list` (`>3` active fields) | Click `Show N more`               | `expanded-list`                | All active rows visible, button becomes `Show less`, reflow & 44px clean                                                                       |
| `expanded-list`                       | Click `Show less`                 | `collapsed-list`               | Collapses back to 3 rows + `Show N more`                                                                                                       |
| `open-channel-tab`                    | Switch tab (`Series` / `Episode`) | `open-level-tab`               | `Filled by` offers `Owner` + `AI`; tab's fields & removed section shown                                                                        |
| `presets-missing`                     | Click `Add preset fields`         | `saving` -> `presets-complete` | Single toast, restores/adds missing keys without duplicates, button disables                                                                   |
| `has-removed`                         | Click `Restore`                   | `saving` -> `restored`         | Field returns to active list                                                                                                                   |
| `open-any`                            | Submit empty label                | `validation-error`             | Inline error `Field label is required`, focus moves to input                                                                                   |
| `open-any`                            | Click close / `Escape`            | `closed`                       | Closes modal                                                                                                                                   |

### 4.11 Custom Fields Summary `Popover`s (`CustomFieldsCard` on `/channels/$id`)

| State                          | Input                             | Next State   | Expected & Oracles                                                                   |
| ------------------------------ | --------------------------------- | ------------ | ------------------------------------------------------------------------------------ |
| `zero-fields`                  | Render level with 0 active fields | `plain-text` | Plain text `"{Level}: 0"`, no popover button                                         |
| `closed` (`>=1` active fields) | Click/tap `"{Level}: N"`          | `open`       | `custom-field-level-popover` visible inside viewport, lists active labels, axe clean |
| `open`                         | Press `Escape`                    | `closed`     | Popover hidden, focus returned to trigger                                            |

### 4.12 Description Card Read-Only Summary & `Collapse` (`DescriptionCard` on `/channels/$id`)

| State                                    | Input                               | Next State          | Expected & Oracles                                                                                                           |
| ---------------------------------------- | ----------------------------------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `read-only-no-values`                    | Render with 0 filled channel values | `no-summary-box`    | Description & language wrap inside card (`noClippedText` catches `03-description-no-wrap`), no summary box, no inline inputs |
| `summary-collapsed` (`>3` filled values) | Render                              | `summary-collapsed` | 3 rows visible + `Show N more` button (label-width, 44px `< sm`), all text wraps                                             |
| `summary-collapsed`                      | Click `Show N more`                 | `summary-expanded`  | All rows visible + `Show less`, no clipped text, card height `<= 900px` at 1440×900                                          |
| `summary-expanded`                       | Click `Show less`                   | `summary-collapsed` | Collapses back to 3 rows                                                                                                     |

### 4.13 Output Plan `Timeline`, Row `Menu`, Output Details `Popover`, `Tooltip`s, & DnD (`OutputPlanCard` / `OutputRow`)

| State                           | Input                                                                | Next State              | Expected & Oracles                                                                                                        |
| ------------------------------- | -------------------------------------------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `idle` (5 steps, 14–16 outputs) | Render at `1440×900`                                                 | `idle`                  | Card height `<= 900px` (catches `04-outputs-card-no-compact`); no numbered step prefixes; reflow & 44px `< sm`, axe clean |
| `menu-closed`                   | Click/tap `Actions for <name>`                                       | `menu-open`             | Dropdown inside viewport; `Move up`/`Move down` enabled/disabled per fixed-step rules                                     |
| `menu-open`                     | Click `Move up` / `Move down`                                        | `saving` -> `reordered` | Persists via CAS; on `CONFLICT`/500 rolls back to server order + error toast                                              |
| `menu-open`                     | Press `Escape`                                                       | `menu-closed`           | Menu closes, focus returns                                                                                                |
| `details-closed`                | Click/tap `Details for <name>`                                       | `details-open`          | `output-details-popover` visible inside viewport, shows brief + checklist count                                           |
| `details-open`                  | Press `Escape`                                                       | `details-closed`        | Popover closes, focus returns to button                                                                                   |
| `tooltip-closed`                | Hover/focus `IconAction`                                             | `tooltip-open`          | `role="tooltip"` visible inside viewport; `Escape` dismisses                                                              |
| `keyboard-idle`                 | Focus drag handle + `Space`                                          | `keyboard-lifted`       | `data-dragging="true"`, polite live announcement                                                                          |
| `keyboard-lifted`               | `ArrowUp` / `ArrowDown`                                              | `keyboard-moved`        | Row moves, focus stays on handle                                                                                          |
| `keyboard-moved`                | `Space` / `Enter`                                                    | `saving` -> `reordered` | Saves via CAS                                                                                                             |
| `keyboard-moved`                | `Escape`                                                             | `keyboard-idle`         | Reverts to original order without API write                                                                               |
| `pointer-idle`                  | Fast pointer drag (`mousedown`, single-frame `mousemove`, `mouseup`) | `saving` -> `reordered` | Queued move flushes before drop; new order persists (catches `08-drag-drop-race`)                                         |

### 4.14 Action Toast Region (`ToastProvider`)

| State     | Input             | Next State                 | Expected & Oracles                                                                                                        |
| --------- | ----------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `absent`  | No active toast   | `absent`                   | `role="status"` count 0                                                                                                   |
| `pending` | Mutation starts   | `pending`                  | `toast-item[data-status="pending"]` visible at top-right, never intersects open dialog controls, dismiss `>= 44px` `< sm` |
| `success` | Mutation resolves | `success` -> `absent` (5s) | `data-status="success"`, never intersects open dialog controls                                                            |
| `error`   | Mutation rejects  | `error`                    | `data-status="error"`, persists until `Dismiss notification` clicked                                                      |

---

## 5. Pairwise Context Matrix (Orthogonal 2-Way Covering Array)

Covers **100% of all 2-way combinations** across:

- **Viewport (4):** `320×640`, `375×667`, `768×1024`, `1440×900`
- **Colour scheme (2):** `light`, `dark`
- **Input mode (3):** `mouse`, `keyboard`, `touch` (`hasTouch: true, isMobile: true` for `< 768` and `hasTouch: true` for touch contexts)
- **Data profile (2):** `nominal` (finance preset, standard copy, idle), `stress` (120-char name, unbroken URL description, 16 outputs incl. `document`, 5+ fields/level + removed preset fields, Setup refusal variant, waiting/producing activity variant)

| Context ID | Viewport   | Scheme  | Input      | Profile   | Primary Fault / Checklist Reach                                                                                        |
| ---------- | ---------- | ------- | ---------- | --------- | ---------------------------------------------------------------------------------------------------------------------- |
| `CTX-01`   | `320×640`  | `light` | `mouse`    | `stress`  | 320px reflow, unbroken URL wrap (`03`), HoverCard 320px cap (`07`), hover persistence (`01`), 44px modal close (`02`)  |
| `CTX-02`   | `320×640`  | `dark`  | `keyboard` | `nominal` | 320px dark contrast, keyboard nav + Esc + focus-visible, mobile burger                                                 |
| `CTX-03`   | `320×640`  | `dark`  | `touch`    | `stress`  | Touch tap pins Setup popover (`01`), 44px targets `< sm` (`02`), dark stress text wrap (`03`)                          |
| `CTX-04`   | `375×667`  | `dark`  | `mouse`    | `nominal` | Mobile 375 dark + full-screen modals + hover layers                                                                    |
| `CTX-05`   | `375×667`  | `light` | `keyboard` | `stress`  | Mobile 375 keyboard + stress Collapse + full-screen dirty confirm                                                      |
| `CTX-06`   | `375×667`  | `light` | `touch`    | `nominal` | Standard phone touch targets (`B7`), burger nav (`B5`), touch tap popover                                              |
| `CTX-07`   | `768×1024` | `light` | `mouse`    | `nominal` | Tablet `sm` breakpoint boundary (navbar visible, non-fullscreen modal)                                                 |
| `CTX-08`   | `768×1024` | `dark`  | `keyboard` | `stress`  | Tablet dark keyboard + stress modals + axe wcag22aa                                                                    |
| `CTX-09`   | `768×1024` | `light` | `touch`    | `stress`  | Tablet touch + stress outputs/fields + touch pinning                                                                   |
| `CTX-10`   | `1440×900` | `light` | `mouse`    | `stress`  | Desktop card height `<= 900px` (`04`), anchor resolution (`05`), toast vs modal footer (`06`), fast pointer DnD (`08`) |
| `CTX-11`   | `1440×900` | `dark`  | `keyboard` | `nominal` | Desktop dark keyboard DnD, focus layers, axe contrast                                                                  |
| `CTX-12`   | `1440×900` | `dark`  | `touch`    | `stress`  | Desktop dark touch + stress card height `<= 900px` + anchor + toast clearance                                          |

---

## 6. Checklist (`docs/ui-checklist.md`) Coverage Map

Every `⛔` item is mapped to an automated oracle/test (`auto:`) or an exploratory reviewer charter (`manual:`).

| Checklist ID | Blocking | Mode              | Mapping (`auto: <oracle/test>` or `manual: <charter>`)                                                                       |
| ------------ | -------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `A1`         | ⛔       | `manual`          | `manual: CH-01` (5-second visual hierarchy & single-sentence job)                                                            |
| `A2`         | —        | `auto`            | `auto: UIC-A2` (single `h1`, header action row, no form in header)                                                           |
| `A3`         | —        | `manual`          | `manual: CH-01` (scannable top-leading hierarchy, detail one layer down)                                                     |
| `A4`         | —        | `manual`          | `manual: CH-01` (row/card leads with identity, status/actions trail)                                                         |
| `A5`         | —        | `auto`            | `auto: UIC-A5` (no CSS `order` / `flex-row-reverse` reshuffling)                                                             |
| `A6`         | ⛔       | `auto`            | `auto: expectCardsFitViewport` + `expectLayersInViewport` + `UIC-A6`                                                         |
| `A7`         | ⛔       | `auto` + `manual` | `auto: UIC-A7` (layers present for Collapse/Menu/HoverCard/Popover/Tooltip, <=2 deep) + `manual: CH-02`                      |
| `B1`         | —        | `manual`          | `manual: CH-01` (spacing rhythm, no nested cards)                                                                            |
| `B2`         | ⛔       | `auto`            | `auto: UIC-B2` (`Show N more` count + truncated description `HoverCard`)                                                     |
| `B3`         | —        | `auto`            | `auto: expectNoClippedText` (`UIC-B3`)                                                                                       |
| `B4`         | ⛔       | `auto`            | `auto: expectReflow` + `expectNoClippedText` + `expectLayersInViewport` + `expectAnchorsResolve` (`UIC-B4`)                  |
| `B5`         | ⛔       | `auto`            | `auto: UIC-B5` (`channels-responsive.spec.ts` + `channels-quality.spec.ts` mobile nav)                                       |
| `B6`         | —        | `auto`            | `auto: UIC-B6` (1-column stacked forms `< sm`)                                                                               |
| `B7`         | ⛔       | `auto`            | `auto: expectTouchTargets44` (`UIC-B7`, applied in every state incl. modals/toasts)                                          |
| `C1`         | ⛔       | `auto`            | `auto: UIC-C1` (at most one filled primary CTA per view)                                                                     |
| `C2`         | —        | `auto`            | `auto: UIC-C2` (row actions menu on output rows)                                                                             |
| `C3`         | ⛔       | `auto`            | `auto: UIC-C3` (in-place `Delete channel` -> `Confirm delete` + `Cancel`, no modal)                                          |
| `C4`         | ⛔       | `auto`            | `auto: expectToastsClearOfDialog` + `UIC-C4` (`pending` -> `success`/`error`)                                                |
| `C5`         | —        | `auto`            | `auto: UIC-C5` (`channels-output-plan.spec.ts` / `ChannelDetailPage.scenarios.test.tsx`)                                     |
| `C6`         | ⛔       | `auto` + `manual` | `auto: UIC-C6` (`channels-hover-and-layers.spec.ts` pointer cursor & hover token) + `manual: CH-03` (`:active` tactile feel) |
| `D1`         | ⛔       | `auto`            | `auto: UIC-D1` (`channels-overview.spec.ts` + `channels-quality.spec.ts` empty state)                                        |
| `D2`         | —        | `auto`            | `auto: UIC-D2` (`ChannelDetailPage.load-states.test.tsx` / `channels-list-states.test.tsx` skeleton)                         |
| `D3`         | ⛔       | `auto`            | `auto: UIC-D3` (error alerts & toasts state reason, no `"Something went wrong"`)                                             |
| `D4`         | ⛔       | `manual`          | `manual: CH-04` (copy audit: no explainer sentences)                                                                         |
| `D5`         | —        | `manual`          | `manual: CH-04` (sentence case, verb-first buttons, consistent nouns)                                                        |
| `D6`         | —        | `manual`          | `manual: CH-04` (typography `…`/`–`/`—`, pluralization, `tabular-nums`)                                                      |
| `E1`         | ⛔       | `auto`            | `auto: UIC-E1` (keyboard operability + `Escape` closes layers & returns focus)                                               |
| `E2`         | ⛔       | `auto` + `manual` | `auto: expectAxeClean` + `UIC-E2` (focus-visible) + `manual: CH-05` (sticky header obstruction check)                        |
| `E3`         | ⛔       | `auto`            | `auto: expectAxeClean` + `UIC-E3` (every icon button labelled + tooltip, every input labelled)                               |
| `E4`         | ⛔       | `auto`            | `auto: UIC-E4` (every status badge carries visible text)                                                                     |
| `E5`         | —        | `auto`            | `auto: eslint` (`CONTAINER_WITH_CLICK`) + `expectAxeClean`                                                                   |
| `E6`         | ⛔       | `auto`            | `auto: expectHoverLayerPersists` (`UIC-E6`, WCAG 1.4.13 hover + focus + touch pin + Esc)                                     |
| `F1`         | ⛔       | `auto`            | `auto: pnpm css:colors` + `eslint` (`colorLiteralRules`)                                                                     |
| `F2`         | —        | `auto`            | `auto: eslint` (`GLOBAL_STYLESHEET_IMPORT`)                                                                                  |
| `F3`         | ⛔       | `auto` + `manual` | `auto: expectAxeClean` (`color-contrast` in light & dark across all states) + `manual: CH-06`                                |
| `F4`         | —        | `auto`            | `auto: UIC-F4` (zero console/page errors during interaction & idle)                                                          |
| `F5`         | ⛔       | `auto`            | `auto: UIC-F5` (`channels-color-scheme.spec.ts` toggle + reload persistence)                                                 |
| `F6`         | ⛔       | `auto`            | `auto: UIC-F6` (`channels-color-scheme.spec.ts` fresh profile OS dark preference)                                            |
| `F7`         | —        | `auto`            | `auto: ut` (`NewChannelCard`, `AddOutputModal`, `CustomFieldsModal`, `EditChannelModal`)                                     |
| `F8`         | —        | `auto`            | `auto: eslint` (`mantineFullRules`)                                                                                          |
| `F9`         | —        | `auto`            | `auto: ui` (Storybook + Mantine factory components)                                                                          |
| `G1`         | ⛔       | `auto`            | `auto: UIC-G1` (EntityHeader single derived `EntityStatusBadge` + refusal popover parity)                                    |
| `G2`         | ⛔       | `auto`            | `auto: expectAnchorsResolve` + `UIC-G2` (idle absent, active renders + `#outputs-review-map` resolves)                       |
| `G3`         | ⛔       | `auto`            | `auto: UIC-G3` (Timeline no numbering, fast pointer drag, keyboard DnD, menu reorder, CAS rollback)                          |
| `G4`         | —        | `auto`            | `auto: UIC-G4` (preset seeding + `Add preset fields` restores without duplicates)                                            |
| `G5`         | ⛔       | `auto`            | `auto: UIC-G5` (read-only DescriptionCard + EditChannelModal + dirty-close confirm + toast clearance)                        |

---

## 7. Master Test List

| ID       | Technique              | Target / State                                                                                                                                                                                                                         | Checklist / REQ                                                                                        | Cheapest Layer | Mode     | Oracle / Verification                                                                                                                                                                                                   |
| -------- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | -------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TL-001` | EP/BVA + Pairwise      | `/channels` at rest across `CTX-01..CTX-12` (nominal, boundary empty, stress 120-char name + unbroken URL + Setup refusal)                                                                                                             | `UIC-B3`, `UIC-B4`, `UIC-B7`, `UIC-D1`, `UIC-E4`, `UIC-F3`, `REQ-channel-026.S1`                       | `web-e2e`      | `auto`   | `expectReflow`, `expectNoClippedText`, `expectTouchTargets44` (`< sm`), `expectAxeClean`, zero console errors                                                                                                           |
| `TL-002` | State Table + BVA      | `ChannelCard` description `HoverCard` open on hover & focus (nominal & stress unbroken URL at 320px/768px/1440px, light/dark)                                                                                                          | `UIC-B2`, `UIC-B3`, `UIC-B4`, `UIC-E6`, `REQ-channel-027.S2`                                           | `web-e2e`      | `auto`   | `expectLayersInViewport`, `expectReflow`, `expectNoClippedText`, `expectHoverLayerPersists`, Esc dismiss (catches Fault #7)                                                                                             |
| `TL-003` | State Table + Pairwise | `EntityStatusBadge` `Setup` refusal `Popover` on `/channels` & `/channels/$id`: mouse hover-across, keyboard focus, **touch tap pinning** (`hasTouch: true`)                                                                           | `UIC-E6`, `UIC-G1`, `REQ-channel-028.S2`                                                               | `web-e2e`      | `auto`   | `expectHoverLayerPersists`, `expectLayersInViewport`, `expectTouchTargets44`, Esc & outside tap dismiss (catches Fault #1)                                                                                              |
| `TL-004` | State Table            | `AppShell` mobile nav (`Burger` -> `expanded` -> link select -> `collapsed`) across `320px`/`375px` light/dark/touch                                                                                                                   | `UIC-B5`, `UIC-B7`, `REQ-channel-026.S2`                                                               | `web-e2e`      | `auto`   | `expectReflow`, `expectTouchTargets44`, `expectLayersInViewport`, `expectAxeClean`                                                                                                                                      |
| `TL-005` | State Table + Pairwise | `/channels/$id` at rest across `CTX-01..CTX-12` (nominal, boundary 0/3/4 fields, stress 120-char name + URL desc + 16 outputs + 5 fields/level)                                                                                        | `UIC-A6`, `UIC-B3`, `UIC-B4`, `UIC-B7`, `UIC-G1`, `UIC-G5`                                             | `web-e2e`      | `auto`   | `expectCardsFitViewport` (`<= 900px` at 1440×900, catches Fault #4), `expectNoClippedText` (catches Fault #3), `expectReflow`, `expectTouchTargets44`, `expectAxeClean`                                                 |
| `TL-006` | State Table + BVA      | `ActivityZone` idle (absent) vs waiting/producing (`Now` card under header, `Review` & `Follow` `#outputs-review-map` anchors)                                                                                                         | `UIC-B4`, `UIC-G2`, `REQ-channel-029.S1`, `REQ-channel-029.S2`                                         | `web-e2e`      | `auto`   | `expectAnchorsResolve` + scroll lands below sticky header (catches Fault #5), `expectReflow`, `expectTouchTargets44`, `expectAxeClean`                                                                                  |
| `TL-007` | State Table + Pairwise | `EditChannelModal` in `open-clean`, `open-dirty`, `confirm-discard` (`Keep editing` / `Discard changes`), and `saving`/`open-saved` states across mobile (`320`/`375`) & desktop (`1440`), light/dark                                  | `UIC-A6`, `UIC-B4`, `UIC-B7`, `UIC-C4`, `UIC-E3`, `UIC-G5`, `REQ-channel-032.S2`, `REQ-channel-032.S3` | `web-e2e`      | `auto`   | `expectTouchTargets44` on all modal buttons incl. close icon (catches Fault #2), `expectToastsClearOfDialog` while toast visible on save (catches Fault #6), `expectLayersInViewport`, `expectReflow`, `expectAxeClean` |
| `TL-008` | State Table            | `AddOutputModal` in `open-empty`, `step-locked` (`script` kind), `open-valid` (`document` kind), and `saving` states across mobile & desktop                                                                                           | `UIC-A6`, `UIC-A7`, `UIC-B4`, `UIC-B7`, `UIC-C4`, `REQ-channel-026.S3`                                 | `web-e2e`      | `auto`   | `expectTouchTargets44`, `expectLayersInViewport`, `expectToastsClearOfDialog`, `expectReflow`, `expectAxeClean`                                                                                                         |
| `TL-009` | State Table + BVA      | `CustomFieldsModal` across Channel/Series/Episode tabs, BVA 3 vs 4 vs 5 active fields (`Show N more` -> `Show less`), removed fields (`Restore`), `Add preset fields` enabled -> saved -> disabled, empty-label validation             | `UIC-A6`, `UIC-B2`, `UIC-B4`, `UIC-B7`, `UIC-C4`, `UIC-G4`, `REQ-channel-027.S5`, `REQ-channel-031.S3` | `web-e2e`      | `auto`   | `expectTouchTargets44`, `expectLayersInViewport`, `expectNoClippedText`, `expectToastsClearOfDialog`, `expectAxeClean`                                                                                                  |
| `TL-010` | State Table + BVA      | `DescriptionCard` summary `Collapse` at boundary `3` (no button), `4` (`Show 1 more`), and `5+` (`Show 2 more` -> `Show less`) with long unbroken URL values                                                                           | `UIC-B2`, `UIC-B3`, `UIC-B4`, `UIC-B7`, `REQ-channel-027.S5`                                           | `web-e2e`      | `auto`   | `expectNoClippedText` (catches Fault #3), `expectReflow`, `expectTouchTargets44`, `expectCardsFitViewport` at 1440×900                                                                                                  |
| `TL-011` | State Table            | `CustomFieldsCard` level `BadgeButton` `Popover`s (0 plain text vs `>=1` opens popover -> Esc restores focus) & `OutputRow` details `Popover` & row `Menu` (`Move up`/`Move down`) & `IconAction` `Tooltip`s                           | `UIC-A7`, `UIC-B4`, `UIC-E1`, `UIC-E3`, `UIC-E6`, `REQ-channel-027.S3`, `REQ-channel-027.S4`           | `web-e2e`      | `auto`   | `expectLayersInViewport`, `expectReflow`, focus restoration on Esc, `expectAxeClean`                                                                                                                                    |
| `TL-012` | State Table + Time     | `OutputPlanCard` `Timeline` DnD: **fast single-frame mouse drag** (`steps: 1` + immediate `mouseup`), keyboard DnD (`Space`/arrows/`Space` + `Escape` cancel), row `Menu` reorder (`document` crossing steps), CAS `CONFLICT` rollback | `UIC-G3`, `UIC-C4`, `REQ-channel-030.S2`, `REQ-channel-030.S3`, `REQ-channel-030.S4`                   | `web-e2e`      | `auto`   | Order assertion after fast single-frame pointer drag (catches Fault #8), order rollback on `CONFLICT`                                                                                                                   |
| `TL-013` | State Table            | `EntityHeader` in-place delete confirmation (`Delete channel` -> `Confirm delete` + `Cancel` -> `Cancel` -> idle) at 320px/1440px                                                                                                      | `UIC-C3`, `UIC-B4`, `UIC-B7`, `REQ-channel-015.S4`                                                     | `web-e2e`      | `auto`   | Zero confirmation `dialog`, `touchTargets44px`, `noHorizontalOverflow`, axe wcag22aa                                                                                                                                    |
| `TL-014` | EP/BVA + Mutation      | `deriveChannelStatus` priority matrix (`Needs you` > `Producing` > `Ready` > `Setup`) & `ENTITY_STATUS_LABELS`/`COLORS`                                                                                                                | `UIC-G1`, `REQ-channel-028.S1`                                                                         | `ut`           | `auto`   | Vitest + StrykerJS mutation testing on `EntityStatusBadge.tsx`                                                                                                                                                          |
| `TL-015` | EP/BVA + Mutation      | `missingPresetFields` diffing: active skipped, removed at same level restored preserving edits & filtering invalid `givenTo`, stored at other level not duplicated, brand new preset added                                             | `UIC-G4`, `REQ-channel-031.S3`                                                                         | `ut`           | `auto`   | Vitest + StrykerJS mutation testing on `usePresetFields.ts`                                                                                                                                                             |
| `TL-016` | EP/BVA + Mutation      | `useOutputPlanReorder` pure rules: `isAnyStepKind`, fixed-step intra-step swap skipping `any`, `any`-step cross-step menu/keyboard/drop, boundary no-op, rollback on failure                                                           | `UIC-G3`, `REQ-channel-030.S2`, `REQ-channel-030.S3`, `REQ-channel-030.S4`                             | `ut`           | `auto`   | Vitest + StrykerJS mutation testing on `useOutputPlanReorder.ts`                                                                                                                                                        |
| `TL-017` | Exploratory            | Visual hierarchy, 5-second primary control test, spacing rhythm, no card-in-card                                                                                                                                                       | `UIC-A1`, `UIC-A3`, `UIC-A4`, `UIC-B1`                                                                 | `manual`       | `manual` | Charter `CH-01`                                                                                                                                                                                                         |
| `TL-018` | Exploratory            | Layer-map appropriateness & cognitive depth (`<= 2` layers)                                                                                                                                                                            | `UIC-A7`                                                                                               | `manual`       | `manual` | Charter `CH-02`                                                                                                                                                                                                         |
| `TL-019` | Exploratory            | Tactile hover/pressed (`:active`) feel across cards, badges, icon actions, drag handles                                                                                                                                                | `UIC-C6`                                                                                               | `manual`       | `manual` | Charter `CH-03`                                                                                                                                                                                                         |
| `TL-020` | Exploratory            | Copy hygiene: zero explainer sentences, sentence case, verb-first buttons, typographic glyphs, `tabular-nums`                                                                                                                          | `UIC-D4`, `UIC-D5`, `UIC-D6`                                                                           | `manual`       | `manual` | Charter `CH-04`                                                                                                                                                                                                         |
| `TL-021` | Exploratory            | Keyboard focus ring visibility near sticky header during vertical scroll (WCAG 2.4.11)                                                                                                                                                 | `UIC-E2`                                                                                               | `manual`       | `manual` | Charter `CH-05`                                                                                                                                                                                                         |
| `TL-022` | Exploratory            | Subjective visual polish & dark/light aesthetic parity (borders, shadows, muted badges, empty states)                                                                                                                                  | `UIC-F3`                                                                                               | `manual`       | `manual` | Charter `CH-06`                                                                                                                                                                                                         |

---

## 8. Exploratory Review Charters (Manual Items)

Reviewers execute these time-boxed charters against rendered pages (both light & dark, mobile & desktop); automated oracles already guard layout reflow, touch targets, viewport containment, hover/touch persistence, anchors, toast collision, card height, and axe WCAG 2.2 AA.

### `CH-01` — Five-Second Hierarchy & Spacing Rhythm (`A1`, `A3`, `A4`, `B1`)

- **Mission:** Explore `/channels` and `/channels/$channelId` (nominal and stress profiles) at `375×667` and `1440×900` to judge whether the owner's job fits one sentence, the eye lands on the primary control within 5 seconds, each card leads with identity and trails with status/counts/actions, and group spacing is visibly >= 2× intra-group spacing with no nested cards.
- **Duration:** 10 minutes.
- **Oracles / Heuristics:** Squint test; first-glance primary CTA identification; visual scan order top-to-bottom.

### `CH-02` — Layer Map Appropriateness (`A7`)

- **Mission:** Explore every secondary disclosure on `/channels` and `/channels/$channelId` to confirm no flat wall of controls exists where `docs/ui-guide.md §9` prescribes a layer (`Modal`, `Popover`, `HoverCard`, `Collapse`, `Menu`, `Tooltip`, `Tabs`, `Timeline`) and no interaction forces the owner > 2 layers deep.
- **Duration:** 10 minutes.
- **Oracles / Heuristics:** Compare every visible section and overlay against `docs/ui-guide.md §9`.

### `CH-03` — Pointer Hover & Pressed Tactile Feel (`C6`)

- **Mission:** Sweep the pointer across every clickable control (`ClickableCard`, `BadgeButton`, `IconAction`, `Button`, `NavLink`, `Tabs.Tab`, drag handle) and press-and-hold (`:active`) in both light and dark schemes to confirm immediate, unmistakable feedback without jarring layout shift.
- **Duration:** 5 minutes.
- **Oracles / Heuristics:** Consistent hover elevation/fill and pressed state across all clickable elements; disabled controls clearly non-interactive.

### `CH-04` — Copy, Labels & Typography Audit (`D4`, `D5`, `D6`)

- **Mission:** Read every visible string across all states (empty, populated, errors, modals, popovers, toasts, confirmation footers) to verify zero helper/explainer sentences (`RULE-no-explainer`), strict sentence case, verb-first buttons, consistent entity nouns, typographic `…`/`–`/`—`, correct singular/plural counts (no `"1 items"`), and aligned `tabular-nums`.
- **Duration:** 10 minutes.
- **Oracles / Heuristics:** Flag any sentence explaining how the UI works or inconsistent noun/verb pairing.

### `CH-05` — Keyboard Scroll & Sticky-Header Focus Obscuration (`E2`)

- **Mission:** Navigate `/channels` and `/channels/$channelId` (stress profile, scrolled down and back up via `Tab` / `Shift+Tab`, and after jumping via `#outputs-review-map`) to confirm the focused element's `:focus-visible` ring is never clipped or hidden behind the sticky 56px `AppShell.Header` (WCAG 2.4.11).
- **Duration:** 5 minutes.
- **Oracles / Heuristics:** Every `Tab` / `Shift+Tab` stop keeps the full control + focus outline visible below the header.

### `CH-06` — Light & Dark Visual Cohesion (`F3`)

- **Mission:** Inspect every route, card, badge, disabled button, modal, popover, and toast in both `light` and `dark` schemes (and after OS-preference load) for subtle contrast or surface flaws that pass WCAG numeric thresholds yet look washed out, boxed, or mismatched.
- **Duration:** 10 minutes.
- **Oracles / Heuristics:** No white patches on dark surfaces, readable disabled states, clear border separation on dark cards/modals.
