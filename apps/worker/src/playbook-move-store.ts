import type {
  MoveReviewRunData,
  MoveVersionDraft,
  PlaybookMovePersistencePort,
} from '@aio/domain-agent';
import type pg from 'pg';
import type { AgentEvent } from '@aio/agent-events';

/**
 * Job-side playbook writes. Every write is the compare-and-set of REQ-playbook-016 M1:
 * `WHERE id = $version AND active_run_id = $run AND status = 'proposed' AND build_status = 'building'`
 * (checked on the locked row). 0 rows updated means the run was superseded: the method returns
 * `{ wrote: false, event: null }` and writes nothing else.
 * A write that ends or pauses a run also appends the run event in the same transaction (REQ-playbook-018 M2).
 */
export interface PlaybookMoveStorePort {
  saveDraft(
    versionId: string,
    draft: MoveVersionDraft,
    runId: string,
  ): Promise<{ wrote: boolean; event: AgentEvent | null }>;
  markReadyForApproval(input: {
    versionId: string;
    draft: MoveVersionDraft;
    reviewRun: MoveReviewRunData;
    runId: string;
    traceId: string;
  }): Promise<{ wrote: boolean; event: AgentEvent | null }>;
  markApproved(input: {
    versionId: string;
    draft: MoveVersionDraft;
    reviewRun: MoveReviewRunData;
    runId: string;
    traceId: string;
    note?: string;
  }): Promise<{ wrote: boolean; event: AgentEvent | null }>;
  markFailed(input: {
    versionId: string;
    failedTask: string;
    failedError: string;
    reviewRun?: MoveReviewRunData | null;
    runId: string;
    traceId: string;
  }): Promise<{ wrote: boolean; event: AgentEvent | null }>;
  markCancelled(input: {
    versionId: string;
    runId: string;
    traceId: string;
    reason?: string;
  }): Promise<{ wrote: boolean; event: AgentEvent | null }>;
  failAbandonedRun(input: {
    versionId: string;
    runId: string;
    jobKind: 'playbook-move:start' | 'playbook-move:resume' | 'playbook-move:retry';
    failedTask?: string;
    error: string;
  }): Promise<AgentEvent | null>;
  /** Reads the run status so a delivery can check its claim before appending (REQ-playbook-020 M1). */
  isRunStatus?(runId: string, status: 'running' | 'awaiting_approval'): Promise<boolean>;
}

const FIRST_TASK: Record<string, string> = {
  'playbook-move:start': 'playbook.move.draft',
  'playbook-move:resume': 'playbook.move.finalize',
  'playbook-move:retry': 'playbook.move.draft',
};

const STALL_REASON = 'job stalled more than allowable limit';

export class PlaybookMoveStore implements PlaybookMoveStorePort {
  constructor(private readonly pool: pg.Pool) {}

  async isRunStatus(runId: string, status: 'running' | 'awaiting_approval'): Promise<boolean> {
    const res = await this.pool.query(`SELECT status FROM runs WHERE id = $1`, [runId]);
    return (res.rows[0] as { status: string } | undefined)?.status === status;
  }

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

  /** Locks the version row and decides from what it reads there (REQ-playbook-016 M1). */
  private async lockVersion(
    client: pg.PoolClient,
    versionId: string,
    runId: string | null,
  ): Promise<{
    id: string;
    status: string;
    buildStatus: string;
    activeRunId: string | null;
    reviewRun: MoveReviewRunData | null;
  } | null> {
    const query = runId
      ? `SELECT id, status, build_status, active_run_id, review_run FROM playbook_move_versions WHERE id = $1 AND active_run_id = $2 AND status = 'proposed' AND build_status = 'building' FOR UPDATE`
      : `SELECT id, status, build_status, active_run_id, review_run FROM playbook_move_versions WHERE id = $1 FOR UPDATE`;

    const params = runId ? [versionId, runId] : [versionId];
    const res = await client.query(query, params);
    const row = res.rows[0] as
      | { id: string; status: string; build_status: string; active_run_id: string | null; review_run: MoveReviewRunData | null }
      | undefined;
    if (!row) return null;
    return {
      id: row.id,
      status: row.status,
      buildStatus: row.build_status,
      activeRunId: row.active_run_id,
      reviewRun: row.review_run,
    };
  }

