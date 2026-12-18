import { toastReason } from '../../../shared/ui';
import type {
  ChannelDetail,
  EpisodeDetail,
  FieldDefinition,
  FieldValuesOutput,
} from '@aio/contract';

export type EpisodeStepId = EpisodeDetail['steps'][number]['step'];
export type EpisodeStepState = EpisodeDetail['steps'][number]['state'];
export type EpisodeOutputView = EpisodeDetail['steps'][number]['outputs'][number];
export type EpisodeCutView = EpisodeDetail['cuts'][number];

/** The four production steps after the read-only series plan, in pipeline order. */
export const EPISODE_STEPS: ReadonlyArray<{ key: EpisodeStepId; label: string }> = [
  { key: 'investigation', label: 'Investigation' },
  { key: 'script', label: 'Script' },
  { key: 'material', label: 'Material' },
  { key: 'assembly', label: 'Assembly' },
];

export function stepLabel(step: EpisodeStepId): string {
  return EPISODE_STEPS.find((item) => item.key === step)?.label ?? step;
}

/** Step state words (`REQ-video-ui-005` M2): the shared dot pill's vocabulary for a step. */
export const STEP_STATE_LABELS: Record<EpisodeStepState, string> = {
  waiting: 'Waiting',
  running: 'Running',
  held: 'Waiting for review',
  done: 'Done',
  failed: 'Failed',
  outdated: 'Outdated',
};

export const STEP_STATE_COLORS: Record<EpisodeStepState, string> = {
  waiting: 'gray',
  running: 'cobalt',
  held: 'yellow',
  done: 'teal',
  failed: 'red',
  outdated: 'gray',
};

export const OUTPUT_STATUS_LABELS: Record<EpisodeOutputView['status'], string> = {
  drafting: 'Drafting',
  proposed: 'Proposed',
  approved: 'Approved',
  outdated: 'Outdated',
  skipped: 'Skipped',
  failed: 'Failed',
};

export const OUTPUT_STATUS_COLORS: Record<EpisodeOutputView['status'], string> = {
  drafting: 'cobalt',
  proposed: 'yellow',
  approved: 'teal',
  outdated: 'gray',
  skipped: 'gray',
  failed: 'red',
};

export const CUT_STATUS_LABELS: Record<EpisodeCutView['status'], string> = {
  planned: 'Planned',
  'waiting-move': 'Waiting for move',
  composed: 'Composed',
};

export const CUT_STATUS_COLORS: Record<EpisodeCutView['status'], string> = {
  planned: 'gray',
  'waiting-move': 'yellow',
  composed: 'teal',
};

/** Header lifecycle actions (`REQ-video-ui-003` M4, N4): the server state alone decides them. */
export function canProduce(episode: Pick<EpisodeDetail, 'status'>): boolean {
  return episode.status === 'planned' || episode.status === 'cancelled';
}

export function canCancel(episode: Pick<EpisodeDetail, 'status'>): boolean {
  return episode.status === 'waiting' || episode.status === 'producing' || episode.status === 'held';
}

/** A task failure retries; a checklist-exhausted failure reworks instead (`REQ-video-ui-004` M7). */
export function canRetry(episode: Pick<EpisodeDetail, 'status' | 'checklistExhausted'>): boolean {
  return episode.status === 'failed' && !episode.checklistExhausted;
}

/** The activity zone exists only for work to watch or answer (`REQ-video-ui-004` M1, N1). */
export function showsActivity(episode: Pick<EpisodeDetail, 'status'>): boolean {
  return (
    episode.status === 'waiting' ||
    episode.status === 'producing' ||
    episode.status === 'held' ||
    episode.status === 'failed'
  );
}

const STARTED_STATES: ReadonlyArray<EpisodeStepState> = [
  'running',
  'held',
  'done',
  'failed',
  'outdated',
];

/** `Rework {Step}` on a started step of a held, failed or done episode (`REQ-video-ui-005` M2, N2). */
export function canReworkStep(
  episode: Pick<EpisodeDetail, 'status'>,
  state: EpisodeStepState | undefined,
): boolean {
  const episodeAllows =
    episode.status === 'held' || episode.status === 'failed' || episode.status === 'done';
  return episodeAllows && state !== undefined && STARTED_STATES.includes(state);
}

/** `Approve` only on a proposed owner output of a held episode (`REQ-video-ui-005` M4, N1). */
export function canApprove(
  episode: Pick<EpisodeDetail, 'status'>,
  output: Pick<EpisodeOutputView, 'status' | 'approver'>,
): boolean {
  return episode.status === 'held' && output.status === 'proposed' && output.approver === 'owner';
}

/**
 * The Playbook move a cut uses, as its route id: the pinned version suffix (`-v3`, `_v3`) is
 * stripped so the link opens the move itself, never a pinned version path (`REQ-video-ui-006` N1).
 */
export function cutMoveId(moveVersionId: string | null): string | null {
  if (!moveVersionId) return null;
  return moveVersionId.replace(/[-_]v\d+$/u, '');
}

export interface EpisodeDraft {
  path: string;
  durationSec: number;
}

/**
 * The rendered draft of the episode's `video` output, offered while that output is `proposed` or
 * `approved` (`P4-R6`, `REQ-video-ui-007` M4, N2): an outdated or failed draft is never offered.
 */
export function episodeDraft(episode: Pick<EpisodeDetail, 'steps'>): EpisodeDraft | null {
  for (const step of episode.steps) {
    for (const output of step.outputs) {
      if (output.kind !== 'video') continue;
      if (output.status !== 'proposed' && output.status !== 'approved') continue;
      const draft = (output.content as { draft?: Partial<EpisodeDraft> } | null)?.draft;
      if (typeof draft?.path === 'string' && draft.path.length > 0) {
        return { path: draft.path, durationSec: Number(draft.durationSec ?? 0) };
      }
    }
  }
  return null;
}

/** The active episode-level custom fields of the episode's channel (`REQ-video-ui-003` M3). */
export function episodeFields(channel: ChannelDetail | undefined): FieldDefinition[] {
  return (channel?.fieldDefinitions ?? []).filter(
    (field) => field.level === 'episode' && !field.removed,
  );
}

/** Field values as the profile and the editor show them: `lines` joined with `, `. */
export function fieldValueText(value: FieldValuesOutput['values'][string] | undefined): string {
  if (Array.isArray(value)) return value.join(', ');
  return typeof value === 'string' ? value : '';
}

/**
 * The server's own words for a failed read or write: the refusal body's message (`Database
 * timeout`, `Network down`), never the transport's status text (`REQ-video-ui-003` M5,
 * `REQ-video-ui-004` M9).
 */
export function refusalReason(error: unknown): string {
  return toastReason(error);
}
