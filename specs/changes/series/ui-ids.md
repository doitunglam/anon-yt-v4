# Series UI identity registry

Prefer role and accessible name; scope repeated names to their named region. Use test IDs only for repeated rows without unique accessible names, never CSS selectors, element structure or `#id`. Mirror new keys in the shared registry during implementation; reuse existing Channel shell and shared identities without duplicating keys. Use the shared D15 identity `UI.channelSwitcher` (role `combobox`, name `Channel`) for the header; do not register it again.

| Key                      | Form      | Value / scope                                                                                                                                                                 | Scenario                                   |
| ------------------------ | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `seriesNav`              | role+name | link `Series`, disabled without channel, sidebar                                                                                                                              | REQ-series-ui-001.S1                       |
| `seriesNavNoChannel`     | role+name | tooltip `Select a channel first`, focus reachable                                                                                                                             | REQ-series-ui-001.S1                       |
| `seriesListHeading`      | role+name | heading `Series`, list page                                                                                                                                                   | REQ-series-ui-001.S1                       |
| `newSeriesButton`        | role+name | button `New series`, list                                                                                                                                                     | REQ-series-013.S1                          |
| `newSeriesModal`         | role+name | dialog `New series`                                                                                                                                                           | REQ-series-013.S1                          |
| `seriesRow`              | testid    | `series-row`, scoped to list                                                                                                                                                  | REQ-series-ui-001.S1                       |
| `seriesDetailHeading`    | role+name | heading `{seriesTitle}`, detail                                                                                                                                               | REQ-series-ui-002.S1                       |
| `editSeriesModal`        | role+name | dialog `Edit series`                                                                                                                                                          | REQ-series-ui-004.S1                       |
| `editSeriesButton`       | role+name | button `Edit series`                                                                                                                                                          | REQ-series-ui-002.S1                       |
| `deleteSeriesButton`     | role+name | inline trash icon button named `Delete series…`                                                                                                                               | REQ-series-ui-002.S1                       |
| `seriesFieldRow`         | testid    | `series-field-row`, scoped to editor                                                                                                                                          | REQ-series-ui-004.S1                       |
| `seriesActivity`         | testid    | `series-activity`, scoped to detail                                                                                                                                           | REQ-series-ui-005.S1                       |
| `seriesPlanHeading`      | role+name | heading `Series plan`                                                                                                                                                         | REQ-series-ui-006.S1                       |
| `proposedSlate`          | role+name | region `Proposed slate`                                                                                                                                                       | REQ-series-ui-006.S1                       |
| `proposedIdeaRow`        | testid    | `proposed-idea-row`, scoped to slate                                                                                                                                          | REQ-series-ui-006.S1                       |
| `plannedEpisodesHeading` | role+name | heading `Planned episodes`                                                                                                                                                    | REQ-series-ui-006.S1                       |
| `episodeRow`             | testid    | `episode-row`, scoped to planned episodes                                                                                                                                     | REQ-series-ui-007.S1                       |
| `episodeQuestion`        | testid    | `episode-row-question`, the question cell of one planned episode row, measured by the rendered width check (P2-R10)                                                           | REQ-series-ui-007.S2                       |
| `episodePillCell`        | testid    | `episode-row-pill`, the `Planned` pill cell of one planned episode row, measured against the pill's own width (P2-R11; P4-R3: a fixed shared status column so mixed pills align across rows, never narrower than the pill)                                                        | REQ-series-ui-008.S2                       |
| `episodePill`            | testid    | `episode-row-pill-badge`, the `Planned` pill itself in that cell, used as the width it must match (P2-R11)                                                                       | REQ-series-ui-008.S2                       |
| `checklistRow`           | testid    | `series-checklist-row`, scoped to checklist                                                                                                                                   | REQ-series-ui-007.S1                       |
| `rowToggle`              | testid    | `series-row-toggle`, the one disclosure control a repeated checklist, slate-idea or episode row exposes (`aria-expanded`, click/tap/`Enter` expands the row to its full text) | REQ-series-ui-007.S3, REQ-series-ui-008.S2 |
| `rowCaret`               | testid    | `series-row-caret`, the row's decorative (`aria-hidden`) disclosure caret in a fixed column at the row's end; it turns when the row opens (P2-R8)                             | REQ-series-ui-007.S3, REQ-series-ui-008.S2 |
| `reworkPlanModal`        | role+name | dialog `Rework plan`                                                                                                                                                          | REQ-series-ui-006.S1                       |
| `seriesInfo`             | role+name | button `About {concept}`, scoped to concept                                                                                                                                   | REQ-series-ui-009.S1                       |
| `seriesShowMore`         | role+name | button `Show more`, scoped to list                                                                                                                                            | REQ-series-ui-007.S1                       |
| `seriesShowLess`         | role+name | button `Show less`, scoped to list                                                                                                                                            | REQ-series-ui-007.S1                       |

