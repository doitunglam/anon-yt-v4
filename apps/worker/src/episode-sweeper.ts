import type pg from 'pg';
import { firstKindOfStep, type EpisodeStepId } from '@aio/domain-agent';
import type { AgentEvent } from '@aio/agent-events';
import { handleEpisodeAdmitJob, type EpisodeAdmitDeps } from './episode-admission.js';

export interface EpisodeSweepDeps {
  pool: pg.Pool;
  enqueueAdmit?: (payload: Record<string, unknown>) => Promise<void>;
  enqueueJob?: (name: string, payload: Record<string, unknown>) => Promise<void>;
  /** A run is dead once its latest event is older than this (default 10 minutes). */
  deadAfterMs?: number;
  /** Answers whether a BullMQ job still exists for a run. Defaults to "no job", i.e. dead. */
  hasLiveJob?: (runId: string) => Promise<boolean>;
  publishEvent?: (event: AgentEvent) => Promise<void>;
  now?: () => Date;
}

/**
 * `episode:sweep` — a repeatable job that CAS-fails any `producing` episode whose run has no live
 * BullMQ job and whose latest event is older than `EPISODE_DEAD_AFTER_MS`, naming the last task
 * it reached (REQ-video-009 M1). An episode waiting on a delayed outside-needs recheck has a live
 * job, so it is never swept (M2, N1); a run that is already terminal is never overwritten and the
 * sweep rolls back so episode and run never diverge (REQ-video-020 M1).
 */
export async function handleEpisodeSweepJob(deps: EpisodeSweepDeps): Promise<{ swept: string[] }> {
  const now = deps.now?.() ?? new Date();
  const deadAfterMs = deps.deadAfterMs ?? 10 * 60 * 1000;
  const swept: string[] = [];

  const res = await deps.pool.query(
    `SELECT e.id, e.active_run_id, e.current_step, e.status AS episode_status,
            r.status AS run_status,
            (SELECT max(ts) FROM run_events WHERE run_id = e.active_run_id) AS last_ts
     FROM episodes e
     LEFT JOIN runs r ON r.id = e.active_run_id
     WHERE e.status = 'producing' AND e.active_run_id IS NOT NULL`,
  );

  for (const row of res.rows as Array<{
    id: string;
    active_run_id: string;
    current_step: string | null;
    run_status: string | null;
    last_ts: Date | null;
  }>) {
    const runId = row.active_run_id;
    // A terminal run is never swept: it already ended and the episode must not diverge from it.
    if (!row.run_status || ['completed', 'failed', 'cancelled'].includes(row.run_status)) continue;
    if (deps.hasLiveJob && (await deps.hasLiveJob(runId))) continue;
    const lastTs = row.last_ts ? new Date(row.last_ts).getTime() : 0;
    if (now.getTime() - lastTs < deadAfterMs) continue;

    const failedTask = await lastStepTask(deps.pool, runId, row.current_step);
    const failedError = `No worker was running ${failedTask}`;
    const wrote = await sweepEpisode(deps, {
      episodeId: row.id,
      runId,
      failedTask,
      failedError,
    });
    if (wrote) swept.push(row.id);
  }

  if (swept.length > 0) {
    const admitDeps: EpisodeAdmitDeps = {
      pool: deps.pool,
      enqueueJob: deps.enqueueJob,
    };
    const result = await handleEpisodeAdmitJob(admitDeps);
    await deps.enqueueAdmit?.(result);
  }

  return { swept };
}

/**
 * One transaction for the whole sweep write: locks the episode and its run, refuses a run that is
 * already terminal (rolling back so the episode keeps its owner-committed state), then commits the
 * episode `failed`, the step `failed`, the run `failed`, and its terminal event together
 * (REQ-video-009 M1, REQ-video-020 M1).
 */
async function sweepEpisode(
  deps: EpisodeSweepDeps,
  input: { episodeId: string; runId: string; failedTask: string; failedError: string },
): Promise<boolean> {
  const client = await deps.pool.connect();
  let event: AgentEvent | null = null;
  try {
    await client.query('BEGIN');
    const runRows = await client.query(`SELECT status FROM runs WHERE id = $1 FOR UPDATE`, [
      input.runId,
    ]);
    const runStatus = (runRows.rows[0] as { status: string } | undefined)?.status;
    if (!runStatus || ['completed', 'failed', 'cancelled'].includes(runStatus)) {
      await client.query('ROLLBACK');
      return false;
    }

    const episodeRes = await client.query(
      `UPDATE episodes SET
         status = 'failed', failed_task = $3, failed_error = $4, checklist_exhausted = false,
         updated_at = NOW()
       WHERE id = $1 AND active_run_id = $2 AND status = 'producing'
       RETURNING id, current_step`,
      [input.episodeId, input.runId, input.failedTask, input.failedError],
    );
    if (episodeRes.rowCount === 0) {
      await client.query('ROLLBACK');
      return false;
    }
    const step = (episodeRes.rows[0] as { current_step: string | null }).current_step;
    if (step) {
      await client.query(
        `UPDATE episode_steps SET state = 'failed', updated_at = NOW()
         WHERE episode_id = $1 AND step = $2`,
        [input.episodeId, step],
      );
    }

    const seqRes = await client.query<{ next_seq: number }>(
      `SELECT COALESCE(MAX(seq), 0)::int + 1 AS next_seq FROM run_events WHERE run_id = $1`,
      [input.runId],
    );
    const seq = Number(seqRes.rows[0]?.next_seq ?? 1);
    const traceRes = await client.query(
      `SELECT trace_id FROM run_events WHERE run_id = $1 ORDER BY seq DESC LIMIT 1`,
      [input.runId],
    );
    const traceId = (traceRes.rows[0] as { trace_id: string } | undefined)?.trace_id ?? 'sweeper';
    const ts = new Date().toISOString();
    const stored = {
      type: 'failed' as const,
      error: input.failedError,
      failedTask: input.failedTask,
      runId: input.runId,
      seq,
      traceId,
      ts,
    };
    event = stored;
    await client.query(
      `INSERT INTO run_events (run_id, seq, type, payload, trace_id, ts)
       VALUES ($1, $2, 'failed', $3::jsonb, $4, $5)`,
      [
        input.runId,
        seq,
        JSON.stringify({
          error: input.failedError,
          failedTask: input.failedTask,
        }),
        traceId,
        ts,
      ],
    );
    await client.query(`UPDATE runs SET status = 'failed', updated_at = NOW() WHERE id = $1`, [
      input.runId,
    ]);
    await client.query('COMMIT');
    if (event && deps.publishEvent) await deps.publishEvent(event).catch(() => {});
    return true;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/**
 * The last `step` event the run reached; otherwise the canonical first task of the episode's
 * current step, never `episode.<step>.<step>` (REQ-video-021 M2, N2).
 */
async function lastStepTask(
  pool: pg.Pool,
  runId: string,
  currentStep: string | null,
): Promise<string> {
  const res = await pool.query(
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
