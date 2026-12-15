import type { PlanReviewRun, SeriesPlan } from '@aio/domain-agent';
import type { AgentEvent } from '@aio/agent-events';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { appendRunEvent, type RunStatus } from '../run/event-store.js';

/**
 * A job write's outcome: `false` when it updated 0 rows (the run was superseded), or the stored
 * event when the write and the run event committed together (`REQ-series-020`).
 */
export type PlanWriteResult = void | boolean | { wrote: boolean; event: AgentEvent | null };

/**
 * Job-side series writes. Every write is the compare-and-set of REQ-series-016 M1:
 * `WHERE id = $series AND active_run_id = $run AND plan_status = 'drafting'` (checked on the
 * locked row). 0 rows updated means the run was superseded: the method returns `false` and
 * writes nothing else. A write that ends or pauses the run also appends its run event in the
 * same transaction (REQ-series-020 M1–M4).
 */
export interface SeriesPlanStorePort {
  saveDraft(
    seriesId: string,
    plan: SeriesPlan,
    runId?: string,
    traceId?: string,
  ): Promise<PlanWriteResult>;
  markProposed(input: {
    seriesId: string;
    plan: SeriesPlan;
    reviewRun: PlanReviewRun;
    runId?: string;
    traceId?: string;
  }): Promise<PlanWriteResult>;
  approveAndMaterializeEpisodes(input: {
    seriesId: string;
    channelId: string;
    plan: SeriesPlan;
    reviewRun: PlanReviewRun;
    runId?: string;
    traceId?: string;
  }): Promise<PlanWriteResult>;
  markFailed(input: {
    seriesId: string;
    failedTask: string;
    failedError: string;
    reviewRun?: PlanReviewRun | null;
    runId?: string;
    traceId?: string;
  }): Promise<PlanWriteResult>;
  /** Reads the run status so a delivery can check its claim before appending (REQ-series-021 M1). */
  isRunStatus?(runId: string, status: RunStatus): Promise<boolean>;
  /** No longer used by the worker; kept so older harnesses still typecheck (design.md). */
  clearFailure?(seriesId: string): Promise<void>;
  markCancelled?(input: {
    seriesId: string;
    runId?: string;
    traceId?: string;
    reason?: string;
  }): Promise<PlanWriteResult>;
  failAbandonedRun?(input: {
    seriesId: string;
    runId: string;
    jobKind: string;
    failedTask?: string;
    error: string;
  }): Promise<AgentEvent | null>;
}

interface LockedSeries {
  planStatus: string;
  activeRunId: string | null;
  planReviewRun: PlanReviewRun | null;
}

const FIRST_TASK: Record<string, string> = {
  'series-plan:start': 'series.plan.draft',
  'series-plan:resume': 'series.plan.materialize',
  'series-plan:retry': 'series.plan.draft',
};

const STALL_REASON = 'job stalled more than allowable limit';

export class SeriesPlanStore implements SeriesPlanStorePort {
  constructor(private readonly pool: pg.Pool) {}

  private async transaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const value = await fn(client);
      await client.query('COMMIT');
      return value;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  /** Locks the series row and decides from what it reads there (REQ-series-016 M1). */
  private async lockSeries(client: pg.PoolClient, seriesId: string): Promise<LockedSeries | null> {
    const res = await client.query(
      `SELECT plan_status, active_run_id, plan_review_run FROM series WHERE id = $1 FOR UPDATE`,
      [seriesId],
    );
    const row = res.rows[0] as
      | { plan_status: string; active_run_id: string | null; plan_review_run: PlanReviewRun | null }
      | undefined;
    if (!row) return null;
    return {
      planStatus: row.plan_status,
      activeRunId: row.active_run_id,
      planReviewRun: row.plan_review_run,
    };
  }

  async isRunStatus(runId: string, status: RunStatus): Promise<boolean> {
    const res = await this.pool.query(`SELECT status FROM runs WHERE id = $1`, [runId]);
    return (res.rows[0] as { status: string } | undefined)?.status === status;
  }

