# Capability: Channel UI & Action Feedback

Terms in _italics_ are defined in `design.md` → Definitions. Web tests for these scenarios run the page against the stateful fake server in `apps/web/src/test/fake-channel-server.ts`, which applies the same state transitions as the API (partial updates, merges, `NOT_FOUND` after delete); they do not stub the transition a scenario is about.

## Requirements

### REQ-channel-013: Channels overview page with list and per-channel activity summary

- **v3 sources**: `[REQ-channel-activity]`, `[DES-activity-shown]`, `[REQ-easy-ui]`, `[REQ-action-feedback]`, `[RULE-entity-header]`, `[RULE-taste]`, `[RULE-token-forms]`
- **Checklist**: `A1`, `A2`, `A4`, `C1`, `C4`, `D1`, `D2`, `D3`, `F7`, `H1`, `H3` — passes `docs/ui-checklist.md` on `/channels`
- **Description**: The Channels overview shows one `h1`, a New channel action, channel cards with avatar, name, status, niche and faded expandable description, and a short empty state. Omit unrequested counts.

**MUST**

- M1. Every card shows avatar, name, niche and one derived dot-form status; its refusal is reachable through deliberate `(i)` activation without counts.
- M2. Submitting the `New channel` `Modal` form calls `channels.create` once with the trimmed inputs, shows the result in the list, and a domain consequence toast confirms it (`"<name> created"`).

**MUST NOT**

- N1. A channel whose `planValid` is `false` MUST NOT be shown as `Ready`.
- N2. Submitting the `New channel` `Modal` form again while its create is _pending_ MUST NOT send a second `channels.create` (no duplicate channel).

#### Scenario REQ-channel-013.S1: Render channels overview with per-channel summary

- **Proves**: M1, N1
- **Layers**: ut, web-e2e, ui, visual
- **Given** two channels exist: `"Anon Analyst"` (finance, valid plan, 5 review pauses, idle) and `"Lab"` (custom, empty plan, `"No outputs"`, idle)
- **When** the owner navigates to `/channels`
- **Then** both cards show avatar, niche and their respective Ready or Setup status, and Setup refusal is available through an activated info trigger without output or review counts.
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
  1. **Profile header**: avatar, status, niche and language, description, all channel fields, Edit channel and delete menu. The detail page owns a visually hidden channel-name `h1`; the header contains the channel switcher.
  2. **Activity zone (`REQ-channel-029`)**: rendered directly under the profile header only when production work is running, queued, waiting for owner, or failed (linking `#production-plan`); omitted completely when idle (no `"Nothing in production"` placeholder).
  3. **Production plan**: info Drawer, Add output, five-step Timeline with icon-only actor markers, review switches and CAS reordering; no inline legend or counts.
  4. **Asked for each series and episode**: read-only fields with `Show more` / `Show less` and an Edit fields modal.

**MUST**

- M1. The page renders the profile `EntityHeader` (with channel description and channel fields), the conditional Activity zone (absent when idle), `Production plan` (`Timeline`), and `Asked for each series and episode` (read-only table) — with no separate `"Custom fields"` or `"Description & channel values"` cards.
- M2. Changing `UI.stepPauseToggle(<Step>)` (role `switch`, name `Pause after <Step> for review`) optimistically updates the switch and actor chips and batches the plan through `channels.updateOutputPlan` with its CAS base (`REQ-channel-038`).
- M3. Adding a channel-level field and filling its value in `Edit channel` `Modal`'s Channel fields attribute table calls `channels.setFieldDefinitions` and `channels.setFieldValues` (`filledBy: "owner"` always; no `AI` option on channel fields), and the profile header displays the field label and value.

**MUST NOT**

- N1. Channel-level custom fields in `Edit channel` MUST NOT offer `AI` as filled-by (they stay `filledBy: "owner"`).
- N2. When a write fails, the page MUST NOT show the attempted change as if it had happened (the step keeps its server-confirmed switch state).

#### Scenario REQ-channel-014.S1: Render the layered detail cards

- **Proves**: M1
- **Layers**: ut, web-e2e, ui, visual
- **Given** a finance channel with idle activity
- **When** the owner opens `/channels/<id>`
- **Then** the profile `EntityHeader` (with `Ready` `EntityStatusBadge`, description, channel fields, `Edit channel` button, and the inline trash `Delete channel…` icon), `Production plan` (`Timeline`), and `Asked for each series and episode` cards are shown, and the Activity zone is absent

#### Scenario REQ-channel-014.S2: Toggle a step review mode on the channel detail page

- **Proves**: M2
- **Layers**: ut, web-e2e, ui, visual
- **Given** the owner is viewing `/channels/<id>` for a finance channel
- **When** the owner unchecks `UI.stepPauseToggle('Script')`
- **Then** the UI immediately shows the `script` switch unchecked and its outputs as `Agent`; after the quiet window `channels.updateOutputPlan` saves that plan with its base and no pending or success toast

#### Scenario REQ-channel-014.S3: Define a channel custom field and fill its value via Edit channel Modal

- **Proves**: M3, N1
- **Layers**: ut, web-e2e, ui, visual
- **Given** the owner is viewing `/channels/<id>`
- **When** the owner opens `Edit channel`, adds a `"Disclaimer"` row in the Channel fields attribute table, fills its value `"Not financial advice."`, and clicks `Save changes`
- **Then** `channels.setFieldDefinitions` (with `filledBy: "owner"`) and `channels.setFieldValues` are called, `"Disclaimer"` with `"Not financial advice."` is displayed in the profile header definition list, and the Channel fields table offers no `Filled by: AI` option

#### Scenario REQ-channel-014.S4: A failed step toggle keeps showing the old mode

- **Proves**: N2
- **Layers**: ut, ui
- **Given** a finance channel whose `script` review switch is checked, and the server rejects the next `updateOutputPlan`
- **When** the owner unchecks `UI.stepPauseToggle('Script')`
- **Then** an error toast is shown and `UI.stepPauseToggle('Script')` remains checked

---

### REQ-channel-015: Immediate asynchronous action feedback toasts

- **v3 sources**: `[REQ-action-feedback]`, `[RULE-explain]`
- **Checklist**: `C3`, `C4`, `D3`, `H4` — passes `docs/ui-checklist.md` on `/channels` and `/channels/$channelId`
- **Description**: Every explicit asynchronous write in the Channels UI immediately displays a pending toast (e.g., `"Saving…"`) and then updates that toast to its domain consequence success message (`REQ-channel-035`) when it succeeds or an error message (`"<prefix>: <server reason>"`) when it fails.

**MUST**

- M1. Starting an action shows a _pending_ toast in the `role="status"` region before the request settles.
- M2. On success the same toast turns into the action's domain consequence success message (`REQ-channel-035`).
- M3. On failure the same toast turns into `"<prefix>: <server reason>"`.
- M4. Every explicit channel write on the detail page goes through this toast; passive submits follow `REQ-channel-038`.
- M5. A toast that closes itself (every success toast) shows the auto-close progress line (`TID.toastAutoCloseProgress`): its `data-testid` line drains over exactly that toast's auto-close window (its `autoClose` time — 5000 ms without an action, the action's longer window with one, e.g. `Undo`), pauses while the toast is hovered or holds focus, and restarts from full width when the pointer or focus leaves.

**MUST NOT**

- N1. An error toast MUST NOT disappear on its own; it stays until the owner dismisses it.
- N2. A settled action MUST NOT leave its pending toast behind.
- N3. A pending or error toast MUST NOT show the auto-close progress line, because neither closes itself.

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
- **Then** the toast transitions from `"Saving…"` to an error message containing `"Could not save channel"` and the server's reason

#### Scenario REQ-channel-015.S5: The auto-close progress line tracks a self-closing success toast

- **Proves**: M5, N3
- **Layers**: ut, ui, visual
- **Given** an action wrapped in `runWithToast` whose pending toast is in flight
- **When** the action is still _pending_
- **Then** the toast draws no `TID.toastAutoCloseProgress` line
- **When** the action resolves to success
- **Then** the toast draws the progress line with a drain duration equal to its own `autoClose`, the line pauses while the toast is hovered or focused, and it restarts from full width once the pointer or focus leaves
- **When** an action rejects instead
- **Then** the error toast draws no progress line

#### Scenario REQ-channel-015.S3: An error toast stays until dismissed

- **Proves**: N1
- **Layers**: ut, ui
- **Given** an action that rejects with `"boom"`
- **When** its toast turns into the error and 60 seconds pass
- **Then** the error toast is still shown
- **When** the owner clicks `Dismiss notification`
- **Then** it is gone

#### Scenario REQ-channel-015.S4: Every explicit detail-page write answers with a toast

