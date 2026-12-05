# Series UI identity registry

Prefer role and accessible name; scope repeated names to their named region. Use test IDs only for repeated rows without unique accessible names, never CSS selectors, element structure or `#id`. Mirror new keys in the shared registry during implementation; reuse existing Channel shell and shared identities without duplicating keys. D15 replaces the older Channel registry's header heading identity with a Channel combobox.

| Key                      | Form      | Value / scope                                                      | Scenario             |
| ------------------------ | --------- | ------------------------------------------------------------------ | -------------------- |
| `seriesNav`              | role+name | link `Series`, disabled without channel, sidebar                   | REQ-series-ui-001.S1 |
| `seriesNavNoChannel`     | role+name | tooltip `Select a channel first`, focus reachable                  | REQ-series-ui-001.S1 |
| `headerChannelSelect`    | role+name | combobox `Channel`, header                                         | REQ-series-ui-001.S1 |
| `seriesListHeading`      | role+name | heading `Series`, list page                                        | REQ-series-ui-001.S1 |
| `newSeriesButton`        | role+name | button `New series`, list                                          | REQ-series-013.S1    |
| `newSeriesModal`         | role+name | dialog `New series`                                                | REQ-series-013.S1    |
| `seriesRow`              | testid    | `series-row`, scoped to list                                       | REQ-series-ui-001.S1 |
| `seriesDetailHeading`    | role+name | heading `{seriesTitle}`, detail                                    | REQ-series-ui-002.S1 |
| `editSeriesModal`        | role+name | dialog `Edit series`                                               | REQ-series-ui-004.S1 |
| `editSeriesButton`       | role+name | button `Edit series`                                               | REQ-series-ui-002.S1 |
| `deleteSeriesButton`     | role+name | button `Delete series…`                                            | REQ-series-ui-002.S1 |
| `seriesFieldRow`         | testid    | `series-field-row`, scoped to editor                               | REQ-series-ui-004.S1 |
| `seriesActivity`         | testid    | `series-activity`, scoped to detail                                | REQ-series-ui-005.S1 |
| `seriesPlanHeading`      | role+name | heading `Series plan`                                              | REQ-series-ui-006.S1 |
| `proposedSlate`          | role+name | region `Proposed slate`                                            | REQ-series-ui-006.S1 |
| `proposedIdeaRow`        | testid    | `proposed-idea-row`, scoped to slate                               | REQ-series-ui-006.S1 |
| `plannedEpisodesHeading` | role+name | heading `Planned episodes`                                         | REQ-series-ui-006.S1 |
| `episodeRow`             | testid    | `episode-row`, scoped to planned episodes                          | REQ-series-ui-007.S1 |
| `checklistRow`           | testid    | `series-checklist-row`, scoped to checklist                        | REQ-series-ui-007.S1 |
| `reworkPlanModal`        | role+name | dialog `Rework plan`                                               | REQ-series-ui-006.S1 |
| `seriesInfo`             | role+name | button `About {concept}`, scoped to concept                        | REQ-series-ui-009.S1 |
| `seriesShowMore`         | role+name | button `Show more`, scoped to list                                 | REQ-series-ui-007.S1 |
| `seriesShowLess`         | role+name | button `Show less`, scoped to list                                 | REQ-series-ui-007.S1 |
| `seriesReorder`          | role+name | button `Reorder {name}`, scoped to row                             | REQ-series-ui-010.S1 |
| `seriesReviewSwitch`     | role+name | switch `Pause after {Step} for review`, only if pipeline displayed | REQ-series-ui-010.S1 |

Use shared `Agent` / `You` icon identities and existing modal, toast, save, confirmation and status identities. No counts in disclosure names; no hover previews, move controls, actor text chips or series delete overflow menu.
