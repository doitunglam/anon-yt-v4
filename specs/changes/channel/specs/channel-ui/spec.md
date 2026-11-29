# Capability: Channel UI & Action Feedback

## Requirements

### REQ-channel-013: Channels overview page with list and per-channel activity summary

- **v3 sources**: `[REQ-channel-activity]`, `[DES-activity-shown]`
- **Description**: The web app provides a `/channels` overview page (linked from the top navigation shell) that lists all channels with a per-channel summary: channel name (link to `/channels/$channelId`), niche badge, lean description preview, output count, plan readiness badge (ready vs refusal reason), review mode summary (`N owner gates` or `Full vibe`), custom fields count, and minimal activity summary (`Producing` / `Idle` and waiting-for-owner count). Users can create a new channel from this page by providing Name, Niche (`Finance` or `Custom`), Language, and Lean Description.

#### Scenario: Render channels overview with per-channel summary

- **Given** two channels exist: `"Anon Analyst"` (finance, valid plan, 5 owner gates, idle) and `"Lab"` (custom, empty plan, `"No outputs"`, idle)
- **When** the owner navigates to `/channels`
- **Then** both channels are rendered with their niche badges, output counts, plan readiness status (`Ready` vs `No outputs`), review summary, and activity state (`Idle`)
- **And** clicking `"Anon Analyst"` navigates to `/channels/<id>`

#### Scenario: Create a new channel from the overview page

- **Given** the owner is on `/channels`
- **When** the owner submits the New channel form with Name `"Macro Watch"`, Niche `"finance"`, and Description `"Macro data explainers."`
- **Then** `channels.create` is called, the new channel appears in the list (or opens its detail view), and a toast confirms creation

---

### REQ-channel-014: Channel detail page for managing description, output plan, review map, and custom fields

- **v3 sources**: `[DES-overview]`, `[DES-fields-shown-pages]`, `[REQ-clean-layers]`
- **Description**: The `/channels/$channelId` detail page presents layered cards for a single channel:
  1. **Header**: channel name, niche badge, plan readiness badge, and Delete channel control (with confirmation).
  2. **Now / Activity**: minimal activity summary showing `"Nothing in production"` when idle.
  3. **Outputs & Review Map**: displays the five steps in order with each step's output types, approver badges (`Agent` / `You`), per-step Review Map toggle (`Owner` / `Auto`), `Full vibe` indicator, and plan validation problems as destructive badges; provides controls to add, edit, remove output types, toggle per-output approvers, and change salvage mode.
  4. **Custom Fields**: displays per-level field counts (`Channel`, `Series`, `Episode`) and a tabbed editor to add, edit, and remove definitions (without offering `AI` as filled-by on the `Channel` tab).
  5. **Description & Channel Values**: displays lean description, language, and active channel-level custom field values with an edit form to update both metadata and channel field values.

#### Scenario: Toggle a step review mode and edit an output type on the channel detail page

- **Given** the owner is viewing `/channels/<id>` for a finance channel
- **When** the owner toggles the `script` step review switch to `Auto`
- **Then** `channels.setStepReview` is called with `{ channelId, step: "script", mode: "auto" }` and the UI updates to show step `script` in `Auto` mode with all its outputs approved by `Agent`

#### Scenario: Define a channel custom field and fill its value on the channel detail page

- **Given** the owner is viewing `/channels/<id>`
- **When** the owner adds a channel-level text field `"Disclaimer Tagline"` in the Custom Fields editor and saves
- **And** enters `"Not financial advice."` for `"Disclaimer Tagline"` in the Description & Channel Values editor and saves
- **Then** `channels.setFieldDefinitions` and `channels.setFieldValues` are called and `"Disclaimer Tagline: Not financial advice."` is displayed on the Description card

---

### REQ-channel-015: Immediate asynchronous action feedback toasts

- **v3 sources**: `[REQ-action-feedback]`
- **Description**: Every asynchronous user action in the Channels UI (creating, updating, or deleting a channel; saving the output plan; toggling a step review mode; saving custom field definitions; saving custom field values) immediately displays a pending toast (e.g., `"Saving…"`) and then updates that toast to a success message (e.g., `"Saved"`) when it succeeds or an error message (e.g., `"Save failed: <reason>"`) when it fails.

#### Scenario: Action shows pending toast then settles to success

- **Given** the owner is on `/channels/<id>` and edits the channel description
- **When** the owner clicks Save while the `channels.update` request is in flight
- **Then** an accessible toast immediately displays `"Saving…"`
- **When** the `channels.update` request resolves
- **Then** the toast transitions to `"Saved"`

#### Scenario: Failed action transitions toast to error with reason

- **Given** the owner is on `/channels/<id>` and submits an invalid 4-sentence description
- **When** the `channels.update` request rejects with a validation error
- **Then** the toast transitions from `"Saving…"` to an error message containing `"Save failed"` and the server's reason