  async saveDraft(
    versionId: string,
    draft: MoveVersionDraft,
    runId: string,
  ): Promise<{ wrote: boolean; event: AgentEvent | null }> {
    return this.transaction(async (client) => {
      const locked = await this.lockVersion(client, versionId, runId);
      if (!locked) {
        return { wrote: false, event: null };
      }

      await client.query(
        `
        UPDATE playbook_move_versions
        SET
          intent = $2,
          evidence_types = $3::jsonb,
          use_when = $4,
          avoid_when = $5,
          carries = $6,
          family = $7,
          slots = $8::jsonb,
          variants = $9::jsonb,
          beats = $10::jsonb,
          sample = $11::jsonb,
          updated_at = NOW()
        WHERE id = $1
        `,
        [
          versionId,
          draft.intent,
          JSON.stringify(draft.evidenceTypes),
          draft.useWhen,
          draft.avoidWhen,
          draft.carries,
          draft.family,
          JSON.stringify(draft.slots),
          JSON.stringify(draft.variants),
          JSON.stringify(draft.beats),
          JSON.stringify(draft.sample),
        ],
      );
      return { wrote: true, event: null };
    });
  }

  async markReadyForApproval(input: {
    versionId: string;
    draft: MoveVersionDraft;
    reviewRun: MoveReviewRunData;
    runId: string;
    traceId: string;
  }): Promise<{ wrote: boolean; event: AgentEvent | null }> {
    return this.transaction(async (client) => {
      const locked = await this.lockVersion(client, input.versionId, input.runId);
      if (!locked || locked.buildStatus !== 'building') {
        return { wrote: false, event: null };
      }

      // The approval_gate node re-executes when the run is resumed to finalize; the pause
      // belongs to the first pass only (review_run is NULL until then). A resumed pass for
      // the same run is not superseded and appends nothing.
      if (locked.reviewRun !== null) {
        return { wrote: true, event: null };
      }

      const event = await appendRunEvent(client, {
        type: 'awaiting_approval',
        runId: input.runId,
        traceId: input.traceId,
        prompt: 'Approve playbook move version',
      }, ['queued', 'running', 'awaiting_approval']);
      if (!event) return { wrote: false, event: null };

      await client.query(
        `
        UPDATE playbook_move_versions
        SET
          status = 'proposed',
          build_status = 'ready',
          intent = $2,
          evidence_types = $3::jsonb,
          use_when = $4,
          avoid_when = $5,
          carries = $6,
          family = $7,
          slots = $8::jsonb,
          variants = $9::jsonb,
          beats = $10::jsonb,
          sample = $11::jsonb,
          review_run = $12::jsonb,
          failed_task = NULL,
          failed_error = NULL,
          updated_at = NOW()
        WHERE id = $1
        `,
        [
          input.versionId,
          input.draft.intent,
          JSON.stringify(input.draft.evidenceTypes),
          input.draft.useWhen,
          input.draft.avoidWhen,
          input.draft.carries,
          input.draft.family,
          JSON.stringify(input.draft.slots),
          JSON.stringify(input.draft.variants),
          JSON.stringify(input.draft.beats),
          JSON.stringify(input.draft.sample),
          JSON.stringify(input.reviewRun),
        ],
      );
      return { wrote: true, event };
    });
  }

  async markApproved(input: {
    versionId: string;
    draft: MoveVersionDraft;
    reviewRun: MoveReviewRunData;
    runId: string;
    traceId: string;
    note?: string;
  }): Promise<{ wrote: boolean; event: AgentEvent | null }> {
    return this.transaction(async (client) => {
      const locked = await this.lockVersion(client, input.versionId, input.runId);
      if (!locked || locked.buildStatus !== 'building') {
        return { wrote: false, event: null };
      }

      const event = await appendRunEvent(
        client,
        {
          type: 'completed',
          runId: input.runId,
          traceId: input.traceId,
          output: `Playbook move version ${input.versionId} approved`,
        },
        ['running'],
      );
      if (!event) return { wrote: false, event: null };

      await client.query(
        `
        UPDATE playbook_move_versions
        SET
          status = 'approved',
          build_status = 'ready',
          intent = $2,
          evidence_types = $3::jsonb,
          use_when = $4,
          avoid_when = $5,
          carries = $6,
          family = $7,
          slots = $8::jsonb,
          variants = $9::jsonb,
          beats = $10::jsonb,
          sample = $11::jsonb,
          review_run = $12::jsonb,
          failed_task = NULL,
          failed_error = NULL,
          updated_at = NOW()
        WHERE id = $1
        `,
        [
          input.versionId,
          input.draft.intent,
          JSON.stringify(input.draft.evidenceTypes),
          input.draft.useWhen,
          input.draft.avoidWhen,
          input.draft.carries,
          input.draft.family,
          JSON.stringify(input.draft.slots),
          JSON.stringify(input.draft.variants),
          JSON.stringify(input.draft.beats),
          JSON.stringify(input.draft.sample),
          JSON.stringify(input.reviewRun),
        ],
      );
      return { wrote: true, event };
    });
  }