## Series detail additions (P2 red, detail area)

| Key                        | Form      | Value / scope                                                       | Scenario             |
| -------------------------- | --------- | ------------------------------------------------------------------- | -------------------- |
| `seriesDetailLoading`      | testid    | `series-detail-loading`, detail loading skeleton                    | REQ-series-ui-010.S2 |
| `seriesTitleInput`         | role+name | textbox `Title`, scoped to Edit series                              | REQ-series-ui-004.S1 |
| `seriesTopicInput`         | role+name | textbox `Topic`, scoped to Edit series                              | REQ-series-ui-004.S1 |
| `seriesEpisodeTargetInput` | role+name | textbox `Episode target`, scoped to Edit series (`NumberInput`)     | REQ-series-ui-004.S1 |
| `saveSeriesChangesButton`  | role+name | button `Save changes`, scoped to Edit series                        | REQ-series-ui-004.S1 |
| `seriesStatusInfoButton`   | role+name | button `About series status`, opens the failure detail by click     | REQ-series-ui-003.S2 |
| `generatePlanButton`       | role+name | button `Generate plan`                                              | REQ-series-014.S4    |
| `approvePlanButton`        | role+name | button `Approve plan`                                               | REQ-series-014.S1    |
| `reworkPlanButton`         | role+name | button `Rework plan`                                                | REQ-series-015.S6    |
| `reworkNotesInput`         | role+name | textbox `Rework notes`, scoped to Rework plan                       | REQ-series-ui-006.S2 |
| `startReworkButton`        | role+name | button `Start rework`, scoped to Rework plan                        | REQ-series-ui-006.S2 |
| `retryPlanButton`          | role+name | button `Retry`, scoped to activity                                  | REQ-series-015.S2    |
| `reviewPlanLink`           | role+name | link `Review plan` → `#series-plan`, scoped to activity             | REQ-series-ui-005.S2 |
| `viewFailedChecksLink`     | role+name | link `View failed checks` → `#series-checklist`, scoped to activity | REQ-series-015.S3    |
| `channelPlanLink`          | role+name | link `Open production plan` → `/channels/{id}#production-plan`      | REQ-series-014.S4    |
| `seriesPlanSection`        | role+name | region `Series plan` (anchor `series-plan`)                         | REQ-series-ui-006.S1 |
| `seriesPlanInfoButton`     | role+name | button `About the series plan`, click-open explanation              | REQ-series-ui-009.S1 |
| `proposedSlateToggle`      | role+name | button `Proposed slate` with `aria-expanded`, scoped to Series plan | REQ-series-ui-006.S1 |
| `seriesChecklistSection`   | role+name | region `Checklist` (anchor `series-checklist`)                      | REQ-series-ui-007.S1 |
| `checkPassedIcon`          | role+name | img `Passed`, scoped to a checklist row                             | REQ-series-014.S1    |
| `checkFailedIcon`          | role+name | img `Failed`, scoped to a checklist row                             | REQ-series-014.S2    |
| `plannedEpisodesSection`   | role+name | region `Planned episodes`                                           | REQ-series-ui-007.S2 |
| `actorAgentIcon`           | role+name | img `Agent` (shared `ActorChip`), scoped to a field row             | REQ-series-ui-003.S3 |
| `actorYouIcon`             | role+name | img `You` (shared `ActorChip`), scoped to a field row               | REQ-series-ui-003.S3 |

The status pill reuses the shared `TID.entityStatusBadge`; profile fields reuse `TID.profileFieldItem`, `Add value for {label}` and `About {label}`; field values in Edit series reuse `Value of {label}`; delete confirmation reuses `Confirm delete` / `Cancel`; `Discard changes` / `Keep editing` and `No changes` are the shared editor identities. The sidebar `Series` link is `seriesNav` (shell area).

Detail layout conventions (follow-up red, REQ-series-ui-004.S3, ui-007.S3, ui-008.S2/S3):

- `seriesFieldRow` exposes `data-expanded="true|false"` (one value cell in edit at a time, like `attributeRow`) and `data-layout="stacked"` below `sm`, where the field name sits above its value; its resting value line is the shared `TID.attributeCellText` (`data-field="value"`).
- A checklist note shows in full with no control (`TID.checklistRow`, `RULE-checklist`). Truncated episode detail uses the shared `FadeClamp` text mode, so its affordance is `UI.fadeClampExpand` / `UI.fadeClampCollapse` with the label `details of {episode title}`.
- Idea, check and episode names in rows are Mantine `Text truncate` (`data-truncate="end"`): names truncate before actions or pills wrap.

Use shared `Agent` / `You` icon identities and existing modal, toast, save, confirmation and status identities. No counts in disclosure names; no hover previews, move controls, actor text chips or series delete overflow menu.
