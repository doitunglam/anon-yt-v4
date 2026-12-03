# Capability: Series UI (Studio Desk)

Terms in _italics_ are defined in `design.md → Definitions`. Layer key `ui` is the Storybook + Storybook Vitest addon layer (`docs/testing-guide.md` §1); `visual` is BackstopJS generated from Storybook's story index. Web UT scenarios run against `apps/web/src/test/fake-series-server.ts` (stateful transitions, never stubbing the transition under test); web e2e journeys run against the real API, worker, and web app with the deterministic fake model.

---

## Inventory of Existing Series Pages & Flows (Pre-Studio Desk Baseline)

Before the Studio desk migration (`feature/series` at `ad27670`), Stage 2 exposes two web surfaces, both built with pre-Mantine raw HTML elements (`div`/`section`/`ul`/`ol`/`button`/`input`/`textarea`), global CSS classes (`.card`, `.btn`, `.badge`, `.page-stack`), inline `style={{}}`, and Title Case copy:

1. **Channel detail — Series section (`/channels/$channelId`, composed in `apps/web/src/routes/channels/$channelId.tsx` via `apps/web/src/features/series-list/ChannelSeriesSection.tsx`)**
   - Lists the channel's series with title link to `/channels/$channelId/series/$seriesId`, plan status badge (`None` / `Drafting` / `Proposed` / `Approved` / `Failed`), a second red badge `Failed: <failedTask>` when failed, planned episode count (`X / Y planned`), and topic text.
   - Renders an always-open inline `"New series"` form (`Series title`, `Topic`, `Episode count`, `"Create series"`) directly inside the card, nested `.card` items inside `.card`, and an explainer empty state (`"No series yet. Create one below to start planning episodes."`).
   - Flows: list series, create series (`series.create`) with `useActionToast`, navigate to series detail.

2. **Series detail (`/channels/$channelId/series/$seriesId`, `apps/web/src/routes/channels/$channelId_.series.$seriesId.tsx` → `apps/web/src/features/series-detail/SeriesDetailPage.tsx`)**
   - Renders six stacked `.card` sections:
     1. **Header**: raw `← Back to <Channel>` button, `<h1>` title, status `.badge`, topic, `"Target: N episodes"`, inline `"Edit"` toggle expanding an inline metadata form (`Series title`, `Topic`, `Episode count`, `"Save changes"`), and an unconfirmed red `"Delete series"` button.
     2. **Live progress / failure banner**: shown when `drafting` (`"Planning in progress"` / `"Reconnecting to live updates…"` + raw `<ol>` of `<code>` task names streamed via resumable SSE `series.planEvents`) or `failed` (`"Planning failed"`, `failedTask`, `failedError`, `"Retry"` button or explainer paragraph pointing to `"Rework Plan"` when checklist exhausted).
     3. **Series Plan card**: channel readiness alert when `!planValid`, `Premise` & `Viewer Promise` (no proposed episode slate shown before approval), `"Generate Plan"`, `"Approve Plan"`, and an always-open inline `"Rework notes"` form (`"Rework Plan"`).
     4. **Series Plan Checklist card**: flat dump of every review round and every check item (`Pass`/`Fail` `.badge` + criterion + note).
     5. **Planned Episodes card**: explainer empty state (`"No planned episodes yet. Approve a passing series plan to materialize episodes."`) or nested `.card` list items (`#order`, title, `Planned` `.badge`, `Question`, `pitch`; `demand`/`surprise`/`cost` omitted).
     6. **Series Custom Fields card**: separate always-open inline form card editing `series`-level custom field values (`channels.setFieldValues`, `"Save custom fields"`).
   - Flows: load series + channel readiness, edit metadata, save series custom fields, delete series, generate plan (`startPlan`), follow resumable SSE stream (`planEvents`) with backoff reconnect and run isolation, approve plan (`approvePlan`, non-optimistic via `drafting` → `approved`), rework plan (`reworkPlan`) from `drafting`/`proposed`/`approved`/`failed`, retry failed task (`retryPlanTask`), global action-pending disable lock, confirmed-action refresh-failed toast, and post-error series re-read.

### Gaps Closed by This Studio Desk Spec (`AGENTS.md` UI Rules 1–22)

