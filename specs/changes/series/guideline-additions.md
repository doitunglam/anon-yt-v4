# Proposed guideline additions

Pending owner confirmation: the coordinator rule in [phase 2 decision 3](/home/lam/orca/briefs/anon-yt-v4-r8/phase2-decisions.md) is a proposal, not an owner-confirmed universal rule.

## AGENTS.md one-line addition

**[RULE-dialog-save]** A successful dialog action follows its job: creation and trigger dialogs close, toast on the page and navigate or focus the result; small single-purpose edits close and toast on the page; multi-section entity editors stay open clean with `No changes` and a toast in their `ToastSlot`.

## UI guide editors section addition

| Dialog                | Job                               | On success                                                    |
| --------------------- | --------------------------------- | ------------------------------------------------------------- |
| New channel           | Creation                          | Close; page toast; navigate or focus created channel.         |
| New series            | Creation                          | Close; page toast; navigate or focus created series.          |
| Rework plan           | Trigger                           | Close; page toast; navigate or focus resulting work.          |
| Add output            | Single-purpose addition           | Close; page toast.                                            |
| Edit brief and checks | Single-purpose edit of one output | Close; page toast.                                            |
| Edit channel          | Multi-section entity editor       | Stay open clean with `No changes`; toast in dialog ToastSlot. |
| Edit fields           | Multi-section attribute editor    | Stay open clean with `No changes`; toast in dialog ToastSlot. |
| Edit series           | Multi-section entity editor       | Stay open clean with `No changes`; toast in dialog ToastSlot. |

Confirmations for delete and dirty discard are in place, not separate save dialogs. Failure keeps the dialog and draft available with a specific error.

## Required API and contract changes for filledBy (not implemented)

The existing `REQ-series-002` returns definitions and values and scopes planning input, but specifies no actor gate. `FieldFilledBySchema` already supports `owner` and `ai`; `SetFieldValuesInputSchema` has only `channelId`, `level`, `entityId`, and `values`, and `channels.setFieldValues` currently calls the repository without an actor. `series.get` already returns field definitions and values; there is no separate Series field-write procedure.

1. Define a trusted authenticated execution principal for owner versus agent at the API boundary and propagate it through `channels.setFieldValues`, service, domain port and every agent write path; do not trust a caller-supplied actor claim. Specify authentication and a stable forbidden error in the oRPC contract/OpenAPI for agent attempts, retaining the existing owner write input and output shape where possible.
2. Under the same transaction/lock that validates active definitions and merges `FieldValuePatchSchema`, reject the entire agent patch if any addressed definition has `filledBy: owner`, including clears; no partial write. Permit owner writes to both kinds and agent writes to `ai`; retain the owner's ai value until overwritten by an agent. Apply at channel and series levels (and the same invariant to any supported episode field write).
3. Update `REQ-series-002` and the Channel custom-field core specification with actor, atomic rejection, error and race scenarios; update the contract procedure summary, error declaration and generated OpenAPI, and any internal agent write contract/port. No new `filledBy` enum value is needed. Add API and Postgres race tests in the later implementation task, including definition changes racing an agent write.
