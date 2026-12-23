/**
 * Element identity constants mirroring `specs/changes/channel/ui-ids.md`.
 * Pure constants — no React imports.
 *
 * - `UI`: preferred `role + accessible name` pairs (or builder functions for parameterized names).
 * - `TID`: `data-testid` values (or builder functions for parameterized testids) used only where
 *   no unique accessible name exists.
 */

export const TID = {
  appNavbar: 'app-navbar',
  toastItem: 'toast-item',
  toastAutoCloseProgress: 'toast-auto-close-progress',
  statusBadge: 'status-badge',
  channelsLoadingSkeleton: 'channels-loading',
  channelsLoadErrorAlert: 'channels-load-error',
  channelsEmptyState: 'channels-empty',
  channelCard: 'channel-card',
  channelCardMeta: 'channel-card-meta',
  channelDetailLoading: 'channel-detail-loading',
  channelNotFoundAlert: 'channel-not-found-alert',
  channelLoadErrorAlert: 'channel-load-error-alert',
  channelHeaderMeta: 'channel-header-meta',
  sectionCard: 'section-card',
  outputItem: 'output-item',
  outputItemName: 'output-item-name',
  planProblemBadge: 'plan-problem-badge',
  formFieldWrapper: 'form-field',
  changedElsewhereBadge: 'changed-elsewhere-badge',
  channelCardDescription: 'channel-card-description',
  channelCardPreview: 'channel-card-preview',
  entityStatusBadge: 'entity-status-badge',
  moveBuildStatusBadge: 'move-build-status-badge',
  statusRefusalPopover: 'status-refusal-popover',
  activityZone: 'activity-zone',
  stepTimelineItem: (step: string) => `step-timeline-${step}` as const,
  stepGateRow: 'step-gate-row',
  stepGateRule: 'step-gate-rule',
  stepGateIcon: 'step-gate-icon',

  // Round 3 ("Studio desk") testids — only where no unique accessible name exists
  profileFieldItem: 'profile-field-item',
  attributeRow: 'attribute-row',
  attributeCellText: 'attribute-cell-text',
  /**
   * @deprecated D13 removed the full-width gate band; `REQ-channel-030.S1` now renders one review
   * `Switch` per step. Kept only so the pre-green `OutputPlanCard` still typechecks — the green
   * phase deletes it. The only tests that name it assert the band is **absent**; no test locates a
   * gate band to read it, and old gate copy is matched by role+name.
   */
  gateBand: 'gate-band',
  actorChip: 'actor-chip',
  actorUserIcon: 'actor-user-icon',
  actorRobotIcon: 'actor-robot-icon',
  categoryText: 'category-text',
  infoTipPopover: 'info-tip-popover',
  checkRow: 'check-row',
  modalViewportRoot: 'modal-viewport-root',
  drawerOverlay: 'drawer-overlay',

  // Series detail (`specs/changes/series/ui-ids.md`) — repeated rows and the activity zone only
  seriesDetailLoading: 'series-detail-loading',
  seriesActivity: 'series-activity',
  seriesFieldRow: 'series-field-row',
  proposedIdeaRow: 'proposed-idea-row',
  episodeRow: 'episode-row',
  /** One planned episode's question cell, so the rendered check can measure its width (P2-R10). */
  episodeQuestion: 'episode-row-question',
  /** One planned episode's `Planned` pill cell, so the width check can measure it against the pill. */
  episodePillCell: 'episode-row-pill',
  /** One planned episode's `Planned` pill itself, so the width check compares it with its own cell. */
  episodePill: 'episode-row-pill-badge',
  checklistRow: 'series-checklist-row',
  /** The one disclosure control a repeated detail row exposes (click/`Enter` expands it). */
  rowToggle: 'series-row-toggle',
  /** The row's decorative disclosure caret: `aria-hidden`, it turns when the row opens (P2-R8). */
  rowCaret: 'series-row-caret',
  // Series list (`specs/changes/series/ui-ids.md`) — one repeated row with no unique accessible name
  seriesRow: 'series-row',

  // Playbook library (`specs/changes/playbook/ui-ids.md`, P3-RED-LIST)
  playbookListLoading: 'playbook-list-loading',
  playbookListError: 'playbook-list-error',
  playbookEmptyState: 'playbook-empty-state',
  playbookMoveCard: 'playbook-move-card',
  playbookCardTitleRow: 'playbook-card-title-row',
  playbookCardKeyRow: 'playbook-card-key-row',
  // Playbook detail (`specs/changes/playbook/ui-ids.md`, P3-RED-DETAIL / P3-RED-ORACLES)
  playbookDetailLoading: 'playbook-detail-loading',
  playbookNotFoundAlert: 'playbook-not-found-alert',
  playbookLoadErrorAlert: 'playbook-load-error-alert',
  moveActivity: 'playbook-move-activity',
  moveActivityStep: 'playbook-activity-step',
  moveFailedTaskCode: 'playbook-failed-task',
  moveSlotRow: 'playbook-slot-row',
  moveBeatRow: 'playbook-beat-row',
  moveChecklistRow: 'playbook-checklist-row',
  moveRowToggle: 'playbook-row-toggle',
  moveRowCaret: 'playbook-row-caret',
  moveUseRow: 'playbook-move-use-row',

  // Video (`specs/changes/video/ui-ids.md`, P4-RED-SETUP)
  settingsLoading: 'production-settings-loading',
  settingsLoadError: 'production-settings-error',
  episodeDetailLoading: 'episode-detail-loading',
  episodeNotFoundAlert: 'episode-not-found-alert',
  episodeLoadErrorAlert: 'episode-load-error-alert',
  episodeActivity: 'episode-activity',
  episodeActivityStep: 'episode-activity-step',
  episodeFailedTaskCode: 'episode-failed-task',
  episodeStepSection: (step: string) => `episode-step-${step}` as const,
  episodeOutputRow: 'episode-output-row',
  episodeCutRow: 'episode-cut-row',
  episodePlayerFrame: 'episode-player',
  episodeFieldRow: 'episode-field-row',

  // AI Support (`specs/changes/ai-support/ui-ids.md`)
  assistantSelection: 'assistant-selection',
  assistantThread: 'assistant-thread',
  assistantMessage: 'assistant-message',
  assistantLiveReply: 'assistant-live-reply',
  assistantStreaming: 'assistant-streaming',
  assistantUnderstood: 'assistant-understood',
  assistantUnderstoodSummary: 'assistant-understood-summary',
  assistantFailedBanner: 'assistant-failed-banner',
  assistantFailedError: 'assistant-failed-error',
  assistantLoadError: 'assistant-load-error',
  proposedBadge: 'proposed-badge',
  proposedBadgeLabel: 'proposed-badge-label',
  proposalCard: 'proposal-card',
  proposalUnderstood: 'proposal-understood',
  proposalUnderstoodSummary: 'proposal-understood-summary',
  proposalActionRow: 'proposal-action-row',
  proposalActionStatus: 'proposal-action-status',
  proposalDiffRow: 'proposal-diff-row',
} as const;

