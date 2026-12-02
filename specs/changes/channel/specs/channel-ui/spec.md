# Capability: Channel UI & Action Feedback

Terms in _italics_ are defined in `design.md` → Definitions. Web tests for these scenarios run the page against the stateful fake server in `apps/web/src/test/fake-channel-server.ts`, which applies the same state transitions as the API (partial updates, merges, `NOT_FOUND` after delete); they do not stub the transition a scenario is about.

## Requirements

### REQ-channel-013: Channels overview page with list and per-channel activity summary

- **v3 sources**: `[REQ-channel-activity]`, `[DES-activity-shown]`, `[REQ-easy-ui]`, `[REQ-action-feedback]`, `[RULE-entity-header]`, `[RULE-taste]`, `[RULE-token-forms]`
- **Checklist**: `A1`, `A2`, `A4`, `C1`, `C4`, `D1`, `D2`, `D3`, `F7`, `H1`, `H3` — passes `docs/ui-checklist.md` on `/channels`
- **Description**: The web app provides a `/channels` overview page (linked from the navigation shell) with page header `<h1>` `"Channels"` and one primary `variant="filled"` `"New channel"` button (`UI.newChannelButton`), plus a dashed `"New channel"` card at the end of the channel grid (`REQ-channel-037`). Each channel card (`TID.channelCard`) displays an avatar tile (initials), channel name trigger (`UI.channelCardSelectButton`), one derived dot-form `EntityStatusBadge` (`Needs you`, `Producing`, `Ready`, or `Setup` with the refusal reason reachable in a hover/focus/tap `Popover`), a 2-line description preview (`HoverCard`), and footer facts (`TID.channelCardMeta`: niche `CategoryText` with icon — never a pill/badge, tabular output count, review summary `N review pauses` / `1 review pause` / `No review pauses`, and active fields count `N fields`). When no channels exist, the empty state displays `"No channels yet"` alongside a single `"New channel"` button opening `New channel` `Modal`. Creating a channel happens inside the `New channel` `Modal` (`UI.newChannelModal`, `fullScreen` below `sm`) with `Channel name` (required), `Language`, optional 2-row `Description`, and `"Start from"` niche picker cards (`Finance` / `Custom`).

**MUST**

- M1. Every channel is listed with avatar tile, name link, niche `CategoryText` (icon + word, never a badge), output count, review summary (`N review pauses` / `No review pauses`), fields count, and one derived dot-form `EntityStatusBadge` (`Needs you` / `Producing` / `Ready` / `Setup`, with the plan refusal reachable when `Setup`).
- M2. Submitting the `New channel` `Modal` form calls `channels.create` once with the trimmed inputs, shows the result in the list, and a domain consequence toast confirms it (`"<name> created"`).

**MUST NOT**

- N1. A channel whose `planValid` is `false` MUST NOT be shown as `Ready`.
- N2. Submitting the `New channel` `Modal` form again while its create is _pending_ MUST NOT send a second `channels.create` (no duplicate channel).

#### Scenario REQ-channel-013.S1: Render channels overview with per-channel summary

- **Proves**: M1, N1
- **Layers**: ut, web-e2e, ui, visual
- **Given** two channels exist: `"Anon Analyst"` (finance, valid plan, 5 review pauses, idle) and `"Lab"` (custom, empty plan, `"No outputs"`, idle)
- **When** the owner navigates to `/channels`
- **Then** both channels are rendered with avatar tiles, niche `CategoryText` (`Finance` / `Custom`), output counts, review summaries (`5 review pauses` for `"Anon Analyst"`, `No review pauses` for `"Lab"`), fields counts, and dot-form `EntityStatusBadge` (`Ready` for `"Anon Analyst"`, `Setup` for `"Lab"` with `"No outputs"` reachable on hover/focus/click)
- **And** `"Lab"` shows no `Ready` badge
- **And** clicking `"Anon Analyst"` navigates to `/channels/<id>`

#### Scenario REQ-channel-013.S2: Create a new channel from the overview page

- **Proves**: M2
- **Layers**: ut, web-e2e, ui
- **Given** the owner is on `/channels`
- **When** the owner clicks `New channel`, fills `Channel name` `"Macro Watch"`, optional `Description` `"Macro data explainers."`, selects the `Finance` niche card, and clicks `Create channel`
- **Then** `channels.create` is called, the new channel appears in the list (or opens its detail view), and a consequence toast `"Macro Watch created"` confirms creation

#### Scenario REQ-channel-013.S3: Double-submitting the New channel form creates one channel

- **Proves**: N2
- **Layers**: ut, ui, visual
- **Given** the owner opened `New channel` `Modal` on `/channels` and `channels.create` is held _pending_ by the server
- **When** the owner clicks `Create channel`, then clicks it again and presses Enter in `Channel name`
- **Then** `channels.create` has been called exactly once and the button shows `Creating…` and is disabled
- **When** the server answers
- **Then** the list shows exactly one `"Macro Watch"`

---

### REQ-channel-014: Channel detail page for managing description, output plan, review map, and custom fields

