import type pg from 'pg';
import type { AgentEvent } from '@aio/agent-events';
import type {
  CutDraft,
  EpisodeProductionPersistencePort,
  EpisodeStepId,
  ReviewRunData,
} from '@aio/domain-agent';

const TERMINAL_RUN_STATUSES = new Set(['completed', 'failed', 'cancelled']);
const CLAIMED_STATUSES = ['producing'];
const STALL_REASON = 'job stalled more than allowable limit';

function extractPayload(event: AgentEvent): Record<string, unknown> {
  const record: Record<string, unknown> = { ...event };
  delete record.runId;
  delete record.seq;
  delete record.type;
  delete record.traceId;
  delete record.ts;
  return record;
}

/**
 * Job-side episode writes. Every write is one compare-and-set statement of REQ-video-011 M1: the
 * `EXISTS` clause on `episodes (id, active_run_id, status)` is evaluated inside the same statement
 * as the write, so a superseding owner write can commit while this write is in flight and the
 * write then updates 0 rows. 0 rows means the run was superseded: `SupersededError`, nothing else
 * written (M2). A write that ends or pauses a run appends its terminal event in the same
 * transaction and returns it (REQ-video-020 M1, M3).
 */
export class EpisodeProductionStore implements EpisodeProductionPersistencePort {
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

  private superseded(episodeId: string): never {
    const error = new Error(`Episode production run for ${episodeId} was superseded`);
    error.name = 'SupersededError';
    throw error;
  }

  /** The `EXISTS` predicate text plus its parameters (episodeId, runId). */
  private claimClause(startIndex: number): { sql: string; values: string[] } {
    const statuses = CLAIMED_STATUSES.map((s) => `'${s}'`).join(', ');
    return {
      sql: `EXISTS (SELECT 1 FROM episodes e
                    WHERE e.id = $${startIndex}
                      AND e.active_run_id = $${startIndex + 1}
                      AND e.status IN (${statuses}))`,
      values: [],
    };
  }

  async markStepRunning(input: {
    episodeId: string;
    runId: string;
    step: EpisodeStepId;
  }): Promise<void> {
    const claim = this.claimClause(3);
    const result = await this.pool.query(
      `UPDATE episode_steps s
       SET state = 'running', started_at = COALESCE(s.started_at, NOW()), updated_at = NOW()
       WHERE s.episode_id = $1 AND s.step = $2 AND ${claim.sql}`,
      [input.episodeId, input.step, input.episodeId, input.runId],
    );
    if (result.rowCount === 0) this.superseded(input.episodeId);
    const episode = await this.pool.query(
      `UPDATE episodes SET current_step = $3, updated_at = NOW()
       WHERE id = $1 AND active_run_id = $2 AND status IN ('producing')`,
      [input.episodeId, input.runId, input.step],
    );
    if (episode.rowCount === 0) this.superseded(input.episodeId);
  }

  async saveOutput(input: {
    episodeId: string;
    runId: string;
    outputId: string;
    outputTypeId?: string;
    step?: EpisodeStepId;
    kind?: string;
    name?: string;
    approver?: 'owner' | 'agent';
    status: 'drafting' | 'proposed' | 'approved' | 'skipped' | 'failed' | 'outdated';
    content?: unknown;
    reviewRun?: ReviewRunData | null;
    checklist?: string[];
    approvedBy?: 'agent' | 'owner' | null;
    note?: string | null;
  }): Promise<void> {
    const outputTypeId = input.outputTypeId ?? input.outputId;
    const step = input.step ?? 'investigation';
    // One atomic upsert whose predicate rides along: a cancelled/reworked/re-produced episode
    // leaves 0 rows, and `status <> 'approved'` never overwrites an owner's approval (N1).
    const claim = this.claimClause(14);
    const result = await this.pool.query(
      `INSERT INTO episode_outputs (
         id, episode_id, output_type_id, step, kind, name, approver, status, approved_by,
         content, review_run, checklist, note
       )
       SELECT $1, $2,
              COALESCE(
                (SELECT o.output_type_id FROM episode_outputs o
                 WHERE o.episode_id = $2 AND o.id = $1),
                $3
              ),
              $4, $5, $6, $7, $8, $9,
              $10::jsonb, $11::jsonb, $12::jsonb, $13
       WHERE ${claim.sql}
       ON CONFLICT (episode_id, output_type_id) DO UPDATE SET
         status = EXCLUDED.status,
         approver = EXCLUDED.approver,
         content = COALESCE(EXCLUDED.content, episode_outputs.content),
         review_run = COALESCE(EXCLUDED.review_run, episode_outputs.review_run),
         checklist = EXCLUDED.checklist,
         approved_by = EXCLUDED.approved_by,
         note = COALESCE(EXCLUDED.note, episode_outputs.note),
         step = EXCLUDED.step,
         kind = EXCLUDED.kind,
         name = EXCLUDED.name,
         updated_at = NOW()
       WHERE episode_outputs.status <> 'approved'`,
      [
        input.outputId,
        input.episodeId,
        outputTypeId,
        step,
        input.kind ?? 'document',
        input.name ?? outputTypeId,
        input.approver ?? 'agent',
        input.status,
        input.approvedBy ?? null,
        input.content === undefined ? null : JSON.stringify(input.content),
        input.reviewRun === undefined || input.reviewRun === null
          ? null
          : JSON.stringify(input.reviewRun),
        JSON.stringify(input.checklist ?? []),
        input.note ?? null,
        input.episodeId,
        input.runId,
      ],
    );
    if (result.rowCount === 0) this.superseded(input.episodeId);
  }

