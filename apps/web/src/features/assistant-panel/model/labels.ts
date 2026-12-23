import { JOB_STATUS_LABELS, UI } from '../../../shared/ui';
import type {
  AssistantItemRefValue,
  AssistantTurnValue,
  ProposalActionValue,
  ProposalValue,
} from './types';

/** Sentence-case display labels for selected item kinds (`docs/ui-guide.md` "Sentence case everywhere"). */
export const ITEM_KIND_LABELS: Record<AssistantItemRefValue['kind'], string> = {
  channel: 'Channel',
  series: 'Series',
  move: 'Move',
  episode: 'Episode',
};

/** Sentence-case display labels for assistant turn statuses, reusing the shared job-status vocabulary. */
export const TURN_STATUS_LABELS: Record<AssistantTurnValue['status'], string> = {
  queued: JOB_STATUS_LABELS.queued,
  running: JOB_STATUS_LABELS.running,
  completed: JOB_STATUS_LABELS.completed,
  failed: JOB_STATUS_LABELS.failed,
  cancelled: JOB_STATUS_LABELS.cancelled,
};

/** Sentence-case display labels for proposal statuses. */
export const PROPOSAL_STATUS_LABELS: Record<ProposalValue['status'], string> = {
  open: 'Open',
  applied: 'Applied',
  partially_applied: 'Partially applied',
  stale: 'Stale',
  discarded: 'Discarded',
};

/** Sentence-case display labels for proposal action statuses. */
export const PROPOSAL_ACTION_STATUS_LABELS: Record<ProposalActionValue['status'], string> = {
  held: 'Proposed',
  applied: 'Applied',
  running: 'Running',
  undone: 'Undone',
  refused: 'Refused',
  skipped: 'Skipped',
  discarded: 'Discarded',
};

/**
 * Human step names for every workflow `actionId` in `ACTION_CATALOGUE` (`REQ-ai-support-008`,
 * `"Starts {step} on {item}"`), matching the words used on the Series, Playbook, and Video screens.
 */
export const WORKFLOW_STEP_LABELS: Record<string, string> = {
  'series.startPlan': 'series plan',
  'series.approvePlan': 'series plan approval',
  'series.reworkPlan': 'series plan rework',
  'series.retryPlanTask': 'series plan retry',
  'playbook.resolveSceneNeed': 'scene need resolution',
  'playbook.buildVersion': 'move version build',
  'playbook.approveVersion': 'move version approval',
  'playbook.rejectVersion': 'move version rejection',
  'playbook.reviseMove': 'move revision',
  'playbook.retryMoveBuild': 'move build retry',
  'episode.produce': 'episode production',
  'episode.approveOutput': 'episode output approval',
  'episode.rework': 'episode step rework',
  'episode.retry': 'episode task retry',
  'episode.cancel': 'episode cancellation',
};

/**
 * Resolves a workflow `actionId` to its human step name without ever leaking a raw dotted id.
 * Fails loudly in dev/test so missing catalogue entries are caught immediately, and falls back
 * to `"workflow"` in production builds.
 */
export function workflowStepLabel(actionId: string): string {
  const step = WORKFLOW_STEP_LABELS[actionId];
  if (step) return step;
  const env = (import.meta as { env?: { DEV?: boolean; MODE?: string } }).env;
  if (env?.DEV || env?.MODE === 'test') {
    throw new Error(`Unknown workflow actionId: ${actionId}`);
  }
  return 'workflow';
}

/**
 * Human field names for every built-in diff field of `channel`, `series`, `move`, and `episode`,
 * keyed by `${kind}.${field}`. Reuses the exact labels from the item's own edit modal/form
 * (`docs/ui-guide.md` "One name per thing" + "Sentence case everywhere").
 */
export const DIFF_FIELD_LABELS: Record<string, string> = {
  'channel.name': UI.channelDetailNameInput.name,
  'channel.description': UI.channelDetailDescriptionInput.name,
  'channel.language': UI.channelDetailLanguageInput.name,
  'channel.outputPlan': UI.outputPlanSectionHeading.name,
  'channel.reviewMap': UI.outputPlanSectionHeading.name,
  'channel.fieldDefinitions': UI.seriesEpisodeFieldsHeading.name,
  'series.title': UI.seriesTitleInput.name,
  'series.topic': UI.seriesTopicInput.name,
  'series.episodeCount': UI.seriesEpisodeTargetInput.name,
  'move.intent': UI.sceneNeedIntentInput.name,
  'move.feel': UI.sceneNeedFeelInput.name,
  'move.evidenceTypes': UI.sceneNeedEvidenceSelect.name,
  'move.materialKinds': UI.sceneNeedMaterialGroup.name,
  'move.notes': UI.reviseNotesInput.name,
  'move.cutRef': UI.moveUseCutRefInput.name,
  'move.variant': UI.moveUseVariantSelect.name,
  'episode.notes': UI.reworkNotesInput.name,
  'episode.episodesInProduction': UI.episodesInProductionInput.name,
  'episode.seriesPlanReviewRounds': UI.seriesPlanReviewRoundsInput.name,
  'episode.playbookMoveReviewRounds': UI.playbookMoveReviewRoundsInput.name,
  'episode.episodeReviewRounds': UI.episodeReviewRoundsInput.name,
};

/**
 * Resolves a diff row's `field` key to the exact human label shown on the item's edit screen:
 * built-in fields via `DIFF_FIELD_LABELS`, custom attribute fields via the owner-defined
 * `customFieldLabels` map. Unknown built-in keys fail loudly in dev/test and fall back to
 * `"Field"` in production builds so a raw key never leaks into the card.
 */
export function diffFieldLabel(
  kind: AssistantItemRefValue['kind'],
  field: string,
  customFieldLabels?: Record<string, string>,
): string {
  const builtIn = DIFF_FIELD_LABELS[`${kind}.${field}`];
  if (builtIn) return builtIn;
  const custom = customFieldLabels?.[field];
  if (custom) return custom;
  const env = (import.meta as { env?: { DEV?: boolean; MODE?: string } }).env;
  if (env?.DEV || env?.MODE === 'test') {
    throw new Error(`Unknown diff field "${field}" for ${kind}`);
  }
  return 'Field';
}
