import type { PlanReviewRun, SeriesPlan, SeriesPlanPersistencePort } from '@aio/domain-agent';
import type pg from 'pg';

export interface SeriesPlanStorePort extends SeriesPlanPersistencePort {
  markFailed(input: {
    seriesId: string;
    failedTask: string;
    failedError: string;
    reviewRun?: PlanReviewRun | null;
  }): Promise<void>;
  clearFailure(seriesId: string): Promise<void>;
}

export class SeriesPlanStore implements SeriesPlanStorePort {
  constructor(private readonly pool: pg.Pool) {}

  async saveDraft(_seriesId: string, _plan: SeriesPlan): Promise<void> {
    void this.pool;
    throw new Error('NotImplemented');
  }

  async markProposed(_input: {
    seriesId: string;
    plan: SeriesPlan;
    reviewRun: PlanReviewRun;
  }): Promise<void> {
    throw new Error('NotImplemented');
  }

  async approveAndMaterializeEpisodes(_input: {
    seriesId: string;
    channelId: string;
    plan: SeriesPlan;
    reviewRun: PlanReviewRun;
  }): Promise<void> {
    throw new Error('NotImplemented');
  }

  async markFailed(_input: {
    seriesId: string;
    failedTask: string;
    failedError: string;
    reviewRun?: PlanReviewRun | null;
  }): Promise<void> {
    throw new Error('NotImplemented');
  }

  async clearFailure(_seriesId: string): Promise<void> {
    throw new Error('NotImplemented');
  }
}