  async markFailed(input: {
    versionId: string;
    failedTask: string;
    failedError: string;
    reviewRun?: MoveReviewRunData | null;
    runId: string;
    traceId: string;
  }): Promise<{ wrote: boolean; event: AgentEvent | null }> {
    return this.transaction(async (client) => {
      const locked = await this.lockVersion(client, input.versionId, input.runId);
      if (!locked || locked.buildStatus !== 'building') {
        return { wrote: false, event: null };
      }

      // REQ-playbook-020 M3, N2: an approving run (approving, or with a resumed event) fails on
      // playbook.move.finalize, derived under the version and runs row locks from the committed
      // state. A run is approving when review_run is not null (Approve committed).
      // The handler's failedTask (which may be a fallback like playbook.move.draft) is ignored.
      const derivedFailedTask: string =
        locked.reviewRun !== null ? 'playbook.move.finalize' : input.failedTask;

      const event = await appendRunEvent(
        client,
        {
          type: 'failed',
          runId: input.runId,
          traceId: input.traceId,
          error: input.failedError,
          failedTask: derivedFailedTask,
        },
        ['running'],
      );
      if (!event) return { wrote: false, event: null };

      if (input.reviewRun !== undefined) {
        await client.query(
          `
          UPDATE playbook_move_versions
          SET
            build_status = 'failed',
            failed_task = $2,
            failed_error = $3,
            review_run = $4::jsonb,
            updated_at = NOW()
          WHERE id = $1
          `,
          [
            input.versionId,
            derivedFailedTask,
            input.failedError,
            input.reviewRun ? JSON.stringify(input.reviewRun) : null,
          ],
        );
      } else {
        await client.query(
          `
          UPDATE playbook_move_versions
          SET
            build_status = 'failed',
            failed_task = $2,
            failed_error = $3,
            updated_at = NOW()
          WHERE id = $1
          `,
          [input.versionId, derivedFailedTask, input.failedError],
        );
      }
      return { wrote: true, event };
    });
  }

  async markCancelled(input: {
    versionId: string;
    runId: string;
    traceId: string;
    reason?: string;
  }): Promise<{ wrote: boolean; event: AgentEvent | null }> {
    return this.transaction(async (client) => {
      const locked = await this.lockVersion(client, input.versionId, input.runId);
      if (!locked || locked.buildStatus !== 'building') {
        return { wrote: false, event: null };
      }

      const event = await appendRunEvent(
        client,
        {
          type: 'cancelled',
          runId: input.runId,
          traceId: input.traceId,
          reason: input.reason ?? 'Rejected at approval gate',
        },
        ['queued', 'running', 'awaiting_approval'],
      );
      if (!event) return { wrote: false, event: null };

      await client.query(
        `
        UPDATE playbook_move_versions
        SET
          status = 'rejected',
          build_status = 'idle',
          failed_task = NULL,
          failed_error = NULL,
          updated_at = NOW()
        WHERE id = $1
        `,
        [input.versionId],
      );
      return { wrote: true, event };
    });
  }