  async saveCuts(input: { episodeId: string; runId: string; cuts: CutDraft[] }): Promise<void> {
    await this.transaction(async (client) => {
      // The predicate is verified under the episodes row lock so a concurrent owner write wins
      // (REQ-video-011 M1, design.md → Definitions → Held at its lock).
      const locked = await client.query(
        `SELECT status, active_run_id FROM episodes WHERE id = $1 FOR UPDATE`,
        [input.episodeId],
      );
      const row = locked.rows[0] as { status: string; active_run_id: string | null } | undefined;
      if (!row || row.active_run_id !== input.runId || !CLAIMED_STATUSES.includes(row.status)) {
        this.superseded(input.episodeId);
      }
      await client.query(`DELETE FROM cuts WHERE episode_id = $1`, [input.episodeId]);
      for (const cut of input.cuts) {
        await client.query(
          `INSERT INTO cuts (
             id, episode_id, chapter_order, "order", word_start, word_end, start_sec, end_sec,
             narration, scene_need, status
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, 'planned')`,
          [
            cut.id ?? `${input.episodeId}:${cut.chapterOrder}:${cut.order}`,
            input.episodeId,
            cut.chapterOrder,
            cut.order,
            cut.wordStart,
            cut.wordEnd,
            cut.startSec,
            cut.endSec,
            cut.narration,
            JSON.stringify(cut.sceneNeed),
          ],
        );
      }
    });
  }

  async updateCutMove(input: {
    episodeId: string;
    runId: string;
    cutId: string;
    moveVersionId: string;
    moveUseId: string;
    status: 'planned' | 'waiting-move' | 'composed';
  }): Promise<void> {
    await this.transaction(async (client) => {
      const locked = await client.query(
        `SELECT status, active_run_id FROM episodes WHERE id = $1 FOR UPDATE`,
        [input.episodeId],
      );
      const row = locked.rows[0] as { status: string; active_run_id: string | null } | undefined;
      if (!row || row.active_run_id !== input.runId || !CLAIMED_STATUSES.includes(row.status)) {
        this.superseded(input.episodeId);
      }
      const res = await client.query(
        `UPDATE cuts SET move_version_id = $3, move_use_id = $4, status = $5, updated_at = NOW()
         WHERE episode_id = $1 AND id = $2`,
        [input.episodeId, input.cutId, input.moveVersionId, input.moveUseId, input.status],
      );
      if (res.rowCount === 0) this.superseded(input.episodeId);
    });
  }

  async markHeld(input: { episodeId: string; runId: string; step: EpisodeStepId }): Promise<void> {
    await this.transaction(async (client) => {
      const episodeRes = await client.query(
        `UPDATE episodes SET status = 'held', updated_at = NOW()
         WHERE id = $1 AND active_run_id = $2 AND status = 'producing'
         RETURNING id`,
        [input.episodeId, input.runId],
      );
      if (episodeRes.rowCount === 0) this.superseded(input.episodeId);
      await client.query(
        `UPDATE episode_steps SET state = 'held', updated_at = NOW()
         WHERE episode_id = $1 AND step = $2`,
        [input.episodeId, input.step],
      );
      const event = await this.appendTerminalEvent(client, input.runId, 'awaiting_approval', {
        type: 'awaiting_approval',
        payload: { step: input.step },
      });
      if (!event) this.superseded(input.episodeId);
    });
  }

