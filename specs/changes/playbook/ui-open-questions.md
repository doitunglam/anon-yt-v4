# Playbook UI open product questions

Only real product decisions are listed below. Each includes options and a recommendation for the coordinator to decide.

## Q1. Header `Channel` switcher (`UI.channelSwitcher`, D15) destination from Playbook routes

Playbook is global (`REQ-playbook-001`), so `UI.channelSwitcher` does not filter `/playbook` or `/playbook/$moveId`. When the owner picks a channel in `UI.channelSwitcher` while on `/playbook` or `/playbook/$moveId`, what should happen?

- **Option A (Recommended):** Persist the selected channel and navigate to `/channels/$channelId` — identical to D15's rule for the other global pages (`Channels` list and `Jobs`).
- **Option B:** Persist the selected channel in place and stay on the Playbook route (only enabling the sidebar `Series` link without navigating).

**Reason:** Option A keeps `UI.channelSwitcher` behaviour 100% consistent across all global routes (`Channels`, `Playbook`, `Jobs`) and avoids surprising a user who picked a channel expecting to open it.

## Q2. Post-submit outcome of `Test scene need` (`EditorModal`) for `pulled` vs `created`

`playbook.resolveSceneNeed` returns either `outcome: "pulled"` (existing move + `suggestedVariant`) or `outcome: "created"` (brand-new `proposed` move now `building`).

- **Option A (Recommended):**
  - On `created`: close modal, show page toast `Move created`, and navigate directly to `/playbook/$moveId` so the owner sees the live build immediately (`RULE-dialog-save` creation/trigger class).
  - On `pulled`: close modal, show page toast `Move matched`, stay on `/playbook` with a compact focused `Matched move` banner displaying `matchedMove.name`, `v<n>`, `suggestedVariant` in `Code`, and an `Open move` link (preserving `REQ-playbook-013` M3 and letting the owner see `suggestedVariant` before navigating).
- **Option B:** Navigate directly to `/playbook/$moveId` for both `pulled` and `created` (losing visibility of `suggestedVariant` and `candidates` unless passed via URL search params).
- **Option C:** Keep the `Test scene need` modal open to display the `pulled` result inside the modal.

**Reason:** Option A honours both `RULE-dialog-save` (trigger/creation modals close on success) and `REQ-playbook-013` M3 (displaying the pulled match and `suggestedVariant` with a link to open the move).

## Q3. Displaying both `status` (`proposed`/`approved`/`rejected`) and `buildStatus` (`idle`/`building`/`ready`/`failed`)

A `MoveVersion` has two status dimensions, whereas `Channel` and `Series` have one. How should they render under `RULE-token-forms` (dot pills, zero pill soup)?

- **Option A (Recommended):** Render the primary lifecycle `EntityStatusBadge` (`Proposed`, `Approved`, `Rejected`), and render a second dot pill (`TID.moveBuildStatusBadge`: `Idle`, `Building`, `Ready`, `Failed`) **only** when `status === 'proposed'` (on `approved` or `rejected`, `buildStatus` is redundant so only one pill shows).
- **Option B:** Collapse both into a single derived label (`Proposed · Idle`, `Building`, `Ready for review`, `Build failed`, `Approved`, `Rejected`).

**Reason:** Option A keeps the exact canonical vocabulary from `REQ-playbook-014` (`Proposed`, `Approved`, `Rejected`, `Building`, `Ready`, `Failed`) while eliminating redundant `Approved + Ready` / `Rejected + Idle` double-pills on settled versions.

## Q4. `Reject` confirmation — in-place confirm vs optional rejection note

`playbook.rejectVersion` accepts an optional `note` (`RejectMoveVersionInputSchema`), while `C3` / `D12` / `P2-R1` mandate that destructive actions confirm in place (`Confirm reject` + `Cancel`), never in a confirmation `Modal`.

- **Option A (Recommended):** Confirm `Reject` **in place** (`Reject` → `Confirm reject` + `Cancel`, no modal, no note input in Stage 3), matching `Delete channel…` and `Delete series…`.
- **Option B:** Open a `Reject version` `EditorModal` with an optional `Rejection note` textarea.

**Reason:** Option A strictly obeys `C3` / `D12` / `P2-R1` and matches the current Stage 3 UI (which already sends `rejectVersion({ versionId })` with no note).

## Q5. `Add move use` modal fields — `cutRef + variant` vs per-slot custom fills

`PlaybookDetailPage.tsx` currently creates a `MoveUse` from `Cut ref` + `Variant` (auto-populating `fills` and `anchors` from `selectedVersion.sample` or defaults), whereas `playbook.createMoveUse` accepts full `fills` and `anchors`.

- **Option A (Recommended):** Keep `Add move use` focused on `Cut ref` + `Variant` with sample-backed default fills/anchors in Stage 3 (preserving existing `REQ-playbook-014.S3` simplicity; real cuts supply fills in Stage 4 Episode production).
- **Option B:** Add dynamic per-slot fill inputs and per-beat `wordIndex` inputs inside `Add move use`.

**Reason:** Option A keeps Stage 3's Move Use form concise and aligned with `proposal.md` ("Episode production pipeline, chapter breakdown, word-clock alignment, and cut rendering" are Stage 4).

## Q6. Guarding `playbook-move` runs on `jobs.approve` / `jobs.cancel` and `JobDetailPage` (mirrors `P2-R9`)

In Phase 2 (`P2-R9`), `jobs.approve` and `jobs.cancel` were updated to refuse Series runs (`CONFLICT`) and `JobDetailPage` hid Approve/Reject/Cancel in favour of an `Open series` link, because Series runs are decided only on their Series page. Playbook move-build runs have the exact same architectural invariant (`playbook.approveVersion` / `playbook.rejectVersion` own atomic version + run transitions).

- **Option A (Recommended):** Apply the same `P2-R9` guard to `playbook-move` runs in Stage 3 (`P3-RED-API` / `P3-GREEN-API`): `jobs.approve` / `jobs.cancel` refuse `kind === 'playbook-move'` with `CONFLICT`, and `JobDetailPage` hides Approve/Reject/Cancel and renders `Open move` → `/playbook/$moveId`.
- **Option B:** Defer the `JobDetailPage` / `jobs.*` guard to a later hardening pass.

**Reason:** Option A prevents a split-brain state where approving/cancelling a `playbook-move` run from `/jobs/$runId` bypasses `playbook.approveVersion` / `playbook.rejectVersion`, and keeps `JobDetailPage` consistent across Stages 2 and 3.