  /**
   * Closes the run of a stalled job (REQ-playbook-020 M2). One transaction: locks the version row,
   * then the `runs` row, and writes only when the version is proposed+building on that run and the run is
   * still `queued` or `running`. Returns the stored `failed` event, or `null` when it wrote
   * nothing (REQ-playbook-020 N3).
   * Also closes an approving run that is still `awaiting_approval` or `running` (REQ-playbook-020 M2).
   * The `failedError` says "The worker stopped..." only for BullMQ's stall reason.
   */
  async failAbandonedRun(input: {
    versionId: string;
    runId: string;
    jobKind: 'playbook-move:start' | 'playbook-move:resume' | 'playbook-move:retry';
    failedTask?: string;
    error: string;
  }): Promise<AgentEvent | null> {
    return this.transaction(async (client) => {
      const versionRows = await client.query(
        `SELECT id, status, build_status, active_run_id, review_run FROM playbook_move_versions WHERE id = $1 FOR UPDATE`,
        [input.versionId],
      );
      const locked = versionRows.rows[0] as
        | { id: string; status: string; build_status: string; active_run_id: string | null; review_run: MoveReviewRunData | null }
        | undefined;
      if (!locked || locked.active_run_id !== input.runId) {
        return null;
      }

      // Allow approving runs for resume jobs: version is proposed+building with a review_run,
      // and the run is awaiting_approval (paused) or running (claimed but not yet checkpointed).
      const isApprovingResume =
        input.jobKind === 'playbook-move:resume' &&
        locked.status === 'proposed' &&
        locked.build_status === 'building' &&
        locked.review_run !== null;

      if (!isApprovingResume && !(locked.status === 'proposed' && locked.build_status === 'building')) {
        return null;
      }

      const runStatusRows = await client.query(
        `SELECT status FROM runs WHERE id = $1 FOR UPDATE`,
        [input.runId],
      );
      const runStatus = runStatusRows.rows[0]?.status as string | undefined;
      if (!runStatus) return null;

      if (!isApprovingResume && runStatus !== 'queued' && runStatus !== 'running') {
        return null;
      }
      if (isApprovingResume && runStatus !== 'awaiting_approval' && runStatus !== 'running') {
        return null;
      }

      const lastStep = await client.query(
        `SELECT type, payload FROM run_events WHERE run_id = $1 ORDER BY seq DESC`,
        [input.runId],
      );
      let failedTask: string | undefined;
      if (isApprovingResume) {
        // For an approving resume job, the failed task is always finalize (the resume job's
        // first task), regardless of what the previous start job did.
        failedTask = FIRST_TASK[input.jobKind] ?? 'playbook.move.finalize';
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
          failedTask ??
          input.failedTask ??
          FIRST_TASK[input.jobKind] ??
          'playbook.move.draft';
      }

      const isStallReason = input.error === STALL_REASON;
      const failedError = isStallReason
        ? `The worker stopped while running ${failedTask}`
        : `The job failed while running ${failedTask}: ${input.error}`;

      const allowedStatuses = isApprovingResume
        ? (['awaiting_approval', 'running'] satisfies string[])
        : (['queued', 'running'] satisfies string[]);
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
        `
        UPDATE playbook_move_versions
        SET
          build_status = 'failed',
          failed_task = $2,
          failed_error = $3,
          updated_at = NOW()
        WHERE id = $1
        `,
        [input.versionId, failedTask, failedError],
      );
      return event;
    });
  }
}

async function appendRunEvent(
  client: pg.PoolClient,
  partial: { type: 'awaiting_approval'; runId: string; traceId: string; prompt: string } | { type: 'completed'; runId: string; traceId: string; output?: string } | { type: 'failed'; runId: string; traceId: string; error: string; failedTask: string } | { type: 'cancelled'; runId: string; traceId: string; reason?: string },
  allowedStatuses: string[],
): Promise<AgentEvent | null> {
  const runRows = await client.query(
    `SELECT status FROM runs WHERE id = $1 FOR UPDATE`,
    [partial.runId],
  );
  const status = runRows.rows[0]?.status;
  if (!status || !allowedStatuses.includes(status)) return null;

  const seqRows = await client.query<{ next_seq: number }>(
    `SELECT COALESCE(MAX(seq), 0)::int + 1 AS next_seq FROM run_events WHERE run_id = $1`,
    [partial.runId],
  );
  const seq = Number(seqRows.rows[0]?.next_seq ?? 1);

  const traceRows = await client.query(
    `SELECT traceId FROM run_events WHERE run_id = $1 ORDER BY seq DESC LIMIT 1`,
    [partial.runId],
  );
  const traceId = traceRows.rows[0]?.traceId ?? partial.traceId;

  const event: AgentEvent = {
    ...partial,
    runId: partial.runId,
    seq,
    traceId,
    ts: new Date().toISOString(),
  } as AgentEvent;

  await client.query(
    `INSERT INTO run_events (run_id, seq, type, payload, trace_id, ts)
     VALUES ($1, $2, $3, $4::jsonb, $5, NOW())`,
    [
      partial.runId,
      seq,
      partial.type,
      JSON.stringify(event),
      traceId,
    ],
  );

  await client.query(
    `UPDATE runs SET status = $2, updated_at = NOW() WHERE id = $1`,
    [partial.runId, partial.type],
  );

  return event;
}