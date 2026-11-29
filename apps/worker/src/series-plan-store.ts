import type {
  PlanReviewRun,
  PlanWriteOutcome,
  SeriesPlan,
  SeriesPlanPersistencePort,
} from '@aio/domain-agent';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';

/**
 * Job-side series writes. Every write is the compare-and-set of REQ-series-016 M1:
 * `WHERE id = $series AND active_run_id = $run AND plan_status = 'drafting'`.
 * 0 rows updated means the run was superseded: the method returns `false` and writes nothing else.
 */
export interface SeriesPlanStorePort extends SeriesPlanPersistencePort {
  saveDraft(seriesId: string, plan: SeriesPlan, runId?: string): Promise<PlanWriteOutcome>;
  markProposed(input: {
    seriesId: string;
    plan: SeriesPlan;
    reviewRun: PlanReviewRun;
    runId?: string;
  }): Promise<PlanWriteOutcome>;
  approveAndMaterializeEpisodes(input: {
    seriesId: string;
    channelId: string;
    plan: SeriesPlan;
    reviewRun: PlanReviewRun;
    runId?: string;
  }): Promise<PlanWriteOutcome>;
  markFailed(input: {
    seriesId: string;
    failedTask: string;
    failedError: string;
    reviewRun?: PlanReviewRun | null;
    runId?: string;
  }): Promise<PlanWriteOutcome>;
  /** No longer used by the worker; kept so older harnesses still typecheck (design.md). */
  clearFailure?(seriesId: string): Promise<void>;
  markCancelled?(seriesId: string, runId?: string): Promise<PlanWriteOutcome>;
}

export class SeriesPlanStore implements SeriesPlanStorePort {
  constructor(private readonly pool: pg.Pool) {}

  async saveDraft(
    seriesId: string,
    plan: SeriesPlan,
    runId?: string,
  ): Promise<PlanWriteOutcome> {
    const res = await this.pool.query(
      `UPDATE series
       SET plan = $2::jsonb, updated_at = NOW()
       WHERE id = $1 AND active_run_id = $3 AND plan_status = 'drafting'`,
      [seriesId, JSON.stringify(plan), runId ?? null],
    );
    return (res.rowCount ?? 0) > 0;
  }

  async markProposed(input: {
    seriesId: string;
    plan: SeriesPlan;
    reviewRun: PlanReviewRun;
    runId?: string;
  }): Promise<PlanWriteOutcome> {
    // The approval_gate node re-executes when the run is resumed to materialize; the proposed
    // write belongs to the first pass only (plan_review_run is NULL until then, and every new
    // run starts with it NULL). A resumed pass for the same run is not superseded.
    const res = await this.pool.query(
      `UPDATE series
       SET plan_status = 'proposed',
           plan = $2::jsonb,
           plan_review_run = $3::jsonb,
           failed_task = NULL,
           failed_error = NULL,
           updated_at = NOW()
       WHERE id = $1 AND active_run_id = $4 AND plan_status = 'drafting'
         AND plan_review_run IS NULL`,
      [input.seriesId, JSON.stringify(input.plan), JSON.stringify(input.reviewRun), input.runId ?? null],
    );
    if ((res.rowCount ?? 0) > 0) return true;

    const existing = await this.pool.query(
      `SELECT plan_status, plan_review_run, active_run_id FROM series WHERE id = $1`,
      [input.seriesId],
    );
    const row = existing.rows[0] as
      | { plan_status: string; plan_review_run: PlanReviewRun | null; active_run_id: string | null }
      | undefined;
    // Idempotent replay: this same run already stored its passing review (it is proposed, or the
    // owner approved it and it is approving). Not superseded.
    return (
      row !== undefined &&
      row.active_run_id === (input.runId ?? null) &&
      row.plan_review_run?.passed === true
    );
  }

  async approveAndMaterializeEpisodes(input: {
    seriesId: string;
    channelId: string;
    plan: SeriesPlan;
    reviewRun: PlanReviewRun;
    runId?: string;
  }): Promise<PlanWriteOutcome> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      // Take the series row lock first; materialize decides from what it reads under it
      // (REQ-series-016 M1, M4).
      const locked = await client.query(
        `SELECT plan_status, active_run_id FROM series WHERE id = $1 FOR UPDATE`,
        [input.seriesId],
      );
      const row = locked.rows[0] as
        | { plan_status: string; active_run_id: string | null }
        | undefined;
      if (
        !row ||
        row.active_run_id !== (input.runId ?? null) ||
        row.plan_status !== 'drafting'
      ) {
        await client.query('ROLLBACK');
        return false;
      }

      // Kept episodes keep their order; the new slate is numbered after the highest kept order
      // (REQ-series-009 M5, N3).
      const kept = await client.query(
        `SELECT COALESCE(MAX("order"), 0)::int AS max_order
         FROM episodes WHERE series_id = $1 AND status <> 'planned'`,
        [input.seriesId],
      );
      let nextOrder = (kept.rows[0] as { max_order: number } | undefined)?.max_order ?? 0;

      await client.query(`DELETE FROM episodes WHERE series_id = $1 AND status = 'planned'`, [
        input.seriesId,
      ]);

      for (const ep of input.plan.episodes) {
        nextOrder += 1;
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
            nextOrder,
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
      return true;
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
    runId?: string;
  }): Promise<PlanWriteOutcome> {
    if (input.reviewRun !== undefined) {
      const res = await this.pool.query(
        `UPDATE series
         SET plan_status = 'failed',
             failed_task = $2,
             failed_error = $3,
             plan_review_run = $4::jsonb,
             updated_at = NOW()
         WHERE id = $1 AND active_run_id = $5 AND plan_status = 'drafting'`,
        [
          input.seriesId,
          input.failedTask,
          input.failedError,
          input.reviewRun ? JSON.stringify(input.reviewRun) : null,
          input.runId ?? null,
        ],
      );
      return (res.rowCount ?? 0) > 0;
    }

    const res = await this.pool.query(
      `UPDATE series
       SET plan_status = 'failed',
           failed_task = $2,
           failed_error = $3,
           updated_at = NOW()
       WHERE id = $1 AND active_run_id = $4 AND plan_status = 'drafting'`,
      [input.seriesId, input.failedTask, input.failedError, input.runId ?? null],
    );
    return (res.rowCount ?? 0) > 0;
  }

  async markCancelled(seriesId: string, runId?: string): Promise<PlanWriteOutcome> {
    const res = await this.pool.query(
      `UPDATE series
       SET plan_status = CASE
             WHEN EXISTS (SELECT 1 FROM episodes WHERE series_id = $1) THEN 'approved'
             ELSE 'none'
           END,
           failed_task = NULL,
           failed_error = NULL,
           updated_at = NOW()
       WHERE id = $1 AND plan_status = 'drafting' AND active_run_id = $2`,
      [seriesId, runId ?? null],
    );
    return (res.rowCount ?? 0) > 0;
  }
}
