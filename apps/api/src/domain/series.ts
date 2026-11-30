import {
  SERIES_EPISODE_COUNT_MAX,
  SERIES_EPISODE_COUNT_MIN,
  SERIES_TITLE_MAX_CHARS,
  SERIES_TOPIC_MAX_CHARS,
  type PlanReviewRun,
  type SeriesPlan,
  type SeriesPlanStatus,
} from '@aio/contract';

export interface Series {
  id: string;
  channelId: string;
  title: string;
  topic: string;
  episodeCount: number;
  planStatus: SeriesPlanStatus;
  plan: SeriesPlan | null;
  reviewRun: PlanReviewRun | null;
  activeRunId: string | null;
  failedTask: string | null;
  failedError: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface Episode {
  id: string;
  seriesId: string;
  channelId: string;
  order: number;
  title: string;
  question: string;
  pitch: string;
  demand: string;
  surprise: string;
  cost: string;
  status: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface SeriesActivityCounts {
  producing: boolean;
  waitingCount: number;
  activeItemsCount: number;
}

export class SeriesNotFoundError extends Error {
  constructor(seriesId: string) {
    super(`Series ${seriesId} not found`);
    this.name = 'SeriesNotFoundError';
  }
}

export class InvalidSeriesInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidSeriesInputError';
  }
}

export class SeriesPlanNotReadyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SeriesPlanNotReadyError';
  }
}

export class SeriesPlanConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SeriesPlanConflictError';
  }
}

export function validateSeriesTitle(title: string): string {
  const trimmed = title.trim();
  if (trimmed.length === 0) {
    throw new InvalidSeriesInputError('Series title is required');
  }
  if (trimmed.length > SERIES_TITLE_MAX_CHARS) {
    throw new InvalidSeriesInputError(
      `Series title must be at most ${SERIES_TITLE_MAX_CHARS} characters`,
    );
  }
  return trimmed;
}

export function validateSeriesTopic(topic: string): string {
  const trimmed = topic.trim();
  if (trimmed.length > SERIES_TOPIC_MAX_CHARS) {
    throw new InvalidSeriesInputError(
      `Series topic must be at most ${SERIES_TOPIC_MAX_CHARS} characters`,
    );
  }
  return trimmed;
}

export function validateSeriesEpisodeCount(episodeCount: number): number {
  if (
    !Number.isInteger(episodeCount) ||
    episodeCount < SERIES_EPISODE_COUNT_MIN ||
    episodeCount > SERIES_EPISODE_COUNT_MAX
  ) {
    throw new InvalidSeriesInputError(
      `Episode count must be an integer between ${SERIES_EPISODE_COUNT_MIN} and ${SERIES_EPISODE_COUNT_MAX}`,
    );
  }
  return episodeCount;
}

export function assertCanStartOrReworkPlan(series: Series): void {
  if (series.planStatus === 'drafting') {
    throw new SeriesPlanConflictError('Series plan is already drafting');
  }
}

export function assertCanApprovePlan(series: Series): string {
  if (series.planStatus !== 'proposed') {
    throw new SeriesPlanConflictError(
      `Cannot approve series plan while status is "${series.planStatus}"`,
    );
  }
  if (!series.reviewRun?.passed) {
    throw new SeriesPlanConflictError('Cannot approve series plan before the checklist passes');
  }
  if (!series.activeRunId) {
    throw new SeriesPlanConflictError('No active run to approve for this series');
  }
  return series.activeRunId;
}

/**
 * design.md → Definitions → Checklist-exhausted failure: never depends on the failedError text or
 * on an earlier run (REQ-series-007 M3, N4).
 */
export function isChecklistExhaustedFailure(
  series: Pick<Series, 'planStatus' | 'failedTask' | 'reviewRun'>,
): boolean {
  return (
    series.planStatus === 'failed' &&
    series.failedTask === 'series.plan.review' &&
    series.reviewRun !== null &&
    !series.reviewRun.passed
  );
}

export function assertCanRetryPlanTask(series: Series): { runId: string; failedTask: string } {
  if (series.planStatus !== 'failed') {
    throw new SeriesPlanConflictError(
      `Cannot retry series plan task while status is "${series.planStatus}"`,
    );
  }
  if (isChecklistExhaustedFailure(series)) {
    throw new SeriesPlanConflictError(
      'Checklist did not pass after all review rounds; use Rework Plan instead of Retry',
    );
  }
  if (!series.activeRunId || !series.failedTask) {
    throw new SeriesPlanConflictError('No failed task recorded for this series');
  }
  return {
    runId: series.activeRunId,
    failedTask: series.failedTask,
  };
}
