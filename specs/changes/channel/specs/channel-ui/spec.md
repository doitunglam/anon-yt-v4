# Capability: Channel UI & Action Feedback

Terms in _italics_ are defined in `design.md` → Definitions. Web tests for these scenarios run the page against the stateful fake server in `apps/web/src/test/fake-channel-server.ts`, which applies the same state transitions as the API (partial updates, merges, `NOT_FOUND` after delete); they do not stub the transition a scenario is about.

## Requirements

### REQ-channel-013: Channels overview page with list and per-channel activity summary

- **v3 sources**: `[REQ-channel-activity]`, `[DES-activity-shown]`, `[REQ-easy-ui]`, `[REQ-action-feedback]`, `[RULE-entity-header]`
- **Description**: The web app provides a `/channels` overview page (linked from the top navigation shell) that lists all channels with a per-channel summary: channel name (link to `/channels/$channelId`), niche badge, lean description preview, output count, derived global status badge (`EntityStatusBadge`: `Needs you`, `Producing`, `Ready`, or `Setup` with the refusal reason reachable in a `HoverCard`/`Popover` with focus/tap equivalent), review mode summary (`N owner gates` or `Full vibe`), and custom fields count. When no channels exist, the empty state displays exactly `"No channels yet"` alongside the single creation form. Users can create a new channel from this page by providing Name, Niche (`Finance` or `Custom`), Language, and Lean Description.

**MUST**

- M1. Every channel is listed with name link, niche badge, output count, review summary, and one derived `EntityStatusBadge` (`Needs you` / `Producing` / `Ready` / `Setup`, with the plan refusal reachable when `Setup`).
- M2. Submitting the New channel form calls `channels.create` once with the trimmed inputs, shows the result in the list, and a toast confirms it.

**MUST NOT**

- N1. A channel whose `planValid` is `false` MUST NOT be shown as `Ready`.
- N2. Submitting the New channel form again while its create is _pending_ MUST NOT send a second `channels.create` (no duplicate channel).

#### Scenario REQ-channel-013.S1: Render channels overview with per-channel summary

- **Proves**: M1, N1
- **Layers**: ut, web-e2e, ui, visual
- **Given** two channels exist: `"Anon Analyst"` (finance, valid plan, 5 owner gates, idle) and `"Lab"` (custom, empty plan, `"No outputs"`, idle)
- **When** the owner navigates to `/channels`
- **Then** both channels are rendered with their niche badges, output counts, review summaries, and `EntityStatusBadge` (`Ready` for `"Anon Analyst"`, `Setup` for `"Lab"` with `"No outputs"` reachable on hover/focus/click)
- **And** `"Lab"` shows no `Ready` badge
- **And** clicking `"Anon Analyst"` navigates to `/channels/<id>`

#### Scenario REQ-channel-013.S2: Create a new channel from the overview page

- **Proves**: M2
- **Layers**: ut, web-e2e, ui
- **Given** the owner is on `/channels`
- **When** the owner submits the New channel form with Name `"Macro Watch"`, Niche `"finance"`, and Description `"Macro data explainers."`
- **Then** `channels.create` is called, the new channel appears in the list (or opens its detail view), and a toast confirms creation

#### Scenario REQ-channel-013.S3: Double-submitting the New channel form creates one channel

- **Proves**: N2
- **Layers**: ut, ui, visual
- **Given** the owner is on `/channels` and `channels.create` is held _pending_ by the server
- **When** the owner clicks `Create channel`, then clicks it again and presses Enter in the Name input
- **Then** `channels.create` has been called exactly once and the button shows `Creating…` and is disabled
- **When** the server answers
- **Then** the list shows exactly one `"Macro Watch"`

---

### REQ-channel-014: Channel detail page for managing description, output plan, review map, and custom fields

- **v3 sources**: `[DES-overview]`, `[DES-fields-shown-pages]`, `[REQ-clean-layers]`, `[REQ-easy-ui]`, `[RULE-entity-header]`, `[RULE-activity-zone]`, `[RULE-pipeline-steps]`, `[RULE-edit-in-modal]`
- **Description**: The `/channels/$channelId` detail page follows the entity page template:
  1. **Entity header (`EntityHeader`)**: channel name (`<h1>`), niche badge, one derived `EntityStatusBadge` (`Needs you` / `Producing` / `Ready` / `Setup`), `Edit channel` button (opens `Edit channel` `Modal`), and `Delete channel` control (in-place confirmation).
  2. **Activity zone**: rendered directly under the header only when production work is running, queued, waiting for owner, or failed; omitted completely when idle (no `"Nothing in production"` placeholder).
  3. **Outputs & review map**: displays the five steps in order as a vertical Mantine `Timeline` (Tabler `bullet` icon per step, step controls such as the Review Map `Owner` / `Auto` toggle in the item header, never numbered `1. 2. 3.`) with `@hello-pangea/dnd` drag-and-drop + keyboard + `Move up`/`Move down` row `Menu` reordering, per-output approver toggles (`Agent` / `You`), `Full vibe` indicator, plan validation problem badges, and `Add output` / `Salvage` controls.
  4. **Custom fields**: displays per-level field counts (`Channel`, `Series`, `Episode`) and opens a tabbed `Modal` editor to add, edit, remove (under heading `"Removed fields"`), restore, and `Add preset fields` (without offering `AI` as filled-by on the `Channel` tab).
  5. **Description & channel values**: read-only summary card displaying lean description, language, and active channel-level custom field values; editing happens in the `Edit channel` `Modal` opened from the header.

