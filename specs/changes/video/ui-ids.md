# Video UI identity registry

Prefer `role + accessible name` (`UI`); scope repeated names to their named region. Use `data-testid` (`TID`) only for repeated rows, loading/error containers, or layout measurement targets without a unique accessible name — never CSS classes (`.badge`, `.card`, `.panel`, `.btn`, `.toast--error`), element tag structure (`ol > li`, `tbody tr`, `ul li`, `td`), or `#id`.

Mirror new keys into `apps/web/src/shared/ui/lib/test-ids.ts` during the red/green phase; reuse existing shared, Series, and Playbook identities without duplicating them (`UI.channelSwitcher`, `UI.navChannelsLink`, `UI.seriesNav`, `UI.playbookNav`, `UI.navJobsLink`, `UI.colorSchemeToggle`, `UI.navToggleBurger`, `UI.toastRegion`, `UI.showMoreButton`, `UI.showLessButton`, `UI.fadeClampExpand`, `UI.fadeClampCollapse`, `UI.discardChangesButton`, `UI.keepEditingButton`, `UI.cancelModalButton`, `UI.closeExplanationButton`, `UI.actorAgentIcon`, `UI.actorYouIcon`, `UI.checkPassedIcon`, `UI.checkFailedIcon`, `UI.profileFieldInfoButton`, `UI.addFieldValueButton`, `UI.saveFieldsButton`, `TID.entityStatusBadge`, `TID.statusRefusalPopover`, `TID.activityZone`, `TID.sectionCard`, `TID.modalViewportRoot`, `TID.toastItem`, `TID.actorRobotIcon`, `TID.actorUserIcon`, `TID.categoryText`, `TID.infoTipPopover`, `TID.profileFieldItem`, `TID.episodeRow`, `TID.episodeQuestion`, `TID.episodePillCell`, `TID.episodePill`, `TID.rowToggle`, `TID.rowCaret`, `UI.reworkNotesInput`).

## Shell & Production settings (`/settings`)

| Key                             | Form      | Value / scope                                                                     | Scenario                    |
| ------------------------------- | --------- | --------------------------------------------------------------------------------- | --------------------------- |
| `settingsNav`                   | role+name | link `Settings`, always enabled in sidebar, `aria-current="page"` on `/settings`  | REQ-video-ui-001.S1         |
| `settingsHeading`               | role+name | heading `Settings` (`h1`), `/settings`                                            | REQ-video-ui-009.S1         |
| `settingsInfoButton`            | role+name | button `About production settings`, click-open `(i)` explanation                  | REQ-video-ui-009.S1, 010.S3 |
| `settingsLoading`               | testid    | `production-settings-loading`, settings loading skeleton                          | REQ-video-ui-009.S3         |
| `settingsLoadError`             | testid    | `production-settings-error`, settings load error `Alert`                          | REQ-video-ui-009.S3         |
| `episodesInProductionInput`     | role+name | textbox `Episodes in production (1–10)`, Mantine `NumberInput` on `/settings`     | REQ-video-ui-009.S1, S2     |
| `seriesPlanReviewRoundsInput`   | role+name | textbox `Series plan review rounds (1–5)`, Mantine `NumberInput` on `/settings`   | REQ-video-ui-009.S4         |
| `playbookMoveReviewRoundsInput` | role+name | textbox `Playbook move review rounds (1–5)`, Mantine `NumberInput` on `/settings` | REQ-video-ui-009.S4         |
| `episodeReviewRoundsInput`      | role+name | textbox `Episode review rounds (1–5)`, Mantine `NumberInput` on `/settings`       | REQ-video-ui-009.S4         |
| `productionSettingsSection`     | role+name | region `Production` on `/settings`                                                | REQ-video-ui-009.S1         |
| `saveSettingsButton`            | role+name | button `Save`, primary submit button on `/settings`                               | REQ-video-ui-009.S1, S2     |
| `newItemDefaultsSection`        | role+name | region `New channels and series` on `/settings`                                   | REQ-video-ui-009.S1         |
| `defaultLanguageInput`          | role+name | combobox `Language`, `LanguageSelect` in that region                              | REQ-video-ui-009.S1         |
| `episodesPerSeriesInput`        | role+name | textbox `Episodes per series`, Mantine `NumberInput` in that region               | REQ-video-ui-009.S1         |
| `saveDefaultsButton`            | role+name | button `Save defaults`, secondary submit button on `/settings`                    | REQ-video-ui-009.S1         |

