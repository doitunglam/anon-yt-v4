import type pg from 'pg';
import { AgentEventSchema, type AgentEvent } from '@aio/agent-events';
import {
  firstKindOfStep,
  type CutDraft,
  type EpisodeProductionPersistencePort,
  type EpisodeStepId,
  type ReviewRunData,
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

/** A non-terminal run event the store appends on behalf of the handler (REQ-video-020 M3). */
export type EpisodeStoreEventInput =
  | { type: 'running'; runId: string; workerId?: string }
  | { type: 'step'; runId: string; node: string; detail?: string };

type TerminalEventInput = { runId: string; nextRunStatus?: string } & (
  | { type: 'awaiting_approval'; prompt: string; interruptId?: string }
  | { type: 'completed'; output?: string }
  | { type: 'failed'; error: string; failedTask?: string }
  | { type: 'cancelled'; reason?: string }
);

export interface EpisodeProductionStoreOptions {
  /** Publishes each event this store committed, after its transaction (REQ-video-020 M3). */
  publishEvent?: (event: AgentEvent) => Promise<void>;
}

/**
 * Job-side episode writes. Every write is one compare-and-set statement of REQ-video-011 M1: the
 * `EXISTS` clause on `episodes (id, active_run_id, status)` is evaluated inside the same statement
 * as the write, so a superseding owner write can commit while this write is in flight and the
 * write then updates 0 rows. 0 rows means the run was superseded: `SupersededError`, nothing else
 * written (M2). A write that ends or pauses a run appends its terminal event in the same
 * transaction and publishes it after commit (REQ-video-020 M1, M3). Every event appended here is
 * validated against `AgentEventSchema` before it is stored, so `/episodes/:id/events` never sees a
 * payload it cannot replay (REQ-video-020 M3).
 */
export class EpisodeProductionStore implements EpisodeProductionPersistencePort {
  constructor(
    private readonly pool: pg.Pool,
    private readonly options: EpisodeProductionStoreOptions = {},
  ) {}

  /**
   * One transaction whose committed events are published only after COMMIT, so a stream never
   * sees an event that later rolls back (REQ-video-020 M3).
   */
  private async transaction<T>(
    fn: (client: pg.PoolClient, committed: AgentEvent[]) => Promise<T>,
  ): Promise<T> {
    const client = await this.pool.connect();
    const committed: AgentEvent[] = [];
    let value: T;
    try {
      await client.query('BEGIN');
      value = await fn(client, committed);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    for (const event of committed) {
      await this.publish(event);
    }
    return value;
  }

  private async publish(event: AgentEvent): Promise<void> {
    if (!this.options.publishEvent) return;
    try {
      await this.options.publishEvent(event);
    } catch {
      // Best effort: the event is already committed and replays from Postgres.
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

  /**
   * Claims a run for one delivery (REQ-video-021 M1): `queued` → `running`; a run already
   * `running` is only re-entered by an outside-needs recheck, and `awaiting_approval` only by a
   * gate resume. Anything else is a redelivery past its claim and is a no-op. A non-superseded DB
   * error rejects so `failAbandonedRun` can close the run (REQ-video-021 M6).
   */
  async claimRun(input: {
    episodeId: string;
    runId: string;
    kind: 'start' | 'resume' | 'retry';
    recheck?: boolean;
    workerId?: string;
  }): Promise<'claimed' | 'superseded'> {
    return this.transaction(async (client, committed) => {
      const episodeRes = await client.query(
        `SELECT status, active_run_id FROM episodes WHERE id = $1 FOR UPDATE`,
        [input.episodeId],
      );
      const episode = episodeRes.rows[0] as
        { status: string; active_run_id: string | null } | undefined;
      if (!episode || episode.active_run_id !== input.runId) return 'superseded' as const;
      if (!['waiting', 'producing'].includes(episode.status)) return 'superseded' as const;

      const runRes = await client.query(`SELECT status FROM runs WHERE id = $1 FOR UPDATE`, [
        input.runId,
      ]);
      const run = runRes.rows[0] as { status: string } | undefined;
      if (!run) return 'superseded' as const;
      if (TERMINAL_RUN_STATUSES.has(run.status)) return 'superseded' as const;

      const isRecheck = input.kind === 'resume' && input.recheck === true;
      let nextRunStatus: string | null = null;
      if (run.status === 'running') {
        // Only a recheck of an outside need re-enters a running run (REQ-video-021 M1, S6).
        if (!isRecheck) return 'superseded' as const;
      } else if (run.status === 'awaiting_approval') {
        // Only a gate resume re-enters a paused run; a redelivered retry never does.
        if (input.kind !== 'resume' || isRecheck) return 'superseded' as const;
        nextRunStatus = 'running';
      } else {
        nextRunStatus = 'running';
      }

      if (nextRunStatus) {
        const claim = await client.query(
          `UPDATE runs SET status = $2, updated_at = NOW()
           WHERE id = $1 AND status IN ('queued', 'awaiting_approval')
           RETURNING id`,
          [input.runId, nextRunStatus],
        );
        if (claim.rowCount === 0) return 'superseded' as const;
      }

      const claimedEpisode = await client.query(
        `UPDATE episodes SET status = 'producing', updated_at = NOW()
         WHERE id = $1 AND active_run_id = $2 AND status IN ('waiting', 'producing')`,
        [input.episodeId, input.runId],
      );
      if (claimedEpisode.rowCount === 0) return 'superseded' as const;

      if (nextRunStatus) {
        await this.insertEvent(client, committed, {
          type: 'running',
          runId: input.runId,
          ...(input.workerId ? { workerId: input.workerId } : {}),
        });
      }
      return 'claimed' as const;
    });
  }

  /** Appends one non-terminal run event for the handler (`running`, `step`). */
  async appendEvent(input: EpisodeStoreEventInput): Promise<AgentEvent> {
    return this.transaction(async (client, committed) =>
      this.insertEvent(client, committed, input),
    );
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

  /**
   * The step passed its gate, so its row reports `done` for the rest of the episode's life
   * (design.md → EpisodeStep: `running` → `done`). One compare-and-set statement like every other
   * job write: a superseded run updates 0 rows and stops quietly (REQ-video-011 M1). The write is
   * idempotent, so a resumed gate or a retry that re-enters the kind writes nothing new.
   */
  async markStepDone(input: {
    episodeId: string;
    runId: string;
    step: EpisodeStepId;
  }): Promise<void> {
    const claim = this.claimClause(3);
    const result = await this.pool.query(
      `UPDATE episode_steps s
       SET state = 'done', finished_at = COALESCE(s.finished_at, NOW()), updated_at = NOW()
       WHERE s.episode_id = $1 AND s.step = $2 AND ${claim.sql}`,
      [input.episodeId, input.step, input.episodeId, input.runId],
    );
    if (result.rowCount === 0) this.superseded(input.episodeId);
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
    moveVersionId: string | null;
    moveUseId: string | null;
    status: 'planned' | 'waiting-move' | 'composed';
    move?: {
      moveId: string;
      key: string;
      status: string;
      buildStatus: string;
      intent?: string;
      evidenceTypes?: string[];
      slots?: unknown[];
      variants?: string[];
      beats?: unknown[];
    };
    moveUse?: { variant: string; fills: unknown[]; anchors: unknown[] };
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
      if (input.move && input.moveVersionId) {
        await this.ensureCatalogue(client, {
          moveVersionId: input.moveVersionId,
          move: input.move,
        });
      }
      if (input.moveUse && input.moveVersionId && input.moveUseId) {
        await client.query(
          `INSERT INTO playbook_move_uses (
             id, move_version_id, cut_ref, episode_id, variant, fills, anchors
           ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb)
           ON CONFLICT (id) DO NOTHING`,
          [
            input.moveUseId,
            input.moveVersionId,
            input.cutId,
            input.episodeId,
            input.moveUse.variant,
            JSON.stringify(input.moveUse.fills),
            JSON.stringify(input.moveUse.anchors),
          ],
        );
      }
      const res = await client.query(
        `UPDATE cuts SET move_version_id = $3, move_use_id = $4, status = $5, updated_at = NOW()
         WHERE episode_id = $1 AND id = $2`,
        [input.episodeId, input.cutId, input.moveVersionId, input.moveUseId, input.status],
      );
      if (res.rowCount === 0) this.superseded(input.episodeId);
    });
  }

  /**
   * Makes the pinned version's catalogue rows available before a cut references them
   * (REQ-video-015 M2). A version a `PlaybookPort` created or recorded outside this database is
   * inserted as it was resolved; a row the catalogue already holds is never changed, so this is
   * safe on every re-entry and cannot fork an existing move's identity.
   */
  private async ensureCatalogue(
    client: pg.PoolClient,
    input: {
      moveVersionId: string;
      move: {
        moveId: string;
        key: string;
        status: string;
        buildStatus: string;
        intent?: string;
        evidenceTypes?: string[];
        slots?: unknown[];
        variants?: string[];
        beats?: unknown[];
      };
    },
  ): Promise<void> {
    const { move } = input;
    await client.query(
      `INSERT INTO playbook_moves (id, key, name)
       VALUES ($1, $2, $3)
       ON CONFLICT DO NOTHING`,
      [move.moveId, move.key, move.key],
    );
    const moveIdRes = await client.query<{ id: string }>(
      `SELECT id FROM playbook_moves WHERE id = $1 OR key = $2 LIMIT 1`,
      [move.moveId, move.key],
    );
    const moveId = moveIdRes.rows[0]?.id ?? move.moveId;
    await client.query(
      `INSERT INTO playbook_move_versions (
         id, move_id, version_number, status, build_status, intent, evidence_types,
         slots, variants, beats
       )
       VALUES ($1, $2, 1, $3, $4, $5, $6::jsonb, $7::jsonb, $8::jsonb, $9::jsonb)
       ON CONFLICT (id) DO NOTHING`,
      [
        input.moveVersionId,
        moveId,
        move.status,
        move.buildStatus,
        move.intent ?? move.key,
        JSON.stringify(move.evidenceTypes ?? ['context']),
        JSON.stringify(move.slots ?? []),
        JSON.stringify(move.variants ?? ['default']),
        JSON.stringify(move.beats ?? []),
      ],
    );
  }

  async markHeld(input: {
    episodeId: string;
    runId: string;
    step: EpisodeStepId;
    prompt?: string;
  }): Promise<void> {
    await this.transaction(async (client, committed) => {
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
      await this.insertEvent(client, committed, {
        type: 'awaiting_approval',
        runId: input.runId,
        prompt: input.prompt ?? `Approve the ${input.step} outputs`,
        nextRunStatus: 'awaiting_approval',
      });
    });
  }

  async markDone(input: { episodeId: string; runId: string }): Promise<void> {
    await this.transaction(async (client, committed) => {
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
      await this.insertEvent(client, committed, {
        type: 'completed',
        runId: input.runId,
        nextRunStatus: 'completed',
      });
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
    await this.transaction(async (client, committed) => {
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
      await this.insertEvent(client, committed, {
        type: 'failed',
        runId: input.runId,
        error: input.failedError,
        failedTask: input.failedTask,
        nextRunStatus: 'failed',
      });
    });
  }

  /**
   * CAS-fails a producing episode whose run is orphaned (REQ-video-009 M1). Returns `true` when it
   * wrote, `false` when the owner already moved the episode or the run is already terminal; in
   * both cases the transaction rolls back so episode and run never diverge (REQ-video-020 M1, S5).
   */
  async sweepDead(input: {
    episodeId: string;
    runId: string;
    failedTask: string;
    failedError: string;
  }): Promise<boolean> {
    try {
      return await this.transaction(async (client, committed) => {
        const runRows = await client.query(`SELECT status FROM runs WHERE id = $1 FOR UPDATE`, [
          input.runId,
        ]);
        const runStatus = (runRows.rows[0] as { status: string } | undefined)?.status;
        if (!runStatus || TERMINAL_RUN_STATUSES.has(runStatus)) this.superseded(input.episodeId);

        const episodeRes = await client.query(
          `UPDATE episodes SET
             status = 'failed', failed_task = $3, failed_error = $4, checklist_exhausted = false,
             updated_at = NOW()
           WHERE id = $1 AND active_run_id = $2 AND status = 'producing'
           RETURNING id, current_step`,
          [input.episodeId, input.runId, input.failedTask, input.failedError],
        );
        if (episodeRes.rowCount === 0) this.superseded(input.episodeId);
        const step = (episodeRes.rows[0] as { current_step: string | null }).current_step;
        if (step) {
          await client.query(
            `UPDATE episode_steps SET state = 'failed', updated_at = NOW()
             WHERE episode_id = $1 AND step = $2`,
            [input.episodeId, step],
          );
        }
        await this.insertEvent(client, committed, {
          type: 'failed',
          runId: input.runId,
          error: input.failedError,
          failedTask: input.failedTask,
          nextRunStatus: 'failed',
        });
        return true;
      });
    } catch (error) {
      if (error instanceof Error && error.name === 'SupersededError') return false;
      throw error;
    }
  }

  /** Closes a run whose job BullMQ ended failed or stalled (REQ-video-021 M2). */
  async failAbandonedRun(input: {
    episodeId: string;
    runId: string;
    reason: string;
  }): Promise<AgentEvent | null> {
    try {
      return await this.transaction(async (client, committed) => {
        const episodeRows = await client.query(
          `SELECT status, active_run_id, current_step FROM episodes WHERE id = $1 FOR UPDATE`,
          [input.episodeId],
        );
        const row = episodeRows.rows[0] as
          { status: string; active_run_id: string | null; current_step: string | null } | undefined;
        if (!row || row.active_run_id !== input.runId) this.superseded(input.episodeId);
        if (!['producing', 'waiting'].includes(row.status)) this.superseded(input.episodeId);

        const runRows = await client.query(`SELECT status FROM runs WHERE id = $1 FOR UPDATE`, [
          input.runId,
        ]);
        const runStatus = (runRows.rows[0] as { status: string } | undefined)?.status;
        if (!runStatus || TERMINAL_RUN_STATUSES.has(runStatus)) this.superseded(input.episodeId);

        const failedTask = await this.lastStepTask(client, input.runId, row.current_step);
        const failedError =
          input.reason === STALL_REASON
            ? `The worker stopped while running ${failedTask}`
            : `The job failed while running ${failedTask}: ${input.reason}`;

        const update = await client.query(
          `UPDATE episodes SET
             status = 'failed', failed_task = $3, failed_error = $4, checklist_exhausted = false,
             updated_at = NOW()
           WHERE id = $1 AND active_run_id = $2 AND status IN ('producing', 'waiting')
           RETURNING id`,
          [input.episodeId, input.runId, failedTask, failedError],
        );
        if (update.rowCount === 0) this.superseded(input.episodeId);
        if (row.current_step) {
          await client.query(
            `UPDATE episode_steps SET state = 'failed', updated_at = NOW()
             WHERE episode_id = $1 AND step = $2`,
            [input.episodeId, row.current_step],
          );
        }
        return this.insertEvent(client, committed, {
          type: 'failed',
          runId: input.runId,
          error: failedError,
          failedTask,
          nextRunStatus: 'failed',
        });
      });
    } catch (error) {
      if (error instanceof Error && error.name === 'SupersededError') return null;
      throw error;
    }
  }

  /**
   * The last `step` event the run reached, skipping past the latest `running`/`resumed` marker so
   * a failure after a resume names the task it was working on; otherwise the first canonical task
   * of the episode's current step (REQ-video-021 M2, M3, N2).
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
        const task = row.payload.node ?? row.payload.taskName;
        if (typeof task === 'string') return task;
      }
    }
    return firstKindOfStep((currentStep as EpisodeStepId | null) ?? null);
  }

  /**
   * Appends one event under the `runs` row lock, refusing when the run is terminal (REQ-video-011
   * N2) and moving the run to `nextRunStatus` in the same transaction. The stored payload is
   * validated by `AgentEventSchema` so the SSE replay can never fail on it (REQ-video-020 M3).
   */
  private async insertEvent(
    client: pg.PoolClient,
    committed: AgentEvent[],
    partial: EpisodeStoreEventInput | TerminalEventInput,
  ): Promise<AgentEvent> {
    const runRows = await client.query(`SELECT status FROM runs WHERE id = $1 FOR UPDATE`, [
      partial.runId,
    ]);
    const status = (runRows.rows[0] as { status: string } | undefined)?.status;
    if (!status || TERMINAL_RUN_STATUSES.has(status)) {
      throw Object.assign(new Error(`Run ${partial.runId} is terminal or missing`), {
        name: 'SupersededError',
      });
    }

    const seqRows = await client.query<{ next_seq: number }>(
      `SELECT COALESCE(MAX(seq), 0)::int + 1 AS next_seq FROM run_events WHERE run_id = $1`,
      [partial.runId],
    );
    const seq = Number(seqRows.rows[0]?.next_seq ?? 1);
    const traceRows = await client.query(
      `SELECT trace_id FROM run_events WHERE run_id = $1 ORDER BY seq DESC LIMIT 1`,
      [partial.runId],
    );
    const traceId = (traceRows.rows[0] as { trace_id: string } | undefined)?.trace_id ?? 'worker';

    const { nextRunStatus, ...fields } = partial as { nextRunStatus?: string } & Record<
      string,
      unknown
    >;
    const event = AgentEventSchema.parse({
      ...fields,
      seq,
      traceId,
      ts: new Date().toISOString(),
    }) as AgentEvent;

    await client.query(
      `INSERT INTO run_events (run_id, seq, type, payload, trace_id, ts)
       VALUES ($1, $2, $3, $4::jsonb, $5, NOW())`,
      [partial.runId, seq, event.type, JSON.stringify(extractPayload(event)), traceId],
    );
    if (nextRunStatus) {
      await client.query(`UPDATE runs SET status = $2, updated_at = NOW() WHERE id = $1`, [
        partial.runId,
        nextRunStatus,
      ]);
    }
    committed.push(event);
    return event;
  }
}
