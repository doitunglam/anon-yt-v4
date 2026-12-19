import { JOB_STATUS_LABELS } from '../../../shared/ui';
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