## Series `Planned episodes` extension (`/channels/$channelId/series/$seriesId`)

Reuses `UI.plannedEpisodesSection`, `UI.plannedEpisodesHeading`, `TID.episodeRow`, `TID.episodeQuestion`, `TID.episodePillCell`, `TID.episodePill`, `TID.rowToggle`, `TID.rowCaret`.

| Key                 | Form      | Value / scope                                                            | Scenario            |
| ------------------- | --------- | ------------------------------------------------------------------------ | ------------------- |
| `episodeRowLink`    | role+name | link `{episodeTitle}` to `/episodes/{episodeId}`, scoped to `episodeRow` | REQ-video-ui-002.S1 |
| `produceEpisodeRow` | role+name | button `Produce`, scoped to `episodeRow` (`planned` / `cancelled` only)  | REQ-video-ui-002.S1 |

## Episode detail (`/episodes/$episodeId`) — profile, activity, steps, cuts, preview, modals

| Key                        | Form      | Value / scope                                                                                            | Scenario                    |
| -------------------------- | --------- | -------------------------------------------------------------------------------------------------------- | --------------------------- |
| `episodeDetailLoading`     | testid    | `episode-detail-loading`, episode detail loading skeleton                                                | REQ-video-ui-003.S4         |
| `episodeNotFoundAlert`     | testid    | `episode-not-found-alert`, `Episode not found` state                                                     | REQ-video-ui-003.S4         |
| `episodeLoadErrorAlert`    | testid    | `episode-load-error-alert`, episode load error `Alert`                                                   | REQ-video-ui-003.S4         |
| `episodeDetailHeading`     | role+name | heading `{episodeTitle}` (`h1`), inside `EntityHeader`                                                   | REQ-video-ui-003.S1         |
| `episodeSeriesLink`        | role+name | link `{seriesTitle}` (or `Open series`) → `/channels/{channelId}/series/{seriesId}`                      | REQ-video-ui-003.S1         |
| `episodeStatusInfoButton`  | role+name | button `About episode status`, click-open `(i)` failure details on `failed`                              | REQ-video-ui-003.S2         |
| `produceEpisodeButton`     | role+name | button `Produce`, primary header action on `planned` / `cancelled` episode                               | REQ-video-ui-003.S1         |
| `cancelEpisodeButton`      | role+name | button `Cancel`, header action on `waiting` / `producing` / `held` episode                               | REQ-video-ui-003.S1         |
| `editEpisodeFieldsButton`  | role+name | button `Edit fields`, header action when channel defines active episode fields                           | REQ-video-ui-003.S3, 008.S2 |
| `episodeActivitySection`   | role+name | region `Production activity` (`TID.episodeActivity` = `episode-activity`)                                | REQ-video-ui-004.S1         |
| `episodeActivity`          | testid    | `episode-activity`, the `Production activity` zone container                                             | REQ-video-ui-004.S1         |
| `episodeActivityStep`      | testid    | `episode-activity-step`, repeated `Timeline` step item inside `Production activity`                      | REQ-video-ui-004.S2         |
| `episodeFailedTaskCode`    | testid    | `episode-failed-task`, mono `Code` displaying exact `failedTask`                                         | REQ-video-ui-004.S3         |
| `episodeRetryButton`       | role+name | button `Retry`, scoped to `Production activity` (task failures only)                                     | REQ-video-ui-004.S3         |
| `reviewOutputsLink`        | role+name | link `Review outputs` → `#steps`, scoped to `Production activity`                                        | REQ-video-ui-004.S3         |
| `episodeStepsSection`      | role+name | region `Steps` (anchor `id="steps"`)                                                                     | REQ-video-ui-005.S1         |
| `episodeStepsInfoButton`   | role+name | button `About steps`, click-open `(i)` explanation                                                       | REQ-video-ui-010.S3         |
| `episodeStepSection`       | testid    | `episode-step-{step}`, step `Timeline.Item` (`topic`, `investigation`, `script`, `material`, `assembly`) | REQ-video-ui-005.S1         |
| `episodeOutputRow`         | testid    | `episode-output-row`, repeated flat output row inside a step                                             | REQ-video-ui-005.S1, S3     |
| `approveOutputButton`      | role+name | button `Approve`, scoped to a `proposed` owner `episodeOutputRow` when `held`                            | REQ-video-ui-005.S1, S2     |
| `reworkStepButton`         | role+name | button `Rework {stepLabel}`, opens `Rework step` modal for started steps                                 | REQ-video-ui-005.S1, 008.S1 |
| `episodeCutsSection`       | role+name | region `Cuts` (anchor `id="cuts"`)                                                                       | REQ-video-ui-006.S1         |
| `episodeCutRow`            | testid    | `episode-cut-row`, repeated flat cut row inside `Cuts`                                                   | REQ-video-ui-006.S1, S3     |
| `episodeCutMoveLink`       | role+name | link `Move` → `/playbook/{moveId}`, scoped to `episodeCutRow`                                            | REQ-video-ui-006.S1         |
| `episodePreviewSection`    | role+name | region `Episode preview`                                                                                 | REQ-video-ui-007.S1         |
| `episodePreviewInfoButton` | role+name | button `About episode preview`, click-open `(i)` explanation                                             | REQ-video-ui-007.S1, 010.S3 |
| `episodePlayerFrame`       | testid    | `episode-player`, wrapper carrying `data-preview-frame` and `data-preview-buffering`                     | REQ-video-ui-007.S1         |
| `downloadDraftLink`        | role+name | link `Download draft ({durationSec} s)` → `/media/episodes/{episodeId}/draft.mp4`                        | REQ-video-ui-007.S2         |
| `episodePreviewBeat`       | attr      | `[data-beat="{beatName}"]`, required by `REQ-video-016` M2 inside `EpisodeComposition`                   | REQ-video-016.S2, 007.S1    |
| `reworkStepModal`          | role+name | dialog `Rework step`                                                                                     | REQ-video-ui-008.S1         |
| `startEpisodeReworkButton` | role+name | button `Start rework`, submit button scoped to `Rework step`                                             | REQ-video-ui-008.S1         |
| `editEpisodeFieldsModal`   | role+name | dialog `Edit fields`                                                                                     | REQ-video-ui-008.S2         |
| `episodeFieldRow`          | testid    | `episode-field-row`, repeated field row inside `Edit fields`                                             | REQ-video-ui-008.S2         |

## Layout & truncation conventions

- Row titles (`episodeRow`, `episodeOutputRow`, `episodeCutRow`) use Mantine `Text truncate` (`data-truncate="end"`) so names ellipsize before actions or status pills wrap (`REQ-video-ui-010.S2`).
- Expandable rows (`episodeOutputRow`, `episodeCutRow`, and `episodeRow` pitch) use shared `TID.rowToggle` (`aria-expanded`) and `TID.rowCaret` (`aria-hidden`, turns when open) with `xs` block padding when expanded (`P2-R8`).
- Long prose (`question`, `pitch`, output content summaries, cut narration/intent) uses shared `FadeClamp` (`UI.fadeClampExpand` / `UI.fadeClampCollapse`); bounded lists use `UI.showMoreButton` (`Show more`) / `UI.showLessButton` (`Show less`) with zero item counts.
- Preview readiness uses `[data-preview-frame]`, `[data-preview-buffering="false"]`, `[data-preview-composition]`, and `[data-preview-painted="true"]` matching `apps/web/visual/engine_scripts/onReady.cjs`.
- No hover previews, no `Pause for review` switches, no drag-reorder grips, no `Move up` / `Move down` controls, no actor text pills, and no row overflow `Menu`s exist on Episode or Settings routes.