  async saveDraft(seriesId: string, plan: SeriesPlan, runId?: string): Promise<PlanWriteResult> {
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
    traceId?: string;
  }): Promise<PlanWriteResult> {
    return this.transaction(async (client) => {
      const locked = await this.lockSeries(client, input.seriesId);
      if (
        !locked ||
        locked.activeRunId !== (input.runId ?? null) ||
        locked.planStatus !== 'drafting'
      ) {
        return { wrote: false, event: null };
      }

      // The approval_gate node re-executes when the run is resumed to materialize; the pause
      // belongs to the first pass only (plan_review_run is NULL until then). A resumed pass for
      // the same run is not superseded and appends nothing.
      if (locked.planReviewRun !== null) {
        return { wrote: true, event: null };
      }

      const event = await appendRunEvent(client, {
        type: 'awaiting_approval',
        runId: input.runId ?? '',
        traceId: input.traceId || randomUUID(),
        prompt: 'Approve series plan to materialize episodes',
      });
      if (!event) return { wrote: false, event: null };

      await client.query(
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
      return { wrote: true, event };
    });
  }

  async approveAndMaterializeEpisodes(input: {
    seriesId: string;
    channelId: string;
    plan: SeriesPlan;
    reviewRun: PlanReviewRun;
    runId?: string;
    traceId?: string;
  }): Promise<PlanWriteResult> {
    return this.transaction(async (client) => {
      const locked = await this.lockSeries(client, input.seriesId);
      if (
        !locked ||
        locked.activeRunId !== (input.runId ?? null) ||
        locked.planStatus !== 'drafting'
      ) {
        return { wrote: false, event: null };
      }

      // Claim completion before replacing any episodes: a refused run transition must leave
      // the entire transaction unchanged, including the old planned slate.
      const event = await appendRunEvent(
        client,
        {
          type: 'completed',
          runId: input.runId ?? '',
          traceId: input.traceId || randomUUID(),
          output: `Series plan approved with ${input.plan.episodes.length} planned episodes`,
        },
        ['running'],
      );
      if (!event) return { wrote: false, event: null };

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
      return { wrote: true, event };
    });
  }

  async markFailed(input: {
    seriesId: string;
    failedTask: string;
    failedError: string;
    reviewRun?: PlanReviewRun | null;
    runId?: string;
    traceId?: string;
  }): Promise<PlanWriteResult> {
    return this.transaction(async (client) => {
      const locked = await this.lockSeries(client, input.seriesId);
      if (
        !locked ||
        locked.activeRunId !== (input.runId ?? null) ||
        locked.planStatus !== 'drafting'
      ) {
        return { wrote: false, event: null };
      }

      // REQ-series-021 M12, N8: an approved run (approving, or with a resumed event) fails on
      // series.plan.materialize, derived under the series and runs row locks from the committed
      // state. A run is approving when plan_review_run is not null (Approve committed).
      // The handler's failedTask (which may be a fallback like series.plan.draft) is ignored.
      const derivedFailedTask: string =
        locked.planReviewRun !== null ? 'series.plan.materialize' : input.failedTask;

      const event = await appendRunEvent(
        client,
        {
          type: 'failed',
          runId: input.runId ?? '',
          traceId: input.traceId || randomUUID(),
          error: input.failedError,
          failedTask: derivedFailedTask,
        },
        ['running'],
      );
      if (!event) return { wrote: false, event: null };

      if (input.reviewRun !== undefined) {
        await client.query(
          `UPDATE series
           SET plan_status = 'failed',
               failed_task = $2,
               failed_error = $3,
               plan_review_run = $4::jsonb,
               updated_at = NOW()
           WHERE id = $1`,
          [
            input.seriesId,
            derivedFailedTask,
            input.failedError,
            input.reviewRun ? JSON.stringify(input.reviewRun) : null,
          ],
        );
      } else {
        await client.query(
          `UPDATE series
           SET plan_status = 'failed',
               failed_task = $2,
               failed_error = $3,
               updated_at = NOW()
           WHERE id = $1`,
          [input.seriesId, derivedFailedTask, input.failedError],
        );
      }
      return { wrote: true, event };
    });
  }

  /**
   * The rejected-at-the-gate reset or an abort: the run's terminal `cancelled` event and the
   * series' resulting state commit together, only when the run is still the active one.
   */
  async markCancelled(input: {
    seriesId: string;
    runId?: string;
    traceId?: string;
    reason?: string;
  }): Promise<PlanWriteResult> {
    return this.transaction(async (client) => {
      const locked = await this.lockSeries(client, input.seriesId);
      if (
        !locked ||
        locked.activeRunId !== (input.runId ?? null) ||
        locked.planStatus !== 'drafting'
      ) {
        return { wrote: false, event: null };
      }

      const event = await appendRunEvent(
        client,
        {
          type: 'cancelled',
          runId: input.runId ?? '',
          traceId: input.traceId || randomUUID(),
          reason: input.reason ?? 'Rejected at approval gate',
        },
        ['queued', 'running', 'awaiting_approval'],
      );
      if (!event) return { wrote: false, event: null };

      await client.query(
        `UPDATE series
         SET plan_status = CASE
               WHEN EXISTS (SELECT 1 FROM episodes WHERE series_id = $1) THEN 'approved'
               ELSE 'none'
             END,
             failed_task = NULL,
             failed_error = NULL,
             updated_at = NOW()
         WHERE id = $1`,
        [input.seriesId],
      );
      return { wrote: true, event };
    });
  }

  /**
   * Closes the run of a stalled job (REQ-series-021 M5). One transaction: locks the series row,
   * then the `runs` row, and writes only when the series is drafting on that run and the run is
   * still `queued` or `running`. Returns the stored `failed` event, or `null` when it wrote
   * nothing (REQ-series-021 N3).
   * Also closes an approving run that is still `awaiting_approval` or `running` (REQ-series-021 M8).
   * The `failedError` says "The worker stopped..." only for BullMQ's stall reason (M10).
   */
  async failAbandonedRun(input: {
    seriesId: string;
    runId: string;
    jobKind: string;
    failedTask?: string;
    error: string;
  }): Promise<AgentEvent | null> {
    return this.transaction(async (client) => {
      const locked = await this.lockSeries(client, input.seriesId);
      if (!locked || locked.activeRunId !== input.runId) {
        return null;
      }
      // Also allow approving runs for resume jobs (M8): series is drafting with a review run,
      // and the run is awaiting_approval (paused) or running (claimed but not yet checkpointed).
      const isApprovingResume =
        input.jobKind === 'series-plan:resume' &&
        locked.planStatus === 'drafting' &&
        locked.planReviewRun !== null;
      if (!isApprovingResume && locked.planStatus !== 'drafting') {
        return null;
      }

      const runStatusRows = await client.query(`SELECT status FROM runs WHERE id = $1 FOR UPDATE`, [
        input.runId,
      ]);
      const runStatus = runStatusRows.rows[0]?.status as RunStatus | undefined;
      if (!runStatus) return null;
      if (!isApprovingResume && runStatus !== 'queued' && runStatus !== 'running') {
        return null;
      }
      if (isApprovingResume && runStatus !== 'awaiting_approval' && runStatus !== 'running') {
        return null;
      }

      const lastStep = await client.query(
        `SELECT type, payload FROM run_events
         WHERE run_id = $1
         ORDER BY seq DESC`,
        [input.runId],
      );
      let failedTask: string | undefined;
      if (isApprovingResume) {
        // For an approving resume job, the failed task is always materialize (the resume job's
        // first task), regardless of what the previous start job did (M8).
        failedTask = FIRST_TASK[input.jobKind] ?? 'series.plan.materialize';
      } else {
        for (const row of lastStep.rows as Array<{
          type: string;
          payload: Record<string, unknown>;
        }>) {
          if (row.type === 'running' || row.type === 'resumed') break;
          if (row.type === 'step' && typeof row.payload.node === 'string') {
            failedTask = row.payload.node;
            break;
          }
        }
        failedTask =
          failedTask ?? input.failedTask ?? FIRST_TASK[input.jobKind] ?? 'series.plan.draft';
      }

      const isStallReason = input.error === STALL_REASON;
      const failedError = isStallReason
        ? `The worker stopped while running ${failedTask}`
        : `The job failed while running ${failedTask}: ${input.error}`;

      const allowedStatuses = isApprovingResume
        ? (['awaiting_approval', 'running'] satisfies RunStatus[])
        : (['queued', 'running'] satisfies RunStatus[]);
      const event = await appendRunEvent(
        client,
        {
          type: 'failed',
          runId: input.runId,
          traceId: 'worker-stalled',
          error: failedError,
          failedTask,
        },
        allowedStatuses,
      );
      if (!event) return null;

      await client.query(
        `UPDATE series
         SET plan_status = 'failed',
             failed_task = $2,
             failed_error = $3,
             updated_at = NOW()
         WHERE id = $1`,
        [input.seriesId, failedTask, failedError],
      );
      return event;
    });
  }
}
