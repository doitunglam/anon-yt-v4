# Proposed guideline additions (Stage 3 Playbook)

Extends the Phase 2 `RULE-dialog-save` table (`specs/changes/series/guideline-additions.md`, pending owner confirmation) with Stage 3 Playbook dialogs, and records the optional Stage 3 API consistency gap (`P2-R9` parity for `playbook-move` runs).

## UI guide editors section — Playbook dialog classifications (`RULE-dialog-save`)

| Dialog          | Job                | On success                                                                                                                                  |
| --------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Test scene need | Trigger / creation | Close; page toast (`Move created` / `Move matched`); on `created` navigate to `/playbook/$moveId`, on `pulled` focus `Matched move` banner. |
| Revise move     | Trigger / creation | Close; page toast `Revision started`; select new `v(n+1)` and focus `Build activity`.                                                       |
| Add move use    | Creation           | Close; page toast `Move use created`; refresh `Move uses` and focus the new row.                                                            |

Notes:

- `Reject` on a `proposed` move version is a destructive action and confirms **in place** (`Confirm reject` + `Cancel`, C3 / D12 / P2-R1) — not a dialog.
- Stage 3 Playbook has **no multi-section entity editor** (approved versions are immutable and moves have no `updateMove` endpoint), so no Playbook dialog uses the "stay open clean with `No changes`" class.
- On any failure, every Playbook dialog stays open with the user's draft preserved and displays a persistent specific error in its `ToastSlot`.

## Non-applicable Studio desk patterns in Stage 3 Playbook

- **No pipeline review switch (`D17`/`D18`) and no `RULE-passive-submit`:** Playbook's `Build activity` `Timeline` reports agent build tasks (`playbook.move.draft` … `playbook.move.finalize`), not configurable channel production pipeline gates. It renders no `Pause for review` `Switch`, no drag-reorder grip, and no 250 ms debounced passive writes.
- **No row action menus or reorder controls (`D11`/`D12`):** Playbook's repeated lists (Move library, Slots, Beats, Move checklist, Move uses) have no row-level mutation or order-write endpoints in Stage 3.

## Optional API & contract addition (not implemented here — see `ui-open-questions.md` Q6)

To keep `JobDetailPage` and `jobs.*` consistent with Phase 2 (`P2-R9` for Series runs):

1. **`apps/api` (`jobs.service.ts`):** `jobs.approve` and `jobs.cancel` reject any run with `kind === 'playbook-move'` with `CONFLICT` ("Decide playbook move runs on the move detail page") before publishing a control or queueing a job.
2. **`packages/contract` (`jobs-schemas.ts` + `openapi.json`):** expose `moveId: z.string().min(1).nullable().optional()` on `JobDetailSchema` so `JobDetailPage` hides Approve/Reject/Cancel for `playbook-move` runs and shows one link `Open move` → `/playbook/$moveId` when the move still exists.