**MUST**

- M1. The page renders `EntityHeader`, the conditional Activity zone (absent when idle), and the three summary cards (`Outputs & review map` as a `Timeline`, `Custom fields`, and read-only `Description & channel values`).
- M2. Toggling a step's review calls `channels.setStepReview` with the next mode and the step then shows the server-confirmed mode.
- M3. Adding a channel-level field calls `channels.setFieldDefinitions`; filling its value in the `Edit channel` `Modal` calls `channels.setFieldValues` and the read-only Description card shows `"<label>: <value>"`.

**MUST NOT**

- N1. The Channel tab MUST NOT offer `AI` as filled-by.
- N2. When a write fails, the page MUST NOT show the attempted change as if it had happened (the step keeps its old mode).

#### Scenario REQ-channel-014.S1: Render the layered detail cards

- **Proves**: M1
- **Layers**: ut, web-e2e, ui, visual
- **Given** a finance channel with idle activity
- **When** the owner opens `/channels/<id>`
- **Then** `EntityHeader` (with `Ready` `EntityStatusBadge` and `Edit channel` button), `Outputs & review map` (`Timeline`), `Custom fields`, and read-only `Description & channel values` cards are shown, and the Activity zone is absent

#### Scenario REQ-channel-014.S2: Toggle a step review mode on the channel detail page

- **Proves**: M2
- **Layers**: ut, web-e2e, ui, visual
- **Given** the owner is viewing `/channels/<id>` for a finance channel
- **When** the owner toggles the `script` step review switch to `Auto`
- **Then** `channels.setStepReview` is called with `{ channelId, step: "script", mode: "auto" }` and the UI updates to show step `script` in `Auto` mode with all its outputs approved by `Agent`

#### Scenario REQ-channel-014.S3: Define a channel custom field and fill its value via Edit channel Modal

- **Proves**: M3, N1
- **Layers**: ut, web-e2e, ui, visual
- **Given** the owner is viewing `/channels/<id>`
- **When** the owner adds a channel-level text field `"Disclaimer"` in the Custom fields editor and saves
- **And** opens `Edit channel`, enters `"Not financial advice."` for `"Disclaimer"`, and saves
- **Then** `channels.setFieldDefinitions` and `channels.setFieldValues` are called and `"Disclaimer: Not financial advice."` is displayed on the read-only Description card
- **And** the Channel tab's filled-by select offers no `AI` option

#### Scenario REQ-channel-014.S4: A failed step toggle keeps showing the old mode

- **Proves**: N2
- **Layers**: ut, ui
- **Given** a finance channel whose `script` step is `Owner`, and the server rejects the next `setStepReview`
- **When** the owner toggles `script`
- **Then** an error toast is shown and the `script` toggle still reads `Owner`

---

### REQ-channel-015: Immediate asynchronous action feedback toasts

- **v3 sources**: `[REQ-action-feedback]`
- **Description**: Every asynchronous user action in the Channels UI (creating, updating, or deleting a channel; saving the output plan; toggling a step review mode; saving custom field definitions; saving custom field values) immediately displays a pending toast (e.g., `"Saving…"`) and then updates that toast to a success message (e.g., `"Saved"`) when it succeeds or an error message (e.g., `"Save failed: <reason>"`) when it fails.

**MUST**

- M1. Starting an action shows a _pending_ toast in the `role="status"` region before the request settles.
- M2. On success the same toast turns into the success message.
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
- **Then** the toast transitions to the success message and no pending toast remains

#### Scenario REQ-channel-015.S2: Failed action transitions toast to error with reason

- **Proves**: M3
- **Layers**: ut, web-e2e, ui, visual
- **Given** the owner is on `/channels/<id>` and submits an invalid 4-sentence description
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
- **When** the owner toggles a step review, changes salvage, adds a field, saves the description and the field value, and deletes the channel, one after another
- **Then** each action showed its pending toast while _pending_ and then its success toast

---

### REQ-channel-018: Pending owner actions on the detail page

- **v3 sources**: `[REQ-action-feedback]`, `[REQ-no-lost-work]`, `[REQ-easy-ui]`, `[RULE-activity-zone]`
- **Description**: Every write the owner starts on the detail page is _pending_ until the server answers. The page shows that, and it does not let a second write start on top of it.

**MUST**

