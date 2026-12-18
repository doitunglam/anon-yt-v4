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
