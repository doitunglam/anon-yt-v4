import type {
  Cut,
  EpisodeCompositionProps,
  EpisodeDetail,
  EpisodeOutput,
  EpisodeOutputStatus,
  EpisodeStepId,
  EpisodeStepView,
  ProductionSettings,
} from '@aio/contract';
import type { AgentEvent, EpisodeStartInput } from '@aio/agent-events';

export const EPISODE_STEP_ORDER: readonly EpisodeStepId[] = [
  'investigation',
  'script',
  'material',
  'assembly',
];

/** The episode's status values (design.md → Definitions → Episode status). */
export const EPISODE_STATUS = {
  planned: 'planned',
  waiting: 'waiting',
  producing: 'producing',
  held: 'held',
  failed: 'failed',
  cancelled: 'cancelled',
  done: 'done',
} as const;

export type EpisodeStatus = (typeof EPISODE_STATUS)[keyof typeof EPISODE_STATUS];

/** A canonical task name is `episode.<step>.<kind>` (REQ-video-007 M2). */
export const EPISODE_TASK_NAME = /^episode\.(investigation|script|material|assembly)\.[a-z-]+$/;

export function isCanonicalTaskName(name: string): boolean {
  return EPISODE_TASK_NAME.test(name);
}

/** The task a step's first kind falls back to when a job fails before any node started. */
export function fallbackTaskForStep(step: EpisodeStepId): string {
  const kind: Record<EpisodeStepId, string> = {
    investigation: 'fact-sheet',
    script: 'script',
    material: 'moves',
    assembly: 'video',
  };
  return `episode.${step}.${kind[step]}`;
}

export const DEFAULT_EPISODE_TASK = 'episode.investigation.fact-sheet';

export class EpisodeNotFoundError extends Error {
  readonly code = 'NOT_FOUND';
  constructor(message: string) {
    super(message);
    this.name = 'EpisodeNotFoundError';
  }
}

export class EpisodeConflictError extends Error {
  readonly code = 'CONFLICT';
  constructor(message: string) {
    super(message);
    this.name = 'EpisodeConflictError';
  }
}

export class EpisodeValidationError extends Error {
  readonly code = 'BAD_REQUEST';
  constructor(message: string) {
    super(message);
    this.name = 'EpisodeValidationError';
  }
}

export interface EpisodeRecord {
  detail: EpisodeDetail;
  threadId: string | null;
  requestedAt: Date | null;
  pendingAction: EpisodePendingAction | null;
  retryCount: number;
  planValid: boolean;
  planRefusal: string | null;
  channelBrief: string;
  outputPlan: unknown;
  compositionProps: EpisodeCompositionProps | null;
}

/** What the queued run's pending action is (design.md → Repository port). */
export type EpisodePendingAction =
  | { kind: 'start' }
  | { kind: 'resume' }
  | { kind: 'retry'; failedTask: string }
  | { kind: 'rework'; fromStep: EpisodeStepId; notes: string };

/** A run row as the episodes domain sees it (queued/running/awaiting_approval/terminal). */
export interface EpisodeRunRecord {
  id: string;
  status: 'queued' | 'running' | 'awaiting_approval' | 'completed' | 'failed' | 'cancelled';
  startInput: EpisodeStartInput;
  events: AgentEvent[];
}

/**
 * Convenience predicates used by the API service and both repository backends so the state
 * tables of `design.md` read as one rule set (REQ-video-019, 022).
 */
export function isNonTerminalRun(status: EpisodeRunRecord['status']): boolean {
  return status === 'queued' || status === 'running' || status === 'awaiting_approval';
}

export function isTerminalRun(status: EpisodeRunRecord['status']): boolean {
  return status === 'completed' || status === 'failed' || status === 'cancelled';
}

export function outputIsProposedOwner(output: EpisodeOutput): boolean {
  return (
    output.approver === 'owner' && output.status === ('proposed' satisfies EpisodeOutputStatus)
  );
}

/** The line position of a waiting episode among all waiting episodes (REQ-video-002 M2). */
export function computeLinePosition(
  waiting: Array<{ id: string; requestedAt: Date | null }>,
  episodeId: string,
): number | null {
  const ordered = [...waiting].sort((a, b) => {
    const ta = a.requestedAt?.getTime() ?? 0;
    const tb = b.requestedAt?.getTime() ?? 0;
    return ta !== tb ? ta - tb : a.id.localeCompare(b.id);
  });
  const index = ordered.findIndex((e) => e.id === episodeId);
  return index === -1 ? null : index + 1;
}

/** A step's outputs in plan order, as persisted. */
export function stepView(step: EpisodeStepView): EpisodeStepView {
  return {
    step: step.step,
    state: step.state,
    round: step.round,
    outputs: [...step.outputs],
  };
}

export type { Cut, EpisodeCompositionProps, EpisodeDetail, EpisodeOutput, ProductionSettings };