- M1. While a write started from the detail page is _pending_, every control on that page that starts a write is disabled (the step review toggles, approver toggles, drag handles and row menu reorder/remove actions, salvage select, Add output and Save fields submits, `Edit channel` trigger / `Save description` inside the `Edit channel` Modal, and Delete channel), and the inputs of the `Edit channel` Modal form are read-only.
- M2. When the write settles, the controls are enabled again and the page shows the server's confirmed state.

**MUST NOT**

- N1. A second click on a control while a write is _pending_ MUST NOT send a second request.
- N2. A response that was read before a write committed MUST NOT replace, on screen, the state the write confirmed.

#### Scenario REQ-channel-018.S1: Double-clicking a step toggle sends one request

- **Proves**: M1, M2, N1
- **Layers**: ut, ui, visual
- **Given** a finance channel whose `script` step is `Owner`, and the server holds the next `setStepReview` _pending_
- **When** the owner clicks `Toggle script review` twice
- **Then** `channels.setStepReview` has been called once and the toggle is disabled
- **When** the server answers
- **Then** the toggle is enabled and reads `Auto`

#### Scenario REQ-channel-018.S2: Save description clicked twice while pending sends one update

- **Proves**: M1, N1
- **Layers**: ut, ui
- **Given** the owner edited the description and the server holds the next `channels.update` _pending_
- **When** the owner clicks `Save description` twice
- **Then** `channels.update` has been called once, `Save description` is disabled and the description input is read-only until the server answers

#### Scenario REQ-channel-018.S3: While a delete is pending no other write can start

- **Proves**: M1, N1
- **Layers**: ut, ui
- **Given** the server holds `channels.delete` _pending_
- **When** the owner confirms Delete channel and then clicks `Toggle script review` and `Save description`
- **Then** both are disabled and neither `setStepReview` nor `update` was called

#### Scenario REQ-channel-018.S4: A stale read does not overwrite a confirmed write

- **Proves**: M2, N2
- **Layers**: ut
- **Given** a `channels.get` refetch is in flight and the server holds its answer, which was read while `script` was `Owner`
- **When** the owner toggles `script` to `Auto`, the server confirms, and then the held `get` answer is delivered
- **Then** the page shows `script` as `Auto`, which is the server's state

---

### REQ-channel-019: Editor drafts versus server state

- **v3 sources**: `[REQ-no-lost-work]`, `[REQ-easy-ui]`, `[REQ-action-feedback]`, `[RULE-edit-in-modal]`
- **Description**: The `Edit channel` Modal form keeps a _draft_ per input (name, language, description, each active channel-level field) while the Modal is open (and across dirty close-confirm). An input is _dirty_ when its draft differs from the _base_ (the server value the draft started from); otherwise it is _clean_.

**MUST**

- M1. A _clean_ input shows the latest server value after every refetch.
- M2. A _dirty_ input keeps its draft across refetches and unrelated mutations.
- M3. A _dirty_ input whose server value changed since its _base_ shows `Changed elsewhere` next to it.
- M4. After a successful save every input shows the saved (server-normalized) value and is _clean_.
- M5. Save sends only _dirty_ inputs: `channels.update` gets only the dirty metadata fields and is not called when none is dirty; `channels.setFieldValues` gets only the dirty value keys and is not called when none is dirty.
- M6. When a save fails, every draft stays; pressing Save again sends the same drafts.
- M7. When `channels.update` succeeds and `channels.setFieldValues` fails, the page shows the saved metadata as _clean_, keeps the value drafts _dirty_, and the toast reads `Save failed: <reason>`.
- M8. Opening another channel re-initializes every input from that channel.
- M9. When the channel no longer exists (`NOT_FOUND` on refetch), the page shows `Channel not found` and no editor.
- M10. After a save (whole or partial), every part the save did not write (the header, the other inputs, the output plan, the review map) shows the latest server state the page has: a refetch that arrived while the save was _pending_ is kept, and the page never puts the copy of the channel it had when Save was clicked back on screen.
- M11. After any confirmed write the page shows, for every part, the server state that write returned or a read of the channel made after it was confirmed; a write whose response does not carry the whole channel (`setFieldValues`) is followed by a re-read of the channel.
- M12. When that re-read fails after `setFieldValues` was confirmed, the toast reads `Saved, but refresh failed: <reason>`; the saved value inputs show the values the `setFieldValues` response returned and are _clean_, and the page re-reads the channel again later (the channel query is invalidated).

**MUST NOT**

