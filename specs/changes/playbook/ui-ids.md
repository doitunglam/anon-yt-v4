# Playbook UI identity registry

Prefer `role + accessible name` (`UI`); scope repeated names to their named region. Use `data-testid` (`TID`) only for repeated rows, loading/error containers, or layout measurement targets without a unique accessible name — never CSS classes (`.badge`, `.channel-card`, `.panel`, `.page__header`, `.toast--error`), element tag structure (`section[aria-label=...] li`, `code`), or `#id`.

Mirror new keys into `apps/web/src/shared/ui/lib/test-ids.ts` during the red/green phase; reuse existing shared shell, status, toast, modal, and disclosure identities without duplicating them (`UI.channelSwitcher`, `UI.navChannelsLink`, `UI.seriesNav`, `UI.navJobsLink`, `UI.colorSchemeToggle`, `UI.navToggleBurger`, `UI.toastRegion`, `UI.showMoreButton`, `UI.showLessButton`, `UI.discardChangesButton`, `UI.keepEditingButton`, `UI.cancelModalButton`, `UI.closeExplanationButton`, `TID.entityStatusBadge`, `TID.activityZone`, `TID.modalViewportRoot`, `TID.toastItem`, `TID.actorRobotIcon`, `TID.actorUserIcon`, `TID.categoryText`, `TID.infoTipPopover`, `UI.actorAgentIcon`, `UI.actorYouIcon`, `UI.checkPassedIcon`, `UI.checkFailedIcon`).

## Shell & Playbook library (`/playbook`)

| Key                     | Form      | Value / scope                                                                          | Scenario                                       |
| ----------------------- | --------- | -------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `playbookNav`           | role+name | link `Playbook`, always enabled in sidebar, `aria-current="page"` on list and detail   | REQ-playbook-ui-001.S1, S6                     |
| `playbookHeading`       | role+name | heading `Playbook` (`h1`), `/playbook`                                                 | REQ-playbook-ui-001.S3                         |
| `testSceneNeedButton`   | role+name | button `Test scene need`, primary action in `/playbook` header & empty state           | REQ-playbook-ui-001.S3, REQ-playbook-ui-002.S1 |
| `playbookListLoading`   | testid    | `playbook-list-loading`, library loading skeleton                                      | REQ-playbook-ui-001.S3                         |
| `playbookListError`     | testid    | `playbook-list-error`, library load error `Alert`                                      | REQ-playbook-ui-001.S3                         |
| `playbookEmptyState`    | testid    | `playbook-empty-state`, empty library container (`No moves yet`)                       | REQ-playbook-ui-001.S3                         |
| `playbookMoveCard`      | testid    | `playbook-move-card`, repeated active move `ClickableCard` in library                  | REQ-playbook-ui-001.S4, REQ-playbook-ui-008.S2 |
| `playbookCardTitleRow`  | testid    | `playbook-card-title-row`, card name and status line                                   | REQ-playbook-ui-008.S2                         |
| `playbookCardKeyRow`    | testid    | `playbook-card-key-row`, card key and version line                                     | REQ-playbook-ui-008.S2                         |
| `playbookMoveCardLink`  | role+name | link `{moveName}` (or button `{moveName}` via `ClickableCard.Trigger`), scoped to card | REQ-playbook-ui-001.S4                         |
| `sceneNeedMatchBanner`  | role+name | region `Matched move`, compact banner shown on `/playbook` after a `pulled` result     | REQ-playbook-ui-002.S1                         |
| `openMatchedMoveButton` | role+name | link/button `Open move`, scoped to `Matched move` region                               | REQ-playbook-ui-002.S1                         |

## Test scene need modal (`EditorModal`)

| Key                       | Form      | Value / scope                                             | Scenario               |
| ------------------------- | --------- | --------------------------------------------------------- | ---------------------- |
| `sceneNeedModal`          | role+name | dialog `Test scene need`                                  | REQ-playbook-ui-002.S1 |
| `sceneNeedIntentInput`    | role+name | textbox `Intent`, scoped to `Test scene need`             | REQ-playbook-ui-002.S1 |
| `sceneNeedFeelInput`      | role+name | textbox `Feel`, scoped to `Test scene need`               | REQ-playbook-ui-002.S1 |
| `sceneNeedEvidenceSelect` | role+name | combobox `Evidence`, scoped to `Test scene need`          | REQ-playbook-ui-002.S1 |
| `sceneNeedMaterialGroup`  | role+name | group `Material kinds`, scoped to `Test scene need`       | REQ-playbook-ui-002.S1 |
| `sceneNeedMaterialOption` | role+name | checkbox `{materialKind}`, scoped to `Material kinds`     | REQ-playbook-ui-002.S1 |
| `sceneNeedSubmitButton`   | role+name | button `Find or create move`, scoped to `Test scene need` | REQ-playbook-ui-002.S1 |