export const UI = {
  // Series list and shell (`specs/changes/series/ui-ids.md`, REQ-series-ui-001, REQ-series-013)
  seriesNav: { role: 'link', name: 'Series' },
  seriesNavNoChannel: { role: 'tooltip', name: 'Select a channel first' },
  seriesListHeading: { role: 'heading', name: 'Series' },
  newSeriesButton: { role: 'button', name: 'New series' },
  newSeriesModal: { role: 'dialog', name: 'New series' },
  channelSwitcher: { role: 'combobox', name: 'Channel' },
  channelSwitcherOption: (name: string) => ({ role: 'option', name }) as const,
  navBrandLink: { role: 'link', name: 'All-in-One Studio' },
  appHeader: { role: 'banner', name: '' },
  navToggleBurger: { role: 'button', name: 'Toggle navigation' },
  colorSchemeToggle: { role: 'button', name: 'Toggle colour scheme' },
  navChannelsLink: { role: 'link', name: 'Channels' },
  navJobsLink: { role: 'link', name: 'Jobs' },
  toastRegion: { role: 'status', name: '' },
  toastDismissButton: { role: 'button', name: 'Dismiss notification' },
  toastUndoButton: { role: 'button', name: 'Undo' },
  channelsPageHeading: { role: 'heading', name: 'Channels' },
  newChannelButton: { role: 'button', name: 'New channel' },
  newChannelModal: { role: 'dialog', name: 'New channel' },
  channelNameInput: { role: 'textbox', name: 'Channel name' },
  channelLanguageInput: { role: 'combobox', name: 'Language' },
  channelDescriptionInput: { role: 'textbox', name: 'Description' },
  nicheOptionButton: (nicheLabel: string) => ({ role: 'button', name: nicheLabel }) as const,
  createChannelButton: { role: 'button', name: 'Create channel' },
  cancelModalButton: { role: 'button', name: 'Cancel' },
  channelCardSelectButton: (channelName: string) =>
    ({ role: 'button', name: channelName }) as const,
  channelDetailHeading: (channelName: string) => ({ role: 'heading', name: channelName }) as const,
  profileFieldInfoButton: (fieldLabel: string) =>
    ({ role: 'button', name: `About ${fieldLabel}` }) as const,
  addFieldValueButton: (fieldLabel: string) =>
    ({ role: 'button', name: `Add value for ${fieldLabel}` }) as const,
  editChannelButton: { role: 'button', name: 'Edit channel' },
  /**
   * The one destructive header action, an inline trash `IconAction` (D12: a single action never
   * hides in a `Menu`). `entity` is the noun the page deletes, e.g. `deleteEntityButton('channel')`
   * is `Delete channel…` — the same label the row actions use.
   */
  deleteEntityButton: (entity: string) => ({ role: 'button', name: `Delete ${entity}…` }) as const,
  confirmDeleteButton: { role: 'button', name: 'Confirm delete' },
  cancelDeleteButton: { role: 'button', name: 'Cancel' },
  outputPlanSectionHeading: { role: 'heading', name: 'Production plan' },
  productionPlanInfoButton: { role: 'button', name: 'About the production plan' },
  productionPlanExplanationDrawer: { role: 'dialog', name: 'How the production plan works' },
  seriesEpisodeFieldsExplanationDrawer: { role: 'dialog', name: 'About these fields' },
  closeExplanationButton: { role: 'button', name: 'Close explanation' },
  addCheckButton: { role: 'button', name: 'Add check' },
  checkInput: (position: number) => ({ role: 'textbox', name: `Check ${position}` }) as const,
  removeCheckButton: (position: number) =>
    ({ role: 'button', name: `Remove check ${position}` }) as const,
  checkDragHandle: (position: number) =>
    ({ role: 'button', name: `Reorder check ${position}` }) as const,
  fadeClampExpand: (label: string) => ({ role: 'button', name: `Show all ${label}` }) as const,
  fadeClampCollapse: (label: string) => ({ role: 'button', name: `Show less ${label}` }) as const,
  showMoreButton: { role: 'button', name: 'Show more' },
  showLessButton: { role: 'button', name: 'Show less' },
  statusRefusalInfoButton: { role: 'button', name: 'About channel status' },
  salvageOptionRadio: (optionLabel: 'AI repairs it' | 'I fix it') =>
    ({ role: 'radio', name: optionLabel }) as const,
  addOutputButton: { role: 'button', name: 'Add output' },
  addOutputModal: { role: 'dialog', name: 'Add output' },
  addOutputCloseButton: { role: 'button', name: 'Close editor' },
  outputNameInput: { role: 'textbox', name: 'Output name' },
  outputKindSelect: { role: 'combobox', name: 'Kind' },
  outputStepSelect: { role: 'combobox', name: 'Step' },
  outputApproverSelect: { role: 'combobox', name: 'Approver' },
  outputBriefInput: { role: 'textbox', name: 'Brief' },
  outputChecksInput: { role: 'textbox', name: 'Checks (one per line)' },
  editOutputModal: (outputName: string) =>
    ({ role: 'dialog', name: `Edit ${outputName}` }) as const,
  saveNewOutputButton: { role: 'button', name: 'Save new output' },
  stepPauseToggle: (step: string) =>
    ({ role: 'switch', name: `Pause after ${step} for review` }) as const,
  dragOutputHandle: (outputName: string) =>
    ({ role: 'button', name: `Reorder ${outputName}` }) as const,
  editOutputBriefButton: (outputName: string) =>
    ({ role: 'button', name: `Edit brief and checks of ${outputName}` }) as const,
  removeOutputButton: (outputName: string) =>
    ({ role: 'button', name: `Remove ${outputName} from plan` }) as const,
  seriesEpisodeFieldsHeading: { role: 'heading', name: 'Asked for each series and episode' },
  seriesEpisodeFieldsInfoButton: { role: 'button', name: 'About these fields' },
  /**
   * `Show N more` / `Show less` prefix the Production plan step toggles (`Show 2 more in Assembly`):
   * Playwright matches names by substring, so locate these with `exact: true`.
   */
  showMoreFieldsButton: (count: number) =>
    ({ role: 'button', name: `Show ${count} more` }) as const,
  showLessFieldsButton: { role: 'button', name: 'Show less' },
  editSeriesEpisodeFieldsButton: { role: 'button', name: 'Edit fields' },
  editSeriesEpisodeFieldsModal: { role: 'dialog', name: 'Series and episode fields' },
  saveFieldsButton: { role: 'button', name: 'Save fields' },
  editChannelModal: { role: 'dialog', name: 'Edit channel' },
  channelDetailNameInput: { role: 'textbox', name: 'Channel name' },
  channelDetailLanguageInput: { role: 'combobox', name: 'Language' },
  channelDetailDescriptionInput: { role: 'textbox', name: 'Description' },
  saveChannelChangesButton: { role: 'button', name: 'Save changes' },
  fieldsChangedAlert: { role: 'alert', name: 'Fields changed in another tab.' },
  loadLatestFieldsButton: { role: 'button', name: 'Load latest fields' },
  discardChangesButton: { role: 'button', name: 'Discard changes' },
  keepEditingButton: { role: 'button', name: 'Keep editing' },
  attributeNameInput: { role: 'textbox', name: 'Field name' },
  attributeDescriptionInput: (fieldLabel: string) =>
    ({ role: 'textbox', name: `Description of ${fieldLabel}` }) as const,
  attributeValueInput: (fieldLabel: string) =>
    ({ role: 'textbox', name: `Value of ${fieldLabel}` }) as const,
  attributeAskedWhenSelect: (fieldLabel: string) =>
    ({ role: 'combobox', name: `Asked when for ${fieldLabel}` }) as const,
  attributeFilledBySelect: (fieldLabel: string) =>
    ({ role: 'combobox', name: `Filled by for ${fieldLabel}` }) as const,
  attributeDragHandle: (fieldLabel: string) =>
    ({ role: 'button', name: `Reorder ${fieldLabel}` }) as const,
  attributeDuplicateButton: (fieldLabel: string) =>
    ({ role: 'button', name: `Duplicate ${fieldLabel}` }) as const,
  attributeRemoveButton: (fieldLabel: string) =>
    ({ role: 'button', name: `Remove ${fieldLabel}` }) as const,
  attributeUndoRemoveButton: { role: 'button', name: 'Undo' },
  attributeKindSelect: { role: 'combobox', name: 'Kind' },
  attributeAddRowButton: { role: 'button', name: 'Add field' },
  presetSuggestionChip: (fieldLabel: string) => ({ role: 'button', name: fieldLabel }) as const,
  tooltipPopup: { role: 'tooltip', name: '' },

  // Series detail (`specs/changes/series/ui-ids.md`, REQ-series-014/015, REQ-series-ui-002..010)
  seriesDetailHeading: (seriesTitle: string) => ({ role: 'heading', name: seriesTitle }) as const,
  editSeriesButton: { role: 'button', name: 'Edit series' },
  editSeriesModal: { role: 'dialog', name: 'Edit series' },
  /** The header has one inline trash `IconAction` (P2-R1, D12), named like channel detail. */
  deleteSeriesButton: { role: 'button', name: 'Delete series…' },
  seriesTitleInput: { role: 'textbox', name: 'Title' },
  seriesTopicInput: { role: 'textbox', name: 'Topic' },
  /**
   * The episode target is a `NumberInput` over a plain `react-number-format` text field, so it
   * answers as a `textbox` and never as a native `spinbutton`.
   */
  seriesEpisodeTargetInput: { role: 'textbox', name: 'Episode target' },
  saveSeriesChangesButton: { role: 'button', name: 'Save changes' },
  seriesStatusInfoButton: { role: 'button', name: 'About series status' },
  generatePlanButton: { role: 'button', name: 'Generate plan' },
  approvePlanButton: { role: 'button', name: 'Approve plan' },
  reworkPlanButton: { role: 'button', name: 'Rework plan' },
  reworkPlanModal: { role: 'dialog', name: 'Rework plan' },
  reworkNotesInput: { role: 'textbox', name: 'Rework notes' },
  startReworkButton: { role: 'button', name: 'Start rework' },
  retryPlanButton: { role: 'button', name: 'Retry' },
  reviewPlanLink: { role: 'link', name: 'Review plan' },
  viewFailedChecksLink: { role: 'link', name: 'View failed checks' },
  channelPlanLink: { role: 'link', name: 'Open production plan' },
  seriesPlanSection: { role: 'region', name: 'Series plan' },
  seriesPlanHeading: { role: 'heading', name: 'Series plan' },
  seriesPlanInfoButton: { role: 'button', name: 'About the series plan' },
  /** The (i) trigger of one Series explanation, by the concept it explains (REQ-series-ui-009.S1). */
  seriesInfo: (concept: string) => ({ role: 'button', name: `About ${concept}` }) as const,
  /** The bounded checklist disclosure (REQ-series-ui-007.S1), scoped to its own card. */
  seriesShowMore: { role: 'button', name: 'Show more' },
  seriesShowLess: { role: 'button', name: 'Show less' },
  proposedSlate: { role: 'region', name: 'Proposed slate' },
  proposedSlateToggle: { role: 'button', name: 'Proposed slate' },
  seriesChecklistSection: { role: 'region', name: 'Checklist' },
  checkPassedIcon: { role: 'img', name: 'Passed' },
  checkFailedIcon: { role: 'img', name: 'Failed' },
  plannedEpisodesSection: { role: 'region', name: 'Planned episodes' },
  plannedEpisodesHeading: { role: 'heading', name: 'Planned episodes' },
  actorAgentIcon: { role: 'img', name: 'Agent' },
  actorYouIcon: { role: 'img', name: 'You' },

  // Playbook library & Test scene need (`specs/changes/playbook/ui-ids.md`, P3-RED-LIST)
  playbookNav: { role: 'link', name: 'Playbook' },
  playbookHeading: { role: 'heading', name: 'Playbook' },
  testSceneNeedButton: { role: 'button', name: 'Test scene need' },
  playbookMoveCardLink: (moveName: string) => ({ role: 'link', name: moveName }) as const,
  sceneNeedMatchBanner: { role: 'region', name: 'Matched move' },
  openMatchedMoveButton: { role: 'link', name: 'Open move' },
  sceneNeedModal: { role: 'dialog', name: 'Test scene need' },
  sceneNeedIntentInput: { role: 'textbox', name: 'Intent' },
  sceneNeedFeelInput: { role: 'textbox', name: 'Feel' },
  sceneNeedEvidenceSelect: { role: 'combobox', name: 'Evidence' },
  sceneNeedMaterialGroup: { role: 'group', name: 'Material kinds' },
  sceneNeedMaterialOption: (materialKind: string) =>
    ({ role: 'checkbox', name: materialKind }) as const,
  sceneNeedSubmitButton: { role: 'button', name: 'Find or create move' },
  playbookInfo: (concept: string) => ({ role: 'button', name: `About ${concept}` }) as const,

  // Playbook detail (`specs/changes/playbook/ui-ids.md`, REQ-playbook-014/015, REQ-playbook-ui-003..010)
  backToPlaybookLink: { role: 'link', name: 'Open playbook' },
  moveDetailHeading: (moveName: string) => ({ role: 'heading', name: moveName }) as const,
  moveVersionSelect: { role: 'combobox', name: 'Version' },
  moveStatusInfoButton: { role: 'button', name: 'About move status' },
  buildVersionButton: { role: 'button', name: 'Build version' },
  approveMoveButton: { role: 'button', name: 'Approve' },
  rejectMoveButton: { role: 'button', name: 'Reject' },
  confirmRejectButton: { role: 'button', name: 'Confirm reject' },
  cancelRejectButton: { role: 'button', name: 'Cancel' },
  reviseMoveButton: { role: 'button', name: 'Revise move' },
  moveActivitySection: { role: 'region', name: 'Build activity' },
  retryMoveButton: { role: 'button', name: 'Retry' },
  reviewChecklistLink: { role: 'link', name: 'Review checklist' },
  movePreviewSection: { role: 'region', name: 'Move preview' },
  movePreviewInfoButton: { role: 'button', name: 'About move preview' },
  previewVariantSelect: { role: 'combobox', name: 'Variant' },
  previewSourceSelect: { role: 'combobox', name: 'Preview source' },
  moveSpecSection: { role: 'region', name: 'Specification' },
  moveSpecInfoButton: { role: 'button', name: 'About move specification' },
  moveChecklistSection: { role: 'region', name: 'Move checklist' },
  moveUsesSection: { role: 'region', name: 'Move uses' },
  addMoveUseButton: { role: 'button', name: 'Add move use' },
  reviseMoveModal: { role: 'dialog', name: 'Revise move' },
  reviseNotesInput: { role: 'textbox', name: 'Revision notes' },
  startRevisionButton: { role: 'button', name: 'Start revision' },
  addMoveUseModal: { role: 'dialog', name: 'Add move use' },
  moveUseCutRefInput: { role: 'textbox', name: 'Cut ref' },
  moveUseVariantSelect: { role: 'combobox', name: 'Variant' },
  saveMoveUseButton: { role: 'button', name: 'Add move use' },

  // Video (`specs/changes/video/ui-ids.md`, P4-RED-SETUP)
  settingsNav: { role: 'link', name: 'Settings' },
  settingsHeading: { role: 'heading', name: 'Settings' },
  productionSettingsSection: { role: 'region', name: 'Production' },
  settingsInfoButton: { role: 'button', name: 'About production settings' },
  episodesInProductionInput: { role: 'textbox', name: 'Episodes in production (1–10)' },
  seriesPlanReviewRoundsInput: { role: 'textbox', name: 'Series plan review rounds (1–5)' },
  playbookMoveReviewRoundsInput: { role: 'textbox', name: 'Playbook move review rounds (1–5)' },
  episodeReviewRoundsInput: { role: 'textbox', name: 'Episode review rounds (1–5)' },
  saveSettingsButton: { role: 'button', name: 'Save' },
  newItemDefaultsSection: { role: 'region', name: 'New channels and series' },
  defaultLanguageInput: { role: 'combobox', name: 'Language' },
  episodesPerSeriesInput: { role: 'textbox', name: 'Episodes per series' },
  saveDefaultsButton: { role: 'button', name: 'Save defaults' },
  episodeRowLink: (episodeTitle: string) => ({ role: 'link', name: episodeTitle }) as const,
  produceEpisodeRow: { role: 'button', name: 'Produce' },
  episodeDetailHeading: (episodeTitle: string) =>
    ({ role: 'heading', name: episodeTitle }) as const,
  episodeSeriesLink: (seriesTitle: string) => ({ role: 'link', name: seriesTitle }) as const,
  episodeStatusInfoButton: { role: 'button', name: 'About episode status' },
  produceEpisodeButton: { role: 'button', name: 'Produce' },
  cancelEpisodeButton: { role: 'button', name: 'Cancel' },
  editEpisodeFieldsButton: { role: 'button', name: 'Edit fields' },
  episodeActivitySection: { role: 'region', name: 'Production activity' },
  episodeRetryButton: { role: 'button', name: 'Retry' },
  reviewOutputsLink: { role: 'link', name: 'Review outputs' },
  episodeStepsSection: { role: 'region', name: 'Steps' },
  episodeStepsInfoButton: { role: 'button', name: 'About steps' },
  approveOutputButton: { role: 'button', name: 'Approve' },
  reworkStepButton: (stepLabel: string) =>
    ({ role: 'button', name: `Rework ${stepLabel}` }) as const,
  episodeCutsSection: { role: 'region', name: 'Cuts' },
  episodeCutMoveLink: { role: 'link', name: 'Move' },
  episodePreviewSection: { role: 'region', name: 'Episode preview' },
  episodePreviewInfoButton: { role: 'button', name: 'About episode preview' },
  downloadDraftLink: (durationSec: number | string) =>
    ({ role: 'link', name: `Download draft (${durationSec} s)` }) as const,
  reworkStepModal: { role: 'dialog', name: 'Rework step' },
  startEpisodeReworkButton: { role: 'button', name: 'Start rework' },
  editEpisodeFieldsModal: { role: 'dialog', name: 'Edit fields' },

  // AI Support (`specs/changes/ai-support/ui-ids.md`)
  askAssistantButton: { role: 'button', name: 'Ask assistant' },
  openInAssistantButton: { role: 'button', name: 'Open in assistant' },
  openInAssistantForButton: (summary: string) =>
    ({ role: 'button', name: `Open in assistant: ${summary}` }) as const,
  assistantPanel: { role: 'complementary', name: 'Assistant' },
  assistantModeGroup: { role: 'group', name: 'Assistant mode' },
  assistantProposeMode: { role: 'button', name: 'Propose' },
  assistantYoloMode: { role: 'button', name: 'YOLO' },
  assistantCloseButton: { role: 'button', name: 'Close assistant' },
  assistantComposer: { role: 'textbox', name: 'Message to the assistant' },
  assistantSendButton: { role: 'button', name: 'Send' },
  assistantCancelButton: { role: 'button', name: 'Cancel' },
  proposalCardRegion: { role: 'region', name: 'Proposed changes' },
  proposalApplyButton: (count: number | string) =>
    ({ role: 'button', name: `Apply (${count})` }) as const,
  proposalDiscardButton: { role: 'button', name: 'Discard' },
  proposalUndoButton: { role: 'button', name: 'Undo' },
} as const;
