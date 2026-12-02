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
  outputApproverButton: 'output-approver-btn',
  planProblemBadge: 'plan-problem-badge',
  customFieldRow: 'custom-field-row',
  channelSummaryBox: 'channel-summary-box',
  formFieldWrapper: 'form-field',
  changedElsewhereBadge: 'changed-elsewhere-badge',
  channelCardDescription: 'channel-card-description',
  channelCardPreview: 'channel-card-preview',
  outputDetailsPopover: 'output-details-popover',
  customFieldLevelPopover: 'custom-field-level-popover',
  entityStatusBadge: 'entity-status-badge',
  statusRefusalPopover: 'status-refusal-popover',
  activityZone: 'activity-zone',
  stepTimelineItem: (step: string) => `step-timeline-${step}` as const,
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
  channelsPageHeading: { role: 'heading', name: 'Channels' },
  newChannelHeading: { role: 'heading', name: 'New channel' },
  channelsListHeading: { role: 'heading', name: 'Channels' },
  channelNameInput: { role: 'textbox', name: 'Name' },
  channelNicheSelect: { role: 'combobox', name: 'Niche' },
  channelLanguageInput: { role: 'textbox', name: 'Language' },
  channelDescriptionInput: { role: 'textbox', name: 'Description' },
  createChannelButton: { role: 'button', name: 'Create channel' },
  channelCardSelectButton: (channelName: string) =>
    ({ role: 'button', name: channelName }) as const,
  channelDetailHeading: (channelName: string) => ({ role: 'heading', name: channelName }) as const,
  deleteChannelButton: { role: 'button', name: 'Delete channel' },
  confirmDeleteButton: { role: 'button', name: 'Confirm delete' },
  cancelDeleteButton: { role: 'button', name: 'Cancel' },
  outputPlanSectionHeading: { role: 'heading', name: 'Outputs & Review Map' },
  salvageModeSelect: { role: 'combobox', name: 'Salvage' },
  addOutputButton: { role: 'button', name: 'Add output' },
  addOutputModal: { role: 'dialog', name: 'Add output' },
  addOutputCloseButton: { role: 'button', name: 'Close editor' },
  outputNameInput: { role: 'textbox', name: 'Output name' },
  outputKindSelect: { role: 'combobox', name: 'Kind' },
  outputStepSelect: { role: 'combobox', name: 'Step' },
  outputApproverSelect: { role: 'combobox', name: 'Approver' },
  outputBriefInput: { role: 'textbox', name: 'Brief' },
  saveNewOutputButton: { role: 'button', name: 'Save new output' },
  toggleStepReviewButton: (step: string) =>
    ({ role: 'button', name: `Toggle ${step} review` }) as const,
  toggleStepReviewButtonMatch: (step: string) =>
    ({ role: 'button', name: stepReviewNamePattern(step) }) as const,
  moveOutputUpButton: (outputName: string) =>
    ({ role: 'button', name: `Move ${outputName} up` }) as const,
  removeOutputButton: (outputName: string) =>
    ({ role: 'button', name: `Remove ${outputName}` }) as const,
  customFieldsSectionHeading: { role: 'heading', name: 'Custom Fields' },
  editCustomFieldsButton: { role: 'button', name: 'Edit custom fields' },
  customFieldsModal: { role: 'dialog', name: 'Custom Fields' },
  customFieldsTablist: { role: 'tablist', name: 'Custom field levels' },
  customFieldLevelTab: (levelLabel: string) => ({ role: 'tab', name: levelLabel }) as const,
  removeFieldButton: { role: 'button', name: 'Remove' },
  restoreFieldButton: { role: 'button', name: 'Restore' },
  fieldLabelInput: { role: 'textbox', name: 'Field label' },
  fieldKindSelect: { role: 'combobox', name: 'Field kind' },
  fieldFilledBySelect: { role: 'combobox', name: 'Filled by' },
  fieldInstructionInput: { role: 'textbox', name: 'Instruction' },
  saveFieldsButton: { role: 'button', name: 'Save fields' },
  descriptionSectionHeading: { role: 'heading', name: 'Description & Channel Values' },
  channelDetailNameInput: { role: 'textbox', name: 'Channel name' },
  channelDetailLanguageInput: { role: 'textbox', name: 'Language' },
  channelDetailDescriptionInput: { role: 'textbox', name: 'Channel description' },
  channelCustomFieldInput: (fieldLabel: string) => ({ role: 'textbox', name: fieldLabel }) as const,
  saveDescriptionButton: { role: 'button', name: 'Save description' },
  outputDetailsButton: (outputName: string) =>
    ({ role: 'button', name: `Details for ${outputName}` }) as const,
  customFieldLevelButton: (levelLabel: string, count: number) =>
    ({ role: 'button', name: `${levelLabel}: ${count}` }) as const,
  showMoreFieldsButton: (count: number) =>
    ({ role: 'button', name: `Show ${count} more` }) as const,
  showLessFieldsButton: { role: 'button', name: 'Show less' },
  showMoreSummaryButton: (count: number) =>
    ({ role: 'button', name: `Show ${count} more` }) as const,
  tooltipPopup: { role: 'tooltip', name: '' },
  dragOutputHandle: (outputName: string) =>
    ({ role: 'button', name: `Reorder ${outputName}` }) as const,
  outputActionsMenu: (outputName: string) =>
    ({ role: 'button', name: `Actions for ${outputName}` }) as const,
  moveUpMenuItem: { role: 'menuitem', name: 'Move up' },
  moveDownMenuItem: { role: 'menuitem', name: 'Move down' },
  addPresetFieldsButton: { role: 'button', name: 'Add preset fields' },
  editChannelButton: { role: 'button', name: 'Edit channel' },
  editChannelModal: { role: 'dialog', name: 'Edit channel' },
  discardChangesButton: { role: 'button', name: 'Discard changes' },
  keepEditingButton: { role: 'button', name: 'Keep editing' },
} as const;
