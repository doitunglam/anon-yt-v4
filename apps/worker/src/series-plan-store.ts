import type { PlanReviewRun, SeriesPlan, SeriesPlanPersistencePort } from '@aio/domain-agent';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';

export interface SeriesPlanStorePort extends SeriesPlanPersistencePort {
  markFailed(input: {
    seriesId: string;
    failedTask: string;
    failedError: string;
    reviewRun?: PlanReviewRun | null;
  }): Promise<void>;
  clearFailure(seriesId: string): Promise<void>;
  markCancelled?(seriesId: string): Promise<void>;
}

export class SeriesPlanStore implements SeriesPlanStorePort {
  constructor(private readonly pool: pg.Pool) {}

  async saveDraft(seriesId: string, plan: SeriesPlan): Promise<void> {
    await this.pool.query(
      `UPDATE series
       SET plan = $2::jsonb, updated_at = NOW()
       WHERE id = $1`,
      [seriesId, JSON.stringify(plan)],
    );
  }

  async markProposed(input: {
    seriesId: string;
    plan: SeriesPlan;
    reviewRun: PlanReviewRun;
  }): Promise<void> {
    await this.pool.query(
      `UPDATE series
       SET plan_status = 'proposed',
           plan = $2::jsonb,
           plan_review_run = $3::jsonb,
           failed_task = NULL,
           failed_error = NULL,
           updated_at = NOW()
       WHERE id = $1`,
      [input.seriesId, JSON.stringify(input.plan), JSON.stringify(input.reviewRun)],
    );
  }

  async approveAndMaterializeEpisodes(input: {
    seriesId: string;
    channelId: string;
    plan: SeriesPlan;
    reviewRun: PlanReviewRun;
  }): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      // Replace only unstarted ('planned') episodes; preserve any in-production rows
      await client.query(`DELETE FROM episodes WHERE series_id = $1 AND status = 'planned'`, [
        input.seriesId,
      ]);

      for (const ep of input.plan.episodes) {
        await client.query(
          `INSERT INTO episodes (
             id, series_id, channel_id, "order", title, question, pitch,
             demand, surprise, cost, status, created_at, updated_at
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'planned', NOW(), NOW())`,
          [
            randomUUID(),
            input.seriesId,
            input.channelId,
            ep.order,
            ep.title,
            ep.question,
            ep.pitch,
            ep.demand,
            ep.surprise,
            ep.cost,
          ],
        );
      }

      await client.query(
        `UPDATE series
         SET plan_status = 'approved',
             plan = $2::jsonb,
             plan_review_run = $3::jsonb,
             failed_task = NULL,
             failed_error = NULL,
             updated_at = NOW()
         WHERE id = $1`,
        [input.seriesId, JSON.stringify(input.plan), JSON.stringify(input.reviewRun)],
      );

      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async markFailed(input: {
    seriesId: string;
    failedTask: string;
    failedError: string;
    reviewRun?: PlanReviewRun | null;
  }): Promise<void> {
    if (input.reviewRun !== undefined) {
      await this.pool.query(
        `UPDATE series
         SET plan_status = 'failed',
             failed_task = $2,
             failed_error = $3,
             plan_review_run = $4::jsonb,
             updated_at = NOW()
         WHERE id = $1`,
        [
          input.seriesId,
          input.failedTask,
          input.failedError,
          input.reviewRun ? JSON.stringify(input.reviewRun) : null,
        ],
      );
      return;
    }

    await this.pool.query(
      `UPDATE series
       SET plan_status = 'failed',
           failed_task = $2,
           failed_error = $3,
           updated_at = NOW()
       WHERE id = $1`,
      [input.seriesId, input.failedTask, input.failedError],
    );
  }

  async clearFailure(seriesId: string): Promise<void> {
    await this.pool.query(
      `UPDATE series
       SET plan_status = 'drafting',
           failed_task = NULL,
           failed_error = NULL,
           updated_at = NOW()
       WHERE id = $1`,
      [seriesId],
    );
  }

  async markCancelled(seriesId: string): Promise<void> {
    await this.pool.query(
      `UPDATE series
       SET plan_status = CASE
             WHEN EXISTS (SELECT 1 FROM episodes WHERE series_id = $1) THEN 'approved'
             ELSE 'none'
           END,
           failed_task = NULL,
           failed_error = NULL,
           updated_at = NOW()
       WHERE id = $1 AND plan_status = 'drafting'`,
      [seriesId],
    );
  }
}