## Move detail (`/playbook/$moveId`) — profile, versions, and activity

| Key                      | Form      | Value / scope                                                                    | Scenario                                       |
| ------------------------ | --------- | -------------------------------------------------------------------------------- | ---------------------------------------------- |
| `playbookDetailLoading`  | testid    | `playbook-detail-loading`, detail loading skeleton                               | REQ-playbook-ui-010.S2                         |
| `playbookNotFoundAlert`  | testid    | `playbook-not-found-alert`, `Move not found` error state                         | REQ-playbook-ui-010.S2                         |
| `playbookLoadErrorAlert` | testid    | `playbook-load-error-alert`, detail load error `Alert`                           | REQ-playbook-ui-010.S2                         |
| `backToPlaybookLink`     | role+name | link `Open playbook`, shown only inside `Move not found` recovery state          | REQ-playbook-ui-010.S2                         |
| `moveDetailHeading`      | role+name | heading `{moveName}` (`h1`), inside `EntityHeader`                               | REQ-playbook-ui-003.S1                         |
| `moveVersionSelect`      | role+name | combobox `Version`, selects version newest-first                                 | REQ-playbook-ui-003.S2                         |
| `moveBuildStatusBadge`   | testid    | `move-build-status-badge`, build status dot pill when paired with version status | REQ-playbook-ui-003.S1                         |
| `moveStatusInfoButton`   | role+name | button `About move status`, click-open `(i)` explanation                         | REQ-playbook-ui-003.S1, REQ-playbook-ui-009.S1 |
| `buildVersionButton`     | role+name | button `Build version`, header action on `proposed + idle`                       | REQ-playbook-ui-003.S4                         |
| `approveMoveButton`      | role+name | button `Approve`, primary header action on `proposed + ready + passed`           | REQ-playbook-ui-004.S5                         |
| `rejectMoveButton`       | role+name | button `Reject`, destructive header action on `proposed`                         | REQ-playbook-ui-003.S3                         |
| `confirmRejectButton`    | role+name | button `Confirm reject`, in-place confirmation for `Reject`                      | REQ-playbook-ui-003.S3                         |
| `cancelRejectButton`     | role+name | button `Cancel`, in-place cancel for `Reject`                                    | REQ-playbook-ui-003.S3                         |
| `reviseMoveButton`       | role+name | button `Revise move`, header or checklist-exhausted activity action              | REQ-playbook-ui-007.S1                         |
| `moveActivitySection`    | role+name | region `Build activity` (`TID.moveActivity` = `playbook-move-activity`)          | REQ-playbook-ui-004.S1                         |
| `moveActivity`           | testid    | `playbook-move-activity`, the `Build activity` region container itself           | REQ-playbook-ui-004.S1                         |
| `moveActivityStep`       | testid    | `playbook-activity-step`, repeated `Timeline` step item inside `Build activity`  | REQ-playbook-ui-004.S1                         |
| `moveFailedTaskCode`     | testid    | `playbook-failed-task`, mono `Code` showing exact `failedTask` inside activity   | REQ-playbook-ui-004.S3                         |
| `retryMoveButton`        | role+name | button `Retry`, scoped to `Build activity` (transient failures only)             | REQ-playbook-ui-004.S3                         |
| `reviewChecklistLink`    | role+name | link `Review checklist` → `#move-checklist`, scoped to `Build activity`          | REQ-playbook-ui-004.S2                         |
| `viewFailedChecksLink`   | role+name | link `View failed checks` → `#move-checklist`, scoped to `Build activity`        | REQ-playbook-ui-004.S2, S3                     |

## Move preview, specification, checklist, and uses