  async markDone(input: { episodeId: string; runId: string }): Promise<void> {
    await this.transaction(async (client) => {
      const episodeRes = await client.query(
        `UPDATE episodes SET status = 'done', updated_at = NOW()
         WHERE id = $1 AND active_run_id = $2 AND status = 'producing'
         RETURNING id`,
        [input.episodeId, input.runId],
      );
      if (episodeRes.rowCount === 0) this.superseded(input.episodeId);
      await client.query(
        `UPDATE episode_steps SET state = 'done', finished_at = NOW(), updated_at = NOW()
         WHERE episode_id = $1 AND step = 'assembly'`,
        [input.episodeId],
      );
      const event = await this.appendTerminalEvent(client, input.runId, 'completed', {
        type: 'completed',
        payload: {},
      });
      if (!event) this.superseded(input.episodeId);
    });
  }

  async markFailed(input: {
    episodeId: string;
    runId: string;
    step: EpisodeStepId;
    failedTask: string;
    failedError: string;
    checklistExhausted: boolean;
  }): Promise<void> {
    await this.transaction(async (client) => {
      const episodeRes = await client.query(
        `UPDATE episodes SET
           status = 'failed', failed_task = $3, failed_error = $4, checklist_exhausted = $5,
           updated_at = NOW()
         WHERE id = $1 AND active_run_id = $2 AND status IN ('producing', 'waiting')
         RETURNING id`,
        [
          input.episodeId,
          input.runId,
          input.failedTask,
          input.failedError,
          input.checklistExhausted,
        ],
      );
      if (episodeRes.rowCount === 0) this.superseded(input.episodeId);
      await client.query(
        `UPDATE episode_steps SET state = 'failed', updated_at = NOW()
         WHERE episode_id = $1 AND step = $2`,
        [input.episodeId, input.step],
      );
      const event = await this.appendTerminalEvent(client, input.runId, 'failed', {
        type: 'failed',
        payload: { error: input.failedError, failedTask: input.failedTask },
      });
      if (!event) this.superseded(input.episodeId);
    });
  }

  /**
   * CAS-fails a producing episode whose run is orphaned (REQ-video-009 M1). Returns `true` when it
   * wrote, `false` when the owner already moved the episode (never overwriting it, M4/N4).
   */
  async sweepDead(input: {
    episodeId: string;
    runId: string;
    failedTask: string;
    failedError: string;
  }): Promise<boolean> {
    return this.transaction(async (client) => {
      const episodeRes = await client.query(
        `UPDATE episodes SET
           status = 'failed', failed_task = $3, failed_error = $4, checklist_exhausted = false,
           updated_at = NOW()
         WHERE id = $1 AND active_run_id = $2 AND status = 'producing'
         RETURNING id, current_step`,
        [input.episodeId, input.runId, input.failedTask, input.failedError],
      );
      if (episodeRes.rowCount === 0) return false;
      const step = (episodeRes.rows[0] as { current_step: string | null }).current_step;
      if (step) {
        await client.query(
          `UPDATE episode_steps SET state = 'failed', updated_at = NOW()
           WHERE episode_id = $1 AND step = $2`,
          [input.episodeId, step],
        );
      }
      const appended = await this.appendTerminalEvent(client, input.runId, 'failed', {
        type: 'failed',
        payload: { error: input.failedError, failedTask: input.failedTask },
      });
      return appended !== null;
    });
  }