- **v3 sources**: `[DES-overview]`, `[DES-fields-shown-pages]`, `[REQ-clean-layers]`, `[REQ-easy-ui]`, `[RULE-entity-header]`, `[RULE-entity-profile]`, `[RULE-activity-zone]`, `[RULE-pipeline-steps]`, `[RULE-edit-in-modal]`, `[RULE-attribute-table]`
- **Checklist**: `A1`, `A2`, `A3`, `A6`, `C4`, `D2`, `D3`, `F7`, `H2`, `H3`, `H4`, `H5`, `H6` — passes `docs/ui-checklist.md` on `/channels/$channelId`
- **Description**: The `/channels/$channelId` detail page follows the Studio desk entity page template:
  1. **Profile header (`EntityHeader`, `REQ-channel-033`)**: avatar tile (initials), channel name (`<h1>`), one derived dot-form `EntityStatusBadge` (`Needs you` / `Producing` / `Ready` / `Setup`), category/meta line (`Finance niche` / `Custom niche`, language, `N outputs per episode`), read-only description, read-only definition list of every active channel-level custom field (`TID.profileFieldItem`, with `(i)` `InfoTip` and `Not set · Add value`), one visible `Edit channel` button (opens `Edit channel` `Modal` with Basics + Channel fields attribute table), and a `⋯` `Menu` (`More channel actions`) holding `Delete channel…` (in-place confirm).
  2. **Activity zone (`REQ-channel-029`)**: rendered directly under the profile header only when production work is running, queued, waiting for owner, or failed (linking `#production-plan`); omitted completely when idle (no `"Nothing in production"` placeholder).
  3. **Production plan (`id="production-plan"`, `REQ-channel-030`, `REQ-channel-035`, `REQ-channel-036`)**: meta `"N outputs · N review pauses"`, salvage sentence control `"If an output fails its checks"` (`AI repairs it` / `I fix it`), `Add output` button, token legend, and the five steps as a vertical Mantine `Timeline` (32px Tabler bullet sharing the step title's 32px line box, `SegmentedControl` `Pause for me` / `Keep going` in header, full-width gate band after each step, never numbered `1. 2. 3.`) with shared-grid output rows (`grip · kind icon · name · kind text · actor chip · ⋯ menu`), `@hello-pangea/dnd` + keyboard + `Move up`/`Move down` row menu reordering, and plan validation problem badges.
  4. **Asked for each series and episode (`REQ-channel-034`)**: read-only table (`Field | Asked when a… | Filled by | Description`, with `Collapse` `"Show N more"` / `"Show less"` when > 3 active rows) and `Edit fields` button opening the `Series and episode fields` attribute-table `Modal` (`Name · Description · Asked when · Filled by · ☰` + preset suggestion chips). The old `"Custom fields"` card and `"Description & channel values"` card are removed.

**MUST**

- M1. The page renders the profile `EntityHeader` (with channel description and channel fields), the conditional Activity zone (absent when idle), `Production plan` (`Timeline`), and `Asked for each series and episode` (read-only table) — with no separate `"Custom fields"` or `"Description & channel values"` cards.
- M2. Selecting `Pause for me` / `Keep going` on a step calls `channels.setStepReview` with the next mode (`owner` / `auto`) and updates the step's `SegmentedControl`, gate band, and output actor chips to the server-confirmed mode.
- M3. Adding a channel-level field and filling its value in `Edit channel` `Modal`'s Channel fields attribute table calls `channels.setFieldDefinitions` and `channels.setFieldValues` (`filledBy: "owner"` always; no `AI` option on channel fields), and the profile header displays the field label and value.

**MUST NOT**

- N1. Channel-level custom fields in `Edit channel` MUST NOT offer `AI` as filled-by (they stay `filledBy: "owner"`).
- N2. When a write fails, the page MUST NOT show the attempted change as if it had happened (the step keeps its old gate mode and gate band).

#### Scenario REQ-channel-014.S1: Render the layered detail cards

- **Proves**: M1
- **Layers**: ut, web-e2e, ui, visual
- **Given** a finance channel with idle activity
- **When** the owner opens `/channels/<id>`
- **Then** the profile `EntityHeader` (with `Ready` `EntityStatusBadge`, description, channel fields, `Edit channel` button, and `More channel actions` `⋯` menu), `Production plan` (`Timeline`), and `Asked for each series and episode` cards are shown, and the Activity zone is absent

#### Scenario REQ-channel-014.S2: Toggle a step review mode on the channel detail page

- **Proves**: M2
- **Layers**: ut, web-e2e, ui, visual
- **Given** the owner is viewing `/channels/<id>` for a finance channel
- **When** the owner selects `Keep going` in the `script` step `SegmentedControl` (`UI.stepGateRadio('Keep going')`)
- **Then** `channels.setStepReview` is called with `{ channelId, step: "script", mode: "auto" }`, the UI updates `script` to `Keep going` with gate band `"Continues to Material automatically"` and all its outputs showing `Agent`, and the toast reads `"Episodes no longer wait after Script"`

#### Scenario REQ-channel-014.S3: Define a channel custom field and fill its value via Edit channel Modal

- **Proves**: M3, N1
- **Layers**: ut, web-e2e, ui, visual
- **Given** the owner is viewing `/channels/<id>`
- **When** the owner opens `Edit channel`, adds a `"Disclaimer"` row in the Channel fields attribute table, fills its value `"Not financial advice."`, and clicks `Save changes`
- **Then** `channels.setFieldDefinitions` (with `filledBy: "owner"`) and `channels.setFieldValues` are called, `"Disclaimer"` with `"Not financial advice."` is displayed in the profile header definition list, and the Channel fields table offers no `Filled by: AI` option

#### Scenario REQ-channel-014.S4: A failed step toggle keeps showing the old mode

- **Proves**: N2
- **Layers**: ut, ui
- **Given** a finance channel whose `script` step is `Pause for me`, and the server rejects the next `setStepReview`
- **When** the owner selects `Keep going` on `script`
- **Then** an error toast is shown and the `script` step still shows `Pause for me` and its pause gate band

---

### REQ-channel-015: Immediate asynchronous action feedback toasts

- **v3 sources**: `[REQ-action-feedback]`, `[RULE-explain]`
- **Checklist**: `C3`, `C4`, `D3`, `H4` — passes `docs/ui-checklist.md` on `/channels` and `/channels/$channelId`
- **Description**: Every asynchronous user action in the Channels UI (creating, updating, or deleting a channel; saving the output plan; changing salvage; toggling a step gate; toggling an output actor; reordering or removing an output; saving custom field definitions or values) immediately displays a pending toast (e.g., `"Saving…"`) and then updates that toast to its domain consequence success message (`REQ-channel-035`) when it succeeds or an error message (`"<prefix>: <server reason>"`) when it fails.

**MUST**

- M1. Starting an action shows a _pending_ toast in the `role="status"` region before the request settles.
- M2. On success the same toast turns into the action's domain consequence success message (`REQ-channel-035`).
- M3. On failure the same toast turns into `"<prefix>: <server reason>"`.
- M4. Every channel write on the detail page (update, setStepReview, updateOutputPlan, setFieldDefinitions, setFieldValues, delete) goes through this toast.

**MUST NOT**

- N1. An error toast MUST NOT disappear on its own; it stays until the owner dismisses it.
- N2. A settled action MUST NOT leave its pending toast behind.

#### Scenario REQ-channel-015.S1: Action shows pending toast then settles to success

- **Proves**: M1, M2, N2
- **Layers**: ut, ui, visual
- **Given** the owner starts an action wrapped in `runWithToast`
- **When** the action is in flight
- **Then** an accessible toast immediately displays the pending message
- **When** the action resolves
- **Then** the toast transitions to the domain consequence success message and no pending toast remains

#### Scenario REQ-channel-015.S2: Failed action transitions toast to error with reason

- **Proves**: M3
- **Layers**: ut, web-e2e, ui, visual
- **Given** the owner is on `/channels/<id>` and submits an invalid 4-sentence description inside `Edit channel`
- **When** the `channels.update` request rejects with a validation error
- **Then** the toast transitions from `"Saving…"` to an error message containing `"Save failed"` and the server's reason

#### Scenario REQ-channel-015.S3: An error toast stays until dismissed

- **Proves**: N1
- **Layers**: ut, ui
- **Given** an action that rejects with `"boom"`
- **When** its toast turns into the error and 60 seconds pass
- **Then** the error toast is still shown
- **When** the owner clicks `Dismiss notification`
- **Then** it is gone

#### Scenario REQ-channel-015.S4: Every detail-page write answers with a toast

- **Proves**: M1, M4
- **Layers**: ut, web-e2e
- **Given** the owner is on `/channels/<id>` of a finance channel with one channel-level field
- **When** the owner switches a step gate (`Keep going`), changes salvage (`I fix it`), adds a field and saves the description and field value in `Edit channel`, saves series/episode fields in `Edit fields`, and deletes the channel via `More channel actions` → `Delete channel…` → `Confirm delete`, one after another
- **Then** each action showed its pending toast while _pending_ and then its domain consequence success toast (`REQ-channel-035`)

---

### REQ-channel-018: Pending owner actions on the detail page

- **v3 sources**: `[REQ-action-feedback]`, `[REQ-no-lost-work]`, `[REQ-easy-ui]`, `[RULE-activity-zone]`
- **Checklist**: `C5` — passes `docs/ui-checklist.md` on `/channels/$channelId`
- **Description**: Every write the owner starts on the detail page is _pending_ until the server answers. The page shows that, and it does not let a second write start on top of it.

**MUST**

- M1. While a write started from the detail page is _pending_, every control on that page that starts a write is disabled (step `Pause for me`/`Keep going` controls, output `ActorChip` toggles, drag handles and row `⋯` menu reorder/remove actions, salvage `AI repairs it`/`I fix it` control, `Add output` and `Save fields` submits, `Edit channel` / `Edit fields` / `Save changes` inside `Edit channel` `Modal`, and `More channel actions` → `Delete channel…`), and the inputs of open editor `Modal` forms are read-only.
- M2. When the write settles, the controls are enabled again and the page shows the server's confirmed state.

**MUST NOT**

- N1. A second click on a control while a write is _pending_ MUST NOT send a second request.
- N2. A response that was read before a write committed MUST NOT replace, on screen, the state the write confirmed.

#### Scenario REQ-channel-018.S1: Double-clicking a step toggle sends one request

- **Proves**: M1, M2, N1
- **Layers**: ut, ui, visual
- **Given** a finance channel whose `script` step is `Pause for me`, and the server holds the next `setStepReview` _pending_
- **When** the owner clicks `Keep going` on `script` twice
- **Then** `channels.setStepReview` has been called once and the step gate control is disabled
- **When** the server answers
- **Then** the control is enabled and `Keep going` is selected

#### Scenario REQ-channel-018.S2: Save changes clicked twice while pending sends one update

- **Proves**: M1, N1
- **Layers**: ut, ui
- **Given** the owner edited `Description` inside `Edit channel` and the server holds the next `channels.update` _pending_
- **When** the owner clicks `Save changes` twice
- **Then** `channels.update` has been called once, `Save changes` is disabled and the description input is read-only until the server answers

#### Scenario REQ-channel-018.S3: While a delete is pending no other write can start

- **Proves**: M1, N1
- **Layers**: ut, ui
- **Given** the server holds `channels.delete` _pending_
- **When** the owner opens `More channel actions`, clicks `Delete channel…`, clicks `Confirm delete`, and tries to click `Keep going` on `script` or `Edit channel`
- **Then** both are disabled and neither `setStepReview` nor `update` was called

#### Scenario REQ-channel-018.S4: A stale read does not overwrite a confirmed write

- **Proves**: M2, N2
- **Layers**: ut
- **Given** a `channels.get` refetch is in flight and the server holds its answer, which was read while `script` was `Pause for me`
- **When** the owner selects `Keep going` on `script`, the server confirms, and then the held `get` answer is delivered
- **Then** the page shows `script` as `Keep going`, which is the server's state

---

### REQ-channel-019: Editor drafts versus server state

- **v3 sources**: `[REQ-no-lost-work]`, `[REQ-easy-ui]`, `[REQ-action-feedback]`, `[RULE-edit-in-modal]`
- **Checklist**: `C4`, `D3`, `G5` — passes `docs/ui-checklist.md` on `/channels/$channelId`
- **Description**: The `Edit channel` `Modal` form keeps a _draft_ per Basics input (`Channel name`, `Language`, `Description`) and per Channel fields attribute-table row while the `Modal` is open (and across dirty close-confirm). An input/row is _dirty_ when its draft differs from the _base_ (the server value the draft started from); otherwise it is _clean_.

**MUST**

- M1. A _clean_ input shows the latest server value after every refetch.
- M2. A _dirty_ input keeps its draft across refetches and unrelated mutations.
- M3. A _dirty_ input whose server value changed since its _base_ shows `Changed elsewhere` next to it.
- M4. After a successful save every input shows the saved (server-normalized) value and is _clean_.
- M5. Save sends only _dirty_ inputs: `channels.update` gets only the dirty metadata fields and is not called when none is dirty; `channels.setFieldDefinitions` is called only when channel-level definitions changed (with `baseDefinitions` CAS); `channels.setFieldValues` gets only the dirty value keys and is not called when none is dirty.
- M6. When a save fails, every draft stays; pressing `Save changes` again sends the same drafts.
- M7. When `channels.update` succeeds and `channels.setFieldValues` fails, the page shows the saved metadata as _clean_, keeps the value drafts _dirty_, and the toast reads `Save failed: <reason>`.
- M8. Opening another channel re-initializes every input from that channel.
- M9. When the channel no longer exists (`NOT_FOUND` on refetch), the page shows `Channel not found` and no editor.
- M10. After a save (whole or partial), every part the save did not write (the header, the other inputs, the production plan, the review pauses) shows the latest server state the page has: a refetch that arrived while the save was _pending_ is kept, and the page never puts the copy of the channel it had when Save was clicked back on screen.
- M11. After any confirmed write the page shows, for every part, the server state that write returned or a read of the channel made after it was confirmed; a write whose response does not carry the whole channel (`setFieldValues`) is followed by a re-read of the channel.
- M12. When that re-read fails after `setFieldValues` was confirmed, the toast reads `Saved, but refresh failed: <reason>`; the saved value inputs show the values the `setFieldValues` response returned and are _clean_, and the page re-reads the channel again later (the channel query is invalidated).
- M13. When a `Save changes` in `Edit channel` is answered `CONFLICT` on the channel field definitions (`REQ-channel-023`), the modal shows an inline `Alert` (`UI.fieldsChangedAlert`, title `Fields changed in another tab.`) holding the button `Load latest fields` (`UI.loadLatestFieldsButton`), and every draft stays. `Load latest fields` rebases the table on the latest stored channel field definitions: rows added elsewhere appear, rows removed elsewhere disappear, the owner's value edits are kept for every field that still exists, and the owner's added rows are re-applied as new rows; the `Alert` then disappears and the next `Save changes` sends `baseDefinitions` = the latest stored definitions and succeeds.

**MUST NOT**

- N1. A refetch MUST NOT overwrite a _dirty_ draft.
- N2. Save MUST NOT send an input the owner did not change (so it never reverts another tab's change).
- N3. A failed save MUST NOT clear or change any draft.
- N4. After a partial failure the page MUST NOT show the pre-save metadata.
- N5. The page MUST NOT keep showing editors for a channel that was deleted.
- N6. A save MUST NOT replace, on screen, newer server data for parts it did not write with the click-time copy of the channel (no stale snapshot over a newer refetch).
- N7. After a confirmed write the page MUST NOT keep showing a part as it was before a change that was committed elsewhere before that write (for example the old name after another tab renamed the channel), even when no refetch happened in between.
- N8. A confirmed write MUST NOT be reported as failed (no `Save failed` toast, no _dirty_ draft kept for a saved input) because the read that follows it failed.
- N9. After a channel field definitions `CONFLICT`, `Edit channel` MUST NOT leave discarding every draft as the only way forward, and `Load latest fields` MUST NOT drop a value edit of a field that still exists, drop an added row, or send a value for a field removed elsewhere.

#### Scenario REQ-channel-019.S1: Unsaved edits survive refetches and unrelated mutations

- **Proves**: M2, N1
- **Layers**: ut, web-e2e
- **Given** the owner opened `Edit channel` and typed `"Unsaved draft edit."` into `Description`
- **When** an unrelated mutation (step gate change) and a refetch happen
- **Then** the description input still shows `"Unsaved draft edit."`

#### Scenario REQ-channel-019.S2: Channel switch re-initializes and a save syncs the editor

- **Proves**: M4, M8
- **Layers**: ut, web-e2e
- **Given** the owner saved `"  Trimmed after save.  "` on `ch_1`
- **When** the save succeeds and the owner then opens `ch_2`
- **Then** the input showed `"Trimmed after save."` after the save, and shows `ch_2`'s description after the switch
- **When** the owner types an unsaved draft on `ch_2` and then opens `ch_1`
- **Then** the input shows `ch_1`'s saved description, not the draft

#### Scenario REQ-channel-019.S3: A clean editor follows a change made elsewhere

- **Proves**: M1
- **Layers**: ut, web-e2e
- **Given** the owner has `ch_1` open with `Edit channel` clean
- **When** another tab changes the name to `"Renamed Elsewhere"` and the description to `"Changed elsewhere."`, and the page refetches
- **Then** the name and description inputs show the new values

#### Scenario REQ-channel-019.S4: A dirty input shows that the server value changed

- **Proves**: M3, N1
- **Layers**: ut, web-e2e, ui, visual
- **Given** the owner typed `"My draft."` into `Description` inside `Edit channel`
- **When** another tab changes the description to `"Their version."` and the page refetches
- **Then** the input still shows `"My draft."` and `Changed elsewhere` is shown for the description

#### Scenario REQ-channel-019.S5: Save sends only what the owner changed

- **Proves**: M5, N2
- **Layers**: ut, web-e2e
- **Given** `ch_1` with channel fields `"Tagline"` (`"Follow the money"`) and `"Sign-off"` (`"Stay curious"`), and the owner edits only `Description` and `"Tagline"`'s Value inside `Edit channel`
- **When** another tab changes the name to `"Renamed Elsewhere"` and `"Sign-off"` to `"Their sign-off"`, and then the owner clicks `Save changes`
- **Then** `channels.update` was called with `{ channelId, description }` only and `channels.setFieldValues` with `{ tagline }` only
- **And** the server still has name `"Renamed Elsewhere"` and `"Sign-off"` `"Their sign-off"`
- **When** the owner checks `Save changes` again without editing
- **Then** `Save changes` is disabled and neither `channels.update` nor `channels.setFieldValues` is called again

#### Scenario REQ-channel-019.S6: A failed save keeps the draft and Save again retries it

- **Proves**: M6, N3
- **Layers**: ut, ui
- **Given** the owner typed `"Draft to keep."` inside `Edit channel` and the server holds the next `channels.update` _pending_
- **When** a refetch happens while it is pending, and the server then rejects it with `"Database unavailable"`
- **Then** the description input still shows `"Draft to keep."` and the toast reads `Save failed: Database unavailable`
- **When** the owner clicks `Save changes` again and the server accepts it
- **Then** the second `channels.update` carried `description: "Draft to keep."` and the input is _clean_

#### Scenario REQ-channel-019.S7: Partial failure shows what was saved and keeps what was not

- **Proves**: M7, N4
- **Layers**: ut
- **Given** the owner edited `Channel name` to `"New Name"` and `"Tagline"` Value to `"New tagline"`, and the server will reject `setFieldValues` with `"Values store down"`
- **When** the owner clicks `Save changes`
- **Then** the profile header shows `"New Name"` and the name input is _clean_
- **And** the `"Tagline"` Value input still shows `"New tagline"` and the toast reads `Save failed: Values store down`

#### Scenario REQ-channel-019.S9: A values-only save keeps the newer state read while it was pending

- **Proves**: M1, M4, M10, N6
- **Layers**: ut
- **Given** `ch_1` named `"Anon Analyst"` with channel field `"Tagline"` (`"Follow the money"`), the owner edits only `"Tagline"` Value to `"New tagline"`, and the server holds the next `channels.setFieldValues` _pending_
- **When** the owner clicks `Save changes`, another tab renames the channel to `"Renamed Elsewhere"` and sets its description to `"Changed elsewhere."`, and the page refetches (the clean name input shows `"Renamed Elsewhere"`)
- **And** the server then confirms the save
- **Then** the toast reads `Channel saved`, the `"Tagline"` Value input shows `"New tagline"` and is _clean_
- **And** the profile header and the name input show `"Renamed Elsewhere"` and the description input `"Changed elsewhere."`, never `"Anon Analyst"` again

#### Scenario REQ-channel-019.S10: After a confirmed save the page shows the server state, not a stale copy

- **Proves**: M4, M11, N7
- **Layers**: ut
- **Given** `ch_1` named `"Anon Analyst"` with channel field `"Tagline"`; another tab renames it to `"Renamed Elsewhere"` on the server and this page does not refetch
- **When** the owner edits only `"Tagline"` Value to `"New tagline"`, clicks `Save changes`, and the server confirms
- **Then** the toast reads `Channel saved` and the `"Tagline"` Value input shows `"New tagline"` and is _clean_
- **And** the profile header and the name input show `"Renamed Elsewhere"`, not `"Anon Analyst"`
- **When** another tab renames the channel to `"Second Rename"` (no refetch) and the owner switches `script` to `Keep going`, and the server confirms
- **Then** the profile header shows `"Second Rename"`

#### Scenario REQ-channel-019.S8: A channel deleted elsewhere shows Not found

- **Proves**: M9, N5
- **Layers**: ut, web-e2e, ui, visual
- **Given** the owner has `ch_1` open, once with a _clean_ form and once with a _dirty_ description
- **When** another tab deletes `ch_1` and the page refetches
- **Then** the page shows `Channel not found` and no `Save changes` button
- **Given** the owner's save of a _dirty_ description is _pending_
- **When** another tab deletes `ch_1` and the server then answers the save with `NOT_FOUND`
- **Then** the page shows `Channel not found` and no `Save changes` button

#### Scenario REQ-channel-019.S11: A failed re-read after a confirmed values save is not shown as a failed save

- **Proves**: M12, N8
- **Layers**: ut
- **Given** `ch_1` with channel field `"Tagline"` (`"Follow the money"`), the owner edits only `"Tagline"` Value to `"New tagline"`, and the server will fail the next `channels.get` with `"Network down"`
- **When** the owner clicks `Save changes` and the server confirms `setFieldValues`
- **Then** the toast reads `Saved, but refresh failed: Network down` and no toast reads `Save failed`
- **And** the `"Tagline"` Value input shows `"New tagline"` and is _clean_ (`Save changes` is disabled and sends nothing)
- **And** the server stores `tagline: "New tagline"`

#### Scenario REQ-channel-019.S12: A field definitions conflict offers Load latest fields and keeps the owner's edits

- **Proves**: M13, N9
- **Layers**: ut, web-e2e
- **Given** `ch_1` with channel fields `"Tagline"` (`"Follow the money"`) and `"Sign-off"` (`"Stay curious"`); the owner opened `Edit channel`, edited `"Tagline"` Value to `"New tagline"` and `"Sign-off"` Value to `"Bye for now"`, and added the row `"House tone"` with Value `"Calm"`
- **And** another tab (no refetch here) removed `"Sign-off"` and added the channel field `"Sponsor policy"`
- **When** the owner clicks `Save changes` and the definitions save answers `CONFLICT`
- **Then** `UI.fieldsChangedAlert` (`Fields changed in another tab.`) shows inside `Edit channel` with `UI.loadLatestFieldsButton` (`Load latest fields`), the `"Tagline"` Value still reads `"New tagline"` and the `"House tone"` row is still there
- **When** the owner clicks `Load latest fields`
- **Then** the `Alert` is gone and the table lists `"Tagline"` (Value `"New tagline"`, `data-state="changed"`), `"Sponsor policy"` and `"House tone"` (Value `"Calm"`, `data-state="new"`), and no `"Sign-off"` row
- **When** the owner clicks `Save changes`
- **Then** `channels.setFieldDefinitions` carries `baseDefinitions` with `"Sponsor policy"` active and `"Sign-off"` removed, the toast reads `Channel saved`, and the server holds `"Tagline"`, `"Sponsor policy"` and `"House tone"` active, `"Sign-off"` removed, `tagline: "New tagline"`, `house-tone: "Calm"` and `sign-off` still `"Stay curious"`

---

### REQ-channel-026: Channel pages are responsive and use registry identities

- **v3 sources**: `[RULE-responsive]`, `[RULE-ux-checklist]`, `[REQ-easy-ui]`, `[REQ-action-feedback]`
- **Checklist**: `A6`, `B3`, `B4`, `B5`, `B6`, `B7`, `C4`, `F1`, `F3`, `F5`, `F6` — passes `docs/ui-checklist.md` on `/channels` and `/channels/$channelId`
- **Description**: `/channels` and `/channels/$channelId` render mobile-first with Mantine UI across `320px`–`1440px` viewports, expose `data-status` on toasts, use only predefined identities from `specs/changes/channel/ui-ids.md` (`apps/web/src/shared/ui/test-ids.ts`), and pass `docs/ui-checklist.md`.

**MUST**

- M1. At `320px` viewport width, `/channels` and `/channels/$channelId` render with zero horizontal overflow (`document.documentElement.scrollWidth <= window.innerWidth`).
- M2. Below `768px` (`< sm`), the primary navigation is collapsed behind the `Toggle navigation` burger button and closes automatically when a navigation link is selected.
- M3. Below `768px` (`< sm`), editor and creation overlays (`New channel`, `Add output`, `Edit channel`, `Series and episode fields`) render full-screen (`fullScreen` modal).
- M4. Below `768px` (`< sm`), interactive controls (buttons, nav links, burger, icon buttons, segmented controls, menu items) have touch targets of at least `44×44px` (height and width `>= 44px`).
- M5. Every toast in the `role="status"` region exposes `data-status` equal to `pending`, `success`, or `error`, and every test-targeted element uses an identity from `specs/changes/channel/ui-ids.md` (`apps/web/src/shared/ui/test-ids.ts`).
- M6. Both `/channels` and `/channels/$channelId` pass `docs/ui-checklist.md` across `320px`/`375px`, `768px`, and `1440px` viewports in light and dark colour schemes.
- M7. At `768px` and `800px` (the desktop navbar sits beside the page), `/channels` and `/channels/$channelId` keep every text inside its box (`expectNoClippedText`) and keep the `Production plan` output rows on one shared column grid (`expectAlignment`) in light and dark; side columns never squeeze an output name to a sliver.

**MUST NOT**

- N1. Neither `/channels` nor `/channels/$channelId` may cause horizontal scrolling (`scrollWidth > innerWidth`) at `320px`.
- N2. Below `768px`, the mobile navigation drawer MUST NOT remain open after the owner selects a navigation link.
- N3. Web tests MUST NOT locate elements by CSS class names, `#id`, or tag/DOM structure (`nth-child`, `locator('h2')`), and MUST NOT use identities absent from `specs/changes/channel/ui-ids.md`.
- N4. At `768px`–`900px` no visible text MUST be clipped and no output name MUST render narrower than its first word.

#### Scenario REQ-channel-026.S1: Zero horizontal overflow at 320px on channel routes

- **Proves**: M1, N1
- **Layers**: web-e2e, visual
- **Given** a finance channel exists
- **When** the owner opens `/channels` and `/channels/<id>` at a `320×640` viewport
- **Then** `document.documentElement.scrollWidth <= window.innerWidth` on both routes and no horizontal scrollbar appears

#### Scenario REQ-channel-026.S2: Mobile navigation collapses behind burger below 768px and closes on selection

- **Proves**: M2, N2
- **Layers**: web-e2e
- **Given** the viewport width is `375×667` (below `768px`)
- **When** the owner opens `/channels`
- **Then** the navigation drawer is collapsed and the `Toggle navigation` burger button is visible
- **When** the owner clicks `Toggle navigation` and selects `Channels`
- **Then** the navigation drawer closes and does not remain open over the page

#### Scenario REQ-channel-026.S3: Editor overlays render full-screen below 768px

- **Proves**: M3
- **Layers**: web-e2e, ui
- **Given** the owner is on `/channels` or `/channels/<id>` at a `375×667` viewport (below `768px`)
- **When** the owner opens `New channel`, `Add output`, `Edit channel`, or `Edit fields` (`Series and episode fields`)
- **Then** the `Modal` dialog renders full-screen covering the viewport width and height

#### Scenario REQ-channel-026.S4: Touch targets are at least 44px below 768px

- **Proves**: M4
- **Layers**: web-e2e
- **Given** the viewport width is `375×667` (below `768px`)
- **When** the owner views `/channels` and `/channels/<id>`
- **Then** the `Toggle navigation` burger, primary action buttons, icon triggers, and navigation links each have a bounding box of at least `44×44px`

#### Scenario REQ-channel-026.S5: Toasts expose data-status and tests use registry identities

- **Proves**: M5, N3
- **Layers**: ui, web-e2e
- **Given** an action runs through `useActionToast`
- **When** the toast is `pending`, settles to `success`, or settles to `error`
- **Then** the toast item exposes `data-status="pending"`, `"success"`, or `"error"` inside the `role="status"` region, and tests locate it via `TID.toastItem` without CSS class selectors

#### Scenario REQ-channel-026.S6: Channel routes pass the UI checklist across viewports

- **Proves**: M6
- **Layers**: web-e2e, visual
- **Given** `/channels` and `/channels/<id>` are rendered in light and dark colour schemes
- **When** inspected at `375×667`, `768×1024`, and `1440×900` viewports
- **Then** the rendered pages pass `docs/ui-checklist.md` on `/channels` and `/channels/$channelId`

#### Scenario REQ-channel-026.S7: Colour scheme

- **Proves**: M6
- **Layers**: web-e2e, ui
- **Given** no colour-scheme choice is saved and the OS prefers a dark colour scheme
- **When** the owner loads `/channels`
- **Then** the page renders dark: `<html>` carries `data-mantine-color-scheme="dark"` and the body background equals `--mantine-color-body` of the dark scheme, with no light surface left on the page
- **When** the owner activates `Toggle colour scheme`
- **Then** the page switches to light
- **And** after a reload it stays light
- **And** the rendered page passes `docs/ui-checklist.md` on `/channels` in both schemes

#### Scenario REQ-channel-026.S8: No clipped text and aligned rows at 768 and 800 beside the desktop navbar

- **Proves**: M7, N4
- **Layers**: web-e2e
- **Given** the nominal finance channel (14 outputs) and the stress channel (120-char name, 16 outputs)
- **When** the owner opens `/channels` and `/channels/<id>` at `768×1024` and `800×1024` in light and dark (navbar visible)
- **Then** `expectNoClippedText` and `expectAlignment` report nothing on either route, and every `TID.outputItemName` is at least as wide as its first word

---

### REQ-channel-027: Hover feedback and progressive-disclosure layers on Channel pages

- **v3 sources**: `[REQ-hover-feedback]`, `[DES-hover-pointer]`, `[DES-clickable-card]`, `[DES-badge-button]`, `[RULE-layers]`, `[RULE-hover-feedback]`, `[RULE-explain]`
- **Checklist**: `A7`, `B2`, `C2`, `C6`, `E1`, `E2`, `E3`, `E5`, `E6`, `H4` — passes `docs/ui-checklist.md` on `/channels` and `/channels/$channelId`
- **Description**: Every clickable element on `/channels` and `/channels/$channelId` answers the pointer and keyboard (`ClickableCard`, `BadgeButton`, `ActorChip`, `InfoTip`, `IconAction`), and secondary, truncated, and long-list content uses Mantine's progressive-disclosure layers (`Tooltip`, `HoverCard`, `Popover`, `Collapse`, `Menu`, `Modal`) per `docs/ui-guide.md` §8–§9 while preserving Stage 1 behaviour and the in-place delete flow.

**MUST**

- M1. Every clickable element on `/channels` and `/channels/$channelId` (`ClickableCard`, `BadgeButton`, `ActorChip`, `InfoTip`, `IconAction`, and stock buttons/links) answers pointer hover with `cursor: pointer` and a computed style change (`background-color`, `border-color`, or `box-shadow`) distinct from its rest state.
- M2. Every interactive control shows a visible `:focus-visible` ring on keyboard `Tab` navigation without being obscured.
- M3. Icon-only buttons (`ColorSchemeToggle`, `More channel actions`, `Reorder {outputName}`, `Actions for {outputName}`) use `IconAction` (`ActionIcon` + `Tooltip`) whose tooltip opens on hover, focus, and touch (`openDelay={350}`), stays hoverable/persistent, and closes on `Escape`.
- M4. Truncated channel descriptions on `/channels` expose their full text in a `HoverCard` that opens on hover AND on keyboard focus, is hoverable, and closes on `Escape` (WCAG 2.2 SC 1.4.13); full description remains reachable on `/channels/$channelId` for touch.
- M5. Secondary details on `/channels/$channelId` (`InfoTip` `(i)` triggers on profile header channel fields, `Production plan`, `Asked for each series and episode`, and attribute table columns, plus `EntityStatusBadge` refusal `Popover`) open in a `Popover` (`TID.infoTipPopover` / `TID.statusRefusalPopover`) on click/tap, close on `Escape`, and return focus to their trigger.
- M6. Long read-only lists (> 3 items) in `"Asked for each series and episode"` collapse behind a `Collapse` toggle showing the exact hidden count (`"Show N more"` / `"Show less"`).
- M7. Both `/channels` and `/channels/$channelId` pass `docs/ui-checklist.md` on `/channels` and `/channels/$channelId` in light and dark schemes across `375×667` and `1440×900` viewports.

**MUST NOT**

- N1. A clickable card, status pill button, actor chip, info trigger, or icon action MUST NOT have an identical rest and hover computed style (`background-color`, `border-color`, `box-shadow`) or a non-pointer cursor.
- N2. Hover layers (`Tooltip`, `HoverCard`) MUST NOT disappear when the pointer moves onto them or fail to close on `Escape`.
- N3. A `"Asked for each series and episode"` table exceeding 3 active rows MUST NOT render all rows flat without a `Collapse` toggle showing the hidden count.

#### Scenario REQ-channel-027.S1: ClickableCard hover feedback, cursor, and focus-visible ring on /channels

- **Proves**: M1, M2, N1
- **Layers**: ui, web-e2e
- **Given** a channel `"Anon Analyst"` exists on `/channels`
- **When** the pointer hovers over the channel card (`TID.channelCard`)
- **Then** the card's computed `cursor` is `pointer` and its computed `background-color`, `border-color`, or `box-shadow` differs from its rest state
- **And** pressing `Tab` focuses `UI.channelCardSelectButton("Anon Analyst")` with a visible focus outline
- **And** the rendered page passes `docs/ui-checklist.md` on `/channels`

#### Scenario REQ-channel-027.S2: HoverCard full-description preview on /channels opens on hover and focus, is hoverable, and closes on Escape

- **Proves**: M4, M7, N2
- **Layers**: ui, web-e2e
- **Given** a channel `"Macro Watch"` with a multi-line description exists on `/channels`
- **When** the pointer hovers over `TID.channelCardDescription` (or keyboard `Tab` focuses it)
- **Then** `TID.channelCardPreview` opens showing the full description text
- **And** moving the pointer onto `TID.channelCardPreview` keeps it visible (WCAG 1.4.13)
- **When** `Escape` is pressed
- **Then** `TID.channelCardPreview` closes
- **And** the rendered page passes `docs/ui-checklist.md` on `/channels`

#### Scenario REQ-channel-027.S3: IconAction tooltips and ActorChip hover feedback on /channels/$channelId and header

- **Proves**: M1, M2, M3, N1, N2
- **Layers**: ui, web-e2e
- **Given** the owner is on `/channels/<id>` for a channel with outputs
- **When** the pointer hovers over `UI.colorSchemeToggle`, `UI.dragOutputHandle(name)`, or `UI.moreChannelActionsButton` (or keyboard `Tab` focuses it)
- **Then** its computed `cursor` is `pointer`, its computed style differs from rest, and its `Tooltip` (`role="tooltip"`) becomes visible with the consequence tip
- **When** `Escape` is pressed
- **Then** the tooltip closes
- **When** the pointer hovers over `TID.actorChip` inside an output row
- **Then** its computed `cursor` is `pointer` and its computed `background-color` or `border-color` differs from rest

#### Scenario REQ-channel-027.S4: Popover layers for InfoTip descriptions on /channels/$channelId

- **Proves**: M5, M7, N2
- **Layers**: ui, web-e2e
- **Given** the owner is on `/channels/<id>` for a channel with outputs and channel custom fields
- **When** the owner clicks `UI.profileFieldInfoButton(fieldLabel)` in the profile header
- **Then** `TID.infoTipPopover` opens showing the field's description (`instruction`), and pressing `Escape` closes it and returns focus to `UI.profileFieldInfoButton(fieldLabel)`
- **When** the owner clicks `UI.productionPlanInfoButton`
- **Then** `TID.infoTipPopover` opens showing the production plan explanation, and pressing `Escape` closes it and returns focus to the trigger
- **And** the rendered page passes `docs/ui-checklist.md` on `/channels/$channelId`

#### Scenario REQ-channel-027.S5: Collapse toggles with item counts for long series/episode field lists

- **Proves**: M6, M7, N3
- **Layers**: ui, web-e2e
- **Given** a channel has 5 active series/episode custom fields (such as the finance preset)
- **When** the owner views `"Asked for each series and episode"` on `/channels/<id>`
- **Then** only the first 3 rows are visible initially and `UI.showMoreFieldsButton(2)` (`"Show 2 more"`) is shown
- **When** the owner clicks `"Show 2 more"`
- **Then** all 5 rows are visible and the toggle updates to `UI.showLessFieldsButton` (`"Show less"`)
- **And** the rendered page passes `docs/ui-checklist.md` on `/channels/$channelId`

---

### REQ-channel-028: Entity header and derived channel status pill

- **v3 sources**: `[RULE-entity-header]`, `[RULE-entity-profile]`, `[RULE-token-forms]`
- **Checklist**: `E4`, `E6`, `G1`, `H3`, `H5` — passes `docs/ui-checklist.md` on `/channels` and `/channels/$channelId`
- **Description**: `/channels/$channelId` begins with one shared profile `EntityHeader` (avatar tile, `Title`, one derived dot-form `EntityStatusBadge`, `CategoryText` meta line — never a niche `Badge`, description, channel fields definition list, one visible `Edit channel` → `Modal` button, and a `⋯` `Menu` holding `Delete channel…` → confirm in place). `/channels` list cards reuse the exact same dot-form `EntityStatusBadge` and shared status→colour map (`Needs you` yellow dot when `waitingCount > 0`, `Producing` pulsing cobalt dot when `activity.producing`, `Ready` teal dot when `planValid` and idle, `Setup` red dot when `!planValid`). For `Setup`, the plan refusal text stays reachable in a `Popover` on `EntityStatusBadge` with hover, keyboard focus, and tap parity.

**MUST**

- M1. `EntityHeader` on `/channels/$channelId` renders the avatar tile, channel `<h1>` title, **one** derived dot-form `EntityStatusBadge` (`Needs you` / `Producing` / `Ready` / `Setup`), niche `CategoryText` (never a type `Badge`), `Edit channel` button, and `More channel actions` `⋯` `Menu` holding `Delete channel…`.
- M2. `EntityStatusBadge` derives status in priority order: `Needs you` (`waitingCount > 0`) > `Producing` (`activity.producing`) > `Ready` (`planValid`) > `Setup` (`!planValid`), with no new storage.
- M3. Both `/channels` list cards and `/channels/$channelId` `EntityHeader` use the same dot-form `EntityStatusBadge` component and shared status→colour map.
- M4. When status is `Setup`, the plan refusal message is reachable via `Popover` on `EntityStatusBadge` (hover, keyboard focus, and click/tap).

**MUST NOT**

- N1. A channel page or card MUST NOT show two competing status pills or render the channel niche as a `Badge`/pill.
- N2. A `Setup` status pill MUST NOT hide its refusal text from keyboard or touch users.

#### Scenario REQ-channel-028.S1: Derived channel status priority and shared EntityStatusBadge

- **Proves**: M1, M2, M3, N1
- **Layers**: ut, ui, web-e2e, visual
- **Given** channels in four derived states: `waitingCount: 2` (`Needs you`), `producing: true, waitingCount: 0` (`Producing`), `planValid: true` idle (`Ready`), and `planValid: false` idle (`Setup`)
- **When** the owner views `/channels` and `/channels/<id>` for each
- **Then** each shows exactly one dot-form `EntityStatusBadge` with the matching label and dot colour role (`yellow`, `cobalt`, `teal`, `red`), and niche renders as `CategoryText` rather than a `Badge`

#### Scenario REQ-channel-028.S2: Setup status pill exposes plan refusal on hover, focus, and tap

- **Proves**: M4, N2
- **Layers**: ut, ui, web-e2e
- **Given** a custom channel with an empty plan (`planRefusal: "No outputs"`)
- **When** the owner hovers, focuses, or clicks/taps `TID.entityStatusBadge` (`Setup`) on `/channels` or `/channels/<id>`
- **Then** `"No outputs"` is visible in `TID.statusRefusalPopover` and dismisses on `Escape`

---

### REQ-channel-029: Conditional activity zone under entity header

- **v3 sources**: `[RULE-activity-zone]`
- **Checklist**: `A6`, `E1`, `G2` — passes `docs/ui-checklist.md` on `/channels/$channelId`
- **Description**: Live production work (running, queued, waiting-for-owner, or failed, showing task name, step, and recovery action linking `#production-plan`) renders in an activity zone directly under the profile `EntityHeader` on `/channels/$channelId`. When nothing is running, queued, waiting, or failed, the activity zone is not rendered at all (no `"Nothing in production"` placeholder).

**MUST**

- M1. When `activity.producing` is `true` or `activity.waitingCount > 0` (or active/failed work is present), the activity zone renders directly below `EntityHeader` with the task name, step, and recovery action linking `#production-plan`.
- M2. When idle (`!activity.producing` and `activity.waitingCount === 0` and no failed/queued items), the activity zone is omitted from the DOM.

**MUST NOT**

- N1. When idle, `/channels/$channelId` MUST NOT render an activity card or `"Nothing in production"` placeholder.

#### Scenario REQ-channel-029.S1: Activity zone is omitted when channel is idle

- **Proves**: M2, N1
- **Layers**: ut, ui, web-e2e, visual
- **Given** a channel with `activity: { producing: false, waitingCount: 0, activeItemsCount: 0 }`
- **When** the owner opens `/channels/<id>`
- **Then** `TID.activityZone` is not in the DOM and `"Nothing in production"` is not rendered

#### Scenario REQ-channel-029.S2: Activity zone renders directly under header when work is active or waiting

- **Proves**: M1
- **Layers**: ui, visual
- **Given** a channel with active/waiting production work (mocked in Storybook)
- **When** `ChannelDetailPage` renders
- **Then** `TID.activityZone` appears directly under `EntityHeader` showing the task name, step, and recovery action linking `#production-plan`

---

### REQ-channel-030: Ordered pipeline Timeline and drag-and-drop output reordering

- **v3 sources**: `[RULE-pipeline-steps]`, `[RULE-align]`, `[RULE-token-forms]`, `[RULE-explain]`, `[REQ-channel-006]`, `[REQ-channel-022]`
- **Checklist**: `A6`, `C2`, `E1`, `G3`, `H2`, `H3`, `H4` — passes `docs/ui-checklist.md` on `/channels/$channelId`
- **Description**: `Production plan` (`id="production-plan"`, renamed from `Outputs & review map`) displays meta `"N outputs · N review pauses"`, the salvage sentence control (`"If an output fails its checks"` `[AI repairs it | I fix it]`), `Add output`, a one-line legend for actor chips + gate bands, and the five fixed episode steps (`topic`, `investigation`, `script`, `material`, `assembly`) as a vertical Mantine `Timeline`. Each step has a 32px Tabler icon `bullet` sharing the step title's 32px line box, output count, a right-aligned `SegmentedControl` (`Pause for me` / `Keep going`), and a full-width gate band (`TID.gateBand`) after the step (`"Pipeline pauses here until you review <Step>"` / `"Continues to <Next> automatically"` / last step `"Episode is published without a final review"`). Output rows share one CSS grid column template (`grip · kind icon · name · kind text (hidden when equal to name) · ActorChip · ⋯ Menu`). The single `⋯` `Menu` (`UI.outputActionsMenu`) holds `Edit brief and checks`, `Move up`, `Move down`, and `Remove from plan` (soft Undo toast); the old separate `(i)` details button and standalone trash icon are removed. Output items are reorderable via `@hello-pangea/dnd` with `IconGripVertical`, keyboard DnD (`Space` + arrows), and `Move up`/`Move down` in the row `Menu`. Fixed-step kinds drop only within their own step; `'any'`-step kinds (`document`) may move between steps. Reorders persist via `channels.updateOutputPlan` with `basePlan` CAS, settle to consequence toast copy, and roll back to server order on error or `CONFLICT`.

**MUST**

- M1. The five steps render inside `Production plan` (`id="production-plan"`) as a vertical Mantine `Timeline` with 32px Tabler icon `bullet` sharing the step title's line box, `Pause for me` / `Keep going` `SegmentedControl` in each step header, and a `TID.gateBand` after each step.
- M2. Every output row uses the shared column grid (`grip · kind icon · name · kind text · ActorChip · ⋯ Menu`), hides kind text when equal to the output name while preserving column width, exposes `UI.dragOutputHandle(outputName)` for pointer and keyboard DnD, and exposes `UI.outputActionsMenu(outputName)` with `Edit brief and checks`, `Move up`, `Move down`, and `Remove from plan`.
- M3. Fixed-step kinds drop only inside their own step; `'any'`-step kinds (`document`) can move between steps.
- M4. Dropping or invoking `Move up`/`Move down` sends `channels.updateOutputPlan` with `basePlan` through `useActionToast`, persists the new production order, and shows the consequence toast (`"<name> is now made <ordinal> in <Step>"`).
- M5. When the reorder write fails or returns `CONFLICT`, the UI restores the server-confirmed order and shows the error toast.
- M6. Choosing `Edit brief and checks` from `UI.outputActionsMenu(outputName)` opens `UI.editOutputModal(outputName)` (`EditorModal`, `fullScreen` below `sm`) with `Brief` (`UI.outputBriefInput`) and `Checks (one per line)` (`UI.outputChecksInput`) textareas; saving sends `channels.updateOutputPlan` with `basePlan` CAS, updates the output's `brief` and trimmed non-empty `checklist` lines, settles the consequence toast `"<name> brief saved. Applies to episodes that have not reached <Step> yet."`, and keeps the modal open in clean state (`No changes`, `Save changes` disabled). Closing a dirty draft prompts in place (`Discard changes` / `Keep editing`).
- M7. So the card, the page's primary workspace, stays within 1.2 viewports (`<= 1080px` at `1440×900`, `docs/ui-guide.md` §1.4), a step with more than 3 outputs shows its first 3 rows and `UI.showMoreStepOutputsButton(<Step>, N)` (`"Show N more in <Step>"`, e.g. `"Show 2 more in Assembly"`, `<Step>` from `STEP_LABELS`); expanding shows every row and swaps the button for `UI.showLessStepOutputsButton(<Step>)` (`"Show less in <Step>"`), which collapses back to 3 rows. A step with 3 or fewer outputs shows neither button. Each step keeps its own expanded state, and that state survives a refetch of the channel. Moving an output (drag, keyboard, or `Move up` / `Move down`) into a hidden index of a collapsed step, or adding an output to a collapsed step, expands that step.
- M8. The step fold toggle (`Show N more in <Step>` / `Show less in <Step>`) sits on its own line **above** the step's gate band, after the step's last visible row; the gate band keeps the full width of the step's rows at every viewport, so at `375px` one band (`"Pipeline pauses here until you review <Step>"`) wraps to at most 2 lines.

**MUST NOT**

- N1. Steps MUST NOT be rendered as a numbered list (`"1. Topic"`, `"2. Investigation"`, etc.) and output rows MUST NOT render separate per-row `(i)` details or standalone trash icon buttons.
- N2. An output item of a fixed-step kind MUST NOT be dropped into another step.
- N3. A failed or conflicted reorder MUST NOT leave an unsaved order on screen as if saved.
- N4. Closing `UI.editOutputModal` with unsaved changes MUST NOT silently discard edits or send `channels.updateOutputPlan`.
- N5. A moved or newly added output MUST NOT end up hidden behind `Show N more in <Step>`, and a refetch MUST NOT collapse a step the owner expanded.
- N6. The step fold toggle MUST NOT share a line with the gate band or shorten it.

#### Scenario REQ-channel-030.S1: Render five steps as a vertical Timeline with gate bands and single row menu

- **Proves**: M1, M2, N1
- **Layers**: ut, ui, web-e2e, visual
- **Given** a finance channel
- **When** the owner views `Production plan` on `/channels/<id>`
- **Then** all five steps render inside a Mantine `Timeline` with 32px Tabler `bullet` icons aligned to step titles, `Pause for me` / `Keep going` `SegmentedControl`s, `TID.gateBand` after each step, shared-grid output rows with `ActorChip` and single `⋯` `Menu` (`Edit brief and checks`, `Move up`, `Move down`, `Remove from plan`), no `"1. "` / `"2. "` step numbering, and no separate per-row details or trash buttons

#### Scenario REQ-channel-030.S2: Reorder outputs via drag-and-drop, keyboard, and row Menu Move up/down

- **Proves**: M2, M4
- **Layers**: ut, ui, web-e2e
- **Given** a finance channel whose `assembly` step lists `Video`, `Package`, `Thumbnail A`, `Thumbnail B`, `Shorts`
- **When** the owner reorders `Thumbnail B` before `Thumbnail A` using drag-and-drop (or keyboard `Space` + `ArrowUp` on `UI.dragOutputHandle("Thumbnail B")`, or `Move up` in `UI.outputActionsMenu("Thumbnail B")`)
- **Then** `channels.updateOutputPlan` is called with `basePlan` and the new order, a pending toast settles to `"Thumbnail B is now made third in Assembly"`, and `Thumbnail B` stays before `Thumbnail A`

#### Scenario REQ-channel-030.S3: Fixed-step kind stays in its step while document output can move across steps

- **Proves**: M3, N2
- **Layers**: ut, ui
- **Given** a finance channel with `Script` (`kind: "script"`, fixed to `script`) and `Disclaimer` (`kind: "document"`, `step: "any"`) in step `script`
- **When** the owner drags `Script` toward `assembly`
- **Then** the drop into `assembly` is disallowed and `Script` remains in `script`
- **When** the owner moves `Disclaimer` to `assembly`
- **Then** `channels.updateOutputPlan` saves `Disclaimer` with `step: "assembly"`

#### Scenario REQ-channel-030.S4: Failed or conflicted reorder rolls back to server order

- **Proves**: M5, N3
- **Layers**: ut, ui
- **Given** a finance channel where `channels.updateOutputPlan` rejects with `CONFLICT` (`"Output plan changed elsewhere"`)
- **When** the owner reorders `Thumbnail B` before `Thumbnail A`
- **Then** an error toast shows the server reason and the list rolls back to the server-confirmed order (`Thumbnail A` before `Thumbnail B`)

#### Scenario REQ-channel-030.S5: Edit output brief and checks via row menu modal with CAS save and dirty-close confirmation

- **Proves**: M2, M6, N4
- **Layers**: ut, web-e2e
- **Given** a finance channel with output `Script` in step `script`
- **When** the owner opens `UI.outputActionsMenu("Script")`, chooses `UI.editOutputBriefMenuItem`, edits `UI.outputBriefInput` and `UI.outputChecksInput`, and attempts to close via `Cancel` (or `Escape`)
- **Then** `UI.editOutputModal("Script")` prompts in place with `Keep editing` and `Discard changes`, and choosing `Keep editing` preserves the dirty draft without calling `channels.updateOutputPlan`
- **When** the owner clicks `Save changes`
- **Then** `channels.updateOutputPlan` is called with `basePlan` and the updated `brief` and `checklist`, a pending toast settles to `"Script brief saved. Applies to episodes that have not reached Script yet."`, the modal stays open in clean state (`No changes`, `Save changes` disabled), and discarding a subsequent dirty edit closes the modal without saving

#### Scenario REQ-channel-030.S6: Steps with more than 3 outputs collapse to 3 rows with a per-step Show more / Show less toggle

- **Proves**: M7, N5
- **Layers**: ut, web-e2e
- **Given** a finance channel whose `assembly` step lists `Video`, `Package`, `Thumbnail A`, `Thumbnail B`, `Shorts` and whose `script` step lists `Script`, `Disclaimer`, `Voice-over`, `Shot list` (a step with exactly 3 outputs shows no toggle)
- **When** the owner views `Production plan`
- **Then** `assembly` shows `Video`, `Package`, `Thumbnail A` and `UI.showMoreStepOutputsButton("Assembly", 2)`, `script` shows its first 3 rows and `UI.showMoreStepOutputsButton("Script", 1)`, and steps with 3 or fewer outputs show neither button
- **When** the owner clicks `"Show 2 more in Assembly"`
- **Then** all five `assembly` rows show with `UI.showLessStepOutputsButton("Assembly")`, `script` stays collapsed, and the step stays expanded after a step-gate write refetches the channel; `"Show less in Assembly"` collapses it back to 3 rows
- **When** the owner moves `Thumbnail A` down (`Move down` or keyboard DnD) while `assembly` is collapsed, or adds an output to the collapsed `script` step
- **Then** that step expands and the moved or added output is visible

#### Scenario REQ-channel-030.S7: The step fold toggle sits above a full-width gate band

- **Proves**: M8, N6
- **Layers**: web-e2e
- **Given** a finance channel whose `assembly` step has 5 outputs and whose `script` step has 4 outputs and `Pause for me`
- **When** the owner views `Production plan` at `375×667`, `768×1024` and `1440×900`, collapsed and after `"Show 2 more in Assembly"`
- **Then** in `script` and `assembly` the fold toggle's bottom edge is at or above the gate band's top edge, the gate band is as wide as the step's output rows (`±2px`), and at `375×667` the `script` band text wraps to at most 2 lines

---

### REQ-channel-032: Edit channel Modal with read-only profile header and dirty-close confirmation

- **v3 sources**: `[RULE-edit-in-modal]`, `[RULE-entity-profile]`, `[RULE-attribute-table]`, `[REQ-channel-019]`
- **Checklist**: `A6`, `B7`, `C3`, `C4`, `G5`, `H5`, `H6` — passes `docs/ui-checklist.md` on `/channels/$channelId`
- **Description**: On `/channels/$channelId`, the channel's name, language, description, and active channel-level custom field values render read-only in the profile header (`REQ-channel-033`); editing happens exclusively inside the `Edit channel` `Modal` (`fullScreen` below `sm`) opened from `Edit channel` in the profile header (or `Add value` on an unset field). Inside the `Modal`, `Basics` holds `Channel name`, `Language`, and `Description`, and `Channel fields` renders the inline attribute-table editor (`REQ-channel-034`). All `REQ-channel-019` draft/server/dirty/conflict rules apply, and `Edit channel` stays open after saving (round-2 arbitration A) with its toast in the reserved dialog status band. Closing the `Modal` via `Cancel`, `Close editor`, or `Escape` when clean closes immediately; closing with unsaved changes confirms in place (`Discard changes` / `Keep editing`) before discarding.

**MUST**

- M1. Channel properties (`name`, `language`, `description`) and channel-level custom field values render read-only in the profile header on `/channels/$channelId` with no inline form inputs on the page.
- M2. Clicking `Edit channel` in the profile header opens `UI.editChannelModal` (`fullScreen` below `sm`) with `Basics` (`Channel name`, `Language`, `Description`) and `Channel fields` attribute table managed by `@mantine/form`.
- M3. Inside `UI.editChannelModal`, `REQ-channel-019` clean/dirty/refetch/`Changed elsewhere`/partial-save rules hold; saving via `Save changes` keeps the modal open, settles the consequence toast `"Channel saved"` in the dialog toast band, resets unsaved count to `No changes`, and updates the profile header behind it.
- M4. Closing `UI.editChannelModal` with unsaved changes prompts in place with `Discard changes` and `Keep editing`; `Keep editing` preserves the dirty draft, and `Discard changes` discards it and closes the `Modal`.

**MUST NOT**

- N1. `/channels/$channelId` MUST NOT render inline edit inputs for channel name, language, description, or channel field values outside `UI.editChannelModal`.
- N2. Closing `UI.editChannelModal` with unsaved changes MUST NOT silently discard drafts without in-place confirmation.

#### Scenario REQ-channel-032.S1: Profile header is read-only and Edit channel opens the Modal

- **Proves**: M1, M2, N1
- **Layers**: ut, ui, web-e2e, visual
- **Given** a finance channel with channel-level custom fields
- **When** the owner opens `/channels/<id>`
- **Then** the profile header shows read-only description and channel field values with no inline form inputs
- **When** the owner clicks `Edit channel`
- **Then** `UI.editChannelModal` opens with `Channel name`, `Language`, `Description`, and the `Channel fields` attribute table

#### Scenario REQ-channel-032.S2: Closing Edit channel Modal with dirty draft confirms in place

- **Proves**: M4, N2
- **Layers**: ut, ui, web-e2e
- **Given** the owner opened `UI.editChannelModal` and edited `Description`
- **When** the owner clicks `Cancel` or presses `Escape`
- **Then** an in-place confirmation appears with `Discard changes` and `Keep editing`
- **When** the owner clicks `Keep editing`
- **Then** the Modal stays open with the dirty draft intact
- **When** the owner closes again and clicks `Discard changes`
- **Then** the Modal closes and the profile header shows the unchanged server description

#### Scenario REQ-channel-032.S3: Saving in Edit channel Modal updates the profile header

- **Proves**: M3
- **Layers**: ut, ui, web-e2e
- **Given** the owner opened `UI.editChannelModal`
- **When** the owner updates `Description` and clicks `Save changes`
- **Then** `channels.update` succeeds, the toast settles to `"Channel saved"` inside the dialog toast band without covering footer controls, the Modal stays open with `"No changes"`, and the profile header displays the updated description

---

### REQ-channel-033: Profile header with channel fields at the top zone

- **v3 sources**: `[RULE-entity-profile]`, `[RULE-entity-header]`, `[RULE-token-forms]`
- **Checklist**: `A1`, `A2`, `C1`, `C3`, `G1`, `H2`, `H3`, `H5` — passes `docs/ui-checklist.md` on `/channels/$channelId`
- **Example map**:
  - **Rules**: M1–M5, N1–N4 below.
  - **Examples**:
    - Finance channel `"Anon Analyst"` renders avatar `"AA"`, `<h1>` `"Anon Analyst"`, `Ready` dot pill, `CategoryText` items (`Finance niche`, `English`, `14 outputs per episode`), description, and 3 channel fields (`Target audience`, `Disclaimer tagline`, unset `Sponsor policy` showing `Not set · Add value`).
    - Clicking `Add value` on `Sponsor policy` opens `Edit channel` `Modal` with focus inside `Sponsor policy`'s `Value` textarea.
    - Clicking `(i)` next to `Target audience` opens `TID.infoTipPopover` showing `"Who every episode is written for. Agents pick vocabulary and examples from it."` (or `"No description yet."` when `instruction` is blank).
    - Header shows `Edit channel` + `⋯` (`More channel actions`) menu containing `Delete channel…`; activating `Delete channel…` swaps the header actions in place to `Confirm delete` + `Cancel`.
  - **Questions**: None (coordinator approved 2026-12-02).

**MUST**

- M1. The profile header on `/channels/$channelId` renders the avatar tile (up to 2 uppercase initials), `<h1>` channel name, one dot-form `EntityStatusBadge`, meta line of `CategoryText` items (`Finance niche` / `Custom niche`, language, `N outputs per episode` / `1 output per episode`), read-only description, and a read-only definition list (`TID.profileFieldItem`) of **every** active channel-level custom field with its value.
- M2. Every channel-level field whose value is empty displays `Not set · Add value` (`UI.addFieldValueButton(fieldLabel)`), and clicking it opens `UI.editChannelModal` focused on that row's `Value` input (`UI.attributeValueInput(fieldLabel)`).
- M3. Every channel-level field label in the profile header carries an `(i)` `InfoTip` (`UI.profileFieldInfoButton(fieldLabel)`) exposing its `instruction` (or `"No description yet."` when blank) via hover/focus `Tooltip` and tap `Popover` (`TID.infoTipPopover`).
- M4. `Edit channel` (`UI.editChannelButton`) is the one visible action button in the profile header; `Delete channel…` (`UI.deleteChannelMenuItem`) lives inside the header `⋯` `Menu` (`UI.moreChannelActionsButton`) and activates the in-place `Confirm delete` + `Cancel` swap in the header (never a confirmation `Modal`).
- M5. At `768px` and `800px` (desktop navbar beside the page) the profile header's identity column (`<h1>`, meta line, description, channel fields) takes at least 50% of the header's width, and a two-word channel name (`"Anon Analyst"`) renders its `<h1>` on one line.

**MUST NOT**

- N1. `/channels/$channelId` MUST NOT render separate `"Description & channel values"` or `"Custom fields"` cards, and MUST NOT collapse channel-level fields out of the profile header behind `"Show N more"`.
- N2. The profile header MUST NOT display a visible `Delete channel` button at rest alongside `Edit channel` (delete stays inside the `⋯` `Menu` until confirming in place).
- N3. The profile header MUST NOT render the channel niche as a `Badge`/pill.
- N4. At `768px`–`900px` the header actions (`Edit channel`, `⋯`) MUST NOT squeeze the identity column into a narrow strip that breaks the name or the description one word per line.

#### Scenario REQ-channel-033.S1: Profile header displays identity, description, and all channel fields without legacy cards

- **Proves**: M1, N1, N3
- **Layers**: ut, ui, web-e2e, visual
- **Given** a finance channel `"Anon Analyst"` with description `"Plain-English breakdowns."` and 4 active channel-level fields (3 filled, 1 empty)
- **When** the owner opens `/channels/<id>`
- **Then** the profile header renders avatar `"AA"`, `<h1>` `"Anon Analyst"`, dot-form `Ready` `EntityStatusBadge`, `CategoryText` items (`Finance niche`, `English`, `14 outputs per episode`), the description, and all 4 `TID.profileFieldItem` rows directly in the header
- **And** no `"Description & channel values"` or `"Custom fields"` heading exists on the page, and `"Finance niche"` is not a `Badge`
- **And** the rendered page passes `docs/ui-checklist.md` on `/channels/$channelId`

#### Scenario REQ-channel-033.S2: Unset channel field Add value focuses that row in Edit channel and InfoTip shows description

- **Proves**: M2, M3
- **Layers**: ut, ui, web-e2e
- **Given** a finance channel with active channel field `"Sponsor policy"` (`instruction: "Which sponsors the channel accepts."`, value empty)
- **When** the owner clicks `UI.profileFieldInfoButton("Sponsor policy")`
- **Then** `TID.infoTipPopover` opens displaying `"Which sponsors the channel accepts."` and closes on `Escape`
- **When** the owner clicks `UI.addFieldValueButton("Sponsor policy")` (`Not set · Add value`)
- **Then** `UI.editChannelModal` opens with keyboard focus on `UI.attributeValueInput("Sponsor policy")`

#### Scenario REQ-channel-033.S3: Header exposes Edit channel and moves Delete channel into overflow menu with in-place confirm

- **Proves**: M4, N2
- **Layers**: ut, ui, web-e2e, visual
- **Given** the owner is on `/channels/<id>`
- **When** viewing the profile header at rest
- **Then** `UI.editChannelButton` and `UI.moreChannelActionsButton` are visible, and no `"Delete channel"` button is visible at rest
- **When** the owner opens `UI.moreChannelActionsButton` and clicks `UI.deleteChannelMenuItem` (`"Delete channel…"`)
- **Then** the menu closes and the header swaps in place to `UI.confirmDeleteButton` (`"Confirm delete"`) and `UI.cancelDeleteButton` (`"Cancel"`) with no confirmation `Modal`

#### Scenario REQ-channel-033.S4: The profile header keeps a wide identity column at 768 and 800

- **Proves**: M5, N4
- **Layers**: web-e2e
- **Given** a finance channel `"Anon Analyst"` with a description and 4 channel fields
- **When** the owner opens `/channels/<id>` at `768×1024` and `800×1024` in light and dark
- **Then** the identity column (the box holding the `<h1>` and `TID.channelHeaderMeta`) is at least 50% as wide as the header (the box that also holds `Edit channel`), and the `<h1>` `"Anon Analyst"` renders on one line

---

### REQ-channel-034: Attribute-table editor for channel and series/episode fields

- **v3 sources**: `[RULE-attribute-table]`, `[RULE-type-presets]`, `[RULE-edit-in-modal]`, `[REQ-channel-009]`, `[REQ-channel-010]`, `[REQ-channel-023]`, `[REQ-channel-031]`
- **Checklist**: `A6`, `B4`, `B6`, `B7`, `C4`, `G4`, `G5`, `H6` — passes `docs/ui-checklist.md` on `/channels/$channelId`
- **Example map**:
  - **Rules**: M1–M7, N1–N3 below.
  - **Examples**:
    - `Edit channel` `Modal` (`Channel fields` table): columns `# · Name · Description (i) · Value (i) · ☰`; 0 rows shows only `+ Add field` and preset chips; 1 row and 5+ rows render inline; pressing `Enter` in the last `text` row's `Value` cell appends a row and focuses `Name`; pressing `Enter` in a `lines` row inserts a newline instead of adding a row.
    - Row `☰` menu: `Expand` shows `Kind` (`Short text` / `List, one item per line`), read-only mono `Code` key slug (e.g. `target-audience`), and multi-line `Value`; `Collapse` hides it; `Move up`/`Move down` swaps adjacent rows; `Duplicate` clones below with `"<label> copy"`; `Remove` collapses an existing row to `"<name> will be removed when you save · Undo"` (`data-state="removed"`) or drops a blank unsaved row immediately.
    - Changed/new rows carry `data-state="changed"` / `"new"` and a leading cobalt accent bar; footer shows `"1 unsaved change"` / `"3 unsaved changes"` / `"No changes"` (save disabled when 0).
    - Preset suggestion chips under the table (`"Suggested for Finance channels: + House tone"`) append/restore missing preset definitions by key.
    - `"Asked for each series and episode"` card's `Edit fields` opens `UI.editSeriesEpisodeFieldsModal` (`Series and episode fields`) with the same attribute-table component in series/episode mode (`# · Name · Description (i) · Asked when · Filled by · ☰`) and series/episode preset chips (`+ Core thesis`, `+ Key tickers`, `+ Episode angle`, `+ Primary sources`, `+ Key numbers`).
    - Below `sm` (`320px`/`375px`), rows stack vertically with `☰` pinned top-right, zero horizontal scroll, and `>= 44px` touch targets; each stacked row shows small visible labels `Description` and `Value` (channel mode) above its inputs, because the table header row is hidden.
  - **Questions**: None (coordinator approved 2026-12-02).

**MUST**

- M1. `Edit channel` `Modal` renders `Basics` (`Channel name`, `Language`, `Description`) above the `Channel fields` attribute table (`# · Name · Description (i) · Value (i) · ☰`, channel fields always `filledBy: "owner"`), and `"Asked for each series and episode"` → `Edit fields` opens `UI.editSeriesEpisodeFieldsModal` using the same attribute-table component in series/episode mode (`# · Name · Description (i) · Asked when · Filled by · ☰`).
- M2. Every attribute table ends with `+ Add field` (`UI.attributeAddRowButton`); in channel mode, pressing `Enter` (without `Shift`) in the last visible non-`lines` row's `Value` cell appends a new blank row and focuses its `Name` input.
- M3. Every row exposes `☰` (`UI.attributeRowMenu(label)`) with `Expand`/`Collapse` (showing `Kind`, read-only mono `Code` key, and expanded `Value` in channel mode), `Move up`, `Move down`, `Duplicate`, and `Remove`.
- M4. `Remove` is soft on any saved or non-empty row: it collapses the row to `"<name> will be removed when you save · Undo"` (`data-state="removed"`, `UI.attributeUndoRemoveButton`) without writing until Save; clicking `Undo` restores the row; removing a brand-new empty row drops it immediately.
- M5. Modified or newly added rows expose `data-state="changed"` / `"new"` with a leading accent edge; the modal footer displays `"N unsaved changes"` (singular `"1 unsaved change"`, or `"No changes"` with the save button disabled); closing with unsaved changes confirms in place (`Discard changes` / `Keep editing`).
- M6. Missing preset definitions for the table's scope appear as one-click suggestion chips (`UI.presetSuggestionChip(label)`) directly under the table; clicking a chip adds or restores that preset definition by `key` without duplicating existing keys, and saving persists definitions via `channels.setFieldDefinitions` with `baseDefinitions` CAS (and values via `channels.setFieldValues` in `Edit channel`).
- M7. Below `sm` (`< 768px`), every attribute row stacks vertically (`Name`, `Description`, `Value` / `Asked when` + `Filled by`) with the `☰` menu top-right, `>= 44px` touch targets, and zero horizontal overflow at `320px`; each stacked row shows the visible labels `Description` and `Value` (channel mode) or `Description` (series/episode mode) next to their inputs, so a filled box still says what it is.

**MUST NOT**

- N1. Technical field keys (slugs) MUST NOT appear in the collapsed table row (they appear only inside `Expand`, in mono `Code`).
- N2. Pressing `Enter` inside a `lines`-kind `Value` cell MUST NOT create a new attribute row (it inserts a newline for multi-line values).
- N3. Channel-level attribute rows MUST NOT offer a `Filled by: AI` option, and the old tabbed `Custom fields` modal or separate `Add preset fields` button MUST NOT exist.

#### Scenario REQ-channel-034.S1: Channel fields attribute table inline editing, Enter-to-add, dirty count, and save

- **Proves**: M1, M2, M5, M6, N2, N3
- **Layers**: ut, ui, web-e2e, visual
- **Given** a finance channel with `"Target audience"` (`kind: "text"`) and `"Key notes"` (`kind: "lines"`), and `"House tone"` soft-removed
- **When** the owner opens `Edit channel`, sees `"No changes"` with `Save changes` disabled, clicks the `"House tone"` preset chip, edits its Value, and presses `Enter` in that last `text` row's `Value` cell
- **Then** `"House tone"` is restored without duplicating keys, pressing `Enter` appends a new blank row and focuses its `Name` input, changed/new rows carry `data-state="changed"`/`"new"`, and the footer shows the unsaved change count
- **And** pressing `Enter` in the `lines` row inserts a newline without adding a row
- **When** the owner fills the new row and clicks `Save changes`
- **Then** `channels.setFieldDefinitions` (with `baseDefinitions` CAS) and `channels.setFieldValues` persist the edits, the Modal stays open showing `"No changes"`, and `"Channel saved"` settles in the dialog toast band

#### Scenario REQ-channel-034.S2: Attribute row menu Expand, Move up/down, Duplicate, and soft Remove with Undo

- **Proves**: M3, M4, N1
- **Layers**: ut, ui, web-e2e
- **Given** the owner opened `Edit channel` on a channel with `"Target audience"` (`key: "target-audience"`) and `"Disclaimer tagline"`
- **When** viewing collapsed rows
- **Then** the raw slug `"target-audience"` is not rendered in the collapsed row
- **When** the owner opens `UI.attributeRowMenu("Target audience")` and clicks `Expand`
- **Then** `Kind`, mono `Code` `"target-audience"`, and expanded `Value` appear, and `Collapse` hides them
- **When** the owner clicks `Move down`, then `Duplicate`, then `Remove` on `"Disclaimer tagline"`
- **Then** row order swaps, duplicate row `"Disclaimer tagline copy"` appears, and `"Disclaimer tagline"` collapses to `"Disclaimer tagline will be removed when you save"` with `Undo` (no API call yet)
- **When** the owner clicks `Undo`
- **Then** `"Disclaimer tagline"` returns to its active state

#### Scenario REQ-channel-034.S3: Series and episode fields card and attribute-table Modal

- **Proves**: M1, M6, N3
- **Layers**: ut, ui, web-e2e, visual
- **Given** a finance channel with series and episode custom fields
- **When** the owner clicks `Edit fields` on the `"Asked for each series and episode"` card
- **Then** `UI.editSeriesEpisodeFieldsModal` opens with columns `Name · Description · Asked when · Filled by · ☰` (offering `Series`/`Episode` and `You`/`Agent`) and preset suggestion chips for any missing series/episode preset fields
- **When** the owner edits a row and clicks `Save fields`
- **Then** `channels.setFieldDefinitions` is called with `baseDefinitions` CAS and the consequence toast `"Series and episode fields saved. New series and episodes ask for them."` settles

#### Scenario REQ-channel-034.S4: Attribute table stacks below sm with zero horizontal overflow

- **Proves**: M7
- **Layers**: web-e2e, visual
- **Given** a finance channel open at `320×640` and `375×667` in light and dark schemes
- **When** the owner opens `Edit channel` and `Edit fields`
- **Then** each attribute row stacks vertically with `☰` pinned top-right, zero horizontal scroll (`expectReflow`), no clipped text (`expectNoClippedText`), and `>= 44×44px` touch targets (`expectTouchTargets44`)
- **And** every stacked `Edit channel` row shows the visible labels `Description` and `Value`, and every stacked `Series and episode fields` row shows `Description`

---

### REQ-channel-035: Consequence copy, tooltips, info triggers, and domain toasts

- **v3 sources**: `[RULE-explain]`, `[RULE-no-explainer]`, `[REQ-action-feedback]`
- **Checklist**: `C4`, `D4`, `D5`, `E3`, `E6`, `H4` — passes `docs/ui-checklist.md` on `/channels` and `/channels/$channelId`
- **Example map**:
  - **Rules**: M1–M5, N1–N3 below.
  - **Examples** (exact target copy from `docs/ui-proposals/studio-desk.html` + coordinator decisions):
    - **Consequence tooltips (`Tooltip openDelay={350}`, `events={{ hover: true, focus: true, touch: true }}`, `multiline`, `maw={280}`):**
      - `Toggle colour scheme`: `"Switch light / dark"`
      - `More channel actions`: `"More actions"`
      - Status pill (`Ready` / `Producing` / `Needs you`): `"Plan is valid and nothing is running."` / `"Production is running on this channel."` / `"Work is waiting for your review."` (`Setup` uses refusal `Popover`)
      - Salvage `AI repairs it`: `"An agent rewrites the failing part and re-runs the checks. You only hear about it if it still fails."`
      - Salvage `I fix it`: `"The episode stops and waits for you to fix the output by hand."`
      - Step gate `Pause for me`: `"When <Step> is done, the episode waits until you approve its outputs."`
      - Step gate `Keep going` (non-final): `"<Next> starts as soon as <Step> passes its checks."`
      - Step gate `Keep going` (final step `Assembly`): `"The episode finishes without your final review."`
      - Output drag handle (`Reorder <name>`): `"Drag to change when it is produced. Outputs in a step are made top to bottom. Arrow keys also work."`
      - Output actor chip (`You`): `"You sign off on this output. Click to let an agent sign off instead."`
      - Output actor chip (`Agent`): `"An agent signs off on this output. Click to sign off yourself."`
    - **`InfoTip` `(i)` triggers (`Popover` on tap + `Tooltip` on hover/focus):**
      - `Production plan` `(i)`: `"What gets made for every episode, step by step. Each step's outputs are produced top to bottom, so order here is production order."`
      - `Asked for each series and episode` `(i)`: `"Fields filled when a series or an episode is created. Channel fields live at the top of this page."`
      - Attribute table `Description` column `(i)`: `"What this field means. Agents read it, so write it for them."`
      - Attribute table `Value` column `(i)`: `"This channel's answer. Used in every episode."`
      - Profile header channel field `(i)`: field `instruction` (or `"No description yet."`).
    - **Domain consequence toasts (`useActionToast`):**
      - Create channel (coordinator decision, round 3 review): Finance `"<name> created."` / Custom `"<name> created. Add outputs to finish setup."`
      - Save channel: `"Channel saved"` (`"<N> change(s). Episodes that start from now on use the new values."`)
      - Save series/episode fields (coordinator decision, round 3 review): `"Series and episode fields saved. New series and episodes ask for them."`
      - Delete channel: `"Channel deleted"` (`"<name> and its plan were removed."`)
      - Salvage → `ai`: `"Failed outputs are repaired by an agent"` (`"You only hear about one if the repair fails too."`)
      - Salvage → `manual`: `"Failed outputs now wait for you"` (`"An episode stops at the failing output until you fix it."`)
      - Step gate → `Pause for me`: `"Episodes now wait for you after <Step>"` (`"<N> review pause(s) per episode."`)
      - Step gate → `Keep going`: `"Episodes no longer wait after <Step>"` (`"<N> review pause(s) per episode."` / `"No review pauses per episode."`)
      - Actor → `You`: `"You now sign off on <name>"` (`"It joins your review when its step pauses."`)
      - Actor → `Agent`: `"An agent now signs off on <name>"` (`"It no longer appears in your reviews."`)
      - Reorder output: `"<name> is now made <ordinal> in <Step>"` (`"Before <next>. Applies to episodes that have not reached <Step> yet."` / `"After <prev>[, before <next>]. Applies to episodes that have not reached <Step> yet."`)
      - Add output: `"Added <name> to <Step>"` (`"Applies to episodes that have not reached <Step> yet."`)
      - Remove output: `"Removed <name>"` (`"Episodes stop producing it from the next run."`) + `Undo` (`UI.toastUndoButton`) restoring the output via CAS.
      - Undo a removed output (coordinator decision, round 3 review): `"<name> is back in <Step>."` (never `"Added <name> to <Step>"`).
      - Refresh failure after confirmed values save: `"Saved, but refresh failed: <reason>"`.
  - **Questions**: None (coordinator approved 2026-12-02).

**MUST**

- M1. Every drag handle, output actor toggle, step gate option (`Pause for me` / `Keep going`), salvage option (`AI repairs it` / `I fix it`), and icon-only button carries a Mantine `Tooltip` (`openDelay={350}`, `events={{ hover: true, focus: true, touch: true }}`, `multiline`, `maw={280}`) stating its one-sentence consequence from the Example map above.
- M2. `Production plan`, `Asked for each series and episode`, attribute-table `Description` and `Value` column headers, and every profile-header channel field label carry an `(i)` `InfoTip` opening on hover, focus, and tap (`TID.infoTipPopover`), dismissible via `Escape`.
- M3. Every async mutation settles its toast to its exact domain consequence string from the Example map above; removing an output via the row `⋯` `Menu` shows `"Removed <name>"` with an `Undo` button (`UI.toastUndoButton`) that restores the removed output via CAS and settles to `"<name> is back in <Step>."`.
- M5. On touch, a control whose tap commits a change (step gate option, salvage option, actor chip) explains itself through its consequence toast (rung 5); a non-committing icon control (drag handle) shows its consequence tooltip on long-press (`docs/ui-guide.md` §12.5).
- M4. Salvage renders as the sentence control `"If an output fails its checks"` with `SegmentedControl` `[AI repairs it | I fix it]`.

**MUST NOT**

- N1. No tooltip MUST repeat its control's visible label verbatim as its entire text.
- N2. No settled channel mutation toast MUST display bare `"Saved"` without its domain consequence copy.
- N3. Neither `/channels` nor `/channels/$channelId` MUST render helper/explainer paragraphs in the page flow.

#### Scenario REQ-channel-035.S1: Consequence tooltips and InfoTip triggers open on hover, focus, and touch

- **Proves**: M1, M2, M4, N1
- **Layers**: ut, ui, web-e2e
- **Given** a finance channel open on `/channels/<id>`
- **When** the owner hovers or focuses each of: a drag handle, an output `ActorChip`, `Pause for me` / `Keep going`, `AI repairs it` / `I fix it`, `More channel actions`, and `Toggle colour scheme`
- **Then** each renders a `role="tooltip"` with its exact consequence copy (distinct from its label) inside the viewport and closes on `Escape`
- **When** the owner activates `UI.productionPlanInfoButton`, `UI.seriesEpisodeFieldsInfoButton`, a profile field `(i)`, and attribute column `(i)` triggers
- **Then** each reveals its exact explanation in `TID.infoTipPopover` and closes on `Escape`

#### Scenario REQ-channel-035.S2: Every channel mutation settles to domain consequence toast copy including output Undo

- **Proves**: M3, N2
- **Layers**: ut, ui, web-e2e
- **Given** a finance channel open on `/channels/<id>`
- **When** the owner changes salvage (`I fix it` → `AI repairs it`), switches `Script` gate (`Keep going` → `Pause for me`), toggles `Script` actor (`Agent` → `You`), reorders `Thumbnail B` before `Thumbnail A`, removes `Shorts` via row `⋯` `Menu` and clicks `Undo`, and saves an edit in `Edit channel`
- **Then** each mutation settles to its exact domain consequence toast (never bare `"Saved"`), and clicking `Undo` on `"Removed Shorts"` restores `Shorts` via `channels.updateOutputPlan` and settles to `"Shorts is back in Assembly."`

#### Scenario REQ-channel-035.S3: Zero explainer paragraphs in the page flow

- **Proves**: N3
- **Layers**: web-e2e
- **Given** `/channels` and `/channels/<id>` rendered in empty, nominal, and stress profiles
- **When** audited against `docs/ui-checklist.md` `D4` and `H4`
- **Then** no helper or explainer paragraphs sit in the page flow; every consequence lives in a label, sentence control, `Tooltip`, `InfoTip`, or toast

#### Scenario REQ-channel-035.S4: On touch, commit controls explain through their toast and the drag handle through long-press

- **Proves**: M5
- **Layers**: web-e2e
- **Given** a finance channel open on `/channels/<id>` at `375×667` with touch (`hasTouch: true`)
- **When** the owner taps `Keep going` on `script`, taps `I fix it`, and taps the `Script` actor chip
- **Then** each tap commits and settles its exact consequence toast (`"Episodes no longer wait after Script"`, `"Failed outputs now wait for you"`, `"You now sign off on Script"` / `"An agent now signs off on Script"`)
- **When** the owner long-presses `UI.dragOutputHandle("Series plan")` without moving
- **Then** a `role="tooltip"` opens with `"Drag to change when it is produced. Outputs in a step are made top to bottom. Arrow keys also work."` and the plan order is unchanged

---

### REQ-channel-036: Distinct token forms, bounding-box alignment, and Studio desk theme

- **v3 sources**: `[RULE-token-forms]`, `[RULE-align]`, `[RULE-taste]`, `[RULE-theme-tokens]`
- **Checklist**: `F1`, `F3`, `H1`, `H2`, `H3` — passes `docs/ui-checklist.md` on `/channels` and `/channels/$channelId`
- **Example map**:
  - **Rules**: M1–M6, N1–N4 below.
  - **Examples**:
    - On `/channels/$channelId`: status = dot pill (`Ready` with teal dot), niche = `CategoryText` (`Finance niche` icon + dimmed text, no background/border), actor = round `Avatar` chip (`You` filled ink, `Agent` outlined), gate = `SegmentedControl` + `TID.gateBand`, key = mono `Code` inside expanded attribute row only, count = tabular plain text (`14 outputs · 3 review pauses`).
    - `Production plan` renders a one-line legend under its header explaining `You` / `Agent` actor chips and the pause gate band.
    - Bounding-box oracle (`expectAlignment`) at `1440×900` and `768×1024`: for every step in `Production plan`, `|bulletCenterY - titleCenterY| <= 1px`; for every output row, column left-edges (`grip`, `kindIcon`, `name`, `actorChip`, `menu`) align within `±1px` down the whole card, even when kind text is hidden because `kindLabel === name` (e.g. `Script`, `Video`, `Shorts`).
    - Theme (`theme.ts`): `primaryColor: 'cobalt'` (custom contrast-derived cobalt tuple, hue ≈ 232°, AA `>= 4.5:1` with white in light and dark, hover `shade + 1`), self-hosted `@fontsource-variable/bricolage-grotesque@5.3.0`, `@fontsource/instrument-sans@5.3.0`, `@fontsource/jetbrains-mono@5.3.0`, distinct page ground vs card surface, soft radius family (`6`/`10`/`14`/`18`), zero resting card shadows.
  - **Questions**: None (coordinator approved 2026-12-02).

**MUST**

- M1. The six semantic dimensions render with their one assigned form: status (`EntityStatusBadge` dot pill; `Producing` pulses except under `prefers-reduced-motion: reduce`), category (`CategoryText` icon + dimmed text, no fill/border), actor (`ActorChip` round `Avatar` chip: `You` filled ink, `Agent` outlined — in **both** schemes the `You` avatar has a non-transparent fill that differs from the `Agent` avatar's fill; in dark the `You` fill is inverted ink), gate (`SegmentedControl` + `TID.gateBand`), key (mono `Code` in expanded editor only), count (`tabular-nums` plain text).
- M2. `Production plan` renders a one-line legend below its header naming the `You`/`Agent` actor chips and the pause gate band.
- M3. Every Timeline step bullet centres vertically on its step title's 32px line box (`±1px`), every icon + label pair centres vertically (`±1px`), and repeated output rows share one CSS grid column template so column `x` edges match across rows (`±1px`) at `1440×900` and `768×1024`.
- M4. `apps/web/src/shared/ui/theme.ts` defines `primaryColor: 'cobalt'` (contrast-derived AA in light and dark, darker hover `shade + 1`), self-hosted display/UI/mono font families (`Bricolage Grotesque`, `Instrument Sans`, `JetBrains Mono`), distinct page ground vs card surface tokens, and the soft radius family (`6`/`10`/`14`/`18`).
- M5. Both light and dark schemes maintain WCAG 2.2 AA contrast (`expectAxeClean`) with zero hard-coded hex/rgb literals in components or CSS modules (`pnpm css:colors`).
- M6. Type floor (`docs/ui-guide.md` §12.1): every visible text on `/channels`, `/channels/$channelId` and their open modals renders at a computed `font-size >= 12.5px` (meta, legend, step counts, gate bands, `SegmentedControl` labels, table headers, footer counts and plan-problem badges included), checked by `expectMinFontSize`.

**MUST NOT**

- N1. Two different semantic dimensions MUST NOT share one visual token form on the same screen (for example, niche/kind MUST NOT render as a `Badge`/pill).
- N2. Repeated output rows MUST NOT drift horizontally when an output name varies in length or when kind text is omitted (`kindLabel === name`).
- N3. Cards at rest MUST NOT carry decorative drop shadows, all-caps micro-badges, or ≥ 3 inline icon buttons in a single row.
- N4. No visible text MUST render below `12.5px`, and the `You` and `Agent` actor avatars MUST NOT share one fill (or both be hollow) in either scheme.

#### Scenario REQ-channel-036.S1: Distinct token forms and Production plan legend

- **Proves**: M1, M2, N1, N3
- **Layers**: ut, ui, web-e2e, visual
- **Given** a finance channel rendered on `/channels` and `/channels/<id>` (in `Ready`, `Producing`, `Needs you`, and `Setup` states)
- **When** inspected by `expectTokenForms`
- **Then** every status pill renders a coloured dot + word (`Producing` pulsing unless reduced motion), every category (`CategoryText`) has transparent background and no border, every `ActorChip` shows a round avatar with distinct `You`/`Agent` styling, every step shows `SegmentedControl` + `TID.gateBand`, `Production plan` displays its legend, and no card at rest has a drop shadow or ≥ 3 inline icon buttons in a row
- **And** in light **and dark** the `You` avatar's fill is non-transparent and differs from the `Agent` avatar's fill

#### Scenario REQ-channel-036.S2: Bounding-box alignment of Timeline bullets, icon-label pairs, and output row columns

- **Proves**: M3, N2
- **Layers**: web-e2e, visual
- **Given** a finance channel with mixed output name lengths (including rows where kind text equals name, such as `Script` and `Video`, and rows where it differs, such as `Research` / `Fact sheet`)
- **When** inspected by `expectAlignment` at `1440×900`, `800×1024` and `768×1024` in light and dark schemes
- **Then** every Timeline bullet centre-y equals its step title centre-y (`±1px`), every icon-label pair centres vertically (`±1px`), and every output row column (`grip`, `kindIcon`, `name`, `actorChip`, `menu`) aligns to the same `x` coordinate (`±1px`) down the card

#### Scenario REQ-channel-036.S3: Studio desk theme tokens, fonts, and AA contrast in light and dark

- **Proves**: M4, M5
- **Layers**: ut, web-e2e, visual
- **Given** `theme` from `apps/web/src/shared/ui/theme.ts` and rendered `/channels` and `/channels/<id>` pages
- **When** verified by `theme.test.ts` and `expectAxeClean` across light and dark schemes
- **Then** `theme.primaryColor` is `'cobalt'`, filled `cobalt` and `red` controls hold `>= 4.5:1` contrast with white foreground and step darker (`shade + 1`) on hover, `headings.fontFamily` / `fontFamily` / `fontFamilyMonospace` use `Bricolage Grotesque` / `Instrument Sans` / `JetBrains Mono`, page ground differs from card surface, and axe reports zero violations

#### Scenario REQ-channel-036.S4: Nothing renders under the 12.5px type floor

- **Proves**: M6, N4
- **Layers**: web-e2e
- **Given** the nominal and stress channels (stress shows plan-problem badges)
- **When** `/channels`, `/channels/<id>`, `Edit channel` and `Series and episode fields` are inspected by `expectMinFontSize` at `375×667` and `1440×900` in light and dark
- **Then** no visible text has a computed `font-size` below `12.5px`

---

### REQ-channel-037: Channels overview New channel Modal and Studio desk list cards

- **v3 sources**: `[RULE-taste]`, `[RULE-one-view]`, `[RULE-token-forms]`, `[REQ-channel-013]`, `[REQ-channel-021]`
- **Checklist**: `A1`, `A2`, `A6`, `B4`, `B6`, `B7`, `C1`, `D1`, `F3`, `H1`, `H3` — passes `docs/ui-checklist.md` on `/channels`
- **Example map**:
  - **Rules**: M1–M4, N1–N2 below.
  - **Examples**:
    - `/channels` header shows `<h1>` `"Channels"` and one primary `variant="filled"` `"New channel"` button; no inline create form sits on the page.
    - Grid renders each channel card (48px avatar tile, name, dot-form `EntityStatusBadge`, 2-line description with `HoverCard`, footer facts: niche `CategoryText`, `14 outputs`, `5 review pauses` or `No review pauses`, `8 fields`) followed by a dashed `"New channel"` card at the end of the grid.
    - Empty state shows `"No channels yet"` and a single `"New channel"` primary button opening `New channel` `Modal`.
    - `New channel` `Modal` (`fullScreen` below `sm`) shows `Channel name` (required), `Language` (default `"English"`), optional 2-row `Description`, `"Start from"` niche picker cards (`Finance`: `"14 outputs across all five steps and 8 suggested fields. Edit anything later."`; `Custom`: `"An empty plan and 4 starter fields. You add every output yourself."`), `Cancel`, and `Create channel`.
  - **Questions**: None (coordinator confirmed 2026-12-02: keep optional 2-row `Description` textarea in `New channel` `Modal`).

**MUST**

- M1. `/channels` renders page header `<h1>` `"Channels"` + one primary `variant="filled"` `"New channel"` button (`UI.newChannelButton`), a responsive grid of Studio desk channel cards, and a dashed `"New channel"` card ending the grid (or, when 0 channels exist, empty state `"No channels yet"` + single `"New channel"` button).
- M2. Each channel card (`TID.channelCard`) renders a 48px avatar tile (initials), channel name trigger, one dot-form `EntityStatusBadge`, optional 2-line clamped description (`HoverCard` preview), and footer facts (`TID.channelCardMeta`: niche `CategoryText`, tabular output count, `N review pauses` / `1 review pause` / `No review pauses`, and `N fields` / `1 field`).
- M3. Clicking any `"New channel"` trigger opens `UI.newChannelModal` (`fullScreen` below `sm`) containing `Channel name` (required), `Language`, optional 2-row `Description`, `"Start from"` niche picker cards (`Finance` / `Custom`, `UI.nicheOptionButton` with `aria-pressed`), `Cancel`, and `Create channel` (`Creating…` while pending).
- M4. Submitting `UI.newChannelModal` enforces `REQ-channel-021` idempotency (`requestId` reused on unchanged retry, rotated on edit or success), settles to the consequence toast `"<name> created."` when started from `Finance` or `"<name> created. Add outputs to finish setup."` when started from `Custom`, and closes the modal.

**MUST NOT**

- N1. `/channels` MUST NOT render an always-open inline New channel creation card on the page or a second `"Channels"` `<h2>` heading.
- N2. Channel list cards MUST NOT display `"owner gates"`, `"Full vibe"`, or a pill/badge for the channel niche.

#### Scenario REQ-channel-037.S1: Channels overview shows header CTA, Studio desk cards, and dashed New channel card

- **Proves**: M1, M2, N1, N2
- **Layers**: ut, ui, web-e2e, visual
- **Given** channels `"Anon Analyst"` (finance, 14 outputs, 5 pauses, 8 fields) and `"Lab"` (custom, 0 outputs, 0 pauses, 4 fields)
- **When** the owner navigates to `/channels`
- **Then** the page renders one `<h1>` `"Channels"` with primary `"New channel"` button, both cards with avatar tiles, dot-form `EntityStatusBadge`, niche `CategoryText` (`Finance` / `Custom`), `"5 review pauses"` / `"No review pauses"`, `"8 fields"` / `"4 fields"`, and a dashed `"New channel"` card at the end of the grid
- **And** no always-open inline create form, no `"owner gates"`, and no `"Full vibe"` text exist on the page
- **And** when 0 channels exist, `TID.channelsEmptyState` displays `"No channels yet"` with a single `"New channel"` button

#### Scenario REQ-channel-037.S2: New channel Modal with niche picker cards creates a channel with consequence toast

- **Proves**: M3, M4
- **Layers**: ut, ui, web-e2e, visual
- **Given** the owner is on `/channels`
- **When** the owner clicks `UI.newChannelButton`
- **Then** `UI.newChannelModal` opens (`fullScreen` below `sm`) showing `Channel name`, `Language`, `Description`, and `"Start from"` cards (`Finance` pressed by default, `Custom` unpressed)
- **When** the owner enters `"Macro Watch"`, optionally enters `"Macro explainers."`, selects `Custom` (or keeps `Finance`), and clicks `Create channel`
- **Then** `channels.create` is called once with a `requestId` (`REQ-channel-021`), the modal closes on success, the new channel appears in the grid, and the toast settles to `"Macro Watch created."` (`Finance`) or `"Macro Watch created. Add outputs to finish setup."` (`Custom`)
