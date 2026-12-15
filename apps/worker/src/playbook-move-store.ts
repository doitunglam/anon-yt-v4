import type {
  MoveReviewRunData,
  MoveSpecData,
  MoveVersionDraft,
} from '@aio/domain-agent';
import type pg from 'pg';
import type { AgentEvent } from '@aio/agent-events';

/**
 * Job-side playbook writes. Every write is the compare-and-set of REQ-playbook-016 M1:
 * `WHERE id = $version AND active_run_id = $run AND status = 'proposed' AND build_status = 'building'`
 * as one statement, with no earlier lock held (a superseding owner write must be able to commit
 * while the write is in flight). 0 rows updated means the run was superseded: the method returns
 * `{ wrote: false, event: null }` and writes nothing else.
 * A write that ends or pauses a run also appends the run event in the same transaction
 * (REQ-playbook-018 M2) and returns it, so the caller can publish exactly that event.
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
    reason: string;
  }): Promise<AgentEvent | null>;
  /** Reads the run status so a delivery can check its claim before appending (REQ-playbook-020 M1). */
  isRunStatus?(runId: string, status: 'running' | 'awaiting_approval'): Promise<boolean>;
  /**
   * Reads the persisted version (with its move) as the spec a retry graph can run from when the
   * checkpoint thread is gone (REQ-playbook-020 M3). `null` when the version no longer exists.
   */
  readMoveVersionSpec(versionId: string): Promise<{
    versionId: string;
    moveId: string;
    key: string;
    name: string;
    versionNumber: number;
    mode: 'create' | 'revise';
    initialSpec: MoveSpecData;
  } | null>;
}

const STALL_REASON = 'job stalled more than allowable limit';

export class PlaybookMoveStore implements PlaybookMoveStorePort {
  constructor(private readonly pool: pg.Pool) {}

  async isRunStatus(runId: string, status: 'running' | 'awaiting_approval'): Promise<boolean> {
    const res = await this.pool.query(`SELECT status FROM runs WHERE id = $1`, [runId]);
    return (res.rows[0] as { status: string } | undefined)?.status === status;
  }

  async readMoveVersionSpec(versionId: string): Promise<{
    versionId: string;
    moveId: string;
    key: string;
    name: string;
    versionNumber: number;
    mode: 'create' | 'revise';
    initialSpec: MoveSpecData;
  } | null> {
    const res = await this.pool.query(
      `
      SELECT v.move_id, v.version_number, v.intent, v.evidence_types, v.use_when, v.avoid_when,
             v.carries, v.family, v.slots, v.variants, v.beats, m.key, m.name
      FROM playbook_move_versions v
      JOIN playbook_moves m ON m.id = v.move_id
      WHERE v.id = $1
      `,
      [versionId],
    );
    const row = res.rows[0] as
      | {
          move_id: string;
          version_number: number;
          intent: string;
          evidence_types: string[];
          use_when: string;
          avoid_when: string;
          carries: MoveSpecData['carries'];
          family: MoveSpecData['family'];
          slots: MoveSpecData['slots'];
          variants: string[];
          beats: MoveSpecData['beats'];
          key: string;
          name: string;
        }
      | undefined;
    if (!row) return null;
    return {
      versionId,
      moveId: row.move_id,
      key: row.key,
      name: row.name,
      versionNumber: Number(row.version_number),
      mode: 'create',
      initialSpec: {
        intent: row.intent,
        evidenceTypes: (row.evidence_types ?? []) as MoveSpecData['evidenceTypes'],
        useWhen: row.use_when ?? '',
        avoidWhen: row.avoid_when ?? '',
        carries: row.carries,
        family: row.family,
        slots: row.slots ?? [],
        variants: row.variants ?? [],
        beats: row.beats ?? [],
      },
    };
  }