- Replaces raw HTML, global CSS classes, inline `style={{}}`, and nested cards with stock Mantine 9 (`@mantine/core`, `@mantine/form`, `@mantine/hooks`, `@mantine/notifications`, `@tabler/icons-react`) and Studio desk theme tokens (`cobalt`, Bricolage Grotesque / Instrument Sans / JetBrains Mono, soft radii, light & dark).
- Moves series-level custom fields (defined on the channel's `"Asked for each series and episode"`) into the **profile `EntityHeader`** at the top (`Not set · Add value` → `Edit series` focused on that row) and edits `Basics` + `Series fields` in one **`Edit series` `Modal`** using the shared **`AttributeTable`** pattern (`RULE-entity-profile`, `RULE-attribute-table`, `RULE-edit-in-modal`).
- Moves `"New series"` and `"Rework plan"` forms out of the page flow into **`EditorModal`** overlays (`fullScreen` below `sm`, dirty-close in-place confirmation, `ToastSlot` clearance).
- Moves `"Delete series…"` into the header `⋯` `Menu` with **in-place** `Confirm delete` / `Cancel` swap (never unconfirmed, never a confirmation `Modal`).
- Unifies status display on dot-form **`EntityStatusBadge`** (`No plan` / `Drafting` / `Proposed` / `Approved` / `Failed`, with `Failed` exposing `failedTask` & `failedError` in a hover/focus/tap `Popover`) and enforces distinct token forms (`RULE-token-forms`), `Timeline` live steps (`RULE-pipeline-steps`), `Collapse` for long lists (`> 3` series, `> 3` proposed ideas, earlier checklist rounds, `> 5` checks, `> 3` planned episodes), the five-rung explanation ladder (`RULE-explain`), strict sentence case + zero flow explainer prose (`D4–D5`), `>= 12.5px` type floor, `±1px` alignment, `320px` reflow, and `44px` mobile touch targets.
- Fixes the structural checklist-exhausted check in the UI (`failedTask === 'series.plan.review' && reviewRun !== null && !reviewRun.passed` — never matching `failedError` text, `REQ-series-007` N2).

---

## Copy Audit (`RULE-no-explainer`, `RULE-explain`, `docs/ui-checklist.md` D4–D6)

Every user-visible string pinned by Stage 2 Series UI specs, `ui-ids.md`, and tests is audited below before entering Red: zero explainer paragraphs in flow, strict sentence case (proper nouns/acronyms/user titles excepted), verb-first buttons, typographic `…`/`–`/`—`, singular/plural helpers, and domain consequence toasts (never bare `"Saved"` / `"Series updated"`).

| Surface / Control                            | Exact Final Copy                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Audit Check                                                     |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Series section heading (`/channels/$id`)     | `Series`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Sentence case, noun                                             |
| Series section `(i)` `InfoTip`               | Label: `About series` · Body: `Series group related episodes under one premise and plan.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Rung 4 `InfoTip`, not in flow                                   |
| Series section empty state                   | `No series yet` + `New series` button                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `D1`/`D4`: zero explainer sentence                              |
| Series section load error                    | `Failed to load series: <reason>`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `D3`: names failure + server reason                             |
| Series section primary CTA & modal title     | `New series` (button & dialog) · Submit: `Create series` (`Creating…`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Verb-first, sentence case                                       |
| Series section list collapse                 | `Show <N> more series` / `Show less series`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `B2`: exact count cue                                           |
| Series list planned count                    | `<planned> / <target> planned`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `tabular-nums` plain text                                       |
| Series status pills (`EntityStatusBadge`)    | `No plan` · `Drafting` · `Proposed` · `Approved` · `Failed`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Dot + word pill; `Failed` has detail `Popover`                  |
| Status pill tooltips (`RULE-explain` rung 3) | `No plan`: `No series plan has been drafted yet.` · `Drafting`: `A planning run is active for this series.` · `Proposed`: `Plan passed its checklist and is waiting for your approval.` · `Approved`: `Plan is approved and planned episodes are ready.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | One-sentence consequence, distinct from label                   |
| Series detail breadcrumbs                    | `Channels` / `<Channel name>` / `<Series title>`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Stock Mantine `Breadcrumbs`                                     |
| Series header meta (`CategoryText`)          | `<Channel name>` · `<N> episodes target` (`1 episode target`) · `<P> / <N> planned`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Icon + dimmed text, `tabular-nums`, never pills                 |
| Series header actions                        | `Edit series` · `More series actions` (`⋯`) → `Delete series…` → `Confirm delete` + `Cancel`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Single visible button + `⋯` menu + in-place confirm             |
| Unset series field in profile header         | `Not set · Add value` (accessible name `Add value for <fieldLabel>`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Matches Channel `H5`                                            |
| `Edit series` modal title & sections         | Dialog: `Edit series` · Sections: `Basics`, `Series fields` · Fields: `Series title`, `Episode count`, `Topic` · Footer: `No changes` / `1 unsaved change` / `<N> unsaved changes`, `Cancel`, `Save changes`, in-place `Discard changes` / `Keep editing`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Sentence case, verb-first, matches `Edit channel`               |
| `Edit series` empty series fields            | `No series fields on this channel` + link `Edit channel fields`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `D1`/`D4`: concise + recovery link                              |
| Activity zone (`drafting`)                   | Heading: `Planning in progress` · Reconnect: `Reconnecting to live updates…` · Steps (`Timeline`): `Draft plan`, `Measure ideas`, `Review checklist`, `Revise plan`, `Materialize episodes` + mono `Code` task name (`series.plan.*`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `RULE-activity-zone`, `RULE-pipeline-steps`, `RULE-steps-shown` |
| Activity zone (`proposed`)                   | Heading: `Plan ready for your review` · Meta: `All <N> checks passed · <M> episodes proposed` · Link: `Review plan` (`#series-plan`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Anchor resolves below sticky header                             |
| Activity zone (`failed`)                     | Heading: `Planning failed` · `Code`: `<failedTask>` · Error: `<failedError>` · Task failure CTA: `Retry` · Checklist-exhausted CTAs: `Rework plan`, link `View failed checks` (`#series-checklist`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Zero flow explainer paragraph; structural check                 |
| `Series plan` card heading & `(i)`           | `Series plan` · `About the series plan`: `The premise, viewer promise, and episode slate drafted before episodes are created.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Sentence case + `InfoTip`                                       |
| `Series plan` sub-labels & empty             | `Premise` · `Viewer promise` · `Proposed slate` · Empty: `No plan yet` · Collapse: `Show <N> more ideas` (`Show 1 more idea`) / `Show less ideas`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Sentence case, zero explainer prose                             |
| `Series plan` channel refusal alert          | `Channel output plan is not ready: <planRefusal>` + link `Fix channel plan` (`/channels/<id>#production-plan`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `D3` + direct recovery                                          |
| `Series plan` action buttons                 | `Generate plan` · `Approve plan` (`Approving…`) · `Rework plan`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Strict sentence case, verb-first                                |
| `Series plan` action tooltips                | `Generate plan`: `Drafts the premise, viewer promise, and episode slate against this channel's checklist.` · `Approve plan`: `Approves this plan and creates the planned episodes.` · `Rework plan` (drafting): `Cancels the current run and starts a new plan revision with your notes.` · `Rework plan` (other): `Starts a new plan revision with your notes. Started episodes are kept.` · `Retry`: `Re-runs only <failedTask> from the last checkpoint without starting over.`                                                                                                                                                                                                                                                                                                                                              | One-sentence consequences (`openDelay={350}`)                   |
| `Rework plan` modal                          | Dialog: `Rework plan` · Input: `Rework notes` · Status lines (conditional): `Supersedes the current run` / `Started episodes are kept; planned episodes are replaced on approval.` · Submit: `Start rework` (`Starting rework…`) · Dirty close: `Discard changes` / `Keep editing`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Sentence case, verb-first                                       |
| `Checklist` card                             | Heading: `Checklist` · `About the checklist`: `Every check must pass before this series plan can be approved.` · Empty: `No review recorded yet` · Round header: `Round <N> — Passed` / `Round <N> — Needs revision` · Earlier rounds: `Show <N> earlier rounds` (`Show 1 earlier round`) / `Hide earlier rounds` · Extra checks: `Show <N> more checks` / `Show less checks` · Check result: `Pass` / `Fail`                                                                                                                                                                                                                                                                                                                                                                                                                   | Sentence case, scoped to this series                            |
| `Planned episodes` card                      | Heading: `Planned episodes` · `About planned episodes`: `Episodes materialized when a series plan is approved.` · Empty: `No planned episodes yet` · Collapse: `Show <N> more episodes` (`Show 1 more episode`) / `Show less episodes` · Row detail trigger: `Details for <episodeTitle>` (`Popover`: `Pitch`, `Demand`, `Surprise`, `Cost`) · Status dot pill: `Planned` / `Scripting`                                                                                                                                                                                                                                                                                                                                                                                                                                         | Zero explainer prose, no nested cards                           |
| Series detail load / not-found errors        | `Series not found` · `Failed to load series: <reason>`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `D3`, matches Channel detail                                    |
| Domain consequence toasts (`useActionToast`) | Create: `Creating series…` → `<title> created. Generate a plan when ready.` · Save: `Saving series…` → `Series saved. Plan runs from now on use the new values.` · Delete: `Deleting series…` → `<title> deleted. Its planned episodes were removed.` · Generate: `Starting series plan…` → `Plan drafting started. Steps appear live below.` · Approve: `Approving plan…` → `Plan approved. Episodes are being materialized.` · Rework: `Starting rework…` → `Rework started. A new plan revision is drafting.` · Retry: `Retrying <failedTask>…` → `Retry started for <failedTask>. Resuming from the last checkpoint.` · Refresh failed after confirmed action: `<success>, but refresh failed: <reason>` · Error: `<errorPrefix>: <reason>` (plus `, but refresh failed: <refreshReason>` if post-error re-read also fails) | Rung 5 consequence copy; zero bare `"Saved"`                    |

---

## Core Stage 2 Requirements (Aligned with Studio Desk)

### REQ-series-013: Series list on channel detail and create with action toasts

- **v3 sources**: `[DEF-series]`, `[REQ-action-feedback]`, `[RULE-action-toast]`, `[REQ-clean-layers]`, `[REQ-easy-ui]`, `[RULE-one-view]`, `[RULE-edit-in-modal]`
- **Checklist**: `A1`, `A2`, `A4`, `A6`, `B1`, `B2`, `B4`, `B7`, `C1`, `C4`, `D1`, `D2`, `D3`, `F7`, `H1`, `H3` — passes `docs/ui-checklist.md` on `/channels/$channelId`
- **Example map**:
  - **Rules**: M1–M2, N1 below.
  - **Examples**:
    - Empty channel renders `No series yet` and a single `New series` button opening `New series` `Modal`.
    - Submitting `New series` with title `"SEC Deep Dives"`, topic `"Annual 10-K red flags"`, and episode count `4` shows pending toast `"Creating series…"`, settles to `"SEC Deep Dives created. Generate a plan when ready."`, closes the modal, and displays `"SEC Deep Dives"` in the `Series` section with dot-form status `No plan` and `"0 / 4 planned"`.
    - Refused create (`BAD_REQUEST`) keeps the error toast `"Could not create series: <reason>"` open in the dialog `ToastSlot`, preserves form values, and adds no row.
  - **Questions**: None (aligned with Studio desk `New channel` modal pattern).
- **Description**: `/channels/$channelId` renders a **Series** section (`ChannelSeriesSection`, composed in `routes/channels/$channelId.tsx` without cross-feature imports) listing the channel's series with a title trigger to `/channels/$channelId/series/$seriesId`, a dot-form `EntityStatusBadge` (`No plan` / `Drafting` / `Proposed` / `Approved` / `Failed`), the planned episode count (`tabular-nums`), and a `New series` button opening the `New series` `EditorModal`.
- **MUST**:
  - M1. The section lists every series of the channel (folding > 3 behind `Collapse` per `REQ-series-ui-001`) with its navigation trigger, dot-form `EntityStatusBadge`, and planned episode count.
  - M2. Submitting the `New series` `Modal` form shows a pending toast at once, then a domain consequence success toast (`"<title> created. Generate a plan when ready."`), closes the modal, and displays the new series from the server's list.
- **MUST NOT**:
  - N1. A refused create shows a persistent error toast naming the server reason, and no series is added to the list.

#### Scenario REQ-series-013.S1: Create a new series from the channel page with toast feedback

Proves: M1, M2
Layers: ut, web-e2e, ui, visual

- **Given** the owner is on `/channels/ch_1`
- **When** the owner clicks `New series`, fills `Series title` `"SEC Deep Dives"`, `Topic` `"Annual 10-K red flags"`, and `Episode count` `5`, and clicks `Create series`
- **Then** a pending toast `"Creating series…"` appears at once in the dialog toast slot and settles to `"SEC Deep Dives created. Generate a plan when ready."`, the modal closes, and `"SEC Deep Dives"` appears with dot-form badge `"No plan"`, `"0 / 5 planned"`, and a trigger navigating to `/channels/ch_1/series/<id>`

#### Scenario REQ-series-013.S2: A refused create adds nothing

Proves: N1
Layers: ut, ui

- **Given** the owner is on `/channels/ch_1` and the server refuses `series.create` with `BAD_REQUEST`
- **When** the owner opens `New series` and submits the form
- **Then** a persistent error toast with the server's message stays on screen in the dialog toast slot, the form preserves the owner's inputs, and the list still has no new series

---

### REQ-series-014: Series detail page with plan, scoped checklist, custom fields and planned episodes

- **v3 sources**: `[DEF-series-plan]`, `[RULE-checklist-gate]`, `[REQ-custom-fields]`, `[REQ-clean-layers]`, `[REQ-easy-ui]`, `[REQ-action-feedback]`, `[RULE-entity-profile]`, `[RULE-edit-in-modal]`
- **Checklist**: `A1`, `A2`, `A3`, `A6`, `B1`, `B2`, `C1`, `C4`, `D1`, `D2`, `D3`, `G1`, `G5`, `H2`, `H3`, `H5` — passes `docs/ui-checklist.md` on `/channels/$channelId/series/$seriesId`
- **Example map**:
  - **Rules**: M1–M4, N1–N3 below.
  - **Examples**:
    - Proposed series with passing 4-item checklist shows profile header (title, `Proposed` dot pill, topic, active series-level fields), `ActivityZone` (`Review plan` → `#series-plan`), `Series plan` card (`Premise`, `Viewer promise`, `Proposed slate`, `Approve plan`, `Rework plan`), `Checklist` card (only this series' 4 ticked checks), and empty `Planned episodes` card (`No planned episodes yet`).
    - Failed checklist-exhausted series shows unticked check(s) with notes and offers no `Approve plan` and no `Retry`.
    - Approving moves UI to `Drafting` with live `ActivityZone` and no `Approve plan` / no episodes until the server reports `approved` with episodes.
    - Series in `none` on valid channel offers `Generate plan`, `Edit series`, and `More series actions` → `Delete series…`; on invalid channel (`"No outputs"`), `Generate plan` is disabled and shows `"Channel output plan is not ready: No outputs"`.
  - **Questions**: None.
- **Description**: `/channels/$channelId/series/$seriesId` renders `SeriesDetailPage` on the Studio desk entity template: `Breadcrumbs`, profile `EntityHeader` (with read-only series-level custom fields at the top), conditional `SeriesActivityZone`, `Series plan` card, scoped `Checklist` card, and `Planned episodes` card, with `Edit series` and `Rework plan` opening in `EditorModal` overlays.
- **MUST**:
  - M1. The page shows the series' `premise`, `promise`, and proposed slate in `Series plan`, its own checklist items with ticks and notes from the latest round in `Checklist`, its ordered planned episodes (`#1..N`, `Planned` dot pill) in `Planned episodes`, and its active `series`-level fields in the profile `EntityHeader` (editable via `Edit series` `Modal`).
  - M2. **Approve plan** is shown only when `planStatus === "proposed"` and `reviewRun.passed === true`.
  - M3. After an approve is confirmed the page shows the server's state: `Drafting` with the live `ActivityZone` and no **Approve plan**, then the episodes once the server reports them.
  - M4. **Generate plan** is offered only in `none` and `failed`; it is disabled with the channel's `planValidation.refusal` when the channel plan is invalid.
- **MUST NOT**:
  - N1. No **Approve plan** is offered for a failed or unpassed plan.
  - N2. The page never shows `Approved` or materialized episodes before the server reports them (no optimistic approve).
  - N3. The checklist card never shows another item's checklist.

#### Scenario REQ-series-014.S1: Series detail shows the proposed plan and only its own checklist

Proves: M1, N3
Layers: ut, web-e2e, ui, visual

- **Given** `ser_1` is `proposed` with `reviewRun.passed: true` (4 ticked items), 3 episode ideas in `plan.episodes`, and 2 active series-level custom fields
- **When** the owner opens `/channels/ch_1/series/ser_1`
- **Then** the page shows the series-level fields in the profile `EntityHeader`, the `premise`, `promise`, and 3 proposed ideas in `Series plan`, the 4 ticked items of `ser_1` (and no neighbour checklist) in `Checklist`, `No planned episodes yet` in `Planned episodes`, and the **Approve plan** and **Rework plan** controls

#### Scenario REQ-series-014.S2: Unapproved checklist disables Approve plan

Proves: M2, N1
Layers: ut, ui, visual

- **Given** `ser_1` is `failed` with `reviewRun.passed: false` and 1 unticked item
- **When** the owner opens the page
- **Then** the `Checklist` card shows the unticked item with its note and no **Approve plan** button is offered

#### Scenario REQ-series-014.S3: Approve shows the approving state, then the episodes the server materialized

Proves: M3, N2
Layers: ut, web-e2e, ui, visual

- **Given** `ser_1` is `proposed` and the server answers approve by moving it to `drafting` (no episodes yet)
- **When** the owner clicks **Approve plan**
- **Then** the page shows `Drafting` with the live `ActivityZone`, no **Approve plan**, and no materialized episodes
- **When** the stream delivers `completed` and the server then reports `approved` with 3 episodes
- **Then** the page shows `Approved` (with `ActivityZone` omitted), the 3 episodes in `Planned episodes`, **Rework plan**, and no **Approve plan**, **Generate plan**, or **Retry**

#### Scenario REQ-series-014.S4: A series with no plan offers Generate plan only

Proves: M4, N1
Layers: ut, web-e2e, ui, visual

- **Given** `ser_1` is in `none` on a channel whose plan is valid, and `ser_2` is in `none` on a channel whose plan is refused with `"No outputs"`
- **When** the owner opens each page
- **Then** `ser_1` offers **Generate plan**, **Edit series**, and **More series actions** (`Delete series…`) and no **Approve plan**, **Rework plan**, or **Retry**, and opens no stream; clicking **Generate plan** calls `series.startPlan`
- **And** `ser_2`'s **Generate plan** is disabled and the page shows `"Channel output plan is not ready: No outputs"` with a link to `/channels/<id>#production-plan`

---

### REQ-series-015: Live progress, failure task naming, Retry, Rework and pending actions in the UI

- **v3 sources**: `[RULE-steps-shown]`, `[REQ-action-feedback]`, `[REQ-easy-ui]`, `[REQ-review-anytime]`, `[REQ-no-dead-items]`, `[RULE-activity-zone]`, `[RULE-pipeline-steps]`
- **Checklist**: `C4`, `C5`, `D3`, `G2`, `G3`, `H2`, `H4` — passes `docs/ui-checklist.md` on `/channels/$channelId/series/$seriesId`
- **Example map**:
  - **Rules**: M1–M13, N1–N8 below.
  - **Examples**:
    - Live `drafting` run renders `Timeline` steps with canonical `Code` task names (`series.plan.draft`, `series.plan.review`, `series.plan.materialize`) inside `SeriesActivityZone`, reconnects with exponential backoff (`250ms`→`5s`) showing `"Reconnecting to live updates…"`, drops duplicate/foreign-run events, and re-reads on `awaiting_approval` and terminal events.
    - Task failure shows `failedTask` in `Code` + `failedError` + `Retry` button; checklist-exhausted failure (`failedTask === 'series.plan.review' && reviewRun !== null && !reviewRun.passed`, never reading `failedError` text) hides `Retry` and offers `Rework plan` + `#series-checklist` link.
    - Pending action disables every series action control (`Edit series`, `More series actions`, `Confirm delete`, `Save changes`, `Generate plan`, `Approve plan`, `Rework plan`, `Start rework`, `Retry`) and makes open edit-modal inputs read-only.
    - Action errors trigger `series.get` re-read so the UI immediately reflects server transitions (e.g., enqueue failure → `Failed` with `Retry`).
  - **Questions**: None.
- **Description**: While a series is `drafting`, `SeriesActivityZone` streams its active run and shows live `Timeline` steps. A failure shows the exact `failedTask` and `failedError` with a targeted **Retry** (task failures) or **Rework plan** + `#series-checklist` anchor (checklist-exhausted failures). All Stage 2 live-stream, concurrency-refresh, and pending-lock invariants remain binding.
- **MUST**:
  - M1. While `drafting`, the page subscribes to `series.planEvents` for the active run, shows each task name as it arrives inside the `ActivityZone` `Timeline`, and re-reads the series on `awaiting_approval` and on the terminal event.
  - M2. When `failed`, `ActivityZone` shows `failedTask` (in mono `Code`) and `failedError`; a task failure offers **Retry**, which calls `series.retryPlanTask` with consequence toast feedback.
  - M3. When `activeRunId` changes (retry, rework), the page drops the previous run's live events and subscribes to the new run without `afterSeq`.
  - M4. When the stream closes or throws before the run's terminal event, and also when the first subscribe throws, the page reconnects for the same run with `afterSeq` = the highest seq of that run it has seen (no `afterSeq` when it has seen none), with backoff (first retry within 500 ms, each wait doubling, at most 5 s apart). It keeps reconnecting, including after a failed reconnect and after a stream that opened and then closed with no event (any number of times in a row), for as long as the series it shows is `drafting` on that run and the run has no terminal event; before each reconnect it re-reads the series. The backoff wait goes back to its first value only after a stream delivered an event; a stream that opened and closed empty does not reset it.
  - M5. **Rework plan** (opening `Rework plan` `Modal` with notes + submit) is offered while the plan is `drafting`, `proposed`, `approved`, or `failed`.
  - M6. While ANY series action is pending (update/field save, delete, start, approve, rework, retry), EVERY series action control is disabled (`Edit series`, `More series actions`, `Confirm delete`, `Save changes`, `Generate plan`, `Approve plan`, `Rework plan`, `Start rework`, `Retry`) and open edit-modal inputs are read-only; a click on any of them sends nothing.
  - M7. After a confirmed action, if re-reading the series fails, the toast says `<success>, but refresh failed: <reason>` and is not an error toast.
  - M8. While a reconnect is pending (between a closed or failed stream and the next open stream), `ActivityZone` shows the status `Reconnecting to live updates…`; it is removed once a stream is open again.
  - M9. The page keeps, per run id, the highest seq it has seen of that run, across state changes of the series (drafting → proposed → approving). After **Approve plan** (the same run resumes) it subscribes with `afterSeq` = that seq.
  - M10. An event of a run with `seq` at or below the highest seq already seen for that run is dropped: it never changes the shown state, never re-reads the series, and never ends live updates.
  - M11. An `awaiting_approval` received while the shown series is `drafting` re-reads the series and ends live updates only when the re-read no longer reports `drafting` on that run; when it still does (an approve already resumed the run), the page keeps following the stream.
  - M12. The page follows exactly one run, the `activeRunId` of the series it shows. It ignores any streamed event whose `runId` is not that run: it does not show it, does not count its `seq` for any run, and does not end or reset live updates for it. Instead it re-reads the series. When the re-read reports another active run, the page follows that run as M3 says (drops the old run's events, subscribes without `afterSeq`).
  - M13. **Re-read after any action error.** After ANY series action returns an error (update, delete, start, approve, rework, retry, field save), the page re-reads the series (`series.get`) and shows the server's current state (for example, `Failed` with `failedTask`, `failedError`, and **Retry** when a failed enqueue moved the series to `failed` after commit). If that re-read also fails, the page reports that the refresh failed along with the re-read error's reason.
- **MUST NOT**:
  - N1. **Retry** is not offered for a _checklist-exhausted failure_ (`planStatus === 'failed' && failedTask === 'series.plan.review' && reviewRun !== null && !reviewRun.passed`, never checking `failedError` text per `REQ-series-007` N2); `ActivityZone` offers **Rework plan** and a `#series-checklist` link instead.
  - N2. No event of a previous run is shown as the current run's progress.
  - N3. No event is shown twice.
  - N4. A confirmed action is never reported as failed.
  - N5. After **Approve plan**, the page never stays on `Drafting` once the stream delivered the run's terminal event and the server reports `approved`.
  - N6. Live updates never stop for good while the shown series is `drafting` on a run that is not terminal (no silent freeze after a network error, and none after a stream that closed with no event).
  - N7. An event of another run never changes what the page shows for the followed run: no step, status, `seq`, or terminal state of the other run is shown under it.
  - N8. After a series action returns an error, the page never silently stays on stale pre-action state when the server's state changed, and never hides a failed re-read after an action error.

#### Scenario REQ-series-015.S1: Live steps render while drafting and the page updates on awaiting approval

Proves: M1
Layers: ut, web-e2e, ui, visual

- **Given** `ser_1` is `drafting`
- **When** the stream delivers `step` (`series.plan.draft`), `step` (`series.plan.review`), and `awaiting_approval`
- **Then** `ActivityZone` renders each step in its vertical `Timeline` with its canonical `Code` task name as it arrives, and then updates to the proposed plan with **Approve plan**

#### Scenario REQ-series-015.S2: A failed series shows the exact failedTask and a targeted Retry

Proves: M2
Layers: ut, ui, visual

- **Given** `ser_1` is `failed` with `failedTask: "series.plan.review"`, `failedError: "Model timeout"`, and `reviewRun: null`
- **When** the owner opens the page and clicks **Retry**
- **Then** `ActivityZone` shows `"series.plan.review"` in `Code` and `"Model timeout"`, and `series.retryPlanTask({ seriesId: "ser_1" })` is called with consequence toast feedback

#### Scenario REQ-series-015.S3: A checklist-exhausted failure points to Rework, not Retry

Proves: N1
Layers: ut, ui, visual

- **Given** `ser_1` failed checklist-exhausted (`failedTask: "series.plan.review"`, `reviewRun.passed: false`, regardless of `failedError` wording)
- **When** the owner opens the page
- **Then** no **Retry** button is shown, and `ActivityZone` offers **Rework plan** and a `View failed checks` link to `#series-checklist`

#### Scenario REQ-series-015.S4: After Retry the page follows the new run only

Proves: M3, N2
Layers: ut, ui

- **Given** the page showed run `run_1`'s steps and its `failed` event
- **When** the owner clicks **Retry** and the server reports `drafting` on `run_2`
- **Then** the page subscribes for `run_2` without `afterSeq`, and shows only `run_2`'s steps

#### Scenario REQ-series-015.S5: A dropped stream reconnects after the last seen event

Proves: M4, N3
Layers: ut, web-e2e, ui

- **Given** `ser_1` is `drafting` and the stream delivered seq `1..3`, then closed without a terminal event
- **When** the page reconnects
- **Then** it calls `series.planEvents({ seriesId: "ser_1", afterSeq: 3 })` and shows seq `4` once, with no step shown twice

#### Scenario REQ-series-015.S6: Rework is offered while a plan run is drafting

Proves: M5
Layers: ut, web-e2e, ui, visual

- **Given** `ser_1` is `drafting`
- **When** the owner opens the page, clicks **Rework plan**, enters notes in `Rework plan` `Modal`, and clicks **Start rework**
- **Then** `series.reworkPlan` is called with those notes, the modal closes, and the page follows the new run

#### Scenario REQ-series-015.S7: A second click while an action is pending sends nothing

Proves: M6
Layers: ut, ui

- **Given** `ser_1` is `proposed` and the approve call is pending
- **When** the owner clicks **Approve plan** again and tries **More series actions** / **Edit series**
- **Then** the controls are disabled and exactly one call (the approve) reached the server

#### Scenario REQ-series-015.S8: A failed re-read after a confirmed action is not shown as a failed action

Proves: M7, N4
Layers: ut, ui, visual

- **Given** `ser_1` is `proposed`, approve succeeds on the server, and the following `series.get` fails with `"Network down"`
- **When** the owner clicks **Approve plan**
- **Then** the toast reads `Plan approved. Episodes are being materialized., but refresh failed: Network down` and is not an error toast

#### Scenario REQ-series-015.S9: After Approve the page resubscribes after the last seq it saw and reaches Approved

Proves: M9, M10, N5
Layers: ut, web-e2e

- **Given** the owner watches `ser_1` drafting on `run_1`; the server's stream delivers `queued` … `step(series.plan.review)` and `awaiting_approval` (seq 5), and the page shows **Approve plan**
- **When** the owner clicks **Approve plan** and the server then emits `resumed`, `step(series.plan.materialize)`, and `completed` and reports `approved` with 2 episodes
- **Then** the page's subscription after approve has `afterSeq: 5`, no event with seq ≤ 5 changes what is shown, and the page shows `Approved` with the 2 episodes

#### Scenario REQ-series-015.S10: Opened on a proposed plan, the replayed awaiting_approval does not freeze the page after Approve

Proves: M11, N5
Layers: ut, web-e2e

- **Given** `ser_1` is `proposed` on `run_1` whose stored events end with `awaiting_approval` (seq 5), and the owner opens the page (it has seen no event of `run_1`)
- **When** the owner clicks **Approve plan**; the page subscribes and the server replays seq 1–5, then emits `resumed`, `step(series.plan.materialize)`, and `completed` and reports `approved`
- **Then** the page shows the live `series.plan.materialize` step and then `Approved` with the episodes, without a reload

#### Scenario REQ-series-015.S11: Every action control is disabled while any action is pending

Proves: M6
Layers: ut, ui, visual

- **Given** `ser_1` with a series custom field, in case A `failed` by a task failure (`Generate plan`, `Rework plan`, `Retry`, `Edit series`, `More series actions`, and open `Edit series` `Save changes` shown), in case B `proposed` (`Approve plan`, `Rework plan`, `Edit series`, `More series actions` shown)
- **When** each action in turn is pending (A: update/field save, delete, start, rework, retry; B: approve)
- **Then** every other shown action control is disabled (and open modal inputs are read-only), and clicking each sends no call

#### Scenario REQ-series-015.S12: A failed reconnect is retried with backoff and the page shows that it is reconnecting

Proves: M4, M8, N6
Layers: ut, ui, visual

- **Given** `ser_1` is `drafting` on `run_1` and the stream delivered seq 1–3, then closed without a terminal event
- **When** the reconnect throws `"Network down"` and the next reconnect succeeds and delivers seq 4
- **Then** `Reconnecting to live updates…` is shown while no stream is open, the page calls `series.planEvents({ seriesId: "ser_1", afterSeq: 3 })` again after the failure, shows seq 4 once, and removes the reconnecting status

#### Scenario REQ-series-015.S13: A failed first subscribe is retried

Proves: M4, N6
Layers: ut

- **Given** `ser_1` is `drafting` on `run_1` and the first `series.planEvents` call throws `"Network down"`
- **When** the page retries
- **Then** it calls `series.planEvents({ seriesId: "ser_1" })` again, and shows the `step` the new stream delivers

#### Scenario REQ-series-015.S14: A reopened stream that closes with no event keeps reconnecting with backoff

Proves: M4, M8, N6
Layers: ut

- **Given** `ser_1` is `drafting` on `run_1`. The stream delivered seq 1–2 and closed without a terminal event, and the page reconnected with `afterSeq: 2`
- **When** that reconnected stream opens and then closes with no event, and the next one opens and delivers seq 3
- **Then** `Reconnecting to live updates…` is shown while no stream is open, the page calls `series.planEvents({ seriesId: "ser_1", afterSeq: 2 })` again, shows seq 3's step once, and removes the reconnecting status
- **And** in a second case, where every reconnected stream opens and closes empty, the page keeps calling `series.planEvents` with `afterSeq: 2` and backs off between calls: at most 5 calls in the first 2.5 s after the first close, and still more calls after that

#### Scenario REQ-series-015.S15: An event from another run is ignored and the page re-reads the series

Proves: M12, N2, N7
Layers: ut

- **Given** the page shows `ser_1` `drafting` on `run_1`, and its stream delivered `run_1`'s seq 1–3 (the last one `step(series.plan.draft)`)
- **When** the same stream delivers `step(series.plan.revise)` with `runId: "run_2"` and seq 6, and the re-read of the series then reports `drafting` on `run_2`
- **Then** `series.plan.revise` is never shown as `run_1`'s progress, and the page re-reads the series after the foreign event
- **And** the page then subscribes for `run_2` without `afterSeq`, and shows only `run_2`'s events from that stream

#### Scenario REQ-series-015.S16: After a series action returns an error, the page re-reads and shows the server state (or reports the failed re-read)

Proves: M13, N8
Layers: ut, web-e2e, ui, visual

- **Given** `ser_1` in four cases:
  - case A (`none`): `series.startPlan` rejects with `"redis down"` after the server moved `ser_1` to `failed` (`failedTask: "series.plan.draft"`, `failedError: "Could not queue the job: redis down"`);
  - case B (`approved`): `series.reworkPlan` rejects with `"redis down"` after the server moved `ser_1` to `failed` (`failedTask: "series.plan.draft"`, `failedError: "Could not queue the job: redis down"`);
  - case C (`failed` on `series.plan.review` with error `"Model timeout"`): `series.retryPlanTask` rejects with `"redis down"` after the server moved `ser_1` to `failed` on a new run (`failedTask: "series.plan.review"`, `failedError: "Could not queue the job: redis down"`);
  - case D (`none`): `series.startPlan` rejects with `"redis down"` and the follow-up `series.get` re-read also rejects with `"Network down"`.
- **When** the owner triggers **Generate plan** (A, D), submits **Rework plan** (B), or clicks **Retry** (C)
- **Then** in cases A, B, and C, the page re-reads `series.get` after the error, displays the error toast, and shows the server's `Failed` state with `failedTask`, `"Could not queue the job: redis down"`, and the **Retry** button (never staying on the stale pre-action state)
- **And** in case D, the page reports that the refresh failed along with `"Network down"`

---

## Studio Desk Series UI Requirements (`REQ-series-ui-001` – `REQ-series-ui-010`)

### REQ-series-ui-001: Studio desk Series section on channel detail with Collapse and New series Modal

- **v3 sources**: `[RULE-one-view]`, `[RULE-edit-in-modal]`, `[RULE-layers]`, `[RULE-taste]`, `[RULE-align]`, `[RULE-no-explainer]`
- **Checklist**: `A1`, `A2`, `A4`, `A6`, `A7`, `B1`, `B2`, `B4`, `B6`, `B7`, `C1`, `C4`, `D1`, `D2`, `D3`, `D4`, `D5`, `E6`, `F7`, `H1`, `H2`, `H3` — passes `docs/ui-checklist.md` on `/channels/$channelId`
- **Example map**:
  - **Rules**: M1–M6, N1–N4 below.
  - **Examples**:
    - 0 series: `Series` card shows `"No series yet"` and one primary `variant="filled"` `"New series"` button; no inline form on the page.
    - 3 series (at boundary): all 3 shared-grid rows render without `"Show N more series"`.
    - 5 series (above boundary): first 3 rows render + `Collapse` trigger `"Show 2 more series"` → toggles to `"Show less series"`.
    - Each row shows series title trigger (leading), optional 1-line truncated topic (`HoverCard` preview on hover/focus, inside viewport), `tabular-nums` planned count (`"0 / 5 planned"`), and one dot-form `EntityStatusBadge` (no second red `"Failed: …"` badge).
    - Clicking `"New series"` opens `UI.newSeriesModal` (`EditorModal`, `fullScreen` below `sm`, `@mantine/form`) with `Series title` (required, 1–160), `Topic` (optional, max 2000), `Episode count` (`NumberInput`, 1–20, default 5), `Cancel`, and `Create series` (`Creating…` while pending, double-submit blocked). Closing with dirty input confirms in place (`Discard changes` / `Keep editing`).
  - **Questions**: See `specs/changes/series/ui-open-questions.md` Q1 (section order on `/channels/$channelId`: recommended below `Asked for each series and episode`, keeping route composition decoupled).

**MUST**

- M1. `ChannelSeriesSection` renders as a Mantine `Card` (`TID.sectionCard`) with `<h2>` `"Series"`, `(i)` `InfoTip` (`UI.seriesSectionInfoButton`), tabular series count when non-empty, and one primary `variant="filled"` `"New series"` button (`UI.newSeriesButton`).
- M2. When 0 series exist, `TID.seriesEmptyState` renders `"No series yet"` with `"New series"` CTA; loading renders a shape-preserving `Skeleton` (`TID.seriesLoadingSkeleton`); list load error renders `Alert color="red"` (`TID.seriesLoadErrorAlert`) with `"Failed to load series: <reason>"`.
- M3. Populated series render as flat shared-grid rows (`TID.seriesRow`, never nested `Card`s) leading with the title trigger (`UI.seriesRowSelectButton(title)`), optional 1-line truncated topic with `HoverCard` (`TID.seriesRowTopic` / `TID.seriesRowTopicPreview`, inside viewport on hover/focus), trailing `tabular-nums` planned count (`"<planned> / <target> planned"`), and one dot-form `EntityStatusBadge`.
- M4. When a channel has more than 3 series, rows beyond the first 3 fold behind Mantine `Collapse` with `"Show <N> more series"` (`UI.showMoreSeriesButton(N)`) / `"Show less series"` (`UI.showLessSeriesButton`), keeping the `Series` card `<= 900px` tall on desktop `1440×900`.
- M5. Clicking `"New series"` opens `UI.newSeriesModal` (`EditorModal`, `fullScreen` below `sm`, managed by `@mantine/form`) with `Series title`, `Topic`, `Episode count` (`NumberInput` 1–20, default 5), `Cancel`, and `Create series` (`Creating…` while pending, blocking double-submit); closing with unsaved input confirms in place (`Discard changes` / `Keep editing`).
- M6. Submitting `UI.newSeriesModal` calls `series.create` once, shows pending toast in the dialog `ToastSlot`, settles to `"<title> created. Generate a plan when ready."`, closes the modal, and refreshes the list.

**MUST NOT**

- N1. `/channels/$channelId` MUST NOT render an always-open inline `"New series"` form on the page.
- N2. `ChannelSeriesSection` MUST NOT nest a `Card` inside another `Card`, and MUST NOT render a second red `"Failed: <task>"` badge pill beside the status pill.
- N3. `TID.seriesEmptyState` MUST NOT include explainer prose such as `"Create one below to start planning episodes."`.
- N4. Double-clicking `Create series` or pressing Enter while create is pending MUST NOT send a second `series.create` request.

#### Scenario REQ-series-ui-001.S1: Series section renders empty, loading, error, and populated states with Collapse above 3 rows

- **Proves**: M1, M2, M3, M4, N1, N2, N3
- **Layers**: ut, web-e2e, ui, visual
- **Given** a channel with 0 series, then 3 series, then 5 series (including one `failed` with `failedTask: "series.plan.review"` and one with a 260-char unbroken URL topic), plus loading and 500 error states
- **When** the owner views `/channels/<id>`
- **Then** loading shows `TID.seriesLoadingSkeleton`, error shows `"Failed to load series: <reason>"`, and 0 series shows `"No series yet"` with `"New series"` and no inline form or explainer text
- **And** 3 series renders 3 shared-grid `TID.seriesRow` items with no nested cards, no `"Show … more series"` trigger, and only one dot-form `EntityStatusBadge` per row
- **And** 5 series renders 3 rows + `UI.showMoreSeriesButton(2)` keeping the card `<= 900px` at `1440×900`; clicking expands to 5 rows + `UI.showLessSeriesButton`, and hovering/focusing a truncated topic opens `TID.seriesRowTopicPreview` inside the viewport

#### Scenario REQ-series-ui-001.S2: New series Modal validates, prevents double-submit, confirms dirty close, and creates with consequence toast

- **Proves**: M5, M6, N4
- **Layers**: ut, web-e2e, ui, visual
- **Given** the owner is on `/channels/<id>`
- **When** the owner clicks `UI.newSeriesButton`
- **Then** `UI.newSeriesModal` opens (`fullScreen` below `sm`) with `Series title`, `Topic`, and `Episode count` (default `5`), and `Create series` disabled while title is blank
- **When** the owner types `"Hidden Balance Sheets"`, clicks `Cancel` (or presses `Escape`), then clicks `Keep editing`
- **Then** in-place `Discard changes` / `Keep editing` appears and `Keep editing` preserves `"Hidden Balance Sheets"`
- **When** the owner submits while `series.create` is held pending and clicks `Create series` a second time
- **Then** `series.create` is called once, the button shows `"Creating…"` disabled, and on success the toast settles to `"Hidden Balance Sheets created. Generate a plan when ready."`, the modal closes, and the new row appears

---

### REQ-series-ui-002: Series detail profile header with series-level custom fields at the top and overflow delete menu

- **v3 sources**: `[RULE-entity-header]`, `[RULE-entity-profile]`, `[RULE-token-forms]`, `[RULE-layers]`
- **Checklist**: `A1`, `A2`, `B3`, `B4`, `B7`, `C1`, `C3`, `G1`, `H2`, `H3`, `H5` — passes `docs/ui-checklist.md` on `/channels/$channelId/series/$seriesId`
- **Example map**:
  - **Rules**: M1–M6, N1–N4 below.
  - **Examples**:
    - Series `"Hidden Balance Sheets"` under `"Anon Analyst"` renders `Breadcrumbs` (`Channels` / `Anon Analyst` / `Hidden Balance Sheets`), profile `EntityHeader` with avatar `"HB"`, `<h1>` `"Hidden Balance Sheets"`, dot-form `EntityStatusBadge`, `CategoryText` meta (`Anon Analyst`, `5 episodes target`, `0 / 5 planned`), read-only topic, and every active `series`-level custom field from the channel's `"Asked for each series and episode"` definitions (`Core thesis`, unset `Key tickers` showing `Not set · Add value` + `(i)` `InfoTip`).
    - Clicking `Add value` on `Key tickers` opens `Edit series` `Modal` focused on `Value of Key tickers`.
    - Header shows one visible `Edit series` button and `⋯` (`More series actions`) menu holding `Delete series…`; activating `Delete series…` swaps header actions in place to `Confirm delete` + `Cancel` (never a confirmation `Modal`, never unconfirmed delete).
    - At `768px` and `800px` beside the desktop navbar, the identity column stays `>= 50%` of the header width and a short title stays on one line.
  - **Questions**: None.

**MUST**

- M1. `/channels/$channelId/series/$seriesId` renders Mantine `Breadcrumbs` (`Channels` / `<Channel name>` / `<Series title>`) above the shared profile `EntityHeader` (`avatar` up to 2 uppercase initials, one `<h1>` series title, one dot-form `EntityStatusBadge`, `TID.seriesHeaderMeta` of `CategoryText` items: channel name, `<N> episodes target` / `1 episode target`, `<P> / <N> planned`, and read-only `topic`).
- M2. The profile `EntityHeader` renders a read-only definition list (`TID.profileFieldItem`) of **every** active `series`-level custom field (`series.fieldDefinitions`) directly at the top with its value (omitting the definition list when 0 active `series`-level definitions exist).
- M3. Every unset `series`-level field displays `Not set · Add value` (`UI.addFieldValueButton(fieldLabel)`), and clicking it opens `UI.editSeriesModal` focused on that row's `Value` input (`UI.attributeValueInput(fieldLabel)`).
- M4. Every `series`-level field label in the profile header carries an `(i)` `InfoTip` (`UI.profileFieldInfoButton(fieldLabel)`) showing its `instruction` (or `"No description yet."` when blank) via hover/focus `Tooltip` and tap `Popover` (`TID.infoTipPopover`).
- M5. `Edit series` (`UI.editSeriesButton`) is the one visible edit button in the profile header; `Delete series…` (`UI.deleteSeriesMenuItem`) lives inside the header `⋯` `Menu` (`UI.moreSeriesActionsButton`) and triggers the in-place `Confirm delete` (`UI.confirmDeleteButton`) + `Cancel` (`UI.cancelDeleteButton`) swap in the header; confirming deletes the series with toast `"<title> deleted. Its planned episodes were removed."` and navigates to `/channels/$channelId`.
- M6. At `768px` and `800px` (desktop navbar beside the page), the profile header's identity column takes `>= 50%` of the header width, and a short title renders on one line.

**MUST NOT**

- N1. `/channels/$channelId/series/$seriesId` MUST NOT render a separate `"Series Custom Fields"` card or collapse `series`-level fields out of the profile header behind `"Show N more"`.
- N2. The profile header MUST NOT display a visible `Delete series` button at rest alongside `Edit series`, and MUST NOT delete a series on a single click without in-place confirmation or use a confirmation `Modal`.
- N3. The profile header MUST NOT render inline edit inputs for title, topic, episode count, or custom field values outside `UI.editSeriesModal`.
- N4. At `768px`–`800px`, header actions MUST NOT squeeze the identity column into a narrow strip breaking words one per line.

#### Scenario REQ-series-ui-002.S1: Profile header displays series identity, topic, and all active series-level fields at the top

- **Proves**: M1, M2, N1, N3
- **Layers**: ut, web-e2e, ui, visual
- **Given** series `"Hidden Balance Sheets"` under `"Anon Analyst"` with topic `"How off-balance-sheet leases distort leverage."`, `episodeCount: 5`, and 3 active `series`-level fields (2 filled, 1 empty)
- **When** the owner opens `/channels/ch_1/series/ser_1`
- **Then** the page renders `Breadcrumbs` (`Channels` / `Anon Analyst` / `Hidden Balance Sheets`), profile `EntityHeader` with avatar `"HB"`, `<h1>` `"Hidden Balance Sheets"`, dot-form `EntityStatusBadge`, `CategoryText` meta (`Anon Analyst`, `5 episodes target`, `0 / 5 planned`), read-only topic, and all 3 `TID.profileFieldItem` rows directly in the header
- **And** no `"Series Custom Fields"` card and no inline form inputs exist on the page

#### Scenario REQ-series-ui-002.S2: Unset series field Add value jumps focus into Edit series Modal and InfoTip reveals instruction

- **Proves**: M3, M4
- **Layers**: ut, web-e2e, ui
- **Given** series `"Hidden Balance Sheets"` with active `series`-level field `"Key tickers"` (`instruction: "Ticker symbols covered in this series."`, value empty)
- **When** the owner clicks `UI.profileFieldInfoButton("Key tickers")`
- **Then** `TID.infoTipPopover` opens showing `"Ticker symbols covered in this series."` and closes on `Escape` returning focus
- **When** the owner clicks `UI.addFieldValueButton("Key tickers")` (`Not set · Add value`)
- **Then** `UI.editSeriesModal` opens with keyboard focus on `UI.attributeValueInput("Key tickers")`

#### Scenario REQ-series-ui-002.S3: Header moves Delete series into overflow menu with in-place confirmation

- **Proves**: M5, N2
- **Layers**: ut, web-e2e, ui, visual
- **Given** the owner is on `/channels/ch_1/series/ser_1`
- **When** viewing the profile header at rest
- **Then** `UI.editSeriesButton` and `UI.moreSeriesActionsButton` are visible and no `"Delete series"` button is visible at rest
- **When** the owner opens `UI.moreSeriesActionsButton` and clicks `UI.deleteSeriesMenuItem` (`"Delete series…"`)
- **Then** the menu closes, no `series.delete` call is sent yet, and the header swaps in place to `UI.confirmDeleteButton` and `UI.cancelDeleteButton` with no confirmation `Modal`
- **When** the owner clicks `UI.confirmDeleteButton`
- **Then** `series.delete` succeeds, the toast settles to `"Hidden Balance Sheets deleted. Its planned episodes were removed."`, and the browser navigates to `/channels/ch_1`

#### Scenario REQ-series-ui-002.S4: Series profile header keeps a wide identity column at 768 and 800

- **Proves**: M6, N4
- **Layers**: web-e2e
- **Given** series `"SEC Deep Dives"` with topic and 3 series fields
- **When** the owner opens `/channels/ch_1/series/ser_1` at `768×1024` and `800×1024` in light and dark schemes
- **Then** the identity column takes `>= 50%` of the header width and the `<h1>` `"SEC Deep Dives"` renders on one line

---

### REQ-series-ui-003: Unified dot-form EntityStatusBadge for series statuses with Failed detail Popover

- **v3 sources**: `[RULE-entity-header]`, `[RULE-token-forms]`, `[RULE-layers]`
- **Checklist**: `E4`, `E6`, `G1`, `H3` — passes `docs/ui-checklist.md` on `/channels/$channelId` and `/channels/$channelId/series/$seriesId`
- **Example map**:
  - **Rules**: M1–M3, N1–N2 below.
  - **Examples**:
    - Status→dot colour map shared across `ChannelSeriesSection` rows and `SeriesDetailPage` `EntityHeader`: `No plan` (`gray`), `Drafting` (`cobalt`, pulses unless `prefers-reduced-motion: reduce`), `Proposed` (`yellow`), `Approved` (`teal`), `Failed` (`red`).
    - Non-failed pills carry a one-sentence consequence `Tooltip` (`openDelay={350}`, hover/focus).
    - `Failed` pill renders as a `BadgeButton` opening `TID.statusRefusalPopover` (`Popover`) displaying `failedTask` (and `failedError` when available on detail) on mouse hover (with 150ms grace across to dropdown, WCAG 1.4.13), keyboard focus (immediate close on blur), and touch tap (pinned until `Escape` or outside tap).
  - **Questions**: See `specs/changes/series/ui-open-questions.md` Q2 (`No plan` vs `None` label for `planStatus: 'none'`).

**MUST**

- M1. One shared status mapping (`apps/web/src/shared/ui/EntityStatusBadge.tsx` or a series extension alongside it) renders every series `planStatus` as a neutral pill + coloured circular dot + visible text (`No plan` = `gray`, `Drafting` = `cobalt` pulsing, `Proposed` = `yellow`, `Approved` = `teal`, `Failed` = `red`) identically on `ChannelSeriesSection` rows and `SeriesDetailPage` `EntityHeader`.
- M2. `Drafting` dot pulse turns off under `prefers-reduced-motion: reduce`; `No plan`, `Drafting`, `Proposed`, and `Approved` carry their consequence `Tooltip` (`openDelay={350}`, hover/focus).
- M3. When `planStatus === 'failed'` and `failedTask` or `failedError` is present, the `Failed` status pill renders as a `BadgeButton` whose `Popover` (`TID.statusRefusalPopover`) exposes the failure detail on hover (pointer-to-dropdown persistent, WCAG 1.4.13), keyboard focus (immediate close on blur), and touch tap (pinned until `Escape` or outside tap).

**MUST NOT**

- N1. A series MUST NOT report different status labels or colours between `/channels/$channelId` and `/channels/$channelId/series/$seriesId`, and no status pill MUST omit visible text.
- N2. A `Failed` status pill's detail `Popover` MUST NOT close when the pointer crosses onto the dropdown or immediately after a touch tap.

#### Scenario REQ-series-ui-003.S1: Series status map renders consistent dot pills across list and detail

- **Proves**: M1, M2, N1
- **Layers**: ut, ui, web-e2e, visual
- **Given** five series in `none`, `drafting`, `proposed`, `approved`, and `failed` on channel `ch_1`
- **When** inspected on `/channels/ch_1` and on each series' `/channels/ch_1/series/<id>` page in light and dark schemes
- **Then** every series shows the exact matching dot-form `EntityStatusBadge` (`No plan` / `Drafting` / `Proposed` / `Approved` / `Failed`) with coloured dot + visible text (`Drafting` pulsing unless reduced motion) and consequence tooltips on non-failed pills

#### Scenario REQ-series-ui-003.S2: Failed series status pill exposes failure detail via hover, focus, and touch-pinned Popover

- **Proves**: M3, N2
- **Layers**: ut, ui, web-e2e
- **Given** a `failed` series (`failedTask: "series.plan.review"`, `failedError: "Model timeout"`) on `/channels/ch_1` and `/channels/ch_1/series/ser_1`
- **When** the owner hovers the `Failed` pill and moves the pointer onto `TID.statusRefusalPopover`, focuses it with `Tab` then blurs, and taps it on a touch viewport (`375×667`, `hasTouch: true`)
- **Then** `TID.statusRefusalPopover` displays the failure detail, stays open while pointer is over the dropdown, closes immediately on keyboard blur, stays pinned after touch tap until `Escape` or outside tap, and fits inside the viewport

---

### REQ-series-ui-004: Edit series Modal with Basics, Series fields AttributeTable, and dirty-close confirmation

- **v3 sources**: `[RULE-edit-in-modal]`, `[RULE-attribute-table]`, `[RULE-entity-profile]`, `[REQ-series-001]`, `[REQ-series-002]`
- **Checklist**: `A6`, `B4`, `B6`, `B7`, `C3`, `C4`, `C5`, `F7`, `G5`, `H5`, `H6` — passes `docs/ui-checklist.md` on `/channels/$channelId/series/$seriesId`
- **Example map**:
  - **Rules**: M1–M7, N1–N3 below.
  - **Examples**:
    - Clicking `Edit series` (or `Not set · Add value` on any series field) opens `UI.editSeriesModal` (`EditorModal`, `fullScreen` below `sm`, `ToastSlot` at top of body).
    - Top section `Basics`: `Series title` (`TextInput`, 1–160), `Episode count` (`NumberInput`, 1–20), `Topic` (`Textarea` autosize, max 2000).
    - Second section `Series fields`: reuses the `AttributeTable` pattern in entity-values mode (`# · Name · Description (i) · Filled by · Value (i) · ☰`), where `Name`, `Description`, and `Filled by` (`ActorChip`: `You` / `Agent`) come read-only from the channel's `"Asked for each series and episode"` definitions and `Value` is edited inline (`text` or multi-line `lines`). Row `☰` menu has `Expand` / `Collapse` (revealing `Kind`, read-only mono `Code` key, and expanded `Value`) and `Clear value`.
    - When channel has 0 active series-level fields, `Series fields` shows `"No series fields on this channel"` + link `"Edit channel fields"` (`/channels/$channelId`).
    - Changed rows show `data-state="changed"` and leading cobalt accent edge; footer shows `"No changes"` (Save disabled) / `"1 unsaved change"` / `"N unsaved changes"`.
    - Closing when dirty prompts in place (`Discard changes` / `Keep editing`).
    - Saving sends `series.update` (if Basics changed) and/or `channels.setFieldValues` (if field values changed), keeps modal open clean (`"No changes"`) with consequence toast `"Series saved. Plan runs from now on use the new values."` in `ToastSlot`, and updates the profile header behind it. Partial failure preserves failed drafts and re-reads server state (`REQ-series-015` M13).
    - Below `sm` (`320px`/`375px`), rows stack vertically with visible `Value` label, `>= 44×44px` touch targets, and zero horizontal overflow.
  - **Questions**: See `specs/changes/series/ui-open-questions.md` Q3 (`Edit series` stays open after save like `Edit channel` vs closes on save) and Q4 (editing AI-filled series field values vs read-only).

**MUST**

- M1. Clicking `UI.editSeriesButton` (or `UI.addFieldValueButton(label)`) opens `UI.editSeriesModal` (`EditorModal`, `fullScreen` below `sm`) containing `Basics` (`Series title`, `Episode count`, `Topic`) and `Series fields` (`AttributeTable` in entity-values mode: `# · Name · Description (i) · Filled by · Value (i) · ☰`, or `"No series fields on this channel"` + `"Edit channel fields"` link when 0 active series fields exist).
- M2. Inside `Series fields`, `Name`, `Description`, and `Filled by` (`ActorChip`) reflect the channel's active `series`-level definitions read-only, while `Value` (`UI.attributeValueInput(label)`) is editable inline (`lines` kind preserves newlines); `☰` (`UI.attributeRowMenu(label)`) offers `Expand`/`Collapse` (showing `Kind`, mono `Code` key, and full `Value`) and `Clear value`.
- M3. Modified fields/rows expose `data-state="changed"` with a leading cobalt edge; the footer (`EditorModalFooter`) displays `"No changes"` (with `Save changes` disabled) or `"1 unsaved change"` / `"<N> unsaved changes"`.
- M4. Closing `UI.editSeriesModal` when clean closes immediately; closing when dirty swaps the footer in place to `Discard changes` (`UI.discardChangesButton`) and `Keep editing` (`UI.keepEditingButton`).
- M5. Submitting `Save changes` calls `series.update` (when Basics changed) and/or `channels.setFieldValues({ channelId, level: 'series', entityId: seriesId, values })` (when Series fields changed), settles `"Series saved. Plan runs from now on use the new values."` in the dialog `ToastSlot` (clear of footer controls), resets the modal to `"No changes"` (staying open), and updates the profile header behind it.
- M6. If `series.update` or `channels.setFieldValues` fails (or only one succeeds), the modal keeps the unsaved draft for the failed part, displays the persistent error toast in `ToastSlot`, and re-reads `series.get` (`REQ-series-015` M13).
- M7. Below `sm` (`< 768px`), every `Series fields` row stacks vertically with a visible `Value` label, `☰` menu pinned top-right, `>= 44×44px` touch targets, and zero horizontal scroll at `320px`.

**MUST NOT**

- N1. Technical field keys (slugs) MUST NOT appear in collapsed `Series fields` rows (only inside `Expand`, in mono `Code`).
- N2. Closing `UI.editSeriesModal` with unsaved changes MUST NOT silently discard drafts without in-place confirmation.
- N3. Saving `UI.editSeriesModal` MUST NOT invoke `series.update` when only `Series fields` changed, and MUST NOT invoke `channels.setFieldValues` when only `Basics` changed.

#### Scenario REQ-series-ui-004.S1: Edit series Modal edits Basics and Series fields inline in AttributeTable and saves with consequence toast

- **Proves**: M1, M2, M3, M5, N1, N3
- **Layers**: ut, web-e2e, ui, visual
- **Given** series `"Hidden Balance Sheets"` with `series`-level fields `"Core thesis"` (`key: "core-thesis"`, `kind: "text"`, `filledBy: "owner"`) and `"Key tickers"` (`kind: "lines"`, `filledBy: "ai"`)
- **When** the owner opens `UI.editSeriesModal`
- **Then** `Basics` shows `Series title`, `Episode count`, and `Topic`, `Series fields` shows both rows without exposing `"core-thesis"` in the collapsed row, and the footer shows `"No changes"` with `Save changes` disabled
- **When** the owner opens `UI.attributeRowMenu("Core thesis")` and clicks `Expand`
- **Then** `Kind`, mono `Code` `"core-thesis"`, and expanded `Value` appear, and `Collapse` hides them
- **When** the owner updates `Value of Core thesis` to `"Off-balance-sheet debt"` (leaving `Basics` untouched) and clicks `Save changes`
- **Then** `channels.setFieldValues` is called (and `series.update` is not), `"Series saved. Plan runs from now on use the new values."` settles in the dialog `ToastSlot` clear of footer controls, the modal stays open at `"No changes"`, and the profile header shows `"Off-balance-sheet debt"`

#### Scenario REQ-series-ui-004.S2: Closing Edit series Modal with dirty draft confirms in place and handles partial save error

- **Proves**: M4, M6, N2
- **Layers**: ut, web-e2e, ui
- **Given** the owner opened `UI.editSeriesModal` and edited `Series title` and `Value of Core thesis`
- **When** the owner clicks `Cancel` (or presses `Escape`)
- **Then** the footer swaps in place to `Discard changes` and `Keep editing`; clicking `Keep editing` preserves both drafts
- **When** `series.update` succeeds while `channels.setFieldValues` rejects with `"DB busy"` and the owner clicks `Save changes`
- **Then** a persistent error toast `"Could not save series: DB busy"` stays in `ToastSlot`, `series.get` is re-read, `Basics` reflects the saved title, and the unsaved `Core thesis` draft is preserved
- **When** the owner closes again and clicks `Discard changes`
- **Then** the modal closes and the profile header shows the server state

#### Scenario REQ-series-ui-004.S3: Edit series Modal stacks Series fields below sm with zero horizontal overflow

- **Proves**: M7
- **Layers**: web-e2e, visual
- **Given** a series with long unbroken URL values open at `320×640` and `375×667` in light and dark schemes
- **When** the owner opens `UI.editSeriesModal`
- **Then** the modal is `fullScreen`, every `Series fields` row stacks vertically with a visible `Value` label and `☰` pinned top-right, `expectReflow`, `expectNoClippedText`, and `expectTouchTargets44` pass

---

### REQ-series-ui-005: Conditional ActivityZone with live Timeline steps, waiting anchor, and structured failure recovery

- **v3 sources**: `[RULE-activity-zone]`, `[RULE-pipeline-steps]`, `[RULE-steps-shown]`, `[RULE-align]`, `[REQ-series-015]`
- **Checklist**: `A6`, `B4`, `B7`, `C1`, `D3`, `E1`, `G2`, `G3`, `H2`, `H3` — passes `docs/ui-checklist.md` on `/channels/$channelId/series/$seriesId`
- **Example map**:
  - **Rules**: M1–M5, N1–N3 below.
  - **Examples**:
    - Idle (`planStatus: 'none'` or `'approved'`): `TID.activityZone` is omitted completely (count 0, no placeholder card).
    - `drafting`: `TID.activityZone` renders directly under `EntityHeader` with `"Planning in progress"`, optional `"Reconnecting to live updates…"` status when stream is reconnecting, and a vertical Mantine `Timeline` (`bulletSize={32}`, Tabler icon bullet aligned `±1px` with step title, no numbered list) displaying arrived steps with human title + canonical `Code` task name (`series.plan.draft` → `Draft plan`, `series.plan.measure` → `Measure ideas`, `series.plan.review` → `Review checklist`, `series.plan.revise` → `Revise plan`, `series.plan.materialize` → `Materialize episodes`) + optional detail.
    - `proposed`: `TID.activityZone` renders `"Plan ready for your review"`, check/episode summary, and `"Review plan"` anchor (`#series-plan`) scrolling `#series-plan` below the sticky 56px header (`expectAnchorsResolve`).
    - `failed`: `TID.activityZone` (`role="alert"`) renders `"Planning failed"`, `failedTask` in `Code`, `failedError`, and either primary **`Retry`** button (task failure) or primary **`Rework plan`** button + `"View failed checks"` anchor (`#series-checklist`, checklist-exhausted failure).
  - **Questions**: None.

**MUST**

- M1. `SeriesActivityZone` (`TID.activityZone`) renders directly under `EntityHeader` ONLY when `planStatus` is `drafting`, `proposed`, or `failed`; when `planStatus` is `none` or `approved`, it is omitted completely from the DOM.
- M2. In `drafting`, `TID.activityZone` renders `"Planning in progress"`, `"Reconnecting to live updates…"` whenever `reconnecting` is true, and live arrived steps inside a vertical Mantine `Timeline` (`bulletSize={32}`, Tabler icon bullet sharing the step title's 32px line box, human step label + canonical `Code` task name `series.plan.*`, no `1. 2. 3.` numbering).
- M3. In `proposed`, `TID.activityZone` renders `"Plan ready for your review"` with tabular summary (`"All <N> checks passed · <M> episodes proposed"`) and an in-page link `"Review plan"` (`href="#series-plan"`) resolving below the sticky header.
- M4. In `failed`, `TID.activityZone` (`role="alert"`) renders `"Planning failed"`, `failedTask` in mono `Code`, and `failedError`. For a task failure, it offers `Retry` (`UI.retryTaskButton`, `variant="filled"`). For a checklist-exhausted failure (determined structurally: `failedTask === 'series.plan.review' && reviewRun !== null && !reviewRun.passed`), it offers `Rework plan` (`variant="filled"`) and an in-page link `"View failed checks"` (`href="#series-checklist"`).
- M5. Every in-page anchor inside `TID.activityZone` (`#series-plan`, `#series-checklist`) resolves to a visible card positioned cleanly below the sticky 56px `AppShell.Header` (`scroll-margin-top`, `expectAnchorsResolve`).

**MUST NOT**

- N1. `TID.activityZone` MUST NOT render when `planStatus` is `none` or `approved` (no idle placeholder).
- N2. Live planning steps MUST NOT render as a raw `<ol>` or numbered `1. 2. 3.` list.
- N3. The checklist-exhausted UI check MUST NOT inspect `failedError` string wording (must use `failedTask === 'series.plan.review' && reviewRun !== null && !reviewRun.passed` per `REQ-series-007` N2).

#### Scenario REQ-series-ui-005.S1: ActivityZone is absent when idle and renders live Timeline steps while drafting

- **Proves**: M1, M2, N1, N2
- **Layers**: ut, web-e2e, ui, visual
- **Given** a series in `none`, then `drafting` (delivering `series.plan.draft` and `series.plan.review`), then `approved`
- **When** the owner views `/channels/ch_1/series/ser_1` in each state
- **Then** `TID.activityZone` count is 0 in `none` and `approved`
- **And** in `drafting`, `TID.activityZone` renders directly below `EntityHeader` with a vertical Mantine `Timeline` (`TID.planStepTimelineItem`) showing `Draft plan` (`series.plan.draft`) and `Review checklist` (`series.plan.review`) with 32px bullets aligned `±1px` to step titles and no numbered list

#### Scenario REQ-series-ui-005.S2: ActivityZone renders working in-page anchors in proposed and failed states and uses structural checklist check

- **Proves**: M3, M4, M5, N3
- **Layers**: ut, web-e2e, ui, visual
- **Given** `ser_1` in `proposed` (4 passing checks, 3 proposed ideas), then `ser_2` in `failed` task failure (`failedTask: "series.plan.review"`, `reviewRun: null`, `failedError: "Checklist did not pass: upstream timeout"`), then `ser_3` in `failed` checklist-exhausted (`failedTask: "series.plan.review"`, `reviewRun.passed: false`, `failedError: "Review stopped"`)
- **When** the owner views each page
- **Then** `ser_1`'s `Review plan` (`#series-plan`) scrolls `Series plan` below the sticky header (`expectAnchorsResolve`)
- **And** `ser_2` offers `Retry` (ignoring the misleading `failedError` prefix) while `ser_3` hides `Retry` and offers `Rework plan` + `View failed checks` (`#series-checklist`, resolving below the sticky header)

---

### REQ-series-ui-006: Series plan primary workspace card, proposed slate Collapse, and Rework plan Modal

- **v3 sources**: `[RULE-one-view]`, `[RULE-edit-in-modal]`, `[RULE-layers]`, `[REQ-series-003]`, `[REQ-series-008]`, `[REQ-series-009]`
- **Checklist**: `A1`, `A6`, `A7`, `B2`, `B4`, `B7`, `C1`, `C4`, `D1`, `D3`, `D4`, `D5`, `F7` — passes `docs/ui-checklist.md` on `/channels/$channelId/series/$seriesId`
- **Example map**:
  - **Rules**: M1–M6, N1–N3 below.
  - **Examples**:
    - `Series plan` card (`id="series-plan"`) is the page's one primary workspace card (`<= 1.2 × viewport = 1080px` at `1440×900`, even with 20 proposed episode ideas).
    - In `none`: shows `"No plan yet"` + primary `variant="filled"` `"Generate plan"` (disabled with red alert `"Channel output plan is not ready: <refusal>"` + link `"Fix channel plan"` when `!planValid`).
    - In `proposed`: shows `Premise`, `Viewer promise`, and `Proposed slate` (first 3 `plan.episodes` ideas visible; `> 3` folded behind `"Show <N> more ideas"` / `"Show less ideas"`, each row offering a `Details` `Popover` for `pitch`/`demand`/`surprise`/`cost`); actions are primary `variant="filled"` `"Approve plan"` + peer `variant="default"` `"Rework plan"`.
    - Clicking `"Rework plan"` (available in `drafting`, `proposed`, `approved`, `failed`) opens `UI.reworkPlanModal` (`EditorModal`, `fullScreen` below `sm`, `@mantine/form`) with `Rework notes` (required, 1–2000), conditional status line (`"Supersedes the current run"` when `drafting`; `"Started episodes are kept; planned episodes are replaced on approval."` when kept episodes exist), `Cancel`, and `Start rework` (`Starting rework…` while pending); dirty close confirms in place (`Discard changes` / `Keep editing`).
    - At most ONE `variant="filled"` primary button is visible across the entire page in every plan state (`none`: `Generate plan`; `proposed`: `Approve plan`; `failed` task: `Retry` in `ActivityZone`; `failed` checklist: `Rework plan`; `drafting`/`approved`: none competing).
  - **Questions**: See `specs/changes/series/ui-open-questions.md` Q5 (showing proposed slate inside `Series plan` before approval).

**MUST**

- M1. `Series plan` (`id="series-plan"`, `TID.sectionCard`) renders `<h2>` `"Series plan"`, `(i)` `InfoTip` (`UI.seriesPlanInfoButton`), and fits `<= 1080px` (1.2× desktop viewport) at `1440×900` even under the stress profile (20 ideas + long premise/promise).
- M2. When `!planValid`, `Series plan` shows `Alert color="red"` (`TID.channelPlanRefusalAlert`) reading `"Channel output plan is not ready: <planRefusal>"` with a link `"Fix channel plan"` to `/channels/$channelId#production-plan`, and disables `Generate plan` and `Rework plan`.
- M3. When `series.plan === null`, `Series plan` shows `"No plan yet"`. When `series.plan !== null`, it renders `Premise`, `Viewer promise`, and (while `series.episodes.length === 0`) `Proposed slate` showing up to 3 `TID.proposedIdeaRow` items directly and folding any extra behind `Collapse` (`UI.showMoreIdeasButton(N)` / `UI.showLessIdeasButton`), with each idea's `pitch`/`demand`/`surprise`/`cost` reachable via a `Popover` trigger (`UI.ideaDetailsButton(title)`).
- M4. Across the entire `SeriesDetailPage`, at most one `variant="filled"` primary button appears at rest in every plan state (`none`: `Generate plan`; `proposed`: `Approve plan`; `failed` task: `Retry`; `failed` checklist: `Rework plan`; `drafting` and `approved`: peer `default` actions only).
- M5. Clicking `UI.reworkPlanButton` (`"Rework plan"`) opens `UI.reworkPlanModal` (`EditorModal`, `fullScreen` below `sm`, `@mantine/form`) with `Rework notes` (`UI.reworkNotesInput`), conditional status line when `drafting` or kept episodes exist, `Cancel`, and `Start rework` (`UI.submitReworkButton`, disabled when blank/`!planValid`/pending); closing with dirty notes confirms in place (`Discard changes` / `Keep editing`).
- M6. Submitting `UI.reworkPlanModal` calls `series.reworkPlan({ seriesId, notes })`, settles `"Rework started. A new plan revision is drafting."`, closes the modal, and transitions the page to follow the new run.

**MUST NOT**

- N1. `Series plan` MUST NOT render an always-open inline `"Rework notes"` form on the page.
- N2. Proposed ideas in `Proposed slate` MUST NOT be labelled `Planned` or rendered inside the `Planned episodes` card before approval (`REQ-series-005` N1, `REQ-series-014` N2).
- N3. `SeriesDetailPage` MUST NOT display two competing `variant="filled"` primary buttons at rest in any state.

#### Scenario REQ-series-ui-006.S1: Series plan shows proposed slate with Collapse above 3 ideas and respects single primary CTA

- **Proves**: M1, M2, M3, M4, N1, N2, N3
- **Layers**: ut, web-e2e, ui, visual
- **Given** a `proposed` series with 6 ideas in `plan.episodes` (and 0 materialized episodes)
- **When** the owner opens `/channels/ch_1/series/ser_1` at `1440×900`
- **Then** `Series plan` fits `<= 1080px` tall, shows `Premise`, `Viewer promise`, 3 `TID.proposedIdeaRow` items + `UI.showMoreIdeasButton(3)`, no inline `"Rework notes"` textarea, and `Planned episodes` still shows `"No planned episodes yet"`
- **And** clicking `UI.ideaDetailsButton` on idea #1 opens `TID.ideaDetailsPopover` showing its `pitch`, `demand`, `surprise`, and `cost`, and `Escape` closes it
- **And** clicking `UI.showMoreIdeasButton(3)` reveals all 6 ideas and toggles to `UI.showLessIdeasButton`
- **And** only `Approve plan` uses `variant="filled"` in `proposed` state

#### Scenario REQ-series-ui-006.S2: Rework plan Modal validates notes, confirms dirty close, and submits rework with consequence toast

- **Proves**: M5, M6, N1
- **Layers**: ut, web-e2e, ui, visual
- **Given** a `proposed` (or `drafting` / `approved` / `failed`) series
- **When** the owner clicks `UI.reworkPlanButton`
- **Then** `UI.reworkPlanModal` opens (`fullScreen` below `sm`) with `Start rework` disabled while `Rework notes` is blank
- **When** the owner enters `"Focus on 2024 10-K filings"`, tries to close via `Cancel`/`Escape`, and clicks `Keep editing`
- **Then** in-place `Discard changes` / `Keep editing` appears and `Keep editing` keeps the notes
- **When** the owner clicks `UI.submitReworkButton` (`"Start rework"`)
- **Then** `series.reworkPlan` is called with `"Focus on 2024 10-K filings"`, the toast settles to `"Rework started. A new plan revision is drafting."`, and the modal closes

---

### REQ-series-ui-007: Scoped Checklist card and Planned episodes card with Collapse and zero nested cards

- **v3 sources**: `[RULE-checklist-gate]`, `[RULE-layers]`, `[RULE-align]`, `[RULE-token-forms]`, `[RULE-no-explainer]`
- **Checklist**: `A4`, `A6`, `A7`, `B1`, `B2`, `B4`, `B7`, `D1`, `D4`, `E4`, `H2`, `H3` — passes `docs/ui-checklist.md` on `/channels/$channelId/series/$seriesId`
- **Example map**:
  - **Rules**: M1–M6, N1–N3 below.
  - **Examples**:
    - `Checklist` (`id="series-checklist"`): empty shows `"No review recorded yet"`; populated shows latest round expanded (`Round 3 — Passed` or `Round 3 — Needs revision`) and folds rounds `1..2` behind `Collapse` `"Show 2 earlier rounds"` (`"Show 1 earlier round"` singular). Within a round, up to 5 checks show directly (keeping the 4-item default checklist fully visible without clicking) and checks beyond 5 fold behind `"Show <N> more checks"`. Each check row uses shared grid columns with icon + visible text `Pass` / `Fail`, criterion, and optional note.
    - `Planned episodes` (`id="planned-episodes"`): empty shows `"No planned episodes yet"` (no explainer sentence); populated renders flat shared-grid rows (`TID.episodeRow`, never nested `Card`s) with `#order` (`tabular-nums`), episode `title`, `question`, `Details for <title>` `Popover` (`pitch`, `demand`, `surprise`, `cost`), and dot-form status pill (`Planned` / `Scripting`); episodes beyond 3 fold behind `Collapse` `"Show <N> more episodes"` / `"Show less episodes"`.
    - Both cards stay `<= 900px` tall on desktop `1440×900` even in stress profile (3 rounds × 10 checks, 20 episodes).
  - **Questions**: None.

**MUST**

- M1. `Checklist` (`id="series-checklist"`, `TID.sectionCard`) renders `<h2>` `"Checklist"`, `(i)` `InfoTip` (`UI.checklistInfoButton`), summary meta when reviewed (`"Round <N> · Passed"` / `"Round <N> · <K> of <M> passed"`), and `"No review recorded yet"` when unreviewed.
- M2. When `reviewRun.rounds.length > 0`, `Checklist` displays the latest round expanded (`Round <N> — Passed` / `Round <N> — Needs revision`) and folds any earlier rounds behind `Collapse` (`UI.showEarlierRoundsButton(count)` / `UI.hideEarlierRoundsButton`); within a round, checks beyond 5 fold behind `Collapse` (`UI.showMoreChecksButton(count)` / `UI.showLessChecksButton`).
- M3. Every checklist row (`TID.checklistItem`) renders in a shared grid with icon + visible word `Pass` or `Fail` (`E4`, never colour alone), criterion text, and optional note, scoped exclusively to this series.
- M4. `Planned episodes` (`id="planned-episodes"`, `TID.sectionCard`) renders `<h2>` `"Planned episodes"`, `(i)` `InfoTip` (`UI.plannedEpisodesInfoButton`), tabular count when non-empty (`"<N> planned"`), and `"No planned episodes yet"` when empty.
- M5. Populated episodes render as flat shared-grid rows (`TID.episodeRow`, never nested `Card`s) with `#<order>` (`tabular-nums`), `title`, `question`, a `Popover` trigger (`UI.episodeDetailsButton(title)`) exposing `pitch`, `demand`, `surprise`, and `cost`, and a dot-form `EntityStatusBadge` (`Planned` / `Scripting`). When `episodes.length > 3`, rows beyond the first 3 fold behind `Collapse` (`UI.showMoreEpisodesButton(N)` / `UI.showLessEpisodesButton`).
- M6. Both `Checklist` and `Planned episodes` cards fit `<= 900px` tall at `1440×900` under the stress profile (3 rounds × 10 checks, 20 planned episodes).

**MUST NOT**

- N1. `Planned episodes` MUST NOT nest a `Card` inside another `Card`, MUST NOT include explainer prose in its empty state, and MUST NOT show episode production action triggers.
- N2. `Checklist` MUST NOT render another series' or channel item's checklist, and MUST NOT dump 3 stress rounds uncollapsed past `900px`.
- N3. Check rows MUST NOT rely on colour alone without visible `Pass` / `Fail` text.

#### Scenario REQ-series-ui-007.S1: Checklist collapses earlier rounds and long check lists while keeping latest checks readable

- **Proves**: M1, M2, M3, M6, N2, N3
- **Layers**: ut, web-e2e, ui, visual
- **Given** a series with 3 review rounds of 8 checks each (rounds 1–2 failing, round 3 passing)
- **When** the owner views `Checklist` at `1440×900`
- **Then** the card fits `<= 900px` tall, shows `Round 3 — Passed` with the first 5 checks + `UI.showMoreChecksButton(3)` and `UI.showEarlierRoundsButton(2)`, and every check row displays visible `Pass` or `Fail` text
- **When** the owner clicks `UI.showEarlierRoundsButton(2)`
- **Then** Rounds 1 and 2 expand and the button toggles to `UI.hideEarlierRoundsButton`

#### Scenario REQ-series-ui-007.S2: Planned episodes renders flat shared-grid rows with Collapse above 3 and details Popover

- **Proves**: M4, M5, M6, N1
- **Layers**: ut, web-e2e, ui, visual
- **Given** an approved series with 6 planned episodes (including 1 kept `scripting` episode and 5 `planned` episodes)
- **When** the owner views `Planned episodes` at `1440×900`
- **Then** the card fits `<= 900px` tall, renders 3 flat `TID.episodeRow` items (no nested `Card`) + `UI.showMoreEpisodesButton(3)` with `#order`, title, question, and dot-form status (`Scripting` / `Planned`)
- **When** the owner clicks `UI.episodeDetailsButton` on episode #1
- **Then** `TID.episodeDetailsPopover` opens inside the viewport showing `pitch`, `demand`, `surprise`, and `cost`, and `Escape` closes it
- **When** the owner clicks `UI.showMoreEpisodesButton(3)`
- **Then** all 6 episodes render and the toggle reads `"Show less episodes"`

---

### REQ-series-ui-008: Studio desk token forms, bounding-box alignment, type floor, and light/dark theme

- **v3 sources**: `[RULE-token-forms]`, `[RULE-align]`, `[RULE-taste]`, `[RULE-theme-tokens]`, `[RULE-color-scheme]`
- **Checklist**: `F1`, `F2`, `F3`, `F5`, `F6`, `F8`, `H1`, `H2`, `H3` — passes `docs/ui-checklist.md` on `/channels/$channelId` and `/channels/$channelId/series/$seriesId`
- **Example map**:
  - **Rules**: M1–M5, N1–N4 below.
  - **Examples**:
    - Token grammar on Series pages: status = dot pill (`EntityStatusBadge` for series & episodes), category = `CategoryText` (icon + dimmed text, transparent bg, no border), actor = `ActorChip` (`You` filled ink / `Agent` outlined in `Edit series` `Series fields`), key = mono `Code` (`series.plan.*` task names in `ActivityZone`, field slug inside `Expand`), count = `tabular-nums` plain text.
    - Bounding-box alignment (`expectAlignment`) at `1440×900`, `800×1024`, and `768×1024`: live `Timeline` bullet centre-y == step title centre-y (`±1px`), icon + label pairs centre vertically (`±1px`), repeated `TID.seriesRow`, `TID.checklistItem`, and `TID.episodeRow` column left-edges match (`±1px`).
    - Type floor (`expectMinFontSize`): every visible text on Series routes and open modals renders `>= 12.5px`.
    - Light and dark schemes pass `expectAxeClean`, zero hard-coded hex/rgb literals (`pnpm css:colors`), zero raw HTML / inline `style={{}}` (`pnpm lint`).
  - **Questions**: None.

**MUST**

- M1. Every semantic dimension on Series surfaces uses its one assigned Studio desk token form: status (`EntityStatusBadge` dot pill), category (`CategoryText`, transparent background & zero border), actor (`ActorChip` with distinct `You`/`Agent` fills in both schemes), technical key/task id (mono `Code`), and count (`tabular-nums` plain text).
- M2. Live `Timeline` bullets centre vertically on step titles (`±1px`), every icon + label pair centres vertically (`±1px`), and repeated rows (`TID.seriesRow`, `TID.checklistItem`, `TID.episodeRow`) share CSS grid column templates so column `x` edges align (`±1px`) at `1440×900`, `800×1024`, and `768×1024`.
- M3. Every visible text element on `/channels/$channelId` (Series section), `/channels/$channelId/series/$seriesId`, and all Series modals renders at computed `font-size >= 12.5px` (`expectMinFontSize`).
- M4. Both `light` and `dark` colour schemes (including OS preference first load and persisted header toggle) pass `expectAxeClean` with zero contrast violations and zero hard-coded hex/rgb colours (`pnpm css:colors`).
- M5. Series UI components use stock Mantine 9 components, `@tabler/icons-react`, `@mantine/form`, and `@mantine/hooks` with zero raw HTML primitives (`div`/`span`/`p`/`button`/`input`/`textarea`/`select`/`ul`/`ol`/`li`/`table`/`h1`–`h6`/`a`) and zero inline `style={{}}`.

**MUST NOT**

- N1. Two different semantic dimensions MUST NOT share one visual form on the same screen (e.g., episode target count or channel name MUST NOT render as a `Badge`/pill).
- N2. Cards at rest MUST NOT carry decorative drop shadows, all-caps micro-badges, or `>= 3` inline icon buttons in a single row.
- N3. No visible text MUST render below `12.5px`.
- N4. Series feature CSS modules or components MUST NOT set manual `.dark` overrides or hard-code colour literals.

#### Scenario REQ-series-ui-008.S1: Distinct token forms and zero slop on Series list and detail

- **Proves**: M1, M5, N1, N2
- **Layers**: ut, web-e2e, ui, visual
- **Given** a channel with series in mixed statuses and a series detail page in `drafting`, `proposed`, `approved`, and `failed` states
- **When** inspected by `expectTokenForms` in light and dark schemes
- **Then** every status pill renders dot + word, every `CategoryText` has transparent background and zero border, every `ActorChip` renders distinct `You`/`Agent` avatars, technical task ids and expanded keys use mono `Code`, and no card at rest carries a drop shadow or `>= 3` inline icon buttons per row

#### Scenario REQ-series-ui-008.S2: Bounding-box alignment and 12.5px type floor across Series views and modals

- **Proves**: M2, M3, M4, N3, N4
- **Layers**: web-e2e, visual
- **Given** nominal and stress series profiles rendered on `/channels/<id>`, `/channels/<id>/series/<sid>`, `New series` `Modal`, `Edit series` `Modal`, and `Rework plan` `Modal`
- **When** checked by `expectAlignment` (at `1440×900`, `800×1024`, `768×1024`), `expectMinFontSize` (`>= 12.5px` at `375×667` and `1440×900`), and `expectAxeClean` in light and dark schemes
- **Then** every bullet/title, icon/label, and repeated row column aligns within `±1px`, no visible text renders below `12.5px`, and axe reports zero violations

---

### REQ-series-ui-009: Explanation ladder, consequence tooltips, InfoTips, and domain consequence toasts

- **v3 sources**: `[RULE-explain]`, `[RULE-no-explainer]`, `[REQ-action-feedback]`, `[RULE-action-toast]`
- **Checklist**: `C4`, `D4`, `D5`, `D6`, `E3`, `E6`, `H4` — passes `docs/ui-checklist.md` on `/channels/$channelId` and `/channels/$channelId/series/$seriesId`
- **Example map**:
  - **Rules**: M1–M4, N1–N3 below.
  - **Examples**:
    - Every non-obvious action control (`Generate plan`, `Approve plan`, `Rework plan`, `Retry`, `More series actions`, row detail icons) carries its exact one-sentence consequence `Tooltip` (`openDelay={350}`, `events={{ hover: true, focus: true, touch: true }}`, `multiline`, `maw={280}`) from the Copy Audit table.
    - Every section heading (`Series`, `Series plan`, `Checklist`, `Planned episodes`), profile header series field label, and `Series fields` table `Description`/`Value` column header carries an `(i)` `InfoTip` (`TID.infoTipPopover`, hover/focus/tap, `Escape` returns focus).
    - Every mutation runs through `useActionToast` settling to its exact domain consequence toast from the Copy Audit table (with dialog `ToastSlot` `>= 8px` clearance inside modals and below sticky header on page).
    - On touch, commit buttons explain through their consequence toast; non-committing icon controls show their tooltip on long-press.
  - **Questions**: None.

**MUST**

- M1. `Generate plan`, `Approve plan`, `Rework plan`, `Retry`, `More series actions`, and every icon-only button carry a Mantine `Tooltip` (`openDelay={350}`, `events={{ hover: true, focus: true, touch: true }}`, `multiline`, `maw={280}`) stating their exact one-sentence consequence from the Copy Audit table.
- M2. `Series`, `Series plan`, `Checklist`, `Planned episodes`, every profile-header series field label, and `Edit series` `Series fields` `Description` & `Value` column headers carry an `(i)` `InfoTip` opening `TID.infoTipPopover` on hover/focus/tap and closing on `Escape` with focus return.
- M3. Every Series mutation (`create`, `update`/field save, `delete`, `startPlan`, `approvePlan`, `reworkPlan`, `retryPlanTask`) settles its `useActionToast` to the exact domain consequence string in the Copy Audit table (preserving `REQ-series-015` M7 refresh-failed suffix and M13 error re-read) and clears open dialogs (`>= 8px`) and sticky header (`expectToastsClearOfDialog`).
- M4. Every heading, dialog title, and button across Series surfaces uses strict sentence case (`expectSentenceCase`), singular/plural helpers, and `tabular-nums` counters.

**MUST NOT**

- N1. No tooltip MUST repeat its control's visible label verbatim as its entire text.
- N2. No settled Series mutation toast MUST display bare `"Saved"`, `"Series updated"`, or `"Series created"` without its domain consequence copy.
- N3. No Series page or modal MUST render helper/explainer paragraphs in the page flow.

#### Scenario REQ-series-ui-009.S1: Consequence tooltips and InfoTips open on hover, focus, and tap across Series surfaces

- **Proves**: M1, M2, M4, N1
- **Layers**: ut, web-e2e, ui
- **Given** a channel with series and a series detail page in `none`, `proposed`, and `failed` states
- **When** the owner hovers or focuses `Generate plan`, `Approve plan`, `Rework plan`, `Retry`, and `More series actions`, and activates `UI.seriesSectionInfoButton`, `UI.seriesPlanInfoButton`, `UI.checklistInfoButton`, `UI.plannedEpisodesInfoButton`, and a profile field `(i)`
- **Then** every tooltip shows its exact consequence sentence (distinct from label) inside the viewport and closes on `Escape`, every `InfoTip` opens `TID.infoTipPopover` and returns focus on `Escape`, and `expectSentenceCase` reports zero violations

#### Scenario REQ-series-ui-009.S2: Every Series mutation settles to domain consequence toast copy clear of headers and dialogs

- **Proves**: M3, N2, N3
- **Layers**: ut, web-e2e, ui
- **Given** a finance channel and series exercised through create, edit/save, generate, approve, rework, retry, and delete
- **When** each mutation completes
- **Then** every toast settles to its exact domain consequence string from the Copy Audit table (never bare `"Saved"`), `expectToastsClearOfDialog` passes for both dialog and page toasts, and zero explainer paragraphs exist in the flow

---

### REQ-series-ui-010: Responsive layout, 44px touch targets, empty/loading/error states, and keyboard/layer parity

- **v3 sources**: `[RULE-responsive]`, `[RULE-hover-feedback]`, `[RULE-layers]`, `[REQ-easy-ui]`
- **Checklist**: `B3`, `B4`, `B5`, `B6`, `B7`, `C6`, `D1`, `D2`, `D3`, `E1`, `E2`, `E3`, `E4`, `E5`, `E6`, `F3`, `F4` — passes `docs/ui-checklist.md` on `/channels/$channelId` and `/channels/$channelId/series/$seriesId`
- **Example map**:
  - **Rules**: M1–M6, N1–N3 below.
  - **Examples**:
    - Stress series (160-char unbroken title, 260-char unbroken URL topic & series field value, 12 series on channel, 20 proposed ideas, 3 rounds × 10 checks, 20 planned episodes) holds zero horizontal overflow (`expectReflow`), zero clipped text (`expectNoClippedText`), and `>= 44×44px` touch targets (`expectTouchTargets44`) at `320×640` and `375×667`, in light and dark, across rest and every open modal/popover/menu state.
    - Series detail loading renders `SeriesDetailSkeleton` (`TID.seriesDetailLoading`) matching header + cards shape without layout shift (`D2`).
    - Missing series (`NOT_FOUND`) renders `TID.seriesNotFoundAlert` (`"Series not found"`); load error renders `TID.seriesLoadErrorAlert` (`"Failed to load series: <reason>"`).
    - Full `Tab` / `Shift+Tab` walk never obscures focus behind sticky 56px `AppShell.Header` (`expectFocusNotObscured`); `Escape` closes every overlay (`Modal`, `Popover`, `HoverCard`, `Menu`, `Tooltip`) and returns focus to trigger; all interactive elements show `cursor: pointer`, `@media (hover: hover)` feedback, and `:active` state.
  - **Questions**: None.

**MUST**

- M1. At `320×640`, `375×667`, `768×1024`, `800×1024`, and `1440×900` (and `200%` zoom), Series pages and all open overlays hold zero horizontal scroll (`expectReflow`) and zero clipped text (`expectNoClippedText`), even with 160-char unbroken titles and 260-char unbroken URLs in topic, field values, premise, or episode titles.
- M2. Below `sm` (`< 768px`), every visible interactive control on Series surfaces (including modal close icons, `InfoTip` triggers, `Menu` items, `Breadcrumbs` links, `Collapse` triggers, and `AttributeTable` controls) meets `>= 44×44px` without overlap (`expectTouchTargets44`), forms stack to 1 column, and `New series`, `Edit series`, and `Rework plan` `Modal`s open `fullScreen`.
- M3. Loading `SeriesDetailPage` renders a layout-preserving `Skeleton` (`TID.seriesDetailLoading`); `NOT_FOUND` renders `TID.seriesNotFoundAlert` (`"Series not found"`); non-404 load errors render `TID.seriesLoadErrorAlert` (`"Failed to load series: <reason>"`).
- M4. Every interactive control on Series surfaces is reachable and operable by keyboard alone, keeps `:focus-visible` clear of the sticky 56px `AppShell.Header` on `Tab`/`Shift+Tab` (`expectFocusNotObscured`), and returns focus to its trigger when `Escape` closes any overlay.
- M5. Every clickable control (`ClickableCard`, `BadgeButton`, `ActorChip`, `InfoTip`, `IconAction`, `Button`, row triggers) provides `cursor: pointer`, `@media (hover: hover)` feedback, and `:active` pressed styling (`C6`), with zero console/page errors during idle and interaction (`F4`).
- M6. Every hover/focus layer (`HoverCard`, `Tooltip`, `Popover`) stays inside the viewport (`expectLayersInViewport`), remains persistent while the pointer crosses onto its dropdown (`expectHoverLayerPersists`), and provides a keyboard/touch equivalent.

**MUST NOT**

- N1. Series detail MUST NOT render a generic `"Could not load series."` or `"Something went wrong"` alert that hides the server's error reason.
- N2. Series pages MUST NOT overflow horizontally at `320px` or allow any modal/popover/menu to extend outside the viewport.
- N3. Interactive elements MUST NOT be implemented as raw `<div onClick>` or hide essential actions solely inside hover-only layers.

#### Scenario REQ-series-ui-010.S1: Stress Series pages hold 320px/375px reflow, 44px touch targets, and fullScreen modals across pairwise contexts

- **Proves**: M1, M2, M6, N2
- **Layers**: web-e2e, visual
- **Given** a stress series (160-char unbroken title, 260-char unbroken URL topic & series field value, 12 series on channel, 20 ideas/episodes, 3 rounds × 10 checks)
- **When** exercised across the pairwise context matrix (`320×640`, `375×667`, `768×1024`, `1440×900` × `light`/`dark` × `mouse`/`keyboard`/`touch`) at rest and with each modal, popover, hovercard, and menu open
- **Then** `expectReflow`, `expectNoClippedText`, `expectTouchTargets44` (`< sm`), `expectLayersInViewport`, `expectHeaderAligned`, and `expectAxeClean` pass in every reachable state, and modals render `fullScreen` below `sm`

#### Scenario REQ-series-ui-010.S2: Loading skeleton, not-found alert, specific error alert, keyboard focus clearance, and pointer feedback

- **Proves**: M3, M4, M5, N1, N3
- **Layers**: ut, web-e2e, ui, visual
- **Given** `/channels/ch_1/series/ser_1` in loading, `NOT_FOUND`, 500 error (`"Database unavailable"`), and populated states
- **When** inspected in each state and walked via `Tab` / `Shift+Tab` and pointer hover/press
- **Then** loading renders `TID.seriesDetailLoading`, `NOT_FOUND` renders `"Series not found"`, 500 error renders `"Failed to load series: Database unavailable"` (never `"Something went wrong"`), `expectFocusNotObscured` passes across page and modals, every clickable answers hover/active feedback, and zero console errors occur
