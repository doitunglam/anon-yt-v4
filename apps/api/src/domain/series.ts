import type { PlanReviewRun, SeriesPlan, SeriesPlanStatus } from '@aio/contract';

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
