export const SERIES_PLAN_GRAPH_VERSION = '1.0.0' as const;

export const SERIES_PLAN_DEFAULT_CHECKLIST = [
  'Premise and viewer promise are specific, clear, and aligned with the channel brief',
  'Episode slate matches the requested episode count in logical order',
  'Every episode has a distinct question, pitch, and non-overlapping angle',
  'No episode repeats an existing in-production episode on this series',
] as const;

export type SeriesPlanTaskName =
  | 'series.plan.draft'
  | 'series.plan.measure'
  | 'series.plan.review'
  | 'series.plan.revise'
  | 'series.plan.materialize';

export interface PlanEpisodeIdea {
  order: number;
  title: string;
  question: string;
  pitch: string;
  demand: string;
  surprise: string;
  cost: string;
}

export interface SeriesPlan {
  premise: string;
  promise: string;
  episodes: PlanEpisodeIdea[];
}

export interface ChecklistItemResult {
  criterion: string;
  passed: boolean;
  note: string;
}

export interface ReviewRound {
  round: number;
  checks: ChecklistItemResult[];
  allPassed: boolean;
}

export interface PlanReviewRun {
  passed: boolean;
  rounds: ReviewRound[];
}

export interface LockedEpisodeInfo {
  id: string;
  order: number;
  title: string;
  question: string;
  status: string;
}

export interface SeriesPlanDraftInput {
  seriesId: string;
  channelId: string;
  title: string;
  topic: string;
  episodeCount: number;
  channelBrief: string;
  customFields: Record<string, string>;
  planBrief: string;
  mode: 'initial' | 'rework';
  ownerNotes?: string;
  previousPlan?: SeriesPlan | null;
  lockedEpisodes: LockedEpisodeInfo[];
}

export interface SeriesPlanReviewInput {
  plan: SeriesPlan;
  checklist: string[];
  measureProblems: string[];
  lockedEpisodes: LockedEpisodeInfo[];
  round: number;
}

export interface SeriesPlanReviseInput {
  plan: SeriesPlan;
  failedChecks: ChecklistItemResult[];
  measureProblems: string[];
  episodeCount: number;
  lockedEpisodes: LockedEpisodeInfo[];
  round: number;
}

export interface SeriesPlannerModelPort {
  draftPlan(input: SeriesPlanDraftInput): Promise<SeriesPlan>;
  reviewPlan(input: SeriesPlanReviewInput): Promise<ChecklistItemResult[]>;
  revisePlan(input: SeriesPlanReviseInput): Promise<SeriesPlan>;
}

/**
 * Thrown when a persistence write updated 0 rows: the run was superseded by an owner action. The
 * worker ends the job quietly, writing nothing more (REQ-series-016 M3).
 */
export class SeriesPlanSupersededError extends Error {
  constructor(seriesId: string) {
    super(`Series plan run for ${seriesId} was superseded`);
    this.name = 'SeriesPlanSupersededError';
  }
}

/**
 * A persistence write returns `false` when it updated 0 rows (the run was superseded).
 * `undefined` means it wrote.
 */
export type PlanWriteOutcome = void | boolean;

export interface SeriesPlanPersistencePort {
  saveDraft?(seriesId: string, plan: SeriesPlan): Promise<PlanWriteOutcome>;
  markProposed(input: {
    seriesId: string;
    plan: SeriesPlan;
    reviewRun: PlanReviewRun;
  }): Promise<PlanWriteOutcome>;
  approveAndMaterializeEpisodes(input: {
    seriesId: string;
    channelId: string;
    plan: SeriesPlan;
    reviewRun: PlanReviewRun;
  }): Promise<PlanWriteOutcome>;
}

export interface SeriesPlanObserver {
  onTaskStart?(info: { taskName: SeriesPlanTaskName; round: number }): void | Promise<void>;
  onTaskComplete?(info: { taskName: SeriesPlanTaskName; round: number }): void | Promise<void>;
}

export interface SeriesPlanApprovalRequest {
  graphVersion: string;
  seriesId: string;
  prompt: string;
  interruptId: string;
}
