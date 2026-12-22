# AI Support UI identity registry

Prefer `role + accessible name` (`UI`); scope repeated names to their named region. Use `data-testid` (`TID`) only for repeated rows, messages, understood blocks, or error/status regions without a unique accessible name — never CSS classes (`.assistant-panel`, `.proposal-card`, `.proposed-badge`), element tag structure, or `#id`.

Mirror new keys into `apps/web/src/shared/ui/lib/test-ids.ts`.

## Shared item triggers & panel (`apps/web/src/features/assistant-panel/`)

| Key                          | Form      | Value / scope                                                                                           | Scenario              |
| ---------------------------- | --------- | ------------------------------------------------------------------------------------------------------- | --------------------- |
| `askAssistantButton`         | role+name | header button `Ask assistant`, toggles the one shared panel for the current item                        | REQ-ai-support-001.S1 |
| `openInAssistantButton`      | role+name | button `Open in assistant`, opens the panel on a single proposal's thread                               | REQ-ai-support-001.S3 |
| `openInAssistantForButton`   | role+name | button `Open in assistant: {summary}`, distinct accessible name when multiple proposals target one item | REQ-ai-support-001.S3 |
| `proposedBadge`              | testid    | `proposed-badge`, container for an item's open proposal summary                                         | REQ-ai-support-001.S3 |
| `proposedBadgeLabel`         | testid    | `proposed-badge-label`, pending action label row inside `proposedBadge`                                 | REQ-ai-support-001.S3 |
| `assistantPanel`             | role+name | complementary `Assistant`, the single root-mounted assistant `<aside>`                                  | REQ-ai-support-001.S1 |
| `assistantModeGroup`         | role+name | group `Assistant mode`, container for `Propose` and `YOLO` mode buttons                                 | REQ-ai-support-001.S2 |
| `assistantProposeMode`       | role+name | button `Propose`, scoped to `assistantModeGroup`                                                        | REQ-ai-support-001.S2 |
| `assistantYoloMode`          | role+name | button `YOLO`, scoped to `assistantModeGroup`                                                           | REQ-ai-support-001.S2 |
| `assistantCloseButton`       | role+name | button `Close assistant`, closes the shared assistant panel                                             | REQ-ai-support-001.S1 |
| `assistantSelection`         | testid    | `assistant-selection`, selected item kind + title strip inside the panel                                | REQ-ai-support-001.S1 |
| `assistantThread`            | testid    | `assistant-thread`, message history container inside the panel                                          | REQ-ai-support-002.S1 |
| `assistantMessage`           | testid    | `assistant-message`, repeated message `<article>` (`data-role="owner\|assistant"`)                      | REQ-ai-support-002.S1 |
| `assistantLiveReply`         | testid    | `assistant-live-reply`, streaming reply `<article>` while a turn runs                                   | REQ-ai-support-002.S1 |
| `assistantStreaming`         | testid    | `assistant-streaming`, live-turn status and `Cancel` row                                                | REQ-ai-support-002.S3 |
| `assistantUnderstood`        | testid    | `assistant-understood`, `"What it understood it was asked"` block on reply                              | REQ-ai-support-003.S2 |
| `assistantUnderstoodSummary` | testid    | `assistant-understood-summary`, exact summary text beside a reply                                       | REQ-ai-support-003.S2 |
| `assistantFailedBanner`      | testid    | `assistant-failed-banner`, failed turn status `Alert`                                                   | REQ-ai-support-001.S5 |
| `assistantFailedError`       | testid    | `assistant-failed-error`, failed turn error reason text                                                 | REQ-ai-support-001.S5 |
| `assistantLoadError`         | testid    | `assistant-load-error`, thread load error `Alert`                                                       | REQ-ai-support-001.S4 |
| `assistantComposer`          | role+name | textbox `Message to the assistant`, message input inside the panel                                      | REQ-ai-support-001.S1 |
| `assistantSendButton`        | role+name | button `Send`, submits the composer message                                                             | REQ-ai-support-002.S1 |
| `assistantCancelButton`      | role+name | button `Cancel`, cancels the active streaming turn                                                      | REQ-ai-support-002.S3 |

## Proposal card (`ProposalCard`)

| Key                         | Form      | Value / scope                                                            | Scenario              |
| --------------------------- | --------- | ------------------------------------------------------------------------ | --------------------- |
| `proposalCardRegion`        | role+name | region `Proposed changes`, proposal card `<section>`                     | REQ-ai-support-008.S1 |
| `proposalCard`              | testid    | `proposal-card`, repeated proposal card container                        | REQ-ai-support-008.S1 |
| `proposalUnderstood`        | testid    | `proposal-understood`, `"What it understood it was asked"` block on card | REQ-ai-support-003.S2 |
| `proposalUnderstoodSummary` | testid    | `proposal-understood-summary`, exact summary text inside a proposal card | REQ-ai-support-003.S2 |
| `proposalActionRow`         | testid    | `proposal-action-row`, repeated action row inside a proposal card        | REQ-ai-support-008.S1 |
| `proposalActionStatus`      | testid    | `proposal-action-status`, per-action outcome text (`data-status`)        | REQ-ai-support-008.S2 |
| `proposalDiffRow`           | testid    | `proposal-diff-row`, repeated `before → after` field diff row            | REQ-ai-support-008.S1 |
| `proposalApplyButton`       | role+name | button `Apply ({count})`, sole primary button on an open proposal card   | REQ-ai-support-008.S1 |
| `proposalDiscardButton`     | role+name | button `Discard`, discards an open proposal                              | REQ-ai-support-008.S1 |
| `proposalUndoButton`        | role+name | button `Undo`, reverts an applied quick-write action                     | REQ-ai-support-008.S2 |
