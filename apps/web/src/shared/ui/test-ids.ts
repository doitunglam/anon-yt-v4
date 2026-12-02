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
  statusRefusalPopover: 'status-refusal-popover',
  activityZone: 'activity-zone',
  stepTimelineItem: (step: string) => `step-timeline-${step}` as const,

  // Round 3 ("Studio desk") testids — only where no unique accessible name exists
  profileFieldItem: 'profile-field-item',
  attributeRow: 'attribute-row',
  gateBand: 'gate-band',
  actorChip: 'actor-chip',
  categoryText: 'category-text',
  infoTipPopover: 'info-tip-popover',

  /** @deprecated removed by ui-r3 green (replaced by `actorChip`) */
  outputApproverButton: 'output-approver-btn',
  /** @deprecated removed by ui-r3 green (replaced by `attributeRow`) */
  customFieldRow: 'custom-field-row',
  /** @deprecated removed by ui-r3 green (replaced by `profileFieldItem`) */
  channelSummaryBox: 'channel-summary-box',
  /** @deprecated removed by ui-r3 green */
  outputDetailsPopover: 'output-details-popover',
  /** @deprecated removed by ui-r3 green */
  customFieldLevelPopover: 'custom-field-level-popover',
} as const;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stepReviewNamePattern(step: string): RegExp {
  return new RegExp(`^Toggle ${escapeRegExp(step)} review(: (Owner|Auto))?$`);
}