  /** Closes a run whose job BullMQ ended failed or stalled (REQ-video-021 M2). */
  async failAbandonedRun(input: {
    episodeId: string;
    runId: string;
    reason: string;
  }): Promise<AgentEvent | null> {
    return this.transaction(async (client) => {
      const episodeRows = await client.query(
        `SELECT status, active_run_id, current_step FROM episodes WHERE id = $1 FOR UPDATE`,
        [input.episodeId],
      );
      const row = episodeRows.rows[0] as
        | { status: string; active_run_id: string | null; current_step: string | null }
        | undefined;
      if (!row || row.active_run_id !== input.runId) return null;
      if (!['producing', 'waiting'].includes(row.status)) return null;

      const runRows = await client.query(`SELECT status FROM runs WHERE id = $1 FOR UPDATE`, [
        input.runId,
      ]);
      const runStatus = (runRows.rows[0] as { status: string } | undefined)?.status;
      if (!runStatus || TERMINAL_RUN_STATUSES.has(runStatus)) return null;

      const failedTask = await this.lastStepTask(client, input.runId, row.current_step);
      const failedError =
        input.reason === STALL_REASON
          ? `The worker stopped while running ${failedTask}`
          : `The job failed while running ${failedTask}: ${input.reason}`;

      const failedEvent = await this.appendTerminalEvent(client, input.runId, 'failed', {
        type: 'failed',
        payload: { error: failedError, failedTask },
      });
      if (!failedEvent) return null;

      const update = await client.query(
        `UPDATE episodes SET
           status = 'failed', failed_task = $3, failed_error = $4, checklist_exhausted = false,
           updated_at = NOW()
         WHERE id = $1 AND active_run_id = $2 AND status IN ('producing', 'waiting')`,
        [input.episodeId, input.runId, failedTask, failedError],
      );
      if (update.rowCount === 0) return null;
      if (row.current_step) {
        await client.query(
          `UPDATE episode_steps SET state = 'failed', updated_at = NOW()
           WHERE episode_id = $1 AND step = $2`,
          [input.episodeId, row.current_step],
        );
      }
      return failedEvent;
    });
  }

  /**
   * The last `step` event the run reached, skipping past the latest `running`/`resumed` marker so
   * a failure after a resume names the task it was working on (REQ-video-021 M2, M3).
   */
  private async lastStepTask(
    client: pg.PoolClient,
    runId: string,
    currentStep: string | null,
  ): Promise<string> {
    const res = await client.query(
      `SELECT type, payload FROM run_events WHERE run_id = $1 ORDER BY seq DESC`,
      [runId],
    );
    for (const row of res.rows as Array<{ type: string; payload: Record<string, unknown> }>) {
      if (row.type === 'running' || row.type === 'resumed') break;
      if (row.type === 'step') {
        const task = row.payload.taskName ?? row.payload.node;
        if (typeof task === 'string') return task;
      }
    }
    return currentStep
      ? `episode.${currentStep}.${currentStep === 'investigation' ? 'fact-sheet' : currentStep}`
      : 'episode.investigation.fact-sheet';
  }

  private async appendTerminalEvent(
    client: pg.PoolClient,
    runId: string,
    runStatus: 'awaiting_approval' | 'completed' | 'failed' | 'cancelled',
    partial: { type: string; payload: Record<string, unknown> },
  ): Promise<AgentEvent | null> {
    const runRows = await client.query(`SELECT status FROM runs WHERE id = $1 FOR UPDATE`, [runId]);
    const status = (runRows.rows[0] as { status: string } | undefined)?.status;
    if (!status || TERMINAL_RUN_STATUSES.has(status)) return null;

    const seqRows = await client.query<{ next_seq: number }>(
      `SELECT COALESCE(MAX(seq), 0)::int + 1 AS next_seq FROM run_events WHERE run_id = $1`,
      [runId],
    );
    const seq = Number(seqRows.rows[0]?.next_seq ?? 1);
    const traceRows = await client.query(
      `SELECT trace_id FROM run_events WHERE run_id = $1 ORDER BY seq DESC LIMIT 1`,
      [runId],
    );
    const traceId = (traceRows.rows[0] as { trace_id: string } | undefined)?.trace_id ?? 'worker';

    const event: AgentEvent = {
      type: partial.type,
      ...partial.payload,
      runId,
      seq,
      traceId,
      ts: new Date().toISOString(),
    } as unknown as AgentEvent;

    await client.query(
      `INSERT INTO run_events (run_id, seq, type, payload, trace_id, ts)
       VALUES ($1, $2, $3, $4::jsonb, $5, NOW())`,
      [runId, seq, partial.type, JSON.stringify(extractPayload(event)), traceId],
    );
    await client.query(`UPDATE runs SET status = $2, updated_at = NOW() WHERE id = $1`, [
      runId,
      runStatus,
    ]);
    return event;
  }
}