- N1. A refetch MUST NOT overwrite a _dirty_ draft.
- N2. Save MUST NOT send an input the owner did not change (so it never reverts another tab's change).
- N3. A failed save MUST NOT clear or change any draft.
- N4. After a partial failure the page MUST NOT show the pre-save metadata.
- N5. The page MUST NOT keep showing editors for a channel that was deleted.
- N6. A save MUST NOT replace, on screen, newer server data for parts it did not write with the click-time copy of the channel (no stale snapshot over a newer refetch).
- N7. After a confirmed write the page MUST NOT keep showing a part as it was before a change that was committed elsewhere before that write (for example the old name after another tab renamed the channel), even when no refetch happened in between.
- N8. A confirmed write MUST NOT be reported as failed (no `Save failed` toast, no _dirty_ draft kept for a saved input) because the read that follows it failed.

#### Scenario REQ-channel-019.S1: Unsaved edits survive refetches and unrelated mutations

- **Proves**: M2, N1
- **Layers**: ut, web-e2e
- **Given** the owner typed `"Unsaved draft edit."` into the description
- **When** an unrelated mutation (step review toggle) and a refetch happen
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
- **Given** the owner has `ch_1` open and has not edited the form
- **When** another tab changes the name to `"Renamed Elsewhere"` and the description to `"Changed elsewhere."`, and the page refetches
- **Then** the name and description inputs show the new values

#### Scenario REQ-channel-019.S4: A dirty input shows that the server value changed

- **Proves**: M3, N1
- **Layers**: ut, web-e2e, ui, visual
- **Given** the owner typed `"My draft."` into the description
- **When** another tab changes the description to `"Their version."` and the page refetches
- **Then** the input still shows `"My draft."` and `Changed elsewhere` is shown for the description

#### Scenario REQ-channel-019.S5: Save sends only what the owner changed

- **Proves**: M5, N2
- **Layers**: ut, web-e2e
- **Given** `ch_1` with channel fields `"Tagline"` (`"Follow the money"`) and `"Sign-off"` (`"Stay curious"`), and the owner edits only the description and `"Tagline"`
- **When** another tab changes the name to `"Renamed Elsewhere"` and `"Sign-off"` to `"Their sign-off"`, and then the owner clicks `Save description`
- **Then** `channels.update` was called with `{ channelId, description }` only and `channels.setFieldValues` with `{ tagline }` only
- **And** the server still has name `"Renamed Elsewhere"` and `"Sign-off"` `"Their sign-off"`
- **When** the owner clicks `Save description` again without editing
- **Then** neither `channels.update` nor `channels.setFieldValues` is called again

#### Scenario REQ-channel-019.S6: A failed save keeps the draft and Save again retries it

- **Proves**: M6, N3
- **Layers**: ut, ui
- **Given** the owner typed `"Draft to keep."` and the server holds the next `channels.update` _pending_
- **When** a refetch happens while it is pending, and the server then rejects it with `"Database unavailable"`
- **Then** the description input still shows `"Draft to keep."` and the toast reads `Save failed: Database unavailable`
- **When** the owner clicks `Save description` again and the server accepts it
- **Then** the second `channels.update` carried `description: "Draft to keep."` and the input is _clean_

#### Scenario REQ-channel-019.S7: Partial failure shows what was saved and keeps what was not

- **Proves**: M7, N4
- **Layers**: ut
- **Given** the owner edited the name to `"New Name"` and `"Tagline"` to `"New tagline"`, and the server will reject `setFieldValues` with `"Values store down"`
- **When** the owner clicks `Save description`
- **Then** the header shows `"New Name"` and the name input is _clean_
- **And** the `"Tagline"` input still shows `"New tagline"` and the toast reads `Save failed: Values store down`

#### Scenario REQ-channel-019.S9: A values-only save keeps the newer state read while it was pending

- **Proves**: M1, M4, M10, N6
- **Layers**: ut
- **Given** `ch_1` named `"Anon Analyst"` with channel field `"Tagline"` (`"Follow the money"`), the owner edits only `"Tagline"` to `"New tagline"`, and the server holds the next `channels.setFieldValues` _pending_
- **When** the owner clicks `Save description`, another tab renames the channel to `"Renamed Elsewhere"` and sets its description to `"Changed elsewhere."`, and the page refetches (the clean name input shows `"Renamed Elsewhere"`)
- **And** the server then confirms the save
- **Then** the toast reads `Saved`, the `"Tagline"` input shows `"New tagline"` and is _clean_
- **And** the header and the name input show `"Renamed Elsewhere"` and the description input `"Changed elsewhere."`, never `"Anon Analyst"` again

#### Scenario REQ-channel-019.S10: After a confirmed save the page shows the server state, not a stale copy

- **Proves**: M4, M11, N7
- **Layers**: ut
- **Given** `ch_1` named `"Anon Analyst"` with channel field `"Tagline"`; another tab renames it to `"Renamed Elsewhere"` on the server and this page does not refetch
- **When** the owner edits only `"Tagline"` to `"New tagline"`, clicks `Save description`, and the server confirms
- **Then** the toast reads `Saved` and the `"Tagline"` input shows `"New tagline"` and is _clean_
- **And** the header and the name input show `"Renamed Elsewhere"`, not `"Anon Analyst"`
- **When** another tab renames the channel to `"Second Rename"` (no refetch) and the owner toggles `script` review, and the server confirms
- **Then** the header shows `"Second Rename"`

#### Scenario REQ-channel-019.S8: A channel deleted elsewhere shows Not found

- **Proves**: M9, N5
- **Layers**: ut, web-e2e, ui, visual
- **Given** the owner has `ch_1` open, once with a _clean_ form and once with a _dirty_ description
- **When** another tab deletes `ch_1` and the page refetches
- **Then** the page shows `Channel not found` and no `Save description` button
- **Given** the owner's save of a _dirty_ description is _pending_
- **When** another tab deletes `ch_1` and the server then answers the save with `NOT_FOUND`
- **Then** the page shows `Channel not found` and no `Save description` button

#### Scenario REQ-channel-019.S11: A failed re-read after a confirmed values save is not shown as a failed save

- **Proves**: M12, N8
- **Layers**: ut
- **Given** `ch_1` with channel field `"Tagline"` (`"Follow the money"`), the owner edits only `"Tagline"` to `"New tagline"`, and the server will fail the next `channels.get` with `"Network down"`
- **When** the owner clicks `Save description` and the server confirms `setFieldValues`
- **Then** the toast reads `Saved, but refresh failed: Network down` and no toast reads `Save failed`
- **And** the `"Tagline"` input shows `"New tagline"` and is _clean_: clicking `Save description` again sends nothing
- **And** the server stores `tagline: "New tagline"`

---

### REQ-channel-026: Channel pages are responsive and use registry identities

- **v3 sources**: `[RULE-responsive]`, `[RULE-ux-checklist]`, `[REQ-easy-ui]`, `[REQ-action-feedback]`
- **Description**: `/channels` and `/channels/$channelId` render mobile-first with Mantine UI across `320px`–`1440px` viewports, expose `data-status` on toasts, use only predefined identities from `specs/changes/channel/ui-ids.md` (`apps/web/src/shared/ui/test-ids.ts`), and pass `docs/ui-checklist.md`.

**MUST**

- M1. At `320px` viewport width, `/channels` and `/channels/$channelId` render with zero horizontal overflow (`document.documentElement.scrollWidth <= window.innerWidth`).
- M2. Below `768px` (`< sm`), the primary navigation is collapsed behind the `Toggle navigation` burger button and closes automatically when a navigation link is selected.
- M3. Below `768px` (`< sm`), editor overlays (`Add output`, `Custom fields`, `Edit channel`) render full-screen (`fullScreen` modal).
- M4. Below `768px` (`< sm`), interactive controls (buttons, nav links, burger, icon buttons) have touch targets of at least `44×44px` (height and width `>= 44px`).
- M5. Every toast in the `role="status"` region exposes `data-status` equal to `pending`, `success`, or `error`, and every test-targeted element uses an identity from `specs/changes/channel/ui-ids.md` (`apps/web/src/shared/ui/test-ids.ts`).
- M6. Both `/channels` and `/channels/$channelId` pass `docs/ui-checklist.md` across `320px`/`375px`, `768px`, and `1440px` viewports in light and dark colour schemes.

**MUST NOT**

- N1. Neither `/channels` nor `/channels/$channelId` may cause horizontal scrolling (`scrollWidth > innerWidth`) at `320px`.
- N2. Below `768px`, the mobile navigation drawer MUST NOT remain open after the owner selects a navigation link.
- N3. Web tests MUST NOT locate elements by CSS class names, `#id`, or tag/DOM structure (`nth-child`, `locator('h2')`), and MUST NOT use identities absent from `specs/changes/channel/ui-ids.md`.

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
- **Given** the owner is on `/channels/<id>` at a `375×667` viewport (below `768px`)
- **When** the owner opens `Add output` or `Edit custom fields`
- **Then** the `Modal` dialog renders full-screen covering the viewport width and height

#### Scenario REQ-channel-026.S4: Touch targets are at least 44px below 768px

- **Proves**: M4
- **Layers**: web-e2e
- **Given** the viewport width is `375×667` (below `768px`)
- **When** the owner views `/channels` and `/channels/<id>`
- **Then** the `Toggle navigation` burger, primary action buttons, and navigation links each have a bounding box of at least `44×44px`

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

---

### REQ-channel-027: Hover feedback and progressive-disclosure layers on Channel pages

- **v3 sources**: `[REQ-hover-feedback]`, `[DES-hover-pointer]`, `[DES-clickable-card]`, `[DES-badge-button]`, `[RULE-layers]`, `[RULE-hover-feedback]`
- **Description**: Every clickable element on `/channels` and `/channels/$channelId` answers the pointer and keyboard (`ClickableCard`, `BadgeButton`, `IconAction`), and secondary, truncated, and long-list content uses Mantine's progressive-disclosure layers (`Tooltip`, `HoverCard`, `Popover`, `Collapse`, `Tabs`, `Modal`) per `docs/ui-guide.md` §8–§9 while preserving Stage 1 behaviour and the in-place delete flow.

**MUST**

- M1. Every clickable element on `/channels` and `/channels/$channelId` (`ClickableCard`, `BadgeButton`, `IconAction`, and stock buttons/links) answers pointer hover with `cursor: pointer` and a computed style change (`background-color`, `border-color`, or `box-shadow`) distinct from its rest state.
- M2. Every interactive control shows a visible `:focus-visible` ring on keyboard `Tab` navigation without being obscured.
- M3. Icon-only buttons (`ColorSchemeToggle`, `Move up`, `Move down`, `Remove`, `Details for {outputName}`) use `IconAction` (`ActionIcon` + `Tooltip`) whose tooltip opens on hover AND on keyboard focus, stays hoverable/persistent, and closes on `Escape`.
- M4. Truncated channel descriptions on `/channels` expose their full text in a `HoverCard` that opens on hover AND on keyboard focus, is hoverable, and closes on `Escape` (WCAG 2.2 SC 1.4.13); full description remains reachable on `/channels/$channelId` for touch.
- M5. Secondary details on `/channels/$channelId` (`outputDetailsPopover` for output brief and checklist count; `customFieldLevelPopover` for level field labels) open in a `Popover` on click/tap, close on `Escape`, and return focus to their trigger.
- M6. Long lists (> 3 items) in `CustomFieldsModal` and `DescriptionCard` (`channelSummaryBox`) collapse behind a `Collapse` toggle showing the exact hidden count (`"Show N more"` / `"Show less"`).
- M7. Both `/channels` and `/channels/$channelId` pass `docs/ui-checklist.md` on `/channels` and `/channels/$channelId` in light and dark schemes across `375×667` and `1440×900` viewports.

**MUST NOT**

- N1. A clickable card, badge button, or icon action MUST NOT have an identical rest and hover computed style (`background-color`, `border-color`, `box-shadow`) or a non-pointer cursor.
- N2. Hover layers (`Tooltip`, `HoverCard`) MUST NOT disappear when the pointer moves onto them or fail to close on `Escape`.
- N3. Lists exceeding 3 items in `CustomFieldsModal` or `DescriptionCard` (`channelSummaryBox`) MUST NOT render all items flat without a `Collapse` toggle showing the hidden count.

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

#### Scenario REQ-channel-027.S3: IconAction tooltips and BadgeButton hover feedback on /channels/$channelId and header

- **Proves**: M1, M2, M3, N1, N2
- **Layers**: ui, web-e2e
- **Given** the owner is on `/channels/<id>` for a channel with outputs
- **When** the pointer hovers over `UI.colorSchemeToggle` or `UI.removeOutputButton(name)` (or keyboard `Tab` focuses it)
- **Then** its computed `cursor` is `pointer`, its computed style differs from rest, and its `Tooltip` (`role="tooltip"`) becomes visible with the action label
- **When** `Escape` is pressed
- **Then** the tooltip closes
- **When** the pointer hovers over `TID.outputApproverButton` (`BadgeButton`)
- **Then** its computed `cursor` is `pointer` and its computed `background-color` differs from rest

#### Scenario REQ-channel-027.S4: Popover layers for output details and custom-field level summaries on /channels/$channelId

- **Proves**: M5, M7, N2
- **Layers**: ui, web-e2e
- **Given** the owner is on `/channels/<id>` for a channel with outputs and custom fields
- **When** the owner clicks `UI.outputDetailsButton(outputName)`
- **Then** `TID.outputDetailsPopover` opens showing the output brief and checklist count, and pressing `Escape` closes it and returns focus to `UI.outputDetailsButton(outputName)`
- **When** the owner clicks `UI.customFieldLevelButton("Channel", count)`
- **Then** `TID.customFieldLevelPopover` opens listing the channel-level field labels, and pressing `Escape` closes it and returns focus to the trigger
- **And** the rendered page passes `docs/ui-checklist.md` on `/channels/$channelId`

#### Scenario REQ-channel-027.S5: Collapse toggles with item counts for long custom-field lists and summary rows

- **Proves**: M6, M7, N3
- **Layers**: ui, web-e2e
- **Given** a channel has 5 active channel-level custom fields with values
- **When** the owner views `DescriptionCard` (`TID.channelSummaryBox`) on `/channels/<id>`
- **Then** only the first 3 summary rows are visible initially and `UI.showMoreSummaryButton(2)` (`"Show 2 more"`) is shown
- **When** the owner clicks `"Show 2 more"`
- **Then** all 5 summary rows are visible and the toggle updates to `UI.showLessFieldsButton` (`"Show less"`)
- **When** the owner opens `CustomFieldsModal`
- **Then** only the first 3 active fields are visible initially behind `UI.showMoreFieldsButton(2)` (`"Show 2 more"`), and clicking it reveals all 5 fields
- **And** the rendered page passes `docs/ui-checklist.md` on `/channels/$channelId`

---

### REQ-channel-028: Entity header and derived channel status badge

- **v3 sources**: `[RULE-entity-header]`
- **Description**: `/channels/$channelId` begins with one shared `EntityHeader` (`Title`, niche type badge, one derived `EntityStatusBadge`, and entity actions: `Edit channel` → Modal, `Delete channel` → confirm in place). `/channels` list cards reuse the exact same `EntityStatusBadge` and shared status→colour map (`Needs you` yellow when `waitingCount > 0`, `Producing` blue when `activity.producing`, `Ready` teal when `planValid` and idle, `Setup` red when `!planValid`). For `Setup`, the plan refusal text stays reachable in a `HoverCard`/`Popover` on `EntityStatusBadge` with keyboard focus and tap parity.

**MUST**

- M1. `EntityHeader` on `/channels/$channelId` renders the channel `<h1>` title, niche badge, **one** derived `EntityStatusBadge` (`Needs you` / `Producing` / `Ready` / `Setup`), `Edit channel` button, and `Delete channel` button.
- M2. `EntityStatusBadge` derives status in priority order: `Needs you` (`waitingCount > 0`) > `Producing` (`activity.producing`) > `Ready` (`planValid`) > `Setup` (`!planValid`), with no new storage.
- M3. Both `/channels` list cards and `/channels/$channelId` `EntityHeader` use the same `EntityStatusBadge` component and shared status→colour map.
- M4. When status is `Setup`, the plan refusal message is reachable via `HoverCard`/`Popover` on `EntityStatusBadge` (hover, keyboard focus, and click/tap).

**MUST NOT**

- N1. A channel page or card MUST NOT show two competing status badges (e.g. separate readiness and activity badges).
- N2. A `Setup` badge MUST NOT hide its refusal text from keyboard or touch users.

#### Scenario REQ-channel-028.S1: Derived channel status priority and shared EntityStatusBadge

- **Proves**: M1, M2, M3, N1
- **Layers**: ut, ui, web-e2e, visual
- **Given** channels in four derived states: `waitingCount: 2` (`Needs you`), `producing: true, waitingCount: 0` (`Producing`), `planValid: true` idle (`Ready`), and `planValid: false` idle (`Setup`)
- **When** the owner views `/channels` and `/channels/<id>` for each
- **Then** each shows exactly one `EntityStatusBadge` with the matching label and colour role (`yellow`, `blue`, `teal`, `red`)

#### Scenario REQ-channel-028.S2: Setup status badge exposes plan refusal on hover, focus, and tap

- **Proves**: M4, N2
- **Layers**: ut, ui, web-e2e
- **Given** a custom channel with an empty plan (`planRefusal: "No outputs"`)
- **When** the owner hovers, focuses, or clicks/taps `TID.statusBadge` (`Setup`) on `/channels` or `/channels/<id>`
- **Then** `"No outputs"` is visible in the badge's `HoverCard`/`Popover` and dismisses on `Escape`

---

### REQ-channel-029: Conditional activity zone under entity header

- **v3 sources**: `[RULE-activity-zone]`
- **Description**: Live production work (running, queued, waiting-for-owner, or failed, showing task name, step, and recovery action) renders in an activity zone directly under `EntityHeader` on `/channels/$channelId`. When nothing is running, queued, waiting, or failed, the activity zone is not rendered at all (no `"Nothing in production"` placeholder).

**MUST**

- M1. When `activity.producing` is `true` or `activity.waitingCount > 0` (or active/failed work is present), the activity zone renders directly below `EntityHeader` with the task name, step, and recovery action.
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
- **Then** `TID.activityZone` appears directly under `EntityHeader` showing the task name, step, and recovery action

---

### REQ-channel-030: Ordered pipeline Timeline and drag-and-drop output reordering

- **v3 sources**: `[RULE-pipeline-steps]`, `[REQ-channel-006]`, `[REQ-channel-022]`
- **Description**: `Outputs & review map` renders the five fixed episode steps (`topic`, `investigation`, `script`, `material`, `assembly`) as a vertical Mantine `Timeline` (each step item has a Tabler icon `bullet`, step name, and step controls such as the Review Map `Owner`/`Auto` toggle in `title`; never a numbered `1. 2. 3.` list). Output items are reorderable via `@hello-pangea/dnd` with an `IconGripVertical` drag handle (`IconAction`), keyboard DnD (`Space` + arrows), and a non-drag `Move up`/`Move down` alternative in each row's `Menu`. Kinds fixed to a step drop only within that step; `'any'`-step kinds (`document`) may move between steps. Reorders persist via `channels.updateOutputPlan` with `basePlan` CAS, show the pending toast, and roll back to server order on error or `CONFLICT`.

**MUST**

- M1. The five steps render as a vertical Mantine `Timeline` with a Tabler icon `bullet` per step and the step name + Review Map toggle in the item header.
- M2. Every output item exposes a drag handle (`UI.dragOutputHandle(outputName)`) supporting pointer and keyboard (`Space` + arrow keys) DnD, plus a row `Menu` (`UI.outputActionsMenu(outputName)`) with `Move up` and `Move down` actions.
- M3. Fixed-step kinds drop only inside their own step; `'any'`-step kinds (`document`) can move between steps.
- M4. Dropping or invoking `Move up`/`Move down` sends `channels.updateOutputPlan` with `basePlan` through `useActionToast` and persists the new order.
- M5. When the reorder write fails or returns `CONFLICT`, the UI restores the server-confirmed order and shows the error toast.

**MUST NOT**

- N1. Steps MUST NOT be rendered as a numbered list (`"1. Topic"`, `"2. Investigation"`, etc.).
- N2. An output item of a fixed-step kind MUST NOT be dropped into another step.
- N3. A failed or conflicted reorder MUST NOT leave an unsaved order on screen as if saved.

#### Scenario REQ-channel-030.S1: Render five steps as a vertical Timeline without numbering

- **Proves**: M1, N1
- **Layers**: ut, ui, web-e2e, visual
- **Given** a finance channel
- **When** the owner views `Outputs & review map` on `/channels/<id>`
- **Then** all five steps render inside a Mantine `Timeline` with Tabler `bullet` icons and step review toggles in their headers, and no `"1. "` / `"2. "` step numbering

#### Scenario REQ-channel-030.S2: Reorder outputs via drag-and-drop, keyboard, and row Menu Move up/down

- **Proves**: M2, M4
- **Layers**: ut, ui, web-e2e
- **Given** a finance channel whose `assembly` step lists `Video`, `Package`, `Thumbnail A`, `Thumbnail B`, `Shorts`
- **When** the owner reorders `Thumbnail B` before `Thumbnail A` using drag-and-drop (or keyboard `Space` + `ArrowUp` on `UI.dragOutputHandle("Thumbnail B")`, or `Move up` in `UI.outputActionsMenu("Thumbnail B")`)
- **Then** `channels.updateOutputPlan` is called with `basePlan` and the new order, a pending toast settles to saved, and `Thumbnail B` stays before `Thumbnail A`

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

---

### REQ-channel-032: Edit channel Modal with read-only summary card and dirty-close confirmation

- **v3 sources**: `[RULE-edit-in-modal]`, `[REQ-channel-019]`
- **Description**: On `/channels/$channelId`, `Description & channel values` is a read-only summary card; channel properties (`Channel name`, `Language`, `Channel description`, and active channel-level custom field values) are edited exclusively inside the `Edit channel` `Modal` (`fullScreen` below `sm`) opened from `Edit channel` in `EntityHeader`. Inside the Modal, all `REQ-channel-019` draft/server/dirty/conflict rules apply. Closing the Modal via Cancel or `Escape` when no draft is dirty closes immediately; closing with a dirty draft confirms in place (`Discard changes` / `Keep editing`) before discarding.

**MUST**

- M1. `Description & channel values` on `/channels/$channelId` renders read-only text and field values with no inline form inputs or `Save description` button.
- M2. Clicking `Edit channel` in `EntityHeader` opens `UI.editChannelModal` (`fullScreen` below `sm`) with `Channel name`, `Language`, `Channel description`, and active channel-level custom field inputs managed by `@mantine/form`.
- M3. Inside `UI.editChannelModal`, `REQ-channel-019` clean/dirty/refetch/`Changed elsewhere`/partial-save rules hold; saving closes or syncs cleanly and updates the read-only summary card.
- M4. Closing `UI.editChannelModal` with a dirty draft prompts in place with `Discard changes` and `Keep editing`; `Keep editing` preserves the dirty draft, and `Discard changes` discards it and closes the Modal.

**MUST NOT**

- N1. `/channels/$channelId` MUST NOT render inline edit inputs for channel name, language, description, or channel field values outside `UI.editChannelModal`.
- N2. Closing `UI.editChannelModal` with a dirty draft MUST NOT silently discard unsaved edits without confirmation.

#### Scenario REQ-channel-032.S1: Description card is read-only and Edit channel opens the Modal

- **Proves**: M1, M2, N1
- **Layers**: ut, ui, web-e2e, visual
- **Given** a finance channel with channel-level custom fields
- **When** the owner opens `/channels/<id>`
- **Then** `Description & channel values` shows read-only values and no form inputs
- **When** the owner clicks `Edit channel`
- **Then** `UI.editChannelModal` opens with `Channel name`, `Language`, `Channel description`, and channel field inputs

#### Scenario REQ-channel-032.S2: Closing Edit channel Modal with dirty draft confirms in place

- **Proves**: M4, N2
- **Layers**: ut, ui, web-e2e
- **Given** the owner opened `UI.editChannelModal` and edited `Channel description`
- **When** the owner clicks `Cancel` or presses `Escape`
- **Then** an in-place confirmation appears with `Discard changes` and `Keep editing`
- **When** the owner clicks `Keep editing`
- **Then** the Modal stays open with the dirty draft intact
- **When** the owner closes again and clicks `Discard changes`
- **Then** the Modal closes and the channel's read-only card shows the unchanged server description

#### Scenario REQ-channel-032.S3: Saving in Edit channel Modal updates the read-only summary card

- **Proves**: M3
- **Layers**: ut, ui, web-e2e
- **Given** the owner opened `UI.editChannelModal`
- **When** the owner updates `Channel description` and clicks `Save description`
- **Then** `channels.update` succeeds, the toast settles to saved, and the read-only `Description & channel values` card displays the updated description