export const UI = {
  navBrandLink: { role: 'link', name: 'All-in-One Studio' },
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
  channelLanguageInput: { role: 'textbox', name: 'Language' },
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
  moreChannelActionsButton: { role: 'button', name: 'More channel actions' },
  deleteChannelMenuItem: { role: 'menuitem', name: 'Delete channel…' },
  confirmDeleteButton: { role: 'button', name: 'Confirm delete' },
  cancelDeleteButton: { role: 'button', name: 'Cancel' },
  outputPlanSectionHeading: { role: 'heading', name: 'Production plan' },
  productionPlanInfoButton: { role: 'button', name: 'About the production plan' },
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
  saveNewOutputButton: { role: 'button', name: 'Save new output' },
  stepGateRadio: (optionLabel: 'Pause for me' | 'Keep going') =>
    ({ role: 'radio', name: optionLabel }) as const,
  dragOutputHandle: (outputName: string) =>
    ({ role: 'button', name: `Reorder ${outputName}` }) as const,
  outputActionsMenu: (outputName: string) =>
    ({ role: 'button', name: `Actions for ${outputName}` }) as const,
  editOutputBriefMenuItem: { role: 'menuitem', name: 'Edit brief and checks' },
  moveUpMenuItem: { role: 'menuitem', name: 'Move up' },
  moveDownMenuItem: { role: 'menuitem', name: 'Move down' },
  removeOutputMenuItem: { role: 'menuitem', name: 'Remove from plan' },
  seriesEpisodeFieldsHeading: { role: 'heading', name: 'Asked for each series and episode' },
  seriesEpisodeFieldsInfoButton: { role: 'button', name: 'About these fields' },
  showMoreFieldsButton: (count: number) =>
    ({ role: 'button', name: `Show ${count} more` }) as const,
  showLessFieldsButton: { role: 'button', name: 'Show less' },
  editSeriesEpisodeFieldsButton: { role: 'button', name: 'Edit fields' },
  editSeriesEpisodeFieldsModal: { role: 'dialog', name: 'Series and episode fields' },
  saveFieldsButton: { role: 'button', name: 'Save fields' },
  editChannelModal: { role: 'dialog', name: 'Edit channel' },
  channelDetailNameInput: { role: 'textbox', name: 'Channel name' },
  channelDetailLanguageInput: { role: 'textbox', name: 'Language' },
  channelDetailDescriptionInput: { role: 'textbox', name: 'Description' },
  saveChannelChangesButton: { role: 'button', name: 'Save changes' },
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
  attributeRowMenu: (fieldLabel: string) =>
    ({ role: 'button', name: `Actions for ${fieldLabel}` }) as const,
  attributeExpandMenuItem: { role: 'menuitem', name: 'Expand' },
  attributeCollapseMenuItem: { role: 'menuitem', name: 'Collapse' },
  attributeDuplicateMenuItem: { role: 'menuitem', name: 'Duplicate' },
  attributeRemoveMenuItem: { role: 'menuitem', name: 'Remove' },
  attributeUndoRemoveButton: { role: 'button', name: 'Undo' },
  attributeKindSelect: { role: 'combobox', name: 'Kind' },
  attributeExpandedValueInput: { role: 'textbox', name: 'Value' },
  attributeAddRowButton: { role: 'button', name: 'Add field' },
  presetSuggestionChip: (fieldLabel: string) => ({ role: 'button', name: fieldLabel }) as const,
  tooltipPopup: { role: 'tooltip', name: '' },

  /** @deprecated removed by ui-r3 green (replaced by `newChannelModal`) */
  newChannelHeading: { role: 'heading', name: 'New channel' },
  /** @deprecated removed by ui-r3 green (replaced by `channelsPageHeading`) */
  channelsListHeading: { role: 'heading', name: 'Channels' },
  /** @deprecated removed by ui-r3 green (replaced by `nicheOptionButton`) */
  channelNicheSelect: { role: 'combobox', name: 'Niche' },
  /** @deprecated removed by ui-r3 green (replaced by `moreChannelActionsButton` + `deleteChannelMenuItem`) */
  deleteChannelButton: { role: 'button', name: 'Delete channel' },
  /** @deprecated removed by ui-r3 green (replaced by `salvageOptionRadio`) */
  salvageModeSelect: { role: 'combobox', name: 'Salvage' },
  /** @deprecated removed by ui-r3 green (replaced by `stepGateRadio`) */
  toggleStepReviewButton: (step: string) =>
    ({ role: 'button', name: `Toggle ${step} review` }) as const,
  /** @deprecated removed by ui-r3 green (replaced by `stepGateRadio`) */
  toggleStepReviewButtonMatch: (step: string) =>
    ({ role: 'button', name: stepReviewNamePattern(step) }) as const,
  /** @deprecated removed by ui-r3 green (replaced by `outputActionsMenu` + `moveUpMenuItem`) */
  moveOutputUpButton: (outputName: string) =>
    ({ role: 'button', name: `Move ${outputName} up` }) as const,
  /** @deprecated removed by ui-r3 green (replaced by `outputActionsMenu` + `removeOutputMenuItem`) */
  removeOutputButton: (outputName: string) =>
    ({ role: 'button', name: `Remove ${outputName}` }) as const,
  /** @deprecated removed by ui-r3 green (replaced by `outputActionsMenu` + `editOutputBriefMenuItem`) */
  outputDetailsButton: (outputName: string) =>
    ({ role: 'button', name: `Details for ${outputName}` }) as const,
  /** @deprecated removed by ui-r3 green (replaced by `profileFieldItem` + `seriesEpisodeFieldsHeading`) */
  customFieldsSectionHeading: { role: 'heading', name: 'Custom fields' },
  /** @deprecated removed by ui-r3 green (replaced by `editChannelButton` + `editSeriesEpisodeFieldsButton`) */
  editCustomFieldsButton: { role: 'button', name: 'Edit custom fields' },
  /** @deprecated removed by ui-r3 green (replaced by `editChannelModal` + `editSeriesEpisodeFieldsModal`) */
  customFieldsModal: { role: 'dialog', name: 'Custom fields' },
  /** @deprecated removed by ui-r3 green */
  customFieldsTablist: { role: 'tablist', name: 'Custom field levels' },
  /** @deprecated removed by ui-r3 green */
  customFieldLevelTab: (levelLabel: string) => ({ role: 'tab', name: levelLabel }) as const,
  /** @deprecated removed by ui-r3 green */
  customFieldLevelButton: (levelLabel: string, count: number) =>
    ({ role: 'button', name: `${levelLabel}: ${count}` }) as const,
  /** @deprecated removed by ui-r3 green (replaced by `attributeRowMenu` + `attributeRemoveMenuItem`) */
  removeFieldButton: { role: 'button', name: 'Remove' },
  /** @deprecated removed by ui-r3 green (replaced by `attributeUndoRemoveButton` + `presetSuggestionChip`) */
  restoreFieldButton: { role: 'button', name: 'Restore' },
  /** @deprecated removed by ui-r3 green (replaced by `attributeNameInput`) */
  fieldLabelInput: { role: 'textbox', name: 'Field label' },
  /** @deprecated removed by ui-r3 green (replaced by `attributeKindSelect`) */
  fieldKindSelect: { role: 'combobox', name: 'Field kind' },
  /** @deprecated removed by ui-r3 green (replaced by `attributeFilledBySelect`) */
  fieldFilledBySelect: { role: 'combobox', name: 'Filled by' },
  /** @deprecated removed by ui-r3 green (replaced by `attributeDescriptionInput`) */
  fieldInstructionInput: { role: 'textbox', name: 'Instruction' },
  /** @deprecated removed by ui-r3 green */
  showMoreSummaryButton: (count: number) =>
    ({ role: 'button', name: `Show ${count} more` }) as const,
  /** @deprecated removed by ui-r3 green (replaced by `presetSuggestionChip`) */
  addPresetFieldsButton: { role: 'button', name: 'Add preset fields' },
  /** @deprecated removed by ui-r3 green (replaced by profile header) */
  descriptionSectionHeading: { role: 'heading', name: 'Description & channel values' },
  /** @deprecated removed by ui-r3 green (replaced by `attributeValueInput`) */
  channelCustomFieldInput: (fieldLabel: string) => ({ role: 'textbox', name: fieldLabel }) as const,
  /** @deprecated removed by ui-r3 green (replaced by `saveChannelChangesButton`) */
  saveDescriptionButton: { role: 'button', name: 'Save description' },
} as const;