- **Proves**: M1, M4
- **Layers**: ut, web-e2e
- **Given** the owner is on `/channels/<id>` of a finance channel with one channel-level field
- **When** the owner adds a field and saves the description and field value in `Edit channel`, saves series/episode fields in `Edit fields`, and deletes the channel via the inline `Delete channel…` trash icon → `Confirm delete`, one after another
- **Then** each action showed its pending toast while _pending_ and then its domain consequence success toast (`REQ-channel-035`)

---

### REQ-channel-018: Pending owner actions on the detail page

- **v3 sources**: `[REQ-action-feedback]`, `[REQ-no-lost-work]`, `[REQ-easy-ui]`, `[RULE-activity-zone]`
- **Checklist**: `C5` — passes `docs/ui-checklist.md` on `/channels/$channelId`
- **Description**: Explicit writes are pending until the server answers. Passive plan controls remain responsive and batch changes as specified in `REQ-channel-038`.

**MUST**

- M1. While an explicit write started from the detail page is _pending_, every control on that page that starts a write is disabled (step review switches, output `ActorChip` toggles, drag handles and row `⋯` menu reorder/remove actions, salvage `AI repairs it`/`I fix it` control, `Add output` and `Save fields` submits, `Edit channel` / `Edit fields` / `Save changes` inside `Edit channel` `Modal`, and the header's `Delete channel…` icon), and the inputs of open editor `Modal` forms are read-only.
- M2. When the write settles, the controls are enabled again and the page shows the server's confirmed state.

**MUST NOT**

- N1. A second click on a control while a write is _pending_ MUST NOT send a second request.
- N2. A response that was read before a write committed MUST NOT replace, on screen, the state the write confirmed.

#### Scenario REQ-channel-018.S1: Two quick step toggles cancel without a request

- **Proves**: M1, M2, N1
- **Layers**: ut, ui, visual
- **Given** a finance channel whose `script` review switch is checked,
- **When** the owner clicks `UI.stepPauseToggle('Script')` twice
- **Then** the control remains enabled and checked, and no plan request is sent after the quiet window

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
- **When** the owner clicks the header's `Delete channel…` trash icon, clicks `Confirm delete`, and tries to click `UI.stepPauseToggle('Script')` or `Edit channel`
- **Then** both are disabled and neither `setStepReview` nor `update` was called

#### Scenario REQ-channel-018.S4: A stale read does not overwrite a confirmed write

- **Proves**: M2, N2
- **Layers**: ut
- **Given** a `channels.get` refetch is in flight and the server holds its answer, which was read while the `script` switch was checked
- **When** the owner unchecks `UI.stepPauseToggle('Script')`, the server confirms, and then the held `get` answer is delivered
- **Then** the page shows the `script` switch unchecked, which is the server's state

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
- M7. When `channels.update` succeeds and `channels.setFieldValues` fails, the page shows the saved metadata as _clean_, keeps the value drafts _dirty_, and the toast reads `Could not save channel: <reason>`.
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
- N8. A confirmed write MUST NOT be reported as failed (no `Could not save channel` toast, no _dirty_ draft kept for a saved input) because the read that follows it failed.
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
- **Then** the description input still shows `"Draft to keep."` and the toast reads `Could not save channel: Database unavailable`
- **When** the owner clicks `Save changes` again and the server accepts it
- **Then** the second `channels.update` carried `description: "Draft to keep."` and the input is _clean_

#### Scenario REQ-channel-019.S7: Partial failure shows what was saved and keeps what was not

- **Proves**: M7, N4
- **Layers**: ut
- **Given** the owner edited `Channel name` to `"New Name"` and `"Tagline"` Value to `"New tagline"`, and the server will reject `setFieldValues` with `"Values store down"`
- **When** the owner clicks `Save changes`
- **Then** the profile header shows `"New Name"` and the name input is _clean_
- **And** the `"Tagline"` Value input still shows `"New tagline"` and the toast reads `Could not save channel: Values store down`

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
- **When** another tab renames the channel to `"Second Rename"` (no refetch) and the owner unchecks `UI.stepPauseToggle('Script')`, and the server confirms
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
- **Then** the toast reads `Saved, but refresh failed: Network down` and no toast reads `Could not save channel`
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
- M3. Below `768px` (`< sm`), editor and creation overlays (`New channel`, `Add output`, `Edit channel`, `Series and episode fields`) render as bottom sheets with a visible page gap.
- M4. Below `768px` (`< sm`), interactive controls (buttons, nav links, burger, icon buttons, segmented controls, menu items) have touch targets of at least `44×44px` (height and width `>= 44px`).
- M5. Every toast in the `role="status"` region exposes `data-status` equal to `pending`, `success`, or `error`, and every test-targeted element uses an identity from `specs/changes/channel/ui-ids.md` (`apps/web/src/shared/ui/test-ids.ts`).
- M6. Both `/channels` and `/channels/$channelId` pass `docs/ui-checklist.md` across `320px`/`375px`, `768px`, and `1440px` viewports in light and dark colour schemes.
- M7. At `768px` and `800px` (the desktop navbar sits beside the page), `/channels` and `/channels/$channelId` keep every text inside its box (`expectNoClippedText`) and keep the `Production plan` output rows on one shared column grid (`expectAlignment`) in light and dark; side columns never squeeze an output name to a sliver.
- M8. The sidebar lists pages only. Every route shows the icon-only brand and searchable `Channel` combobox in the header, with `Select channel` placeholder and options for all channels; it is disabled when there are none. The route channel takes precedence; otherwise restore the last dropdown choice persisted per browser, ignoring an id no longer present. Selection keeps channel detail or series page kind for the selected channel; from Channels or Jobs it opens channel detail. The header has no `h1`; each page owns one, visually hidden on channel detail. Preserve document titles. Below `sm` the switcher stays in the header and shrinks with its name ellipsized. It is the first control after the burger, supports Enter, arrows and typing to filter, and Escape closes it.

**MUST NOT**

- N1. Neither `/channels` nor `/channels/$channelId` may cause horizontal scrolling (`scrollWidth > innerWidth`) at `320px`.
- N2. Below `768px`, the mobile navigation drawer MUST NOT remain open after the owner selects a navigation link.
- N3. Web tests MUST NOT locate elements by CSS class names, `#id`, or tag/DOM structure (`nth-child`, `locator('h2')`), and MUST NOT use identities absent from `specs/changes/channel/ui-ids.md`.
- N4. At `768px`–`900px` no visible text MUST be clipped and no output name MUST render narrower than its first word.
- N5. The sidebar MUST NOT show a channel sub-item, the brand text MUST NOT be visible in the header, and the header MUST NOT contain an `h1`.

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

#### Scenario REQ-channel-026.S3: Editor overlays render bottom sheets below 768px

- **Proves**: M3
- **Layers**: web-e2e, ui
- **Given** the owner is on `/channels` or `/channels/<id>` at a `375×667` viewport (below `768px`)
- **When** the owner opens `New channel`, `Add output`, `Edit channel`, or `Edit fields` (`Series and episode fields`)
- **Then** the drawer dialog is a full-width bottom sheet with a visible page gap and fixed header and footer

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

#### Scenario REQ-channel-026.S9: Channel identity lives in the shell header

- **Proves**: M8, N5
- **Layers**: web-e2e
- **Given** a named channel open at desktop and mobile widths
- **When** the owner inspects the shell and profile
- **Then** navigation contains only Channels and Jobs, the brand is icon-only, the header contains the Channel combobox and no `h1`, the page owns exactly one visually hidden channel-name `h1`, and the per-route document title is unchanged.

#### Scenario REQ-channel-026.S10: Switch channels from the current route

- **Proves**: M8, N5
- **Layers**: ut, web-e2e
- **Given** two channels and the owner is on detail, series, Channels or Jobs
- **When** the owner picks the other channel from `Channel`
- **Then** detail and series retain their page kind; Channels and Jobs open the selected channel detail; all channel names appear as options.

#### Scenario REQ-channel-026.S11: Restore a valid choice and ignore a stale choice

- **Proves**: M8
- **Layers**: ut, web-e2e
- **Given** a channel was picked from the dropdown
- **When** the owner opens Jobs or reloads it
- **Then** the choice is restored; a route channel takes precedence, and a deleted persisted channel or no choice shows `Select channel`.

#### Scenario REQ-channel-026.S12: Operate the switcher with keyboard and on mobile

- **Proves**: M8, N1
- **Layers**: ut, web-e2e
- **Given** channels exist and the viewport is at least 320px wide
- **When** the owner opens the switcher with Enter, types to filter, selects with arrows and Enter, or closes with Escape
- **Then** selection navigates, Escape closes the options, and the header stays usable without overflow or clipped text with 44px mobile touch targets.

#### Scenario REQ-channel-026.S13: No channels leaves a disabled switcher

- **Proves**: M8
- **Layers**: ut, web-e2e
- **Given** no channels exist and no valid choice is persisted
- **When** the owner opens Channels or Jobs
- **Then** `Channel` displays `Select channel` and is disabled.

---

### REQ-channel-027: Hover feedback and deliberate disclosure on Channel pages

- **v3 sources**: `[RULE-hover-feedback]`, `[RULE-layers]`, `[RULE-explain]`
- **Checklist**: `A7`, `B2`, `C6`, `E1`, `E2`, `E6`, `H4` — passes `docs/ui-checklist.md` on `/channels` and `/channels/$channelId`
- **Description**: Clickables give colour-only hover feedback. Explanations open only by deliberately activating `(i)`; faded truncated content outside attribute tables expands on click or Enter, and long content has no inner scrollbar. Attribute-table cells use ellipsis and row focus per REQ-channel-034.
- **Example map**:
  - **Rules**: M1–M6, N1–N3 below.
  - **Examples**: Short and 120-character unbroken names; 0/1/3/4/many list items; short info Popover and long plan Drawer; 320/375/768/1440, both schemes and mouse/keyboard/touch.
  - **Questions**: None. DR2–DR4 (2026-12-22) supersede the earlier modal scrolling decision: only the drawer body scrolls, with header and footer visible and page behind fixed.

**MUST**

- M1. Clickables and status pills respond to hover through foreground, background or border colour only and expose a pointer cursor when interactive.
- M2. Interactive controls have a visible unobscured focus ring and retain accessible names.
- M3. Only an intentionally activated `(i)` opens an explanation: short text uses Popover and text longer than a short sentence uses Drawer.
- M4. Truncated text and long lists use shared fade-clamp with click/Enter expansion; long list toggles show `Show all` / `Show less`, while step and fields fold controls show `Show more` / `Show less`.
- M5. The drawer body scrolls while its header and footer stay visible and the page behind remains fixed.
- M6. Both channel routes pass the UI checklist across the stated schemes and viewports.

**MUST NOT**

- N1. Hover MUST NOT open a tooltip or popover, or apply a transition, animation, transform or shadow change to an interactive control or status pill.
- N2. An explanation MUST NOT duplicate its concept elsewhere or open on mere focus.
- N3. Lists and cells MUST NOT become independent scroll containers, and disclosure labels MUST NOT contain hidden-item counts.

#### Scenario REQ-channel-027.S1: ClickableCard colour-only hover and focus ring

- **Proves**: M1, M2, M6, N1
- **Layers**: ui, web-e2e
- **Given** a channel exists on `/channels`
- **When** the owner hovers its card and focuses its named control
- **Then** hover changes only a colour, no layer opens, the pointer cursor and focus ring appear, and the page passes the checklist.

#### Scenario REQ-channel-027.S2: Truncated content expands on activation without hover

- **Proves**: M4, M5, N1, N3
- **Layers**: ui, web-e2e
- **Given** long unbroken content and a list beyond the display boundary
- **When** hovered, then expanded by click or Enter
- **Then** a fade cues the truncation, hover opens nothing, expansion reveals all content without an inner scrollbar, and `Show less` restores the collapsed state.

#### Scenario REQ-channel-027.S3: Icon controls and status pills have colour-only hover

- **Proves**: M1, M2, N1
- **Layers**: ui, web-e2e
- **Given** the channel detail page in nominal and stress profiles
- **When** each clickable and status pill is hovered without focus or activation
- **Then** no tooltip or popover opens and no transition, animation, transform or shadow change is applied; icon-only controls retain accessible names.

#### Scenario REQ-channel-027.S4: Info trigger uses deliberate activation

- **Proves**: M3, M6, N2
- **Layers**: ui, web-e2e
- **Given** short field information and the longer Production plan explanation
- **When** the owner hovers or focuses an `(i)`, then activates it with click, tap or Enter
- **Then** no layer opens before activation; short information opens a Popover and the plan explanation opens one Drawer, Escape closes it and returns focus.

#### Scenario REQ-channel-027.S5: Long field lists use concise fold labels

- **Proves**: M4, N3
- **Layers**: ui, web-e2e
- **Given** a channel has five series/episode fields
- **When** viewing the collapsed list and activating `Show more`
- **Then** the first three rows appear initially, all five appear after activation, and the control reads `Show less` without a count.

---

### REQ-channel-028: Entity header and derived channel status pill

- **v3 sources**: `[RULE-entity-header]`, `[RULE-entity-profile]`, `[RULE-token-forms]`
- **Checklist**: `E4`, `E6`, `G1`, `H3`, `H5` — passes `docs/ui-checklist.md` on `/channels` and `/channels/$channelId`
- **Description**: `/channels/$channelId` begins with one shared profile `EntityHeader` (avatar tile, `Title`, one derived dot-form `EntityStatusBadge`, `CategoryText` meta line — never a niche `Badge`, description, channel fields definition list, one visible `Edit channel` → `Modal` button, and one inline trash `Delete channel…` `IconAction` → confirm in place). `/channels` list cards reuse the exact same dot-form `EntityStatusBadge` and shared status→colour map (`Needs you` yellow dot when `waitingCount > 0`, `Producing` pulsing cobalt dot when `activity.producing`, `Ready` teal dot when `planValid` and idle, `Setup` red dot when `!planValid`). For `Setup`, the plan refusal text stays reachable in a `Popover` on `EntityStatusBadge` through an activated `(i)` trigger.

**MUST**

- M1. `EntityHeader` on `/channels/$channelId` renders the avatar tile, **one** derived dot-form `EntityStatusBadge` (`Needs you` / `Producing` / `Ready` / `Setup`), niche `CategoryText` (never a type `Badge`), `Edit channel` button, and one inline trash `Delete channel…` `IconAction` (D12: a single action is an icon, never a one-item `Menu`).
- M2. `EntityStatusBadge` derives status in priority order: `Needs you` (`waitingCount > 0`) > `Producing` (`activity.producing`) > `Ready` (`planValid`) > `Setup` (`!planValid`), with no new storage.
- M3. Both `/channels` list cards and `/channels/$channelId` `EntityHeader` use the same dot-form `EntityStatusBadge` component and shared status→colour map.
- M4. When status is `Setup`, the plan refusal message is reachable via `Popover` on `EntityStatusBadge` (click/tap/Enter on an `(i)` trigger).

**MUST NOT**

- N1. A channel page or card MUST NOT show two competing status pills or render the channel niche as a `Badge`/pill.
- N2. A `Setup` status pill MUST NOT hide its refusal text from keyboard or touch users.

#### Scenario REQ-channel-028.S1: Derived channel status priority and shared EntityStatusBadge

- **Proves**: M1, M2, M3, N1
- **Layers**: ut, ui, web-e2e, visual
- **Given** channels in four derived states: `waitingCount: 2` (`Needs you`), `producing: true, waitingCount: 0` (`Producing`), `planValid: true` idle (`Ready`), and `planValid: false` idle (`Setup`)
- **When** the owner views `/channels` and `/channels/<id>` for each
- **Then** each shows exactly one dot-form `EntityStatusBadge` with the matching label and dot colour role (`yellow`, `cobalt`, `teal`, `red`), and niche renders as `CategoryText` rather than a `Badge`

#### Scenario REQ-channel-028.S2: Setup refusal is exposed through deliberate info activation

- **Proves**: M4, N2
- **Layers**: ut, ui, web-e2e
- **Given** a custom channel with an empty plan (`planRefusal: "No outputs"`)
- **When** the owner activates the refusal `(i)` on `/channels` or `/channels/<id>`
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
- **Description**: Production plan renders the five-step Timeline with shared-grid rows, icon-only actor markers, review switches and CAS reordering. The single info Drawer holds the actor/gate legend and output-failure explanation. Checks are edited as rows.

**MUST**

- M1. The five steps render inside `Production plan` (`id="production-plan"`) as a vertical Mantine `Timeline` with 32px Phosphor icon `bullet` sharing the step title's 32px line box (the step header holds only bullet + title), and a bottom gate row (`TID.stepGateRow`, after the last output, disclosure, or empty-step box) with exactly one `Switch` (`UI.stepPauseToggle(<Step>)`, role `switch`, name `Pause after <Step> for review`) and its icon and label at the left edge; the rule fills the remaining width and shares the switch's vertical centre.
- M2. Every output row uses the shared column grid (`grip · kind icon · name · kind text · ActorChip · row actions`), hides kind text when equal to the output name while preserving column width, exposes `UI.dragOutputHandle(outputName)` for pointer and keyboard DnD, and carries exactly two inline row actions — the pencil `UI.editOutputBriefButton(outputName)` (`Edit brief and checks of <name>`) and the trash `UI.removeOutputButton(outputName)` (`Remove <name> from plan`) — with no row `Menu` (`RULE-row-actions`, D12). Reorder is drag and keyboard only: no `Move up` / `Move down` control exists on an output row (D11, owner decision 2026-12-04 overriding the WCAG 2.5.7 menu alternative).
- M3. Fixed-step kinds drop only inside their own step; `'any'`-step kinds (`document`) can move between steps. A keyboard arrow move at a fixed step's boundary is refused with a spoken announcement and never crosses into another step.
- M4. Reordering optimistically updates the plan and batches `channels.updateOutputPlan` with `basePlan` without a pending or success toast (`REQ-channel-038`).
- M5. When the reorder write fails or returns `CONFLICT`, the UI restores the server-confirmed order and shows the error toast.
- M6. `Edit brief and checks` opens the output editor with Brief and shared AttributeTable check rows, `Add check`, one inline `Remove check` icon per row and a reorder grip (`RULE-row-actions`, `RULE-reorder`: no check row `Menu`); save serializes non-empty rows in order with `basePlan` CAS, closes the editor, returns focus to the opener, and shows `Output saved` on the page. Dirty close confirms in place.
- M7. A step with more than three outputs shows three rows and `Show more`; activating it shows all rows and `Show less`. State is per-step and survives refetch; a drag or keyboard move, or an add, that lands an output on a hidden position expands that step.
- M8. Each review switch uses `mode: owner` when checked and `mode: auto` when unchecked, remains enabled while pending, restores server state on error, and shows a consequence tooltip on hover, focus or touch after 350ms. In the off (`auto`) state the gate row renders a `1px dashed` neutral border rule (`--mantine-color-default-border`) with a dimmed label; in the on (`owner`) state it renders a `2px solid` warning-colour (`yellow`) rule (≥ 3:1 contrast in light and dark), a Phosphor `HandPalmIcon` before the label, a weight-600 normal-text label (≥ 4.5:1 contrast), and a yellow switch track. Gate-row height stays constant (±1px) in both states and across all steps (`RULE-row-rhythm`).

**MUST NOT**

- N1. Steps MUST NOT be rendered as a numbered list (`"1. Topic"`, `"2. Investigation"`, etc.), and an output row MUST NOT render a `Menu` (it has only two actions, `RULE-row-actions`), separate per-row `(i)` details, or a `Move up` / `Move down` control (D11).
- N2. An output item of a fixed-step kind MUST NOT be dropped into another step.
- N3. A failed or conflicted reorder MUST NOT leave an unsaved order on screen as if saved.
- N4. Closing `UI.editOutputModal` with unsaved changes MUST NOT silently discard edits or send `channels.updateOutputPlan`.
- N5. A moved or newly added output MUST NOT remain hidden, and refetch MUST NOT collapse a step the owner expanded.
- N6. A step MUST NOT render more than one review control, and the step header MUST NOT render the review switch (it lives in the bottom gate row only, D17).

#### Scenario REQ-channel-030.S1: Render five steps as a vertical Timeline with review switches and two inline row actions

- **Proves**: M1, M2, N1
- **Layers**: ut, ui, web-e2e, visual
- **Given** a finance channel
- **When** the owner views `Production plan` on `/channels/<id>`
- **Then** all five steps render inside a Mantine `Timeline` with 32px Phosphor `bullet` icons aligned to step titles (no switch in the step header), one `TID.stepGateRow` at the bottom of each step holding `UI.stepPauseToggle(<Step>)` and its icon and animated label at the left of the horizontal rule, and shared-grid output rows with `ActorChip`, a drag grip, and exactly two inline action icons (pencil `Edit brief and checks of <name>`, trash `Remove <name> from plan`)
- **And** no row renders a `Menu`, a `Move up` / `Move down` control, `"1. "` / `"2. "` step numbering, or separate per-row details

#### Scenario REQ-channel-030.S2: Reorder outputs by drag-and-drop or keyboard only

- **Proves**: M2, M4
- **Layers**: ut, ui, web-e2e
- **Given** a finance channel whose `assembly` step lists `Video`, `Package`, `Thumbnail A`, `Thumbnail B`, `Shorts`
- **When** the owner reorders `Thumbnail B` before `Thumbnail A` using drag-and-drop on its grip, or keyboard `Space` + `ArrowUp` + `Space` on `UI.dragOutputHandle("Thumbnail B")`
- **Then** `channels.updateOutputPlan` is called with `basePlan` and the new order, no pending or success toast appears, and `Thumbnail B` stays before `Thumbnail A`
- **And** no `Move up` / `Move down` control exists on the row to perform the same move (owner decision 2026-12-04, D11)

#### Scenario REQ-channel-030.S3: Fixed-step kind stays in its step while document output can move across steps

- **Proves**: M3, N2
- **Layers**: ut, ui
- **Given** a finance channel with `Script` (`kind: "script"`, fixed to `script`) and `Disclaimer` (`kind: "document"`, `step: "any"`) in step `script`
- **When** the owner drags `Script` toward `assembly`, or lifts it on its grip and presses `ArrowDown` at the end of `script`
- **Then** the drop into `assembly` is disallowed, the keyboard move is refused with the announcement `"Script cannot move down further."`, nothing is saved, and `Script` remains in `script`
- **When** the owner moves `Disclaimer` to `assembly`
- **Then** `channels.updateOutputPlan` saves `Disclaimer` with `step: "assembly"`

#### Scenario REQ-channel-030.S4: Failed or conflicted reorder rolls back to server order

- **Proves**: M5, N3
- **Layers**: ut, ui
- **Given** a finance channel where `channels.updateOutputPlan` rejects with `CONFLICT` (`"Output plan changed elsewhere"`)
- **When** the owner reorders `Thumbnail B` before `Thumbnail A`
- **Then** an error toast shows the server reason and the list rolls back to the server-confirmed order (`Thumbnail A` before `Thumbnail B`)

#### Scenario REQ-channel-030.S5: Edit output brief and checks via modal with CAS save and dirty-close confirmation

- **Proves**: M2, M6, N4
- **Layers**: ut, web-e2e
- **Given** a finance channel with output `Script` in step `script`
- **When** the owner activates the inline pencil `UI.editOutputBriefButton("Script")`, edits Brief, adds and removes check rows using each row's grip and single trash icon (no row menu), and attempts to close via Cancel or Escape
- **Then** `UI.editOutputModal("Script")` prompts in place with `Keep editing` and `Discard changes`, and choosing `Keep editing` preserves the dirty draft without calling `channels.updateOutputPlan`
- **When** the owner clicks `Save changes`
- **Then** `channels.updateOutputPlan` is called with `basePlan` and the updated `brief` and `checklist`, a pending toast settles to `"Script brief saved. Applies to episodes that have not reached Script yet."`, the drawer closes, focus returns to the opener, and the toast appears on the page

#### Scenario REQ-channel-030.S6: Steps with more than 3 outputs collapse to 3 rows with a per-step Show more / Show less toggle

- **Proves**: M7, N5
- **Layers**: ut, web-e2e
- **Given** a finance channel whose `assembly` step lists `Video`, `Package`, `Thumbnail A`, `Thumbnail B`, `Shorts` and whose `script` step lists `Script`, `Disclaimer`, `Voice-over`, `Shot list` (a step with exactly 3 outputs shows no toggle)
- **When** the owner views `Production plan`
- **Then** both steps show their first three rows and `Show more`; steps with three or fewer outputs show no toggle.
- **When** the owner clicks `"Show more"`
- **Then** all five assembly rows show with `Show less`, script stays collapsed, and refetch preserves expansion; `Show less` collapses it again.
- **When** the owner moves `Thumbnail A` down with keyboard DnD on its grip while `assembly` is collapsed, or adds an output to the collapsed `script` step
- **Then** that step expands and the moved or added output is visible
- **Note**: the earlier `Move down` trigger is gone (D11): the only route into a hidden index is a drag or keyboard move, which the scenario now uses

#### Scenario REQ-channel-030.S7: Review switch explains its consequence

- **Proves**: M8, N6
- **Layers**: ut, ui, web-e2e
- **Given** a finance channel with `script` and final `assembly` steps
- **When** the owner hovers, focuses or touches `UI.stepPauseToggle('Script')`, checked, for 350ms
- **Then** the tooltip reads `When Script is done, the episode waits until you approve its outputs.`
- **When** the owner unchecks it and invokes its tooltip
- **Then** the tooltip reads `Material starts as soon as Script passes its checks.`; the unchecked final step tooltip reads `The episode finishes without your final review.`
- **And** each step has exactly one review control

#### Scenario REQ-channel-030.S8: Review switch remains enabled while pending and restores server state on failure

- **Proves**: M8
- **Layers**: ut, web-e2e
- **Given** `UI.stepPauseToggle('Script')` is checked and the server holds the next review write pending
- **When** the owner unchecks it
- **Then** the switch remains enabled while the CAS write settles
- **When** the write fails
- **Then** the switch is checked again to match server state and an error toast appears

#### Scenario REQ-channel-030.S9: Step review gate row sits at the bottom of each step with dashed-off and solid-yellow-on styling

- **Proves**: M1, M8, N6
- **Layers**: ut, ui, web-e2e
- **Given** a finance channel where `Script` is paused (`owner`) and `Topic` is continuing (`auto`), rendered across `320`/`375`/`768`/`1440` in `light` and `dark`
- **When** the owner views `Production plan` and toggles a step gate through off, on, pending, and failed write states
- **Then** each step's `TID.stepGateRow` sits below its last output row (below `Show more` / `Show less` when collapsed/expanded, or below the empty-step box when empty) and above the next step's header, and the step header holds no switch
- **And** the `TID.stepGateRule` line fills the remaining width and shares the switch's vertical centre within ±1px, all gate rows keep constant height (±1px) in both states and pass `expectRowRhythm`
- **And** off (`auto`) draws a `1px dashed` neutral rule with a dimmed label; on (`owner`) draws a `2px solid` yellow rule (≥ 3:1 contrast) with `HandPalmIcon`, weight-600 normal-text label (≥ 4.5:1 contrast), and yellow switch track; off uses `FastForwardIcon`, the line animates left to right with `scaleX` and the label slides between `Continues automatically` and `Pauses for your review` (both disabled under reduced motion); pending leaves the switch enabled and a failed write restores the previous gate state

---

### REQ-channel-032: Edit channel Modal with read-only profile header and dirty-close confirmation

- **v3 sources**: `[RULE-edit-in-modal]`, `[RULE-entity-profile]`, `[RULE-attribute-table]`, `[REQ-channel-019]`
- **Checklist**: `A6`, `B7`, `C3`, `C4`, `G5`, `H5`, `H6` — passes `docs/ui-checklist.md` on `/channels/$channelId`
- **Description**: On `/channels/$channelId`, the channel's name, language, description, and active channel-level custom field values render read-only in the profile header (`REQ-channel-033`); editing happens exclusively inside the `Edit channel` `Modal` (bottom sheet below `sm`) opened from `Edit channel` in the profile header (or `Add value` on an unset field). Inside the `Modal`, `Basics` holds `Channel name`, `Language`, and `Description`, and `Channel fields` renders the inline attribute-table editor (`REQ-channel-034`). All `REQ-channel-019` draft/server/dirty/conflict rules apply, and `Edit channel` closes after successful saving with its toast on the page (DR8 supersedes round-2 arbitration A, 2026-12-22). Closing the `Modal` via `Cancel`, `Close editor`, or `Escape` when clean closes immediately; closing with unsaved changes confirms in place (`Discard changes` / `Keep editing`) before discarding.

**MUST**

- M1. Channel properties (`name`, `language`, `description`) and channel-level custom field values render read-only in the profile header on `/channels/$channelId` with no inline form inputs on the page.
- M2. Clicking `Edit channel` in the profile header opens `UI.editChannelModal` (bottom sheet below `sm`) with `Basics` (`Channel name`, `Language`, `Description`) and `Channel fields` attribute table managed by `@mantine/form`.
- M3. Inside `UI.editChannelModal`, `REQ-channel-019` clean/dirty/refetch/`Changed elsewhere`/partial-save rules hold; saving via `Save changes` closes the drawer, settles the toast `"Channel saved"` on the page, returns focus, and updates the profile header.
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
- **Then** `channels.update` succeeds, the drawer closes, focus returns to its opener, and the toast settles to `"Channel saved"` on the page, and the profile header displays the updated description

---

### REQ-channel-033: Profile header with channel fields at the top zone

- **v3 sources**: `[RULE-entity-profile]`, `[RULE-entity-header]`, `[RULE-token-forms]`
- **Checklist**: `A1`, `A2`, `C1`, `C3`, `G1`, `H2`, `H3`, `H5` — passes `docs/ui-checklist.md` on `/channels/$channelId`
- **Example map**:
  - **Rules**: M1–M5, N1–N4 below.
  - **Examples**:
    - Finance channel `"Anon Analyst"` renders avatar `"AA"`, `<h1>` `"Anon Analyst"`, `Ready` dot pill, `CategoryText` items (`Finance niche`, `English`), description, and 3 channel fields (`Target audience`, `Disclaimer tagline`, unset `Sponsor policy` showing `Not set · Add value`).
    - Clicking `Add value` on `Sponsor policy` opens `Edit channel` `Modal` with focus inside `Sponsor policy`'s `Value` textarea.
    - Clicking `(i)` next to `Target audience` opens `TID.infoTipPopover` showing `"Who every episode is written for. Agents pick vocabulary and examples from it."` (or `"No description yet."` when `instruction` is blank).
    - Header shows `Edit channel` plus one inline trash `Delete channel…` icon; activating it swaps the header actions in place to `Confirm delete` + `Cancel`.
  - **Questions**: None (coordinator approved 2026-12-02).

**MUST**

- M1. The page owns the visually hidden channel-name `h1` and the shell header renders the channel switcher; the profile header renders avatar, one dot status, niche and language, description and all active channel field values.
- M2. Every channel-level field whose value is empty displays `Not set · Add value` (`UI.addFieldValueButton(fieldLabel)`), and clicking it opens `UI.editChannelModal` focused on that row's `Value` input (`UI.attributeValueInput(fieldLabel)`).
- M3. Every channel-level field label in the profile header carries an `(i)` `InfoTip` (`UI.profileFieldInfoButton(fieldLabel)`) exposing its `instruction` (or `"No description yet."` when blank) via click/tap/Enter `Popover` (`TID.infoTipPopover`).
- M4. `Edit channel` (`UI.editChannelButton`) is the one visible text action button in the profile header; `Delete channel…` (`UI.deleteEntityButton('channel')`) is shown as one inline trash `IconAction` beside it (D12: a single action is an icon, never a one-item `Menu`) and activates the in-place `Confirm delete` + `Cancel` swap in the header (never a confirmation `Modal`).
- M5. At 768px and 800px the profile identity content remains readable, and the channel name in the shell remains readable.

**MUST NOT**

- N1. `/channels/$channelId` MUST NOT render separate `"Description & channel values"` or `"Custom fields"` cards, and MUST NOT collapse channel-level fields out of the profile header behind `"Show N more"`.
- N2. The profile header MUST NOT hide `Delete channel…` inside a one-item `⋯` `Menu`: the single destructive action is shown as an inline trash icon until it is activated, and confirming in place swaps it for `Confirm delete` + `Cancel`.
- N3. The profile header MUST NOT render the channel niche as a `Badge`/pill.
- N4. At `768px`–`900px` the header actions (`Edit channel`, `Delete channel…`) MUST NOT squeeze the identity column into a narrow strip that breaks the name or the description one word per line.

#### Scenario REQ-channel-033.S1: Profile header displays identity, description, and all channel fields without legacy cards

- **Proves**: M1, N1, N3
- **Layers**: ut, ui, web-e2e, visual
- **Given** a finance channel `"Anon Analyst"` with description `"Plain-English breakdowns."` and 4 active channel-level fields (3 filled, 1 empty)
- **When** the owner opens `/channels/<id>`
- **Then** the page owns the visually hidden `h1` `Anon Analyst` and the shell header shows the channel switcher, and the profile shows avatar `AA`, `Ready`, niche, language, description and all four fields without output counts.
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
- **Then** `UI.editChannelButton` and the inline trash `UI.deleteEntityButton('channel')` (`"Delete channel…"`) are visible, and no one-item `⋯` action menu exists
- **When** the owner clicks `UI.deleteEntityButton('channel')`
- **Then** no `Menu` opens and the header swaps in place to `UI.confirmDeleteButton` (`"Confirm delete"`) and `UI.cancelDeleteButton` (`"Cancel"`) with no confirmation `Modal`

#### Scenario REQ-channel-033.S4: The profile header keeps a wide identity column at 768 and 800

- **Proves**: M5, N4
- **Layers**: web-e2e
- **Given** a finance channel `"Anon Analyst"` with a description and 4 channel fields
- **When** the owner opens `/channels/<id>` at `768×1024` and `800×1024` in light and dark
- **Then** the profile content and the shell channel-name heading remain readable without narrow one-word-per-line wrapping.

---

### REQ-channel-034: Attribute-table editor for channel and series/episode fields

- **v3 sources**: `[RULE-attribute-table]`, `[RULE-type-presets]`, `[RULE-edit-in-modal]`, `[REQ-channel-009]`, `[REQ-channel-010]`, `[REQ-channel-023]`, `[REQ-channel-031]`
- **Checklist**: `A6`, `B4`, `B6`, `B7`, `C4`, `G4`, `G5`, `H6` — passes `docs/ui-checklist.md` on `/channels/$channelId`
- **Example map**:
  - **Rules**: M1–M7, N1–N3 below.
  - **Examples**:
    - `Edit channel` `Modal` (`Channel fields` table): columns `# · Name · Description (i) · Value (i) · actions`; 0 rows shows only `+ Add field` and preset chips; 1 row and 5+ rows render inline; pressing `Enter` in the last `text` row's `Value` cell appends a row and focuses `Name`; pressing `Enter` in a `lines` row inserts a newline instead of adding a row.
    - At rest each cell is one line with ellipsis only for overflow, without fade or an expand control. Clicking or focusing a row enters edit mode, reveals kind and mono key, wraps full content and aligns cells to the top; leaving the table returns it to rest. A grip supports drag and keyboard ArrowUp/ArrowDown; Duplicate and Remove are inline icons, with soft remove and Undo.
    - Changed/new rows carry an accent bar; the footer indicates unsaved state without a count.
    - Preset suggestion chips under the table (`"Suggested for Finance channels: + House tone"`) append/restore missing preset definitions by key.
    - `"Asked for each series and episode"` card's `Edit fields` opens `UI.editSeriesEpisodeFieldsModal` (`Series and episode fields`) with the same attribute-table component in series/episode mode (`# · Name · Description (i) · Asked when · Filled by · actions`) and series/episode preset chips (`+ Core thesis`, `+ Key tickers`, `+ Episode angle`, `+ Primary sources`, `+ Key numbers`).
    - Below `sm` (`320px`/`375px`), rows stack vertically with inline actions at top-right, zero horizontal scroll, and `>= 44px` touch targets; each stacked row shows small visible labels `Description` and `Value` (channel mode) above its inputs, because the table header row is hidden.
  - **Questions**: None (coordinator approved 2026-12-02).

**MUST**

- M1. `Edit channel` `Modal` renders `Basics` (`Channel name`, `Language`, `Description`) above the `Channel fields` attribute table (`# · Name · Description (i) · Value (i) · actions`, channel fields always `filledBy: "owner"`), and `"Asked for each series and episode"` → `Edit fields` opens `UI.editSeriesEpisodeFieldsModal` using the same attribute-table component in series/episode mode (`# · Name · Description (i) · Asked when · Filled by · actions`).
- M2. Every attribute table ends with `+ Add field` (`UI.attributeAddRowButton`); in channel mode, pressing `Enter` (without `Shift`) in the last visible non-`lines` row's `Value` cell appends a new blank row and focuses its `Name` input.
- M3. Each row has a grip for pointer drag and keyboard ArrowUp/ArrowDown, retaining grip focus, and inline Duplicate and Remove icons. Only one row is in edit mode; clicking or focusing it reveals kind and mono key, and leaving the table returns it to rest.
- M4. `Remove` is soft on any saved or non-empty row: it collapses the row to `"<name> will be removed when you save · Undo"` (`data-state="removed"`, `UI.attributeUndoRemoveButton`) without writing until Save; clicking `Undo` restores the row; removing a brand-new empty row drops it immediately.
- M5. Modified and new rows carry an accent edge; the footer indicates unsaved state without a count, and dirty close confirms in place.
- M6. Missing preset definitions for the table's scope appear as one-click suggestion chips (`UI.presetSuggestionChip(label)`) directly under the table; clicking a chip adds or restores that preset definition by `key` without duplicating existing keys, and saving persists definitions via `channels.setFieldDefinitions` with `baseDefinitions` CAS (and values via `channels.setFieldValues` in `Edit channel`).
- M7. Below `sm` (`< 768px`), every attribute row stacks vertically (`Name`, `Description`, `Value` / `Asked when` + `Filled by`) with inline actions top-right, `>= 44px` touch targets, and zero horizontal overflow at `320px`; each stacked row shows the visible labels `Description` and `Value` (channel mode) or `Description` (series/episode mode) next to their inputs, so a filled box still says what it is.
- M8. At rest cells are one line, centre-aligned within ±1px, with ellipsis only on overflow. In edit mode content wraps fully and cell tops align within ±1px.
- M9. Adding a field focuses its Name input and scrolls it fully above the sticky footer, with no overlap.

**MUST NOT**

- N1. Technical field keys (slugs) MUST NOT appear in the collapsed table row (they appear only in edit mode, in mono `Code`).
- N2. Pressing `Enter` inside a `lines`-kind `Value` cell MUST NOT create a new attribute row (it inserts a newline for multi-line values).
- N3. Channel-level attribute rows MUST NOT offer a `Filled by: AI` option, and the old tabbed `Custom fields` modal or separate `Add preset fields` button MUST NOT exist.
- N4. A long or unbroken name MUST NOT force unequal-height resting cells or hide its full value in edit mode. Tables MUST NOT use fades, masks, expand controls, row menus, or Move up/down controls.

#### Scenario REQ-channel-034.S1: Channel fields attribute table inline editing, Enter-to-add, dirty count, and save

- **Proves**: M1, M2, M5, M6, N2, N3
- **Layers**: ut, ui, web-e2e, visual
- **Given** a finance channel with `"Target audience"` (`kind: "text"`) and `"Key notes"` (`kind: "lines"`), and `"House tone"` soft-removed
- **When** the owner opens `Edit channel`, sees `"No changes"` with `Save changes` disabled, clicks the `"House tone"` preset chip, edits its Value, and presses `Enter` in that last `text` row's `Value` cell
- **Then** `"House tone"` is restored without duplicating keys, pressing `Enter` appends a new blank row and focuses its `Name` input, changed/new rows carry `data-state="changed"`/`"new"`, and the footer indicates unsaved state without a count
- **And** pressing `Enter` in the `lines` row inserts a newline without adding a row
- **When** the owner fills the new row and clicks `Save changes`
- **Then** `channels.setFieldDefinitions` (with `baseDefinitions` CAS) and `channels.setFieldValues` persist the edits, the drawer closes, focus returns to the opener, and `"Channel saved"` settles on the page

#### Scenario REQ-channel-034.S2: Row editing, grip reorder, duplicate and soft remove

- **Proves**: M3, M4, N1
- **Layers**: ut, ui, web-e2e
- **Given** two saved fields, including `Target audience` with key `target-audience`
- **When** the owner clicks or focuses its row
- **Then** only that row enters edit mode and shows its kind and mono key; leaving the table restores its resting state.
- **When** the owner drags its grip or uses ArrowUp/ArrowDown on the grip
- **Then** the order changes and is saved, with keyboard focus remaining on the grip.
- **When** the owner uses the inline Duplicate and Remove icons
- **Then** the copy appears and the saved row is soft removed without a write; Undo restores it. No row menu, expand control, or Move up/down control appears.

#### Scenario REQ-channel-034.S3: Series and episode fields card and attribute-table Modal

- **Proves**: M1, M6, N3
- **Layers**: ut, ui, web-e2e, visual
- **Given** a finance channel with series and episode custom fields
- **When** the owner clicks `Edit fields` on the `"Asked for each series and episode"` card
- **Then** `UI.editSeriesEpisodeFieldsModal` opens with columns `Name · Description · Asked when · Filled by · actions` (offering `Series`/`Episode` and `You`/`Agent`) and preset suggestion chips for any missing series/episode preset fields
- **When** the owner edits a row and clicks `Save fields`
- **Then** `channels.setFieldDefinitions` is called with `baseDefinitions` CAS and the consequence toast `"Fields saved"` settles

#### Scenario REQ-channel-034.S4: Attribute table stacks below sm with zero horizontal overflow

- **Proves**: M7
- **Layers**: web-e2e, visual
- **Given** a finance channel open at `320×640` and `375×667` in light and dark schemes
- **When** the owner opens `Edit channel` and `Edit fields`
- **Then** each attribute row stacks vertically with inline actions at top-right, zero horizontal scroll (`expectReflow`), no clipped text (`expectNoClippedText`), and `>= 44×44px` touch targets (`expectTouchTargets44`)
- **And** every stacked `Edit channel` row shows the visible labels `Description` and `Value`, and every stacked `Series and episode fields` row shows `Description`

#### Scenario REQ-channel-034.S6: New field clears the sticky footer

Proves: M9
Layers: web-e2e, ui

- **Given** the channel field editor is open at 375 pixels and Add field is immediately above the sticky footer
- **When** the owner activates Add field
- **Then** the new Name input receives focus and scrolls fully above the footer top edge without tolerance

#### Scenario REQ-channel-034.S5: Resting attribute cells align and long names enter edit mode

- **Proves**: M8, N4
- **Layers**: web-e2e
- **Given** channel and series/episode tables with short and 120-character unbroken names in the stress profile
- **When** the owner views each table at rest and focuses a long name
- **Then** every row's cells have equal height and content centres within ±1px, the resting text has no fade or mask and ellipsis appears only on overflow. Clicking or focusing a row reveals the full wrapped content with cell tops aligned within ±1px; leaving the table returns it to rest.

---

### REQ-channel-035: Concise copy and deliberate explanations

- **v3 sources**: `[RULE-explain]`, `[RULE-no-explainer]`, `[REQ-channel-015]`
- **Checklist**: `C4`, `D4`, `D5`, `E3`, `E6`, `H4` — passes `docs/ui-checklist.md` on `/channels` and `/channels/$channelId`
- **Example map**:
  - **Rules**: M1–M5, N1–N3 below.
  - **Examples**: `Fields saved`; `Pauses for your review`; `Show more` / `Show less`; one plan Drawer containing actor/gate legend and output failure explanation.
  - **Questions**: None.

**MUST**

- M1. Icon-only controls retain accessible names without a hover or focus tooltip.
- M2. `(i)` opens short explanations in a Popover and long explanations in a Drawer on click, tap or Enter.
- M3. Settled success toast copy follows `<Thing> saved`, `<Thing> created`, `<Thing> deleted` or `<Thing> updated`; errors stay short and specific. Removing an output retains Undo and CAS restoration.
- M4. The Production plan info Drawer holds its actor legend, gate legend and output-failure explanation once; actor marker activation opens no layer.
- M5. Gate and fold labels use `Pauses for your review` and `Show more` / `Show less` without unrequested counts.

**MUST NOT**

- N1. Hover or focus alone MUST NOT open an explanatory layer.
- N2. Success copy MUST NOT include a second sentence or an unrequested count.
- N3. Explanations MUST NOT appear as helper paragraphs or duplicated legends in the page flow.

#### Scenario REQ-channel-035.S1: Explanation triggers open only by activation

- **Proves**: M1, M2, M4, N1, N3
- **Layers**: ut, ui, web-e2e
- **Given** a finance channel detail page
- **When** the owner hovers or focuses controls, then activates Production plan `(i)`
- **Then** hover/focus opens nothing; the named Drawer contains the actor and gate legend and output-failure explanation, none appears in page flow, and clicking an actor marker opens no layer.

#### Scenario REQ-channel-035.S2: Mutations settle to concise success copy

- **Proves**: M3, N2
- **Layers**: ut, ui, web-e2e
- **Given** a finance channel
- **When** the owner edits the plan, fields or channel, creates or deletes an entity, and removes an output then invokes Undo
- **Then** every success toast follows the short form, `Fields saved` confirms fields, errors remain specific, and Undo restores the output through CAS.

#### Scenario REQ-channel-035.S3: Zero explainer paragraphs or counts in page flow

- **Proves**: M5, N2, N3
- **Layers**: web-e2e
- **Given** channel list and detail in empty, nominal and stress profiles
- **When** the page is inspected
- **Then** no explainer paragraphs or unrequested counts appear, a pause gate reads `Pauses for your review`, and fold controls read `Show more` / `Show less`.

#### Scenario REQ-channel-035.S4: Touch activation exposes explanations deliberately

- **Proves**: M1, M2, N1
- **Layers**: web-e2e
- **Given** channel detail at 375px with touch
- **When** the owner taps the plan info trigger and then dismisses its Drawer
- **Then** its explanation opens exactly once, remains usable by touch, and closes without a hover-only layer.

---

### REQ-channel-036: Distinct token forms, bounding-box alignment, and Studio desk theme

- **v3 sources**: `[RULE-token-forms]`, `[RULE-align]`, `[RULE-taste]`, `[RULE-theme-tokens]`
- **Checklist**: `F1`, `F3`, `H1`, `H2`, `H3` — passes `docs/ui-checklist.md` on `/channels` and `/channels/$channelId`
- **Example map**:
  - **Rules**: M1–M6, N1–N4 below.
  - **Examples**:
    - Status uses dot and word, category uses icon and text, actor uses robot/user icon with accessible name, gate uses segmented control and band, and key uses mono Code.
    - The Production plan info Drawer contains the actor and gate legend; no legend appears in page flow.
    - Bounding-box oracle (`expectAlignment`) at `1440×900` and `768×1024`: for every step in `Production plan`, `|bulletCenterY - titleCenterY| <= 1px`; for every output row, column left-edges (`grip`, `kindIcon`, `name`, `actorChip`, `menu`) align within `±1px` down the whole card, even when kind text is hidden because `kindLabel === name` (e.g. `Script`, `Video`, `Shorts`).
    - Theme (`theme.ts`): `primaryColor: 'cobalt'` (custom contrast-derived cobalt tuple, hue ≈ 232°, AA `>= 4.5:1` with white in light and dark, hover `shade + 1`), self-hosted `@fontsource-variable/bricolage-grotesque@5.3.0`, `@fontsource/instrument-sans@5.3.0`, `@fontsource/jetbrains-mono@5.3.0`, distinct page ground vs card surface, soft radius family (`6`/`10`/`14`/`18`), zero resting card shadows.
  - **Questions**: None (coordinator approved 2026-12-02).

**MUST**

- M1. Status uses dot and word; category uses icon and text; actor uses RobotIcon or UserIcon only with an accessible Agent or You name; gate uses a segmented control and band; key uses mono Code in the expanded editor.
- M2. Production plan actor and gate explanations appear once inside its info Drawer, not in page flow.
- M3. Every Timeline step bullet centres vertically on its step title's 32px line box (`±1px`), every icon + label pair centres vertically (`±1px`), and repeated output rows share one CSS grid column template so column `x` edges match across rows (`±1px`) at `1440×900` and `768×1024`.
- M4. `apps/web/src/shared/ui/theme.ts` defines `primaryColor: 'cobalt'` (contrast-derived AA in light and dark, darker hover `shade + 1`), self-hosted display/UI/mono font families (`Bricolage Grotesque`, `Instrument Sans`, `JetBrains Mono`), distinct page ground vs card surface tokens, and the soft radius family (`6`/`10`/`14`/`18`).
- M5. Both light and dark schemes maintain WCAG 2.2 AA contrast (`expectAxeClean`) with zero hard-coded hex/rgb literals in components or CSS modules (`pnpm css:colors`).
- M6. Type floor (`docs/ui-guide.md` §12.1): every visible text on `/channels`, `/channels/$channelId` and their open modals renders at a computed `font-size >= 12.5px` (meta, legend, step counts, review switch labels, table headers, footer counts and plan-problem badges included), checked by `expectMinFontSize`.

**MUST NOT**

- N1. Two different semantic dimensions MUST NOT share one visual token form on the same screen (for example, niche/kind MUST NOT render as a `Badge`/pill).
- N2. Repeated output rows MUST NOT drift horizontally when an output name varies in length or when kind text is omitted (`kindLabel === name`).
- N3. Cards at rest MUST NOT carry decorative drop shadows, all-caps micro-badges, or ≥ 3 inline icon buttons in a single row.
- N4. No visible text MUST render below 12.5px; no actor marker MUST show a visible You or Agent text pill.

#### Scenario REQ-channel-036.S1: Distinct token forms and Production plan legend

- **Proves**: M1, M2, N1, N3
- **Layers**: ut, ui, web-e2e, visual
- **Given** a finance channel rendered on `/channels` and `/channels/<id>` (in `Ready`, `Producing`, `Needs you`, and `Setup` states)
- **When** inspected by `expectTokenForms`
- **Then** status pills show dot and word, categories show icon and text, actor markers show only the appropriate accessible user/robot icon, each step has its gate control and band, and the legend is inside the info Drawer.
- **And** both colour schemes retain the actor accessible names without visible text pills.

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
    - Cards show avatar, name, dot status, faded expandable description and niche, followed by a New channel card, without unrequested counts.
    - Empty state shows `"No channels yet"` and a single `"New channel"` primary button opening `New channel` `Modal`.
    - New channel modal has name, language, description and Finance/Custom niche picker cards.
  - **Questions**: None (coordinator confirmed 2026-12-02: keep optional 2-row `Description` textarea in `New channel` `Modal`).

**MUST**

- M1. `/channels` renders page header `<h1>` `"Channels"` + one primary `variant="filled"` `"New channel"` button (`UI.newChannelButton`), a responsive grid of Studio desk channel cards, and a dashed `"New channel"` card ending the grid (or, when 0 channels exist, empty state `"No channels yet"` + single `"New channel"` button).
- M2. Each channel card renders avatar, name, dot status, faded expandable description and niche; it omits unrequested counts.
- M3. Clicking any `"New channel"` trigger opens `UI.newChannelModal` (bottom sheet below `sm`) containing `Channel name` (required), `Language`, optional 2-row `Description`, `"Start from"` niche picker cards (`Finance` / `Custom`, `UI.nicheOptionButton` with `aria-pressed`), `Cancel`, and `Create channel` (`Creating…` while pending).
- M4. Submitting `UI.newChannelModal` enforces `REQ-channel-021` idempotency (`requestId` reused on unchanged retry, rotated on edit or success), settles to the concise toast `"Channel created"`, and closes the modal.

**MUST NOT**

- N1. `/channels` MUST NOT render an always-open inline New channel creation card on the page or a second `"Channels"` `<h2>` heading.
- N2. Channel list cards MUST NOT display `"owner gates"`, `"Full vibe"`, or a pill/badge for the channel niche.

#### Scenario REQ-channel-037.S1: Channels overview shows header CTA, Studio desk cards, and dashed New channel card

- **Proves**: M1, M2, N1, N2
- **Layers**: ut, ui, web-e2e, visual
- **Given** channels `"Anon Analyst"` (finance, 14 outputs, 5 pauses, 8 fields) and `"Lab"` (custom, 0 outputs, 0 pauses, 4 fields)
- **When** the owner navigates to `/channels`
- **Then** the Channels heading, New channel action and cards with avatar, status and niche appear without output, review or field counts.
- **And** no always-open inline create form, no `"owner gates"`, and no `"Full vibe"` text exist on the page
- **And** when 0 channels exist, `TID.channelsEmptyState` displays `"No channels yet"` with a single `"New channel"` button

#### Scenario REQ-channel-037.S2: New channel Modal with niche picker cards creates a channel with consequence toast

- **Proves**: M3, M4
- **Layers**: ut, ui, web-e2e, visual
- **Given** the owner is on `/channels`
- **When** the owner clicks `UI.newChannelButton`
- **Then** `UI.newChannelModal` opens (bottom sheet below `sm`) showing `Channel name`, `Language`, `Description`, and `"Start from"` cards (`Finance` pressed by default, `Custom` unpressed)
- **When** the owner enters `"Macro Watch"`, optionally enters `"Macro explainers."`, selects `Custom` (or keeps `Finance`), and clicks `Create channel`
- **Then** `channels.create` is called once with a `requestId` (`REQ-channel-021`), the modal closes on success, the new channel appears in the grid, and the toast settles to `"Channel created"`

### REQ-channel-038: Passive output-plan submits

- **v3 sources**: `[RULE-passive-submit]`, `[REQ-channel-022]`
- **Description**: Gates, approvers, salvage and reorder update optimistically and batch into one CAS plan save after a 250 ms quiet window. Passive controls remain enabled, with no pending or success toast.

**MUST**

- M1. Batch all passive edits in the quiet window into one `channels.updateOutputPlan` request with the confirmed `basePlan`; send nothing when the final plan equals the base.
- M2. Edits during a request form the next batch using its confirmed result as base. Explicit writes flush waiting edits first; deleting the channel discards waiting edits. Hiding the tab, pagehide and unmounting flush immediately.
- M3. Failure or CAS conflict rolls back to server state and shows one persistent `Could not save changes: <reason>` error toast.
- M4. The plan guide contains five numbered visual sections, a mini timeline, icon legend and an unsaved interactive gate with an `aria-live` caption.

**MUST NOT**

- N1. Passive saves MUST NOT disable controls or show pending or success toasts.

#### Scenario REQ-channel-038.S1: Batch and cancel quick changes

- **Proves**: M1, N1
- **Layers**: ut
- **Given** a confirmed plan
- **When** several passive changes occur within 250 ms
- **Then** one request carries the combined plan and its original base; if the changes cancel, no request is sent.

#### Scenario REQ-channel-038.S2: Chain and flush batches

- **Proves**: M2
- **Layers**: ut
- **Given** a passive request in flight
- **When** another edit is made
- **Then** exactly one subsequent request uses the first result as base.
- **When** an explicit write starts, the tab hides, pagehide fires or the page unmounts
- **Then** waiting changes flush immediately, and the explicit write builds on the confirmed result; deleting the channel discards waiting changes instead.

#### Scenario REQ-channel-038.S3: Recover a rejected batch

- **Proves**: M3, N1
- **Layers**: ut
- **Given** a passive batch rejected by the server or by CAS conflict
- **When** the request settles
- **Then** the server state returns and one persistent error toast names the reason, without a success toast.

#### Scenario REQ-channel-038.S4: Explore the visual guide

- **Proves**: M4
- **Layers**: ui
- **Given** the production plan guide is open
- **When** the owner explores its five sections and toggles its demo gate
- **Then** the mini timeline and icon legend explain the plan, the live caption changes and no plan is saved.

### REQ-channel-041: Shared drawer placement, motion and dismissal

- **v3 sources**: `[RULE-responsive]`, `[RULE-layers]`, `[RULE-drawer-motion]`, `[RULE-dialog-save]`, `[RULE-toast-place]`
- **Example map**:
  - **Rules**: DR1–DR10 apply to every editor, long explanation drawer and assistant motion.
  - **Examples**: A phone bottom sheet keeps a page gap; a right-edge editor slides while accepting keyboard input.
  - **Questions**: None.
- **Description**: Editors use responsive drawers with fixed header and footer, body scrolling, accessible motion and protected drafts; toast placement never hides its text or close button.
- **Checklist**: A6, B4, C4, E1, G5; passes docs/ui-checklist.md on `/channels` and `/channels/$channelId`.
- **MUST**:
  - M1. Editors use the placement, size and anatomy in DR2–DR4, with a body that alone scrolls.
  - M2. Drawers use the shared edge slide and overlay fade, with instantaneous reduced motion.
  - M3. Focus and keyboard controls work throughout entrance and rapid dismissal and reopening.
  - M4. Clean dismissal closes, dirty dismissal confirms, and saving cannot dismiss.
  - M5. Successful writes close, including refresh failure; error, conflict and partial save preserve draft and reason.
  - M6. Toast text and close button remain unobscured under DR9.
- **MUST NOT**:
  - N1. A drawer MUST NOT strand the overlay or focus during rapid dismissal and reopening.
  - N2. A failed or partial save MUST NOT discard the draft.

#### Scenario REQ-channel-041.S1: Entrance motion and first-frame focus

- **Proves:** M2, M3, N1
- **Layers:** web-e2e
- **Given** normal motion and a closed editor
- **When** the owner opens it and uses Tab and Escape before entrance completes, then rapidly reopens and presses Escape twice
- **Then** the drawer slides from its edge for about 240ms with the overlay fading, focus stays inside during entrance, keyboard actions work, and no overlay or focus is stranded after closing.

#### Scenario REQ-channel-041.S2: Reduced motion

- **Proves:** M2
- **Layers:** web-e2e
- **Given** reduced motion is requested
- **When** the owner opens and closes an editor, long explanation and assistant
- **Then** each appears and leaves immediately, and the assistant has no overlay or page shift.

#### Scenario REQ-channel-041.S3: Phone sheet and visible toast

- **Proves:** M1, M6
- **Layers:** web-e2e
- **Given** an editor with enough fields to overflow at 320px and 375px
- **When** it opens and a toast appears
- **Then** a full-width bottom sheet leaves a visible gap above it, its body alone scrolls between visible header and safe-area footer, and the toast text and close button remain visible in a band below the header.

#### Scenario REQ-channel-041.S4: Dismissal and save outcomes

- **Proves:** M4, M5, N2
- **Layers:** web-e2e
- **Given** a clean or dirty editor, including a save in flight
- **When** the owner closes via overlay, Escape or close, saves successfully with a failed refresh, or encounters failure, conflict or partial save
- **Then** clean close dismisses; dirty close offers `Discard changes` and `Keep editing`; saving prevents dismissal; confirmed success closes with page toast and focus restored; all failures retain the draft and explain the reason.

#### Scenario REQ-channel-041.S5: Desktop placement and toast clearance

- **Proves:** M1, M6
- **Layers:** web-e2e
- **Given** short-form and field-table editors at 768px, 1024px and 1440px
- **When** each opens and a toast is raised
- **Then** each drawer is right-aligned and full-height with respectively `md` or `xl` width, and at 1024px and above it leaves the top-left toast text and close button uncovered.
