# Capability: Video UI (Studio desk)

> 2026-12-22: DR1–DR10 supersede earlier modal placement, scrolling, toast placement and stay-open decisions.

Core Stage 4 behaviour remains binding: [video pipeline](../video-pipeline/spec.md), [script & narration](../script-and-narration/spec.md), [cuts & moves](../cuts-and-moves/spec.md), [assembly & preview](../assembly-and-preview/spec.md) (`REQ-video-016`–`018`), and [video concurrency](../video-concurrency/spec.md).

Owner and coordinator UI decisions: round-8 decisions (`D13`–`D18`), Phase 2 answers & rulings (`P2-R1`–`R10`), Phase 3 rulings (`P3-R1`–`R13`), and Phase 4 rulings (`P4-R1`–`P4-R7`, all Option A decided). See [guideline additions](../../guideline-additions.md) for Video dialog classifications, preview readiness (`data-preview-painted`), and non-applicable rules.

## Studio desk Video UI requirements

### REQ-video-ui-001: Shell navigation, Settings sidebar row, and D15 channel switcher on Video routes

- **v3 sources**: `[RULE-shell-pages]`, `[D15]`, `[REQ-easy-ui]`, `[REQ-configuration]`
- **Checklist**: `A1`, `A2`, `A3`, `B4`, `D5`, `E1`, `E2`, `F4` — passes `docs/ui-checklist.md` on `/episodes/$episodeId` and `/settings`
- **Example map**:
  - **Rules**: M1–M4, N1–N3 below.
  - **Examples**:
    - Sidebar (`AppShell.Navbar`) holds page links only: `Channels`, `Series`, `Playbook`, `Settings`, `Jobs`. `Settings` (`UI.settingsNav`) is always enabled regardless of channel selection, links to `/settings`, and carries `aria-current="page"` on `/settings`.
    - On `/settings`, `UI.channelSwitcher` shows the persisted channel (or `Select channel` placeholder if none); picking a channel persists it and navigates to `/channels/$channelId` without altering settings.
    - On `/episodes/$episodeId`, once `episodes.get` loads, `UI.channelSwitcher` reflects `episode.channelId` and `UI.seriesNav` is enabled linking to `/channels/${episode.channelId}/series`. Picking another channel in `UI.channelSwitcher` persists it and navigates to `/channels/$newChannelId`. Neither route renders `Breadcrumbs`.
    - `UI.channelSwitcher` (and any Mantine `Select` on Video routes) retains keyboard focus when background queries refresh (`UIC-E2`, `P3-R11` / `P3 S6`).
    - Document titles follow `<subject> — All-in-One Studio`: `{episode.title} — All-in-One Studio` (loading/error fallback `Episode — All-in-One Studio`) and `Settings — All-in-One Studio`, with zero console errors or 404s over a 10 s idle window.
  - **Decisions**: `P4-R1` (keep `/episodes/$episodeId`; sync `UI.channelSwitcher` and `UI.seriesNav` after `episodes.get` resolves; switching channel navigates to `/channels/$newChannelId`).
- **Description**: Maps Video's global `/settings` route and channel-owned `/episodes/$episodeId` route onto the Studio desk shell (`AppShell`, sidebar page links, D15 header `Channel` switcher, document `<title>`), keeping keyboard focus intact across refreshes and avoiding `Breadcrumbs`.
- **MUST**:
  - M1. The sidebar includes `Settings` (`UI.settingsNav`) as an always-enabled page link to `/settings` with `aria-current="page"` when active; `UI.channelSwitcher` on `/settings` shows the persisted channel (or `Select channel`) and navigates to `/channels/$channelId` when a channel is picked.
  - M2. On `/episodes/$episodeId`, once `episodes.get` resolves, `UI.channelSwitcher` displays `episode.channelId`'s channel and enables `UI.seriesNav` to `/channels/${episode.channelId}/series`; picking a different channel in `UI.channelSwitcher` navigates to `/channels/$newChannelId`.
  - M3. `UI.channelSwitcher` and any Mantine `Select` on Video routes retain focus when queries refresh (`UIC-E2`).
  - M4. `/episodes/$episodeId` sets `<title>` `{episode.title} — All-in-One Studio` (fallback `Episode — All-in-One Studio`) and `/settings` sets `Settings — All-in-One Studio`, with zero console errors or 404s.
- **MUST NOT**:
  - N1. Never disable `Settings` when no channel is selected in `UI.channelSwitcher`.
  - N2. Never render `Breadcrumbs` on `/episodes/$episodeId` or `/settings`, or render an `<h1>` inside the shell header (`D15`).
  - N3. Never drop focus from an active `Select` during background query refreshes.

#### Scenario REQ-video-ui-001.S1: Settings sidebar row stays enabled without a channel and header switcher navigates cleanly

Proves: M1, N1, N2
Layers: ut, web-e2e, ui, visual

- **Given** a fresh browser session with no channel selected in `UI.channelSwitcher`
- **When** the owner activates `Settings` (`UI.settingsNav`), views `/settings`, and then selects a channel in `UI.channelSwitcher`
- **Then** `Settings` is enabled (while `Series` stays disabled), `/settings` loads without requiring a channel and marks `Settings` `aria-current="page"` with no `Breadcrumbs` and no header `<h1>`, and picking a channel navigates to `/channels/$channelId`

#### Scenario REQ-video-ui-001.S2: Episode detail syncs header channel switcher and Series nav without Breadcrumbs

Proves: M2, M3, N2, N3
Layers: ut, web-e2e, ui

- **Given** episode `ep_1` belonging to `ch_1` and `se_1`, with `ch_1` and `ch_2` available
- **When** the owner opens `/episodes/ep_1` in a fresh browser, focuses `UI.channelSwitcher` while `episodes.get` refreshes, and then picks `ch_2`
- **Then** `UI.channelSwitcher` reflects `ch_1`, `UI.seriesNav` links to `/channels/ch_1/series`, no `Breadcrumbs` appear, focus stays on `UI.channelSwitcher` across refresh, and picking `ch_2` navigates to `/channels/ch_2`

#### Scenario REQ-video-ui-001.S3: Video routes set exact All-in-One Studio document titles with zero 404s

Proves: M4
Layers: ut, web-e2e

- **Given** `/episodes/ep_1` (`title: "Why Debt Matters"`) and `/settings`
- **When** each route loads and stays idle for 10 s
- **Then** `<title>` reads `"Why Debt Matters — All-in-One Studio"` on episode detail and `"Settings — All-in-One Studio"` on settings, with zero console errors or 404s

---

### REQ-video-ui-002: Series Planned episodes card status, queue position, Produce, and navigation