  /**
   * Runs one write in a transaction. A write that decides the run cannot take its event throws
   * `RefusedWrite`: the transaction rolls back (so the version update is never committed alone,
   * REQ-playbook-018 M1/M2) and `refused` is returned instead.
   */
  private async transaction<T>(fn: (client: pg.PoolClient) => Promise<T>, refused: T): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const value = await fn(client);
      await client.query('COMMIT');
      return value;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      if (error instanceof RefusedWrite) return refused;
      throw error;
    } finally {
      client.release();
    }
  }

  /** The version this run still owns, read without a lock: the compare-and-set decides. */
  private async readOwnedVersion(
    client: pg.PoolClient,
    versionId: string,
    runId: string,
  ): Promise<{ status: string; buildStatus: string; reviewRun: MoveReviewRunData | null } | null> {
    const res = await client.query(
      `SELECT status, build_status, review_run FROM playbook_move_versions
       WHERE id = $1 AND active_run_id = $2`,
      [versionId, runId],
    );
    const row = res.rows[0] as
      | { status: string; build_status: string; review_run: MoveReviewRunData | null }
      | undefined;
    if (!row) return null;
    return { status: row.status, buildStatus: row.build_status, reviewRun: row.review_run };
  }

  async saveDraft(
    versionId: string,
    draft: MoveVersionDraft,
    runId: string,
  ): Promise<{ wrote: boolean; event: AgentEvent | null }> {
    return this.transaction(async (client) => {
      const updateResult = await client.query(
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
        WHERE id = $1 AND active_run_id = $12
          AND status = 'proposed' AND build_status = 'building'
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
          runId,
        ],
      );
      if (updateResult.rowCount === 0) {
        // Superseded (owner rejected / moved on): write nothing.
        return { wrote: false, event: null };
      }
      return { wrote: true, event: null };
    }, { wrote: false, event: null });
  }

  async markReadyForApproval(input: {
    versionId: string;
    draft: MoveVersionDraft;
    reviewRun: MoveReviewRunData;
    runId: string;
    traceId: string;
  }): Promise<{ wrote: boolean; event: AgentEvent | null }> {
    return this.transaction(async (client) => {
      const owned = await this.readOwnedVersion(client, input.versionId, input.runId);
      if (!owned) {
        return { wrote: false, event: null };
      }

      // The approval_gate node re-executes when the run is resumed to finalize; the pause
      // belongs to the first pass only. A later pass for the same run is not superseded and
      // re-reports the pause event that was already stored.
      if (owned.reviewRun !== null) {
        return { wrote: true, event: await this.readLatestRunEvent(client, input.runId, 'awaiting_approval') };
      }

      if (owned.status !== 'proposed' || owned.buildStatus !== 'building') {
        return { wrote: false, event: null };
      }

      const updateResult = await client.query(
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
        WHERE id = $1 AND active_run_id = $13
          AND status = 'proposed' AND build_status = 'building'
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
          input.runId,
        ],
      );
      if (updateResult.rowCount === 0) {
        // Version was superseded (owner rejected or otherwise changed state)
        return { wrote: false, event: null };
      }

      const event = await appendRunEvent(client, {
        type: 'awaiting_approval',
        runId: input.runId,
        traceId: input.traceId,
        prompt: 'Approve playbook move version',
      }, ['running']);
      if (!event) {
        // The run cannot take the pause: roll the version update back so version and run can
        // never diverge (REQ-playbook-018 M1, M2).
        throw new RefusedWrite();
      }

      return { wrote: true, event };
    }, { wrote: false, event: null });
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
      const updateResult = await client.query(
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
        WHERE id = $1 AND active_run_id = $13
          AND status = 'proposed' AND build_status = 'building'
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
          input.runId,
        ],
      );
      if (updateResult.rowCount === 0) {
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
      if (!event) {
        // The run cannot take the completion: roll the version update back so version and run
        // can never diverge (REQ-playbook-018 M1, M2).
        throw new RefusedWrite();
      }

      return { wrote: true, event };
    }, { wrote: false, event: null });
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
      const owned = await this.readOwnedVersion(client, input.versionId, input.runId);
      if (!owned || owned.status !== 'proposed' || owned.buildStatus !== 'building') {
        return { wrote: false, event: null };
      }

      // REQ-playbook-020 M3, N2: an approving run (review_run recorded) fails on
      // playbook.move.finalize, derived under the version row from the committed state. The
      // handler's failedTask (which may be a fallback like playbook.move.draft) is ignored.
      const derivedFailedTask: string =
        owned.reviewRun !== null ? 'playbook.move.finalize' : input.failedTask;

      const updateResult = await client.query(
        input.reviewRun !== undefined
          ? {
              text: `
              UPDATE playbook_move_versions
              SET
                build_status = 'failed',
                failed_task = $2,
                failed_error = $3,
                review_run = $4::jsonb,
                updated_at = NOW()
              WHERE id = $1 AND active_run_id = $5
                AND status = 'proposed' AND build_status = 'building'
              `,
              values: [
                input.versionId,
                derivedFailedTask,
                input.failedError,
                input.reviewRun ? JSON.stringify(input.reviewRun) : null,
                input.runId,
              ],
            }
          : {
              text: `
              UPDATE playbook_move_versions
              SET
                build_status = 'failed',
                failed_task = $2,
                failed_error = $3,
                updated_at = NOW()
              WHERE id = $1 AND active_run_id = $4
                AND status = 'proposed' AND build_status = 'building'
              `,
              values: [input.versionId, derivedFailedTask, input.failedError, input.runId],
            },
      );

      if (updateResult.rowCount === 0) {
        return { wrote: false, event: null };
      }

      // A paused (approving) run that fails during finalize is closed from awaiting_approval too.
      const event = await appendRunEvent(
        client,
        {
          type: 'failed',
          runId: input.runId,
          traceId: input.traceId,
          error: input.failedError,
          failedTask: derivedFailedTask,
        },
        // A paused (approving) run that fails during finalize is closed from awaiting_approval
        // too, and a run still queued (the failure landed before the running marker) is closed
        // rather than left dangling next to a failed version.
        ['running', 'awaiting_approval', 'queued'],
      );
      if (!event) {
        // The run cannot take the failure: roll the version update back so version and run can
        // never diverge (REQ-playbook-018 M1, M2).
        throw new RefusedWrite();
      }

      return { wrote: true, event };
    }, { wrote: false, event: null });
  }

  async markCancelled(input: {
    versionId: string;
    runId: string;
    traceId: string;
    reason?: string;
  }): Promise<{ wrote: boolean; event: AgentEvent | null }> {
    return this.transaction(async (client) => {
      const updateResult = await client.query(
        `
        UPDATE playbook_move_versions
        SET
          status = 'rejected',
          build_status = 'idle',
          failed_task = NULL,
          failed_error = NULL,
          updated_at = NOW()
        WHERE id = $1 AND active_run_id = $2
          AND status = 'proposed' AND build_status = 'building'
        `,
        [input.versionId, input.runId],
      );
      if (updateResult.rowCount === 0) {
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
      if (!event) {
        // The run cannot take the cancellation: roll the version update back so version and run
        // can never diverge (REQ-playbook-018 M1, M2).
        throw new RefusedWrite();
      }

      return { wrote: true, event };
    }, { wrote: false, event: null });
  }

  /**
   * Closes the run of a job BullMQ ended `failed` or stalled (REQ-playbook-020 M2). One
   * transaction: locks the version row, then the `runs` row, and writes only when the version is
   * proposed+building on that run and the run is not terminal. The failed task is the last step
   * the run reached; a paused run (awaiting_approval) failed on playbook.move.finalize. Returns
   * the stored `failed` event, or `null` when it wrote nothing (REQ-playbook-020 N3).
   */
  async failAbandonedRun(input: {
    versionId: string;
    runId: string;
    reason: string;
  }): Promise<AgentEvent | null> {
    return this.transaction(async (client) => {
      const versionRows = await client.query(
        `SELECT id, status, build_status, active_run_id, review_run FROM playbook_move_versions WHERE id = $1 FOR UPDATE`,
        [input.versionId],
      );
      const locked = versionRows.rows[0] as
        | {
            id: string;
            status: string;
            build_status: string;
            active_run_id: string | null;
            review_run: MoveReviewRunData | null;
          }
        | undefined;
      if (!locked || locked.active_run_id !== input.runId) {
        return null;
      }
      if (!(locked.status === 'proposed' && locked.build_status === 'building')) {
        return null;
      }

      const runStatusRows = await client.query(
        `SELECT status FROM runs WHERE id = $1 FOR UPDATE`,
        [input.runId],
      );
      const runStatus = runStatusRows.rows[0]?.status as string | undefined;
      if (!runStatus || !['queued', 'running', 'awaiting_approval'].includes(runStatus)) {
        return null;
      }

      // An approving run (the owner's Approve committed, so the version carries a review run)
      // fails on the task after the pause (finalize), also when it already emitted `resumed`
      // and stalled before that step (REQ-playbook-020 M2). Otherwise the failed task is the
      // last step the run reached before the running/resumed marker.
      let failedTask: string | undefined;
      if (runStatus === 'awaiting_approval' || locked.review_run !== null) {
        failedTask = 'playbook.move.finalize';
      } else {
        const lastStep = await client.query(
          `SELECT type, payload FROM run_events WHERE run_id = $1 ORDER BY seq DESC`,
          [input.runId],
        );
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
        failedTask = failedTask ?? 'playbook.move.draft';
      }

      const isStallReason = input.reason === STALL_REASON;
      const failedError = isStallReason
        ? `The worker stopped while running ${failedTask}`
        : `The job failed while running ${failedTask}: ${input.reason}`;

      const event = await appendRunEvent(
        client,
        {
          type: 'failed',
          runId: input.runId,
          traceId: 'worker-stalled',
          error: failedError,
          failedTask,
        },
        ['queued', 'running', 'awaiting_approval'],
      );
      if (!event) return null;

      const updateResult = await client.query(
        `
        UPDATE playbook_move_versions
        SET
          build_status = 'failed',
          failed_task = $2,
          failed_error = $3,
          updated_at = NOW()
        WHERE id = $1 AND active_run_id = $4
          AND status = 'proposed' AND build_status = 'building'
        `,
        [input.versionId, failedTask, failedError, input.runId],
      );
      if (updateResult.rowCount === 0) {
        return null;
      }

      return event;
    }, null);
  }

  /** The latest stored event of one type for a run (the pause event a later pass re-reports). */
  private async readLatestRunEvent(
    client: pg.PoolClient,
    runId: string,
    type: 'awaiting_approval',
  ): Promise<AgentEvent | null> {
    const res = await client.query(
      `SELECT seq, payload, trace_id, ts FROM run_events
       WHERE run_id = $1 AND type = $2 ORDER BY seq DESC LIMIT 1`,
      [runId, type],
    );
    const row = res.rows[0] as
      | { seq: number; payload: Record<string, unknown>; trace_id: string; ts: Date | string }
      | undefined;
    if (!row) return null;
    return {
      ...(row.payload as object),
      runId,
      seq: Number(row.seq),
      type,
      traceId: row.trace_id,
      ts: row.ts instanceof Date ? row.ts.toISOString() : String(row.ts),
    } as AgentEvent;
  }
}

/** A write whose event append was refused: the transaction must roll back, not commit. */
class RefusedWrite extends Error {
  constructor() {
    super('run cannot take this event');
    this.name = 'RefusedWrite';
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
    `SELECT trace_id FROM run_events WHERE run_id = $1 ORDER BY seq DESC LIMIT 1`,
    [partial.runId],
  );
  const traceId = traceRows.rows[0]?.trace_id ?? partial.traceId;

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