| Key                     | Form      | Value / scope                                                                        | Scenario                                       |
| ----------------------- | --------- | ------------------------------------------------------------------------------------ | ---------------------------------------------- |
| `movePreviewSection`    | role+name | region `Move preview`                                                                | REQ-playbook-ui-005.S1                         |
| `movePreviewInfoButton` | role+name | button `About move preview`, click-open `(i)` explanation                            | REQ-playbook-ui-005.S1, REQ-playbook-ui-009.S1 |
| `previewVariantSelect`  | role+name | combobox `Variant`, scoped to `Move preview`                                         | REQ-playbook-ui-005.S2                         |
| `previewSourceSelect`   | role+name | combobox `Preview source`, scoped to `Move preview`                                  | REQ-playbook-ui-005.S2                         |
| `movePreviewBeat`       | attr      | `[data-beat="{beatName}"]`, required by `REQ-playbook-015` M2 inside composition     | REQ-playbook-015.S2, REQ-playbook-ui-005.S1    |
| `moveSpecSection`       | role+name | region `Specification`                                                               | REQ-playbook-ui-006.S1                         |
| `moveSpecInfoButton`    | role+name | button `About move specification`, click-open `(i)` explanation                      | REQ-playbook-ui-009.S1                         |
| `moveSlotRow`           | testid    | `playbook-slot-row`, repeated slot row inside `Specification`                        | REQ-playbook-ui-006.S1, REQ-playbook-ui-008.S2 |
| `moveBeatRow`           | testid    | `playbook-beat-row`, repeated beat row inside `Specification`                        | REQ-playbook-ui-006.S1, REQ-playbook-ui-008.S2 |
| `moveChecklistSection`  | role+name | region `Move checklist` (anchor `id="move-checklist"`)                               | REQ-playbook-ui-006.S2                         |
| `moveChecklistRow`      | testid    | `playbook-checklist-row`, repeated check row inside `Move checklist`                 | REQ-playbook-ui-006.S2, REQ-playbook-ui-008.S2 |
| `moveRowToggle`         | testid    | `playbook-row-toggle`, disclosure button (`aria-expanded`) on expandable detail rows | REQ-playbook-ui-006.S2, S4                     |
| `moveRowCaret`          | testid    | `playbook-row-caret`, decorative (`aria-hidden`) `CaretDownIcon` at end of row       | REQ-playbook-ui-006.S2                         |
| `moveUsesSection`       | role+name | region `Move uses` (anchor `id="move-uses"`)                                         | REQ-playbook-ui-006.S3                         |
| `addMoveUseButton`      | role+name | button `Add move use`, opens `Add move use` modal (hidden on `rejected` versions)    | REQ-playbook-ui-006.S3, REQ-playbook-ui-007.S2 |
| `moveUseRow`            | testid    | `playbook-move-use-row`, repeated pinned use row inside `Move uses`                  | REQ-playbook-ui-006.S3, REQ-playbook-ui-008.S2 |

## Detail modals (`Revise move`, `Add move use`) and info triggers

| Key                    | Form      | Value / scope                                                                                | Scenario               |
| ---------------------- | --------- | -------------------------------------------------------------------------------------------- | ---------------------- |
| `reviseMoveModal`      | role+name | dialog `Revise move`                                                                         | REQ-playbook-ui-007.S1 |
| `reviseNotesInput`     | role+name | textbox `Revision notes`, scoped to `Revise move`                                            | REQ-playbook-ui-007.S1 |
| `startRevisionButton`  | role+name | button `Start revision`, scoped to `Revise move`                                             | REQ-playbook-ui-007.S1 |
| `addMoveUseModal`      | role+name | dialog `Add move use`                                                                        | REQ-playbook-ui-007.S2 |
| `moveUseCutRefInput`   | role+name | textbox `Cut ref`, scoped to `Add move use`                                                  | REQ-playbook-ui-007.S2 |
| `moveUseVariantSelect` | role+name | combobox `Variant`, scoped to `Add move use`                                                 | REQ-playbook-ui-007.S2 |
| `saveMoveUseButton`    | role+name | button `Add move use`, submit button scoped to `Add move use` modal                          | REQ-playbook-ui-007.S2 |
| `playbookInfo`         | role+name | button `About {concept}` (`scene need`, `move status`, `move preview`, `move specification`) | REQ-playbook-ui-009.S1 |

## Layout & truncation conventions

- Row titles (`playbookMoveCard`, `moveSlotRow`, `moveBeatRow`, `moveUseRow`) use Mantine `Text truncate` (`data-truncate="end"`) so names ellipsize before actions or pills wrap (`REQ-playbook-ui-008.S2`).
- `moveChecklistRow` shows its whole criterion and note with no control (`RULE-checklist`).
- The expandable row (`moveUseRow`) exposes `moveRowToggle` (`aria-expanded`) and `moveRowCaret` (`aria-hidden`, turns when open) with `xs` block padding when expanded (P2-R8).
- Long prose (`intent`, `useWhen`, `avoidWhen`) uses shared `FadeClamp` (`UI.fadeClampExpand` / `UI.fadeClampCollapse`); bounded lists use `UI.showMoreButton` (`Show more`) / `UI.showLessButton` (`Show less`) with zero counts.
- No hover previews, no move-up/move-down controls, no actor text pills, no row overflow menus, and no pipeline review switches exist on Playbook routes.