- **v3 sources**: `[REQ-episode-cap]`, `[DES-shown]`, `[REQ-action-feedback]`, `[RULE-row-rhythm]`, `[RULE-row-actions]`, `[RULE-token-forms]`
- **Checklist**: `A2`, `A3`, `B1`, `B4`, `B7`, `C1`, `C4`, `D5`, `E1`, `E3`, `E4`, `E5`, `H2`, `H3`, `H7` — passes `docs/ui-checklist.md` on `/channels/$channelId/series/$seriesId`
- **Example map**:
  - **Rules**: M1–M5, N1–N4 below.
  - **Examples**:
    - On `/channels/$channelId/series/$seriesId`, `PlannedEpisodesCard` renders one flat shared-grid row per materialized episode: `#order · Link(title → /episodes/$episodeId) · question (truncate, hidden < sm) · StatusPill (TID.episodePill) · [Produce button if planned|cancelled] · [CaretDownIcon expand toggle for pitch]`.
    - Status vocabulary (`StatusPill` dot form): `Planned` (`gray`), `Waiting · {ordinal(linePosition)} in line` (or `Waiting` when `linePosition === null`, `gray`), `Producing` (`cobalt`, pulsing), `Waiting for review` (`yellow`), `Failed` (`red`), `Cancelled` (`gray`), `Done` (`teal`).
    - `Produce` (`Button variant="default"`, never competing with the header's `filled` primary action per `C1`) renders ONLY on `planned` and `cancelled` episodes.
    - Clicking `Produce` runs via `useActionToast` (`Producing episode…` → `Episode queued` or persistent error `Could not produce episode: <reason>`), disables produce triggers while pending so double-clicks send one request, and refreshes `series.get`, `episodes.get`, and `channels.get` (reporting refresh failure separately if re-read fails).
    - Sibling rows have equal resting height (`±1px`, `expectRowRhythm`) at `320px`–`1440px` without nesting interactive elements inside `<button>`.
  - **Decisions**: `P4-R2` (one shared dot-form status pill across `PlannedEpisodesCard` and `EpisodeDetailPage`; `Held for review` removed) and `P4-R3` (flat grid row with sibling controls; zero nested interactive elements; Series pitch disclosure kept).
- **Description**: Extends Stage 2's `PlannedEpisodesCard` to surface live Stage 4 episode status and 1-based queue position in dot-pill form, navigable `/episodes/$episodeId` links, and `Produce` actions gated to `planned`/`cancelled` episodes without breaking `RULE-row-rhythm` or WCAG `nested-interactive`.
- **MUST**:
  - M1. Each row in `PlannedEpisodesCard` renders `#order`, a link `{episode.title}` to `/episodes/${episode.id}`, `question` (truncated, hidden below `sm`), dot-form `StatusPill` (`TID.episodePill`) showing truthful server status including `Waiting · {ordinal(linePosition)} in line`, and an optional sibling `CaretDownIcon` disclosure for `pitch` (`FadeClamp`) with zero nested interactive elements.
  - M2. `Produce` (`variant="default"`) is rendered on a row ONLY when `episode.status` is `'planned'` or `'cancelled'`.
  - M3. Activating `Produce` runs `episodes.produce` via `useActionToast` (`Producing episode…` → `Episode queued`), disables conflicting produce triggers while pending (one request on double-click), and refreshes `series.get` and channel activity.
  - M4. On `episodes.produce` failure (e.g. `CONFLICT` or invalid channel plan), the page shows a persistent specific error toast (`Could not produce episode: <reason>`), re-reads `series.get`, and reports any refresh failure separately.
  - M5. Every row in `PlannedEpisodesCard` keeps equal resting height (`±1px`), single-line layout at `≥320px`, `≥44×44px` mobile touch targets, and zero horizontal overflow (`expectRowRhythm`, `expectReflow`).
- **MUST NOT**:
  - N1. Never render `Produce` on `waiting`, `producing`, `held`, `failed`, or `done` episode rows (`REQ-video-018` N2).
  - N2. Never nest `<a href>` or `Produce` `<button>` inside an outer `<button>` (`nested-interactive`).
  - N3. Never render a second `variant="filled"` primary button inside `PlannedEpisodesCard` (`C1`), or render a row overflow `Menu` (`RULE-row-actions`).
  - N4. Never leave stale `Planned` status after `Produce` fails because another tab started or invalidates it.

#### Scenario REQ-video-ui-002.S1: Planned episode rows display truthful statuses, queue position, links, and Produce gating

Proves: M1, M2, N1, N2, N3
Layers: ut, web-e2e, ui, visual

- **Given** a series with 7 episodes in states `planned`, `waiting` (`linePosition: 2`), `producing`, `held`, `failed`, `cancelled`, and `done`
- **When** `SeriesDetailPage` renders `PlannedEpisodesCard`
- **Then** each row shows its exact dot-form `StatusPill` (`Planned`, `Waiting · 2nd in line`, `Producing` pulsing, `Waiting for review`, `Failed`, `Cancelled`, `Done`) and a link to `/episodes/$episodeId`, `Produce` appears ONLY on `planned` and `cancelled` rows (`variant="default"`), and zero nested interactive elements or row menus exist

#### Scenario REQ-video-ui-002.S2: Produce pending lock, toast feedback, and error refresh

Proves: M3, M4, N4
Layers: ut, web-e2e, ui, visual

- **Given** a series with a `planned` episode `ep_1`
- **When** the owner double-clicks `Produce` while held pending, and in a second case `episodes.produce` rejects with `CONFLICT` (server already `producing`)
- **Then** case 1 sends exactly one request, disables produce controls while pending, shows `Producing episode…` → `Episode queued`, and updates to server state; case 2 shows persistent error toast naming the server reason and refreshes `series.get` to `Producing`

#### Scenario REQ-video-ui-002.S3: Planned episode rows maintain row rhythm and pitch disclosure across 320px to 1440px

Proves: M1, M5
Layers: ut, web-e2e, ui, visual

- **Given** `PlannedEpisodesCard` with short, 120-character, and unbroken-URL episode titles/questions/pitches
- **When** inspected at `320px`, `375px`, `768px`, and `1440px` in `light` and `dark`, at rest and with a pitch expanded
- **Then** `expectRowRhythm`, `expectReflow`, `expectNoClippedText`, `expectTouchTargets44`, and `expectNoInnerScrollbars` pass

---

### REQ-video-ui-003: Episode detail profile EntityHeader, status pill, custom fields, and lifecycle actions

- **v3 sources**: `[RULE-entity-header]`, `[RULE-entity-profile]`, `[RULE-token-forms]`, `[P2-R10]`, `[P3-R11]`, `[phase2-decisions #6]`
- **Checklist**: `A1`, `A2`, `A3`, `A4`, `B4`, `C1`, `D5`, `D6`, `E1`, `E3`, `E4`, `G1`, `H1`, `H2`, `H3`, `H5` — passes `docs/ui-checklist.md` on `/episodes/$episodeId`
- **Example map**:
  - **Rules**: M1–M6, N1–N4 below.
  - **Examples**:
    - `EntityHeader` displays avatar tile (`entityInitials(episode.title)`), visible `<h1>` `{episode.title}` (`lineClamp={2}`, full text in DOM + `title` attribute), dot-form `StatusPill` (`TID.entityStatusBadge`, `data-status={episode.status}`), `CategoryText` (`Episode #{episode.order}`) + parent series link (`/channels/${episode.channelId}/series/${episode.seriesId}`), `FadeClamp` `question` & `pitch`, and episode-level custom fields (`Not set · Add value` + `(i)` field description).
    - When `episode.status === 'failed'`, click-activated `(i)` `About episode status` opens `TID.statusRefusalPopover` showing `failedTask` and `failedError` (`Escape` returns focus to trigger; casual hover opens nothing).
    - Header lifecycle actions obey `C1` (at most one `variant="filled"` primary button): `Produce` (`filled`) on `planned`/`cancelled`; `Cancel` (`default`) on `waiting`/`producing`/`held`; `Edit fields` (`default`) when the channel defines active `episode`-level fields; NO `Delete episode…` (no delete endpoint exists in Stage 4).
    - Loading renders layout-preserving `Skeleton` (`TID.episodeDetailLoading`); `NOT_FOUND` renders `Episode not found` (`TID.episodeNotFoundAlert`) with recovery link; other load errors render `Alert color="red"` (`TID.episodeLoadErrorAlert`) naming server reason.
    - Fits `320px`, `375px`, `768px`, `800px`, and `1440px` under 120-char titles and long unbroken URLs with zero overflow.
  - **Decisions**: `P4-R2` (`Waiting for review` / `Waiting · Nth in line`) and `P4-R5` (episode-level custom fields read-only in `EntityHeader`, edited in `Edit fields` `EditorModal` via `channels.getFieldValues` / `channels.setFieldValues`).
- **Description**: Renders the top profile band of `/episodes/$episodeId` using shared `EntityHeader`, Studio desk token forms, bounded 2-line `h1` clamp (`P2-R10`/`P3-R11`), read-only episode custom fields, single primary action discipline, and distinct loading/missing/error states.
- **MUST**:
  - M1. `EpisodeDetailPage` renders one visible `<h1>` (`{episode.title}`, clamped to 2 lines with full DOM text and `title` attribute) inside `EntityHeader`, avatar tile, `CategoryText` (`Episode #{order}`), parent series link, and `FadeClamp` `question`/`pitch`.
  - M2. `EntityHeader` displays one dot-form `StatusPill` (`TID.entityStatusBadge`) using the unified vocabulary (`Planned`, `Waiting · {ordinal(linePosition)} in line` / `Waiting`, `Producing` pulsing, `Waiting for review`, `Failed`, `Cancelled`, `Done`). When `status === 'failed'`, click-activated `(i)` `About episode status` opens `TID.statusRefusalPopover` with `failedTask` and `failedError`, closing on `Escape` and restoring focus.
  - M3. Active `episode`-level custom fields from the episode's channel (`channels.get` + `channels.getFieldValues`) display read-only in `EntityHeader` (`Not set · Add value` opening `Edit fields` focused on that row, plus `(i)` field description trigger and `FadeClamp` on long values).
  - M4. Header actions show `Produce` (`variant="filled"`) ONLY on `planned`/`cancelled`, `Cancel` (`variant="default"`) ONLY on `waiting`/`producing`/`held`, and `Edit fields` (`variant="default"`) when active episode-level fields exist, keeping at most one `variant="filled"` button in the view (`C1`).
  - M5. Loading (`TID.episodeDetailLoading`), `NOT_FOUND` (`TID.episodeNotFoundAlert` with navigation link), and load error (`TID.episodeLoadErrorAlert` naming server reason) are distinct and keyboard navigable.
  - M6. `EntityHeader` fits `320px`, `375px`, `768px`, `800px`, and `1440px` without horizontal overflow under stress names and long unbroken URLs.
- **MUST NOT**:
  - N1. Never render more than one `variant="filled"` primary button in the view, and never render `Delete episode…` (no delete endpoint exists).
  - N2. Never render two redundant `Waiting` badges on `waiting` episodes (`P4-R2`) or open status failure popovers on hover.
  - N3. Never render inline editable inputs for episode custom fields inside `EntityHeader` (`RULE-edit-in-modal`).
  - N4. Never show `Produce` on `waiting`/`producing`/`held`/`failed`/`done` or `Cancel` on `planned`/`failed`/`cancelled`/`done`.

#### Scenario REQ-video-ui-003.S1: Profile header displays episode identity, 2-line title clamp, dot status, and lifecycle actions

Proves: M1, M2, M4, N1, N2, N4
Layers: ut, web-e2e, ui, visual

- **Given** episodes in `planned`, `waiting` (`linePosition: 2`), `producing`, `held`, `cancelled`, and `done`
- **When** `EpisodeDetailPage` renders each episode
- **Then** `EntityHeader` shows one `<h1>` clamped to 2 lines (full name in DOM and `title`), dot-form `StatusPill` (`Planned`, `Waiting · 2nd in line`, `Producing` pulsing, `Waiting for review`, `Cancelled`, `Done`), `CategoryText` `Episode #{order}`, parent series link, `Produce` (`filled`) only on `planned`/`cancelled`, `Cancel` (`default`) only on `waiting`/`producing`/`held`, and zero `Delete episode…` actions

#### Scenario REQ-video-ui-003.S2: Failed episode status info popover opens on click/Enter and restores focus on Escape

Proves: M2, N2
Layers: ut, web-e2e, ui, visual

- **Given** a `failed` episode with `failedTask: "episode.script.voice-over"` and `failedError: "TTS timeout"`
- **When** the owner hovers over `About episode status`, then clicks or presses `Enter`, then presses `Escape`
- **Then** hovering opens nothing, activation opens `TID.statusRefusalPopover` inside the viewport displaying the task and error, and `Escape` closes it and returns focus to `UI.episodeStatusInfoButton`

#### Scenario REQ-video-ui-003.S3: Episode-level custom fields display read-only in EntityHeader with Not set and info triggers

Proves: M3, N3
Layers: ut, web-e2e, ui, visual

- **Given** an episode whose channel defines `episode`-level fields `"Key Tickers"` (`lines`, unset) and `"Hook Angle"` (`text`, set to `"Debt clock"`, with instruction)
- **When** `EpisodeDetailPage` renders
- **Then** `EntityHeader` displays `"Hook Angle"` with `"Debt clock"` and `"Key Tickers"` with `Not set · Add value` (opening `Edit fields` focused on `"Key Tickers"`), `(i)` instruction triggers work on click, and zero inline field inputs appear in `EntityHeader`

#### Scenario REQ-video-ui-003.S4: Episode loading, missing, and load error states are distinct and keyboard navigable

Proves: M5
Layers: ut, web-e2e, ui, visual

- **Given** `/episodes/ep_1` is loading, then returns `NOT_FOUND`, then returns `"Database timeout"`
- **When** the owner visits each state via keyboard
- **Then** loading shows `TID.episodeDetailLoading`, missing shows `TID.episodeNotFoundAlert` (`Episode not found` + recovery link), error shows `TID.episodeLoadErrorAlert` naming `"Database timeout"`, and `:focus-visible` remains clear

#### Scenario REQ-video-ui-003.S5: Profile header fits mobile, tablet, and desktop widths under stress data

Proves: M6
Layers: ut, web-e2e, ui, visual

- **Given** an episode with a 120-character title, 400-character `question` containing a 90-character unbroken URL, and 5 active episode custom fields
- **When** viewed at `320px`, `375px`, `768px`, `800px`, and `1440px` in `light` and `dark`
- **Then** zero horizontal overflow or text clipping occurs, the title clamps to 2 lines, and `FadeClamp` bounds long prose

---

### REQ-video-ui-004: Conditional EpisodeActivityZone, waiting polling, live SSE stream, failure recovery, and pending lock

- **v3 sources**: `[RULE-activity-zone]`, `[RULE-steps-shown]`, `[REQ-no-dead-items]`, `[REQ-action-feedback]`, `[REQ-easy-ui]`
- **Checklist**: `C4`, `C5`, `D3`, `E1`, `G2`, `H2`, `H4` — passes `docs/ui-checklist.md` on `/episodes/$episodeId`
- **Example map**:
  - **Rules**: M1–M9, N1–N6 below.
  - **Examples**:
    - Idle (`planned`, `cancelled`, `done`): `EpisodeActivityZone` (`TID.episodeActivity`) is **omitted completely from the DOM** (`G2`, no `"Nothing in production"` placeholder).
    - `waiting`: `EpisodeActivityZone` displays `Waiting · {ordinal(linePosition)} in line` and polls `episodes.get` (`1000ms`) until admitted to `producing` without reload (`REQ-video-018` M6, S8).
    - `producing`: subscribes to `episodes.events` for `episodeId`/`activeRunId`, rendering vertical Mantine `Timeline` (`bulletSize={32}`) with canonical `Code` task names (`episode.investigation.fact-sheet`, `episode.script.voice-over`, `"Waiting for playbook moves (n)"`), **no unrequested event counts** (`RULE-concise-copy`), and `Reconnecting to live updates…` on dropped streams.
    - SSE resilience (`REQ-video-018` M6, M7, S6, S7): reconnects with `afterSeq` = highest `seq` seen for `activeRunId` using exponential backoff (`250ms` → `5s`, reset only when a stream delivers an event — never stopping on empty-close or thrown reconnect); drops `seq <= highestSeq`; ignores foreign `runId` events and re-reads `episodes.get`; ignores replayed pre-approve `awaiting_approval` while `producing`; clears stale events on episode switch or new run; invalidates `episodes.composition` when step/output/cut state advances.
    - `held`: displays `Waiting for review` with `Review outputs` anchor to `#steps` clearing the sticky header.
    - `failed`: displays `failedTask` in mono `Code` (`TID.episodeFailedTaskCode`) + `failedError`; primary `Retry` (`episodes.retry`) when `checklistExhausted === false`; hides `Retry` and guides to `Rework` (`#steps`) when `checklistExhausted === true`.
    - Pending lock & error re-read (`REQ-video-018` M5, M7): while any mutation is pending, every action control (`Produce`, `Cancel`, `Approve`, `Retry`, `Rework`, `Edit fields`) is disabled and open modal inputs are read-only; any error re-reads `episodes.get` (reporting refresh failure if re-read fails); a confirmed action whose follow-up re-read fails keeps its success toast and reports refresh failure separately.
  - **Questions**: None.
- **Description**: Implements `EpisodeActivityZone` directly under `EntityHeader` (`RULE-activity-zone`), omitting it when idle, polling while `waiting`, streaming resumable SSE `Timeline` steps while `producing`, guiding review when `held`, surfacing exact `failedTask` + `Retry` vs `Rework` recovery when `failed`, and enforcing the global pending lock + post-action refresh invariants.
- **MUST**:
  - M1. `EpisodeActivityZone` renders directly under `EntityHeader` ONLY when `episode.status` is `'waiting'`, `'producing'`, `'held'`, or `'failed'`; it is omitted completely from the DOM when `'planned'`, `'cancelled'`, or `'done'`.
  - M2. While `waiting`, `EpisodeActivityZone` displays queue position (`Waiting · {ordinal(linePosition)} in line`) and polls `episodes.get` so admission transitions the page to `Producing` without reload.
  - M3. While `producing`, `EpisodeActivityZone` subscribes to `episodes.events` for `activeRunId`, renders live steps in a vertical Mantine `Timeline` with canonical `Code` task names (and outside-need move waits), omits unrequested event counts, and invalidates `episodes.composition` as cuts/outputs advance.
  - M4. On SSE disconnect or error before terminal/held exit (including empty-close loops and failed reconnects), the client re-reads `episodes.get`, shows `Reconnecting to live updates…`, and reconnects with `afterSeq` = highest `seq` seen for `activeRunId` using exponential backoff (`250ms` → `5s`, reset only when a stream delivers an event).
  - M5. Duplicate events (`seq <= highestSeq`) are dropped; events with `runId !== activeRunId` are ignored and trigger `episodes.get`; replayed pre-approve `awaiting_approval` events while `producing` do not stop live updates; stale events clear on episode switch or new run.
  - M6. While `held`, `EpisodeActivityZone` shows `Waiting for review` with `Review outputs` (`#steps`, clearing the sticky header).
  - M7. When `failed`, `EpisodeActivityZone` shows `failedTask` in mono `Code` and `failedError`; task failures (`checklistExhausted === false`) show primary `Retry` (`episodes.retry`), while checklist-exhausted failures (`checklistExhausted === true`) hide `Retry` and guide to `Rework`.
  - M8. While any episode mutation is pending, all episode action buttons (`Produce`, `Cancel`, `Approve`, `Retry`, `Rework`, `Edit fields`) are disabled and open modal inputs are read-only; double-clicks send at most one request.
  - M9. After any action error (e.g. `CONFLICT` or failed enqueue), the page re-reads `episodes.get` to match server state (reporting refresh failure if re-read fails); after a confirmed action whose follow-up re-read fails, the success toast keeps its success copy plus the separate refresh-failure detail.
- **MUST NOT**:
  - N1. Never render `EpisodeActivityZone` or an idle placeholder when `status` is `planned`, `cancelled`, or `done` (`G2`).
  - N2. Never display `Retry` when `checklistExhausted === true`, and never display unrequested event-count text (`{N} step events received`).
  - N3. Never drop or stop reconnecting after an empty SSE close or failed reconnect while `producing`, never show foreign `runId` events, and never freeze on a replayed `awaiting_approval` while `producing`.
  - N4. Never allow a second mutation request while one is in flight.
  - N5. Never leave stale pre-action status on screen after a server transition error, and never misreport a confirmed write as failed when only follow-up refresh failed.
  - N6. Never let `#steps` anchor navigation sit hidden behind the sticky AppShell header (`E1`).

#### Scenario REQ-video-ui-004.S1: Activity zone is omitted when idle and waiting auto-polls to producing

Proves: M1, M2, N1
Layers: ut, web-e2e, ui, visual

- **Given** `ep_1` in `planned`, `cancelled`, and `done`, and `ep_2` in `waiting` (`linePosition: 1`) later admitted to `producing`
- **When** `EpisodeDetailPage` renders each state
- **Then** idle states (`planned`, `cancelled`, `done`) render zero `TID.episodeActivity` elements, and `ep_2` displays `Waiting · 1st in line` and automatically transitions to `Producing` without a reload

#### Scenario REQ-video-ui-004.S2: Live SSE Timeline renders canonical tasks, reconnects with backoff, and isolates runId

Proves: M3, M4, M5, N2, N3
Layers: ut, web-e2e, ui, visual

- **Given** `ep_1` is `producing` on `run_ep_1` after gate approval
- **When** SSE delivers `seq: 1`, drops, reconnects with an empty close then a thrown error, receives duplicate `seq: 1`, foreign `runId: "run_other"`, replayed `awaiting_approval`, and finally `seq: 2` (`episode.script.voice-over`) and `completed`
- **Then** canonical `Code` task names render without unrequested event counts, `Reconnecting to live updates…` shows during disconnect and clears on open, `afterSeq: 1` is passed with backoff, `run_other` never renders and triggers `episodes.get`, replayed `awaiting_approval` does not stop updates, and switching to `ep_2` clears `ep_1`'s events

#### Scenario REQ-video-ui-004.S3: Held anchor clears sticky header; failed transient shows Retry while checklist-exhausted hides Retry

Proves: M6, M7, N2, N6
Layers: ut, web-e2e, ui, visual

- **Given** a `held` episode, a transient `failed` episode (`failedTask: "episode.script.voice-over"`, `checklistExhausted: false`), and a checklist-exhausted `failed` episode (`checklistExhausted: true`)
- **When** the owner activates `Review outputs` on the `held` episode, clicks `Retry` on the transient failure, and inspects the checklist-exhausted episode
- **Then** `#steps` scrolls clear of the sticky header, transient failure shows `"episode.script.voice-over"` in `Code` and clickable `Retry`, and checklist exhaustion hides `Retry` and guides to `Rework`

#### Scenario REQ-video-ui-004.S4: Global pending lock blocks duplicate calls and errors re-read server state cleanly

Proves: M8, M9, N4, N5
Layers: ut, web-e2e, ui, visual

- **Given** a `held` episode `ep_1` and a `failed` episode `ep_2`
- **When** `Approve` is held pending and clicked twice, then `Approve` rejects with `CONFLICT` (server `cancelled`), and in another case `Retry` succeeds while follow-up `episodes.get` fails with `"Network down"`
- **Then** all episode action buttons stay disabled during pending with one request sent, `CONFLICT` re-reads to `Cancelled` with persistent error toast, and confirmed `Retry` keeps `"Episode retrying"` while reporting `"Network down"` separately

---

### REQ-video-ui-005: Production steps Timeline, scoped outputs, owner Approve, and absence of gates/reorder

- **v3 sources**: `[REQ-steps]`, `[REQ-output-approver]`, `[REQ-review-anytime]`, `[RULE-pipeline-steps]`, `[RULE-row-rhythm]`, `[RULE-reorder]`, `[RULE-passive-submit]`
- **Checklist**: `A3`, `A4`, `A6`, `B1`, `B3`, `B4`, `C1`, `D1`, `D4`, `D6`, `E1`, `G3`, `H2`, `H3`, `H7` — passes `docs/ui-checklist.md` on `/episodes/$episodeId`
- **Example map**:
  - **Rules**: M1–M6, N1–N4 below.
  - **Examples**:
    - `Steps` `Card` (`id="steps"`) renders a vertical Mantine `Timeline` (`bulletSize={32}`, Phosphor `Icon` per step sharing the 32px step title line box: `Series plan`, `Investigation`, `Script`, `Material`, `Assembly`) — NO `1. 2. 3.` numbering, NO nested `Card`s (`B1`), NO inline `Rework` `<form>`s (`RULE-one-view`).
    - Step 1 (`Series plan`) is read-only with `StatusPill` (`Approved` / `seriesPlanStatus`) and zero inline helper paragraphs (`"Read-only: the approved series plan."` moves to click-only `(i)` `About steps`).
    - Steps 2–5 show step title, `StatusPill` (`Waiting`, `Running`, `Waiting for review`, `Done`, `Failed`, `Outdated`), and `Rework {Step}` button (opening `Rework step` `EditorModal`) ONLY when `canRework` (`status` is `held`, `failed`, or `done`) and step has started (`running`/`held`/`done`/`failed`/`outdated`).
    - Output rows inside each step use one flat shared CSS grid (`kind icon CategoryText · name truncate · ActorChip Agent/You · StatusPill · [Approve] · [CaretDownIcon expand]`) — ≤ 2 actions per row, no nested interactive elements, equal resting height (`±1px`).
    - `Approve` (`Button variant="light" color="cobalt"`, keeping `C1` ≤ 1 `filled` button even when 2+ outputs are `proposed`) renders ONLY when `episode.status === 'held' && output.status === 'proposed' && output.approver === 'owner'`.
    - Expanding an output row reveals ONLY that output's own checklist (`CheckCircleIcon` `Passed` / `XCircleIcon` `Failed` from latest `reviewRun` round or pending `checklist`), `note` (e.g. `"Not built in Stage 4"` for `skipped`), and `FadeClamp` content summary.
    - Explicit absence (`RULE-pipeline-steps`, `RULE-reorder`, `RULE-passive-submit`): NO `Pause for review` `Switch`, NO drag-reorder grip or `Move up`/`Move down`, NO row overflow `Menu`, and NO 250 ms passive-submit writes.
  - **Decisions**: `P4-R4` (no inline rework forms; `Rework {Step}` opens `Rework step` `EditorModal`).
- **Description**: Renders the five production steps as a Studio desk vertical `Timeline` with flat shared-grid output rows, strictly scoped per-output checklists, modal-triggered `Rework`, gated owner `Approve` actions, and explicit absence of channel-level gate switches, reorder controls, and passive writes.
- **MUST**:
  - M1. `Steps` (`id="steps"`) renders `Series plan`, `Investigation`, `Script`, `Material`, and `Assembly` in a vertical Mantine `Timeline` (`bulletSize={32}` Phosphor bullets sharing each step title's 32px line box), with no `1. 2. 3.` numbering and no nested `Card`s.
  - M2. `Series plan` displays read-only `StatusPill` with zero inline explainer paragraphs; steps 2–5 display `StatusPill` and a `Rework {Step}` button (opening `Rework step` `EditorModal`) ONLY when `episode.status` is `held`, `failed`, or `done` and the step has started.
  - M3. Each output renders as a flat shared-grid row (`CategoryText` kind, truncated `name`, icon-only `ActorChip` `Agent`/`You`, dot-form `StatusPill`) with equal resting height (`±1px`, `expectRowRhythm`) and at most 2 sibling controls (`Approve` + expand toggle).
  - M4. `Approve` (`variant="light"`) is shown ONLY when `episode.status === 'held'`, `output.status === 'proposed'`, and `output.approver === 'owner'`; approving the last owner output releases the gate (`waiting` → `producing`), while partial approval keeps `held`.
  - M5. Expanding an output row reveals ONLY that output's own `checklist`/`reviewRun` (`Passed`/`Failed` Phosphor icons), `note` (including `"Not built in Stage 4"` for `skipped`), and `FadeClamp` content summary without inner scrollbars.
  - M6. `EpisodeDetailPage` renders zero `Pause for review` switches, zero drag-reorder grips or `Move up`/`Move down` controls, zero row overflow `Menu`s, and zero passive-submit debounced writes.
- **MUST NOT**:
  - N1. Never show `Approve` on `skipped`, `approved`, `outdated`, `failed`, or `agent`-approved outputs, or while `episode.status === 'producing'` / `'waiting'`.
  - N2. Never show `Rework {Step}` on unstarted steps or while `episode.status` is `'producing'` or `'waiting'`, and never render an inline rework `<form>` inside a step.
  - N3. Never leak another output's checklist items into an output row, and never nest `Card` inside `Card`.
  - N4. Never render `Pause for review` switches, reorder grips/`Move up`/`Move down`, row `Menu`s, or actor text pills.

#### Scenario REQ-video-ui-005.S1: Held step shows Approve only on proposed owner outputs with strictly scoped checklists

Proves: M1, M3, M4, M5, N1, N3
Layers: ut, web-e2e, ui, visual

- **Given** `ep_1` is `held` at `investigation` with `Research` (`owner`, `proposed`, its own checklist) and `Clippings` (`agent`, `skipped`, `"Not built in Stage 4"`)
- **When** the owner opens `/episodes/ep_1` and expands `Research` and `Clippings`
- **Then** `Investigation` shows `Waiting for review`, `Research` shows `Proposed`, `You` icon, `Approve`, and its own checklist only, `Clippings` shows `Skipped` and `"Not built in Stage 4"` with zero `Approve` buttons, and no nested cards or numbered `1. 2. 3.` step titles exist

#### Scenario REQ-video-ui-005.S2: Partial approval preserves hold; last approval releases gate; producing hides Approve and Rework

Proves: M2, M4, N1, N2
Layers: ut, web-e2e, ui, visual

- **Given** `ep_1` is `held` at `script` with `Script` (`owner`, `proposed`) and `Voice-over` (`owner`, `proposed`), and `ep_2` is `producing` with a `proposed` output and started step
- **When** the owner approves `Script` then `Voice-over` on `ep_1`, and views `ep_2`
- **Then** approving `Script` keeps `ep_1` in `Waiting for review`, approving `Voice-over` transitions `ep_1` to `Waiting` → `Producing`, and `ep_2` hides every `Approve` and `Rework` trigger while `producing`

#### Scenario REQ-video-ui-005.S3: Output rows hold row rhythm and expand cleanly without inner scrollbars

Proves: M3, M5
Layers: ut, web-e2e, ui, visual

- **Given** steps with 120-character output names and long multi-item checklists across `320px`, `375px`, `768px`, and `1440px`
- **When** `expectRowRhythm` and `expectNoInnerScrollbars` run at rest and with an output expanded
- **Then** all output rows across steps share equal resting height (`±1px`), names ellipsize before badges/actions wrap, and expanded checklists wrap without inner scrollbars

#### Scenario REQ-video-ui-005.S4: Episode steps render no review switches, reorder controls, row menus, or passive writes

Proves: M6, N4
Layers: ut, web-e2e

- **Given** a populated `/episodes/ep_1` with multiple steps and outputs
- **When** inspected for pipeline switches, reorder controls, row menus, and background writes
- **Then** zero `Pause for review` switches, zero `Reorder` grips or `Move up`/`Move down` buttons, zero row `Menu` triggers, and zero passive-submit API writes occur

---

### REQ-video-ui-006: Cuts list and Playbook move links

- **v3 sources**: `[REQ-playbook]`, `[DEF-move-use]`, `[RULE-mantine-only]`, `[RULE-row-rhythm]`, `[RULE-fade-clamp]`, `[RULE-concise-copy]`
- **Checklist**: `A3`, `A4`, `A6`, `B1`, `B3`, `B4`, `B7`, `D1`, `D5`, `E1`, `H2`, `H7` — passes `docs/ui-checklist.md` on `/episodes/$episodeId`
- **Example map**:
  - **Rules**: M1–M4, N1–N3 below.
  - **Examples**:
    - `Cuts` `Card` (`id="cuts"`) renders once `episode.cuts.length > 0` (omitted before `shot-list` creates cuts).
    - Each cut renders as a flat shared-grid expandable row (replacing raw HTML `<table>` that overflowed at 320px): `{cut.chapterOrder}.{cut.order}` (tabular), `{cut.startSec.toFixed(1)}–{cut.endSec.toFixed(1)} s` (tabular, hidden below `sm`), truncated `cut.narration` / `cut.sceneNeed.intent`, dot-form `StatusPill` (`Planned` / `Waiting for move` / `Composed`, `data-status={cut.status}`), link `Move` → `/playbook/${cutMoveId(cut.moveVersionId)}` (stripped of `-vN`/`_vN`, or `—` when `moveVersionId === null`), and sibling `CaretDownIcon` disclosure revealing full `narration`, `sceneNeed.intent`, and `CategoryText` `evidence` (`xs` block padding, `FadeClamp` on overflow).
    - Long cut lists (> 4 rows) bound with shared `FadeClamp` + `Show more` / `Show less` without counts.
  - **Questions**: None.
- **Description**: Replaces the raw HTML `<table>` in `EpisodeDetailPage` with responsive, flat shared-grid expandable cut rows that preserve every cut's chapter/order, timing, narration, scene need, Playbook move link (stripped of version suffix), and status while fitting `320px`–`1440px` without horizontal scroll.
- **MUST**:
  - M1. `Cuts` (`id="cuts"`) renders when `episode.cuts.length > 0`, displaying each cut on a flat shared-grid row with `{chapterOrder}.{order}`, `{startSec.toFixed(1)}–{endSec.toFixed(1)} s` (hidden below `sm`), truncated `narration`/`sceneNeed.intent`, dot-form `StatusPill` (`Planned`, `Waiting for move`, `Composed`), and `Move` link to `/playbook/${cutMoveId(cut.moveVersionId)}` (or `—` when unresolved).
  - M2. Activating a cut's disclosure toggle (`CaretDownIcon`) reveals full `narration`, `sceneNeed.intent`, `CategoryText` `evidence`, and timing with `xs` block padding and no inner scrollbar.
  - M3. Long cut lists bind with shared `FadeClamp` + `Show more` / `Show less` containing zero item counts.
  - M4. Cut rows satisfy `expectRowRhythm` (`±1px` resting height), `≥44×44px` mobile touch targets, and zero horizontal overflow across `320px`–`1440px` in `light` and `dark`.
- **MUST NOT**:
  - N1. Never render raw HTML `<table>` / `<tr>` / `<td>` elements or link a cut to a pinned `-vN` version path (`/playbook/move-v1`).
  - N2. Never nest `<a href>` inside an outer `<button>` (`nested-interactive`).
  - N3. Never display unrequested cut counts in the heading or `Show more` / `Show less` buttons.

#### Scenario REQ-video-ui-006.S1: Cuts rows display timings, status pills, and /playbook/$moveId links stripped of version suffix

Proves: M1, N1, N2
Layers: ut, web-e2e, ui, visual

- **Given** an episode with composed cuts pinned to `move_1-v1` and a planned cut with `moveVersionId: null`
- **When** `EpisodeDetailPage` renders `Cuts`
- **Then** each row renders flat without raw `<table>`, the pinned cut's `Move` link targets `/playbook/move_1` (never `/playbook/move_1-v1`), the unresolved cut displays `—`, and `Move` is a sibling of the expand control

#### Scenario REQ-video-ui-006.S2: Expanding a cut reveals full narration and scene need; long lists bound without counts

Proves: M2, M3, N3
Layers: ut, web-e2e, ui, visual

- **Given** an episode with 8 cuts including a 300-character narration and long `sceneNeed.intent`
- **When** the owner activates `Show more`, expands the long cut row by `Enter`, and activates `Show less`
- **Then** `Show more`/`Show less` show no counts, expanding reveals full narration and `CategoryText` evidence with no inner scrollbar, and collapsing returns to the bounded view

#### Scenario REQ-video-ui-006.S3: Cuts list holds row rhythm and reflow from 320px to 1440px

Proves: M4
Layers: ut, web-e2e, ui, visual

- **Given** stress cuts across multiple chapters
- **When** measured at `320px`, `375px`, `768px`, and `1440px` in `light` and `dark`
- **Then** `expectRowRhythm`, `expectReflow`, `expectNoClippedText`, and `expectTouchTargets44` pass

---

### REQ-video-ui-007: Episode preview player, data-preview-painted readiness, and draft download

- **v3 sources**: `[REQ-video-frameworks]`, `[DES-remotion-assembly]`, `[DES-remotion-player]`, `[DEF-audit]`
- **Checklist**: `A3`, `A6`, `B4`, `C6`, `D4`, `D5`, `E1`, `E3`, `F1`, `F3`, `H4` — passes `docs/ui-checklist.md` on `/episodes/$episodeId`
- **Example map**:
  - **Rules**: M1–M5, N1–N3 below.
  - **Examples**:
    - `Episode preview` `Card` (`UI.episodePreviewSection`) renders once `episodes.composition` returns non-null (`cut-renders` exists; returns `null` earlier).
    - Header shows `Episode preview` + click-activated `(i)` `About episode preview` (`InfoTip` Popover — zero inline explainer subtitle).
    - `EpisodePlayer` mounts `@remotion/player` `<Player>` with fixed `EpisodeComposition` from `@aio/video`, `spaceKeyToPlayOrPause={false}`, deterministic 30 fps `durationInFrames`, fills, audio chapters, and `[data-beat="<name>"]` markers from `episodes.composition`.
    - Readiness contract (`data-preview-painted`): frame container sets `data-preview-frame` and `data-preview-buffering="true|false"`; `EpisodeComposition` sets `data-preview-composition`, `data-preview-content`, and `data-preview-painted="true"` after `document.fonts?.ready` once visible content and `[data-beat]` are painted in the rendered frame (supporting both frame `0` and `initialFrame > 0`). `@aio/video`'s shared `MovePreviewComposition` preserves its `data-preview-painted` signal for Stage 3 Playbook.
    - When `video` output has `content.draft.path` and `status` is `'proposed'` or `'approved'` (not `outdated`/`failed`), a Mantine `Anchor` (`Download draft ({durationSec.toFixed(1)} s)`, `download`, `href={draft.path}`) renders inside the preview card.
    - 16:9 frame fits `320px`–`1440px` in both `light` and `dark` with zero horizontal overflow.
  - **Decisions**: `P4-R6` (`Download draft` shows when `content.draft.path` exists and `status` is `proposed` or `approved`).
- **Description**: Renders `EpisodePlayer` on the Studio desk card layout using fixed `EpisodeComposition` from `@aio/video`, implements the `data-preview-painted` readiness contract for visual captures, exposes `Download draft` cleanly, and fits all viewports and schemes.
- **MUST**:
  - M1. `Episode preview` renders when `episodes.composition` returns non-null, mounting `@remotion/player` `<Player>` with fixed `EpisodeComposition` (`@aio/video`), `spaceKeyToPlayOrPause={false}`, 30 fps `durationInFrames`, cut fills, and `[data-beat="<name>"]` markers.
  - M2. `EpisodePlayer` exposes `data-preview-frame` and `data-preview-buffering="true|false"`; `EpisodeComposition` (and shared `MovePreviewComposition` in `@aio/video`) exposes `data-preview-composition`, `data-preview-content`, and `data-preview-painted="true"` after `document.fonts?.ready` once visible content and `[data-beat]` have painted in the active frame (including `initialFrame > 0`).
  - M3. Technical preview context lives inside click-activated `(i)` `About episode preview`, with zero inline explainer paragraphs.
  - M4. When the `video` output has `content.draft.path` in status `'proposed'` or `'approved'`, a Mantine `Anchor` (`Download draft ({durationSec.toFixed(1)} s)`, `download`) links to `/media/episodes/{episodeId}/draft.mp4`.
  - M5. The 16:9 preview frame scales cleanly across `320px`–`1440px` in `light` and `dark` with zero horizontal overflow.
- **MUST NOT**:
  - N1. Never evaluate agent-written TSX or dynamic code in `EpisodePlayer` or `EpisodeComposition` (`REQ-video-016` N2).
  - N2. Never render `EpisodePlayer` when `episodes.composition` is `null`, or show `Download draft` for an `outdated` or `failed` video output.
  - N3. Never break `MovePreviewComposition`'s `data-preview-painted` readiness contract when moving it to `@aio/video`.

#### Scenario REQ-video-ui-007.S1: EpisodePlayer renders fixed EpisodeComposition with fills, data-beat markers, and data-preview-painted

Proves: M1, M2, M3, N1, N3
Layers: ut, web-e2e, ui, visual

- **Given** `EpisodeCompositionProps` where `cut_2` (`startFrame: 36`, `durationFrames: 30`) uses fill `"$3.4B"` and beat `"land"`
- **When** `EpisodePlayer` renders at frame `0` and in a second case at `initialFrame: 50`
- **Then** `[data-preview-frame]` reports `data-preview-buffering="false"`, `[data-preview-composition]` sets `data-preview-painted="true"` after fonts ready, `"$3.4B"` and `[data-beat="land"]` render at frame `50` without evaluating dynamic TSX, and technical context opens only via `About episode preview`

#### Scenario REQ-video-ui-007.S2: Download draft link appears on proposed or approved Video and hides when outdated or null

Proves: M4, N2
Layers: ut, web-e2e, ui, visual

- **Given** an episode with `episodes.composition === null`, then `video` in `proposed` with `draft.path: "/media/episodes/ep_1/draft.mp4"` (`2.2 s`), then `approved`, then `outdated` after rework
- **When** `EpisodeDetailPage` renders each state
- **Then** null composition omits `Episode preview`, `proposed` and `approved` render `Download draft (2.2 s)` pointing to `/media/episodes/ep_1/draft.mp4`, and `outdated` hides `Download draft`

#### Scenario REQ-video-ui-007.S3: Episode preview fits 320px to 1440px in light and dark without overflow

Proves: M5
Layers: web-e2e, ui, visual

- **Given** `EpisodePlayer` rendered on `/episodes/ep_1`
- **When** inspected at `320px`, `375px`, `768px`, and `1440px` in `light` and `dark`
- **Then** the 16:9 frame stays within viewport bounds with zero horizontal scroll

---

### REQ-video-ui-008: Video dialogs (Rework step, Edit fields), RULE-dialog-save classes, and D16 toasts

- **v3 sources**: `[REQ-action-feedback]`, `[RULE-edit-in-modal]`, `[RULE-action-toast]`, `[RULE-dialog-save]`, `[D16]`, `[P2-R5]`, `[P2-R8]`
- **Checklist**: `A6`, `B4`, `B6`, `B7`, `C4`, `C5`, `D3`, `D5`, `D6`, `E1`, `E2`, `F7`, `G5` — passes `docs/ui-checklist.md` on `/episodes/$episodeId`
- **Example map**:
  - **Rules**: M1–M6, N1–N4 below.
  - **Examples**:
    - Both Video modals (`Rework step`, `Edit fields`) use `EditorModal` (bottom sheet below `sm`, sticky `EditorModalFooter`, `ToastSlot`, `@mantine/form` `useForm`).
    - `Rework step` (`Trigger / creation` class): opened from `Rework {Step}` button on a started step; validates non-blank `Rework notes`. On success: closes, top-left page toast `Rework started`, refreshes `episodes.get` / `episodes.composition`, focuses `EpisodeActivityZone`. On error: stays open preserving `notes`, shows persistent error in `ToastSlot`, and re-reads `episodes.get`.
    - `Edit fields` (`Multi-section entity editor` class): opened from `Edit fields` button or `Not set · Add value` (focusing that field row). Renders active `episode`-level custom fields (`text` / `lines`), `(i)` instruction, and `Filled by` icon-only `ActorChip` (`Agent`/`You`). `Save fields` disabled when clean (`No changes`). On success: closes with page toast `Episode fields saved` and returns focus. On error: stays open preserving dirty rows, shows persistent error in `ToastSlot`. Untouched rows follow server refresh while edited rows keep typed text (`P2-R8`).
    - Dirty close on either modal confirms in place (`Discard changes` / `Keep editing`); `Escape` / close returns focus to the opener.
    - Page toasts appear at the top-left under the app header; when the drawer reaches the corner or on phones they occupy a band under the drawer header.
  - **Decisions**: `P4-R4` (`Rework step` modal) and `P4-R5` (`Edit fields` modal).
- **Description**: Brings Video's `Rework step` and `Edit fields` dialogs onto `EditorModal`, `@mantine/form`, `RULE-dialog-save` outcome classes, `P2-R8` draft preservation, dirty-close protection, and `D16` top-left toasts.
- **MUST**:
  - M1. `Rework step` opens in `EditorModal` (bottom sheet below `sm`), requires non-blank `Rework notes`, disables submission while pending or while `status` is `producing`/`waiting`, and on success closes, shows top-left toast `Rework started`, refreshes episode/composition state, and focuses `EpisodeActivityZone`.
  - M2. `Edit fields` opens in `EditorModal` (bottom sheet below `sm`, focusing the targeted field row when opened via `Not set · Add value`), edits active `episode`-level custom fields via `channels.setFieldValues`, keeps `Save fields` disabled with `No changes` when clean, and on success closes with `Episode fields saved` on the page and returns focus.
  - M3. Both modals guard dirty close in place (`Discard changes` / `Keep editing`) and restore focus to the trigger control when closed (`Escape` or `Cancel`).
  - M4. On server refusal, both modals stay open with typed values preserved and display a persistent specific error in `ToastSlot`; in `Edit fields`, untouched rows follow live refreshes while dirty rows keep the owner's draft (`P2-R8`).
  - M5. Below `sm` (`320px`, `375px`), every `EditorModal` renders as a bottom sheet with its own scrolling body between visible header and `EditorModalFooter` keeping every field reachable above the footer while the page behind stays fixed.
  - M6. Toasts appear at the top-left under the app header, or in a band under the drawer header when the drawer reaches that corner or on phones; toast text and close button remain visible.
- **MUST NOT**:
  - N1. Never render inline `Rework` forms or inline field inputs on `/episodes/$episodeId` (`RULE-one-view`).
  - N2. Never discard a dirty draft on `Escape` or backdrop click without in-place confirmation.
  - N3. Never close either drawer on failure, conflict or partial save, and never clear `Rework notes` before server confirmation.
  - N4. Never obscure toast text or its close button, or let a toast cover drawer controls (`C4`).

#### Scenario REQ-video-ui-008.S1: Rework step modal validates, submits, closes, toasts, and focuses activity

Proves: M1, M6, N1, N3
Layers: ut, web-e2e, ui, visual

- **Given** `ep_1` is `held` at `material` with `script` started
- **When** the owner clicks `Rework Script`, tries submitting blank notes, then enters `"Open on the 2008 crash"` and clicks `Start rework`
- **Then** blank notes fail client validation with zero requests, valid submission closes `Rework step`, shows top-left page toast `Rework started`, marks `material` `Outdated`, and focuses `EpisodeActivityZone`

#### Scenario REQ-video-ui-008.S2: Edit episode fields closes on success and preserves dirty drafts across refresh and error

Proves: M2, M4, N1, N3
Layers: ut, web-e2e, ui, visual

- **Given** `ep_1` has active episode fields `"Hook Angle"` (`Agent`) and `"Key Tickers"` (`You`)
- **When** the owner opens `Edit fields` via `Not set · Add value` on `"Key Tickers"`, edits `"Key Tickers"` to `"NVDA"`, sees `"Hook Angle"` refresh on server update, saves successfully, and in a second case hits `CONFLICT`
- **Then** `"Key Tickers"` receives initial focus, untouched `"Hook Angle"` follows server updates while dirty `"Key Tickers"` keeps `"NVDA"`, successful save closes `Edit fields` with `Episode fields saved` on the page and focus returned, and `CONFLICT` keeps `"NVDA"` with a persistent `ToastSlot` error

#### Scenario REQ-video-ui-008.S3: Dirty close confirms in place and restores trigger focus on close

Proves: M3, N2
Layers: ut, web-e2e, ui, visual

- **Given** `Rework step` (and in a second case `Edit fields`) has unsaved changes
- **When** the owner presses `Escape`, clicks `Keep editing`, then presses `Escape` again and clicks `Discard changes`
- **Then** `Keep editing` preserves all typed input, and `Discard changes` closes the modal without saving and returns focus to the button that opened it

#### Scenario REQ-video-ui-008.S4: Mobile drawers render bottom sheets with visible footer and toasts remain visible

Proves: M5, M6, N4
Layers: ut, web-e2e, ui, visual

- **Given** `Rework step` and `Edit fields` opened at `320px` and `375px`, and a page toast triggered at `1440px`
- **When** the owner tabs to the last field on mobile and inspects toast placement at `1440px`
- **Then** mobile drawers render as bottom sheets with a visible page gap and the last input visible above `EditorModalFooter`, zero horizontal overflow occurs, and at `1440px` page toasts remain visible at top-left

---

### REQ-video-ui-009: Settings page (`/settings`), Production section

- **v3 sources**: `[REQ-configuration]`, `[REQ-episode-cap]`, `[REQ-action-feedback]`, `[RULE-mantine-only]`, `[RULE-mantine-full]`, `[RULE-concise-copy]`
- **Checklist**: `A1`, `A2`, `A3`, `B4`, `B7`, `C1`, `C4`, `D4`, `D5`, `E1`, `E2`, `E3`, `F7`, `H1`, `H4` — passes `docs/ui-checklist.md` on `/settings`
- **Example map**:
  - **Rules**: M1–M6, N1–N3 below.
  - **Examples**:
    - `/settings` renders visible `<h1>` `Settings` over titled sections. The `Production` section has an `<h2>`, a click-activated `(i)` `About production settings` (`InfoTip` Popover), four Mantine `NumberInput`s, each with a few words on what it changes (`Episodes in production (1–10)`, `Series plan review rounds (1–5)`, `Playbook move review rounds (1–5)`, `Episode review rounds (1–5)`), and one primary `Button` (`variant="filled"`, `Save`).
    - Loading shows layout-preserving `Skeleton` (`TID.settingsLoading`); load error shows `Alert color="red"` (`TID.settingsLoadError`) with server reason and `Retry`.
    - `Save` is enabled once a value differs from the stored one, sends only the changed values, and the toast names each saved value.
    - Review rounds start at `3`. A run reads the number when it starts and keeps it, also when retried.
    - Saving a valid cap runs `production.updateSettings` through `useActionToast` (`Saving production settings…` → `Episodes in production set to <N>`), disables `Save` (`Saving…`) while in flight, and persists across reload.
    - Client validation blocks `0`, `11`, empty, or non-integer input before sending; server errors display persistent specific toast (`Could not save production settings: <reason>`) while preserving the owner's entered value; background query refreshes never overwrite an edited dirty input.
  - **Questions**: None.
- **Description**: Upgrades `ProductionSettingsPage` (`/settings`) from raw HTML inputs to Mantine `Card`, `@mantine/form`, `NumberInput`, `InfoTip`, and `useActionToast` while preserving `REQ-video-018` M4 behaviour and dirty-draft survival.
- **MUST**:
  - M1. `/settings` renders one visible `<h1>` `Settings` and a titled `Production` section with a click-activated `(i)` `About production settings`, the four Mantine `NumberInput`s, and one primary `Save` button (`variant="filled"`) using `@mantine/form` `useForm`.
  - M2. Loading (`TID.settingsLoading`) and load error (`TID.settingsLoadError` `Alert` with server reason) are distinct from the loaded form.
  - M3. Submitting a valid integer `1..10` runs `production.updateSettings` via `useActionToast` (`Saving production settings…` → `Episodes in production set to <N>`), disables `Save` while pending, and persists across reload.
  - M5. `Save` sends only the changed values (`production.updateSettings` accepts any non-empty subset), leaves the others stored as they were, and the toast names what was saved.
  - M6. Review rounds are whole numbers `1..5`, default `3`. Each new series plan, playbook move and episode run takes the stored number; runs in progress and retries keep theirs.
  - M4. Out-of-range (below `1` or above the field's maximum) or non-integer inputs fail client validation; server refusals keep the entered value and show a persistent specific error toast; background query refreshes never overwrite an edited value.
- **MUST NOT**:
  - N1. Never render raw `<input>`, `<label>`, `<button>`, or inline explainer paragraphs on `/settings` (a field's few-word `description` is not a paragraph).
  - N2. Never overwrite an owner's active typed input when `production.getSettings` refetches.
  - N3. Never send `production.updateSettings` for values outside their range or allow double-submit while saving.

#### Scenario REQ-video-ui-009.S1: Production settings loads, updates cap via useActionToast, and persists across reload

Proves: M1, M3, N1
Layers: ut, web-e2e, ui, visual

- **Given** `production.getSettings` returns `{ episodesInProduction: 1 }`
- **When** the owner opens `/settings`, enters `3`, clicks `Save`, and reloads
- **Then** the form uses Mantine `NumberInput` and `@mantine/form`, shows `Saving production settings…` → `Episodes in production set to 3`, calls `production.updateSettings({ episodesInProduction: 3 })` once, and still shows `3` after reload

#### Scenario REQ-video-ui-009.S2: Validation blocks invalid values; pending lock and server error preserve draft

Proves: M3, M4, N3
Layers: ut, ui, visual

- **Given** `/settings` is loaded with `{ episodesInProduction: 1 }`
- **When** the owner submits `0` and `11`, then enters `4`, clicks `Save` twice while held pending, and in another case the server rejects with `"Database down"`
- **Then** `0` and `11` show inline field errors with zero requests, pending disables `Save` with one request sent, and `"Database down"` shows a persistent error toast while keeping `4` in the input

#### Scenario REQ-video-ui-009.S3: Loading, load error, and dirty-draft survival across background refresh

Proves: M2, M4, N2
Layers: ut, ui, visual

- **Given** `/settings` is loading, then fails with `"Settings unavailable"`, then loads `{ episodesInProduction: 1 }`
- **When** the owner types `5` without saving and a background `production.getSettings` refresh returns `{ episodesInProduction: 2 }`
- **Then** loading shows `TID.settingsLoading`, error shows `TID.settingsLoadError` naming `"Settings unavailable"`, and the typed `"5"` is not overwritten by the background refresh

#### Scenario REQ-video-ui-009.S4: Review rounds save only what changed, within 1..5

Proves: M5, M6
Layers: ut, it, ui

- **Given** an installation that never saved review rounds
- **When** the owner opens `/settings`, tries `6`, then saves two review rounds fields
- **Then** all three start at `3`, `6` is refused without a request, only the two changed values are sent, the others keep their stored value, and the toast names both

#### Scenario REQ-video-ui-009.S5: Saved review rounds reach new runs and leave runs in progress alone

Proves: M6
Layers: it

- **Given** a run of each kind that started with one number of review rounds
- **When** the owner saves another number, then retries the earlier run and starts a new one
- **Then** the earlier run and its retry keep their number and the new run takes the saved one

---

### REQ-video-ui-010: Studio desk tokens, Phosphor icons, row rhythm, click-only explanations, colour schemes, and responsive a11y

- **v3 sources**: `[RULE-taste]`, `[RULE-align]`, `[RULE-icons]`, `[RULE-token-forms]`, `[RULE-row-rhythm]`, `[RULE-explain]`, `[RULE-no-explainer]`, `[RULE-hover-colour-only]`, `[RULE-concise-copy]`, `[RULE-color-scheme]`, `[RULE-responsive]`
- **Checklist**: `A6`, `A7`, `B2`, `B4`, `B5`, `B7`, `C2`, `C6`, `D2`, `D3`, `D4`, `D5`, `D6`, `E1`, `E2`, `E3`, `E4`, `E5`, `E6`, `F1`, `F2`, `F3`, `F5`, `F6`, `F8`, `H1`, `H2`, `H3`, `H4`, `H7` — passes `docs/ui-checklist.md` on `/episodes/$episodeId`, `/settings`, and `PlannedEpisodesCard`
- **Example map**:
  - **Rules**: M1–M6, N1–N4 below.
  - **Examples**:
    - Phosphor icons (`@phosphor-icons/react`, `Icon`-suffixed, `regular` weight) only; zero raw HTML elements (`div/span/p/button/input/textarea/select/ul/ol/li/table/h1-6/a`) or inline `style={{}}` in Video feature code; zero hex/rgb literals; font floor `≥ 12.5px` (`expectMinFontSize`).
    - Studio desk token grammar (`expectTokenForms`): statuses = dot `StatusPill`, category/kind = `CategoryText`, keys/task names = mono `Code`, actor = icon-only `ActorChip` (`Agent` / `You`).
    - Equal resting row height (`±1px`, `expectRowRhythm`) across `PlannedEpisodesCard`, `Steps` outputs, and `Cuts` rows at `320/375/768/1440` × `light/dark`, with single-line rows at rest and `data-truncate="end"`.
    - Click-only `(i)` explanations (`About episode status`, `About steps`, `About episode preview`, `About production settings`, `About <field>`) open on click/tap/`Enter`, close on `Escape` returning focus; zero inline explainer paragraphs; concise sentence-case copy and toasts; colour-only hover (`expectHoverColourOnly`).
    - Zero horizontal overflow at `320px`, `375px`, and `200%` zoom; `Burger` mobile nav closes on route selection; `≥44×44px` touch targets; unobscured `:focus-visible` rings; zero inner scrollbars (`expectNoInnerScrollbars`); `light`/`dark` `expectAxeClean`, `Toggle colour scheme` persistence, and OS-dark first load.
  - **Questions**: None.
- **Description**: Enforces Studio desk visual grammar, Phosphor icon hygiene, equal-height single-line row rhythm, click-only explanations, concise copy, colour-only hover, responsive accessibility, no inner scrollbars, and first-class light/dark colour schemes across all Video surfaces.
- **MUST**:
  - M1. Video feature components use stock Mantine components, theme tokens, and Phosphor icons exclusively (zero raw HTML elements, zero inline `style={{}}` objects, zero raw hex/rgb colours, zero font sizes `< 12.5px`).
  - M2. Token forms stay distinct across all Video pages: dot `StatusPill` for status, `CategoryText` for kind/evidence/order, mono `Code` for `failedTask`/field keys, and icon-only `ActorChip` (`Agent`/`You`) for actors.
  - M3. `PlannedEpisodesCard`, `Steps` outputs, and `Cuts` rows satisfy `expectRowRhythm` (`±1px` resting height, centred controls, single-line layout at `≥320px`, ellipsized names before wrap) across `320px`, `375px`, `768px`, and `1440px` in `light` and `dark`.
  - M4. All `(i)` `InfoTip` explanations open only on click/tap/`Enter`, close on `Escape` returning focus, and never duplicate explanations or open on casual hover; copy uses sentence case, verb-first buttons, zero explainer paragraphs, zero unrequested counts, and concise toasts (`Producing episode…` / `Episode queued`, `Output approved`, `Episode cancelled`, `Episode retrying`, `Rework started`, `Episode fields saved`, `Episodes in production set to <N>`).
  - M5. Hover on all Video clickables and status pills changes colour only (`expectHoverColourOnly`), and zero independent inner scrollbars exist in cards or lists; the drawer body may scroll (`expectNoInnerScrollbars`).
  - M6. At `320px`, `375px`, and `200%` zoom, Video routes have zero horizontal overflow, `≥44×44px` mobile touch targets, `Burger` nav closing on selection, unobscured `:focus-visible` rings, and `expectAxeClean` passing in `light`, `dark`, scheme-toggle reload, and OS-dark first load.
- **MUST NOT**:
  - N1. Never render raw HTML elements, inline `style={{}}`, non-Phosphor icons, actor text pills, or text smaller than `12.5px`.
  - N2. Never open any explanation layer on hover, include inline helper paragraphs, or include unrequested counts.
  - N3. Never introduce an independent inner scrollbar inside a card or list, or animate geometry/shadow on hover.
  - N4. Never obscure focused controls behind the sticky header or fail WCAG AA contrast in `light` or `dark`.

#### Scenario REQ-video-ui-010.S1: Studio desk tokens, Phosphor icons, and min font size hold across light and dark

Proves: M1, M2, N1
Layers: ut, web-e2e, ui, visual

- **Given** `/episodes/ep_1`, `/settings`, and `PlannedEpisodesCard` showing statuses, kinds, actors, and failed task codes
- **When** inspected in `light` and `dark`
- **Then** only Phosphor icons render, dot `StatusPill`, `CategoryText`, mono `Code`, and icon-only `ActorChip` (`Agent`/`You`) stay distinct, zero raw HTML or inline `style={{}}` objects appear in Video features, and `expectMinFontSize` (`12.5px`) passes

#### Scenario REQ-video-ui-010.S2: Row rhythm holds across Planned episodes, Step outputs, and Cuts at 320px to 1440px

Proves: M3
Layers: ut, web-e2e, ui, visual

- **Given** stress `PlannedEpisodesCard`, `Steps` outputs, and `Cuts` rows (with 120-character names and long tokens)
- **When** `expectRowRhythm` runs at `320px`, `375px`, `768px`, and `1440px` in `light` and `dark` across rest, expanded, and pending states
- **Then** sibling resting heights differ by at most `1px`, controls centre on one line box, names truncate before actions wrap, and optional trailing metadata hides below `sm`

#### Scenario REQ-video-ui-010.S3: Click-only explanations, concise copy, and colour-only hover hold across Video routes

Proves: M4, M5, N2, N3
Layers: ut, web-e2e, ui, visual

- **Given** `/episodes/ep_1`, `/settings`, and their `(i)` triggers (`About episode status`, `About steps`, `About episode preview`, `About production settings`, `About <field>`)
- **When** the owner hovers, activates by click/`Enter`, presses `Escape`, and checks `expectHoverColourOnly` and `expectSentenceCase`
- **Then** hovering opens nothing, activation opens `Popover` inside viewport, `Escape` returns focus, zero explainer paragraphs or unrequested counts appear, and hover changes colour only

#### Scenario REQ-video-ui-010.S4: Responsive reflow, 44px touch targets, focus clearance, no inner scrollbars, and scheme persistence hold

Proves: M5, M6, N3, N4
Layers: ut, web-e2e, ui, visual

- **Given** stress Video routes loaded under OS-dark first load, then toggled via `Toggle colour scheme` and tested at `320px`, `375px`, and `200%` zoom
- **When** the owner navigates via mobile `Burger`, tabs through every control, and runs `expectReflow`, `expectTouchTargets44`, `expectFocusNotObscured`, `expectNoInnerScrollbars`, and `expectAxeClean`
- **Then** zero horizontal overflow or inner scrollbars occur, touch targets reach `44×44px`, `:focus-visible` rings clear the sticky header, scheme preference persists without flash, and `expectAxeClean` passes in both schemes

---

## Core API & Contract Changes (`P4-R7` Decided; Stage 4 API/Green Track)

The Stage 4 Video UI works on the existing `episodes.*`, `production.*`, `series.*`, and `channels.*` contracts plus **one decided cross-app consistency change (`P4-R7`)** (mirroring Phase 2 `P2-R9` for Series and Phase 3 `P3-R6` for Playbook) and **one optional convenience enhancement**:

1. **Decided (`P4-R7`) — `jobs.approve` / `jobs.cancel` and `JobDetailPage` guard for `episode` runs (mirrors `P2-R9` and `P3-R6`):**
   - **What the UI needs:** Episode production runs are managed and decided exclusively on `/episodes/$episodeId` (`episodes.approveOutput`, `episodes.cancel`, `episodes.rework`, `episodes.retry`), keeping `episodes.status`, `episode_steps`, `episode_outputs`, `activeRunId`, and `runs.status` atomic. Today `feature/video` inserts episode runs into `runs` without a `kind` or `episodeId`, and `origin/develop`'s `JobsService` only guards `series_plan` and `playbook-move` runs.
   - **Exact API / contract change (Stage 4 API/Green track):**
     - `packages/contract/src/schemas.ts` (+ `openapi.json`): extend `JobKindSchema` with `'episode'` (`z.enum(['job', 'series_plan', 'playbook-move', 'episode'])`) and add `episodeId: z.string().min(1).nullable().optional()` to `JobSchema`.
     - `apps/api`: add a new Drizzle migration numbered after `0010_video_tables` adding `kind` / `episode_id` (or reusing `kind` with `'episode'` + nullable `episode_id` FK detached to `null` on episode/series delete while keeping `kind = 'episode'`) on `runs` created by `beginProduce`, `beginRework`, and `beginRetry`; `jobs.approve` and `jobs.cancel` reject any run with `kind === 'episode'` with `CONFLICT` (`EpisodeRunManagedOnEpisodePageError`: `"Episode production runs must be managed on the episode page"`) before publishing a control or queueing a job; `jobs.get` and `jobs.list` expose `episodeId`.
     - `apps/web` (`JobDetailPage.tsx`): when `job.kind === 'episode'`, hide `Approve`, `Reject`, and `Cancel` and render one link `Open episode` → `/episodes/${job.episodeId}` when `job.episodeId` is non-null (and neither when detached).
   - **Decided in:** `P4-R7` (`decisions.md` & `guideline-additions.md`).

2. **Optional enhancement (`P4-R5`) — Episode-level custom fields on `EpisodeDetailSchema`:**
   - Today `EpisodeDetailPage` can read active `episode`-level custom field definitions and values via existing `channels.get({ channelId: episode.channelId })` and `channels.getFieldValues({ channelId: episode.channelId, level: 'episode', entityId: episode.id })` and save via `channels.setFieldValues`.
   - Optionally adding `fieldDefinitions` (active `level === 'episode'`) and `fieldValues` directly to `EpisodeDetailSchema` (mirroring `SeriesDetailSchema`) removes the follow-up query waterfall after `episodes.get` resolves.
