import type pg from 'pg';
import { handleEpisodeAdmitJob, type EpisodeAdmitDeps } from './episode-admission.js';

export interface EpisodeSweepDeps {
  pool: pg.Pool;
  enqueueAdmit?: (payload: Record<string, unknown>) => Promise<void>;
  enqueueJob?: (name: string, payload: Record<string, unknown>) => Promise<void>;
  /** A run is dead once its latest event is older than this (default 10 minutes). */
  deadAfterMs?: number;
  /** Answers whether a BullMQ job still exists for a run. Defaults to "no job", i.e. dead. */
  hasLiveJob?: (runId: string) => Promise<boolean>;
  now?: () => Date;
}

/**
 * `episode:sweep` — a repeatable job that CAS-fails any `producing` episode whose run has no live
 * BullMQ job and whose latest event is older than `EPISODE_DEAD_AFTER_MS`, naming the last task
 * it reached (REQ-video-009 M1). An episode waiting on a delayed outside-needs recheck has a live
 * job, so it is never swept (M2, N1).
 */
export async function handleEpisodeSweepJob(
  deps: EpisodeSweepDeps,
): Promise<{ swept: string[] }> {
  const now = deps.now?.() ?? new Date();
  const deadAfterMs = deps.deadAfterMs ?? 10 * 60 * 1000;
  const swept: string[] = [];

  const res = await deps.pool.query(
    `SELECT e.id, e.active_run_id, e.current_step,
            (SELECT max(ts) FROM run_events WHERE run_id = e.active_run_id) AS last_ts
     FROM episodes e
     WHERE e.status = 'producing' AND e.active_run_id IS NOT NULL`,
  );

  for (const row of res.rows as Array<{
    id: string;
    active_run_id: string;
    current_step: string | null;
    last_ts: Date | null;
  }>) {
    const runId = row.active_run_id;
    if (deps.hasLiveJob && (await deps.hasLiveJob(runId))) continue;
    const lastTs = row.last_ts ? new Date(row.last_ts).getTime() : 0;
    if (now.getTime() - lastTs < deadAfterMs) continue;

    const failedTask = await lastStepTask(deps.pool, runId, row.current_step);
    const sweptRow = await sweepEpisode(deps.pool, {
      episodeId: row.id,
      runId,
      failedTask,
      failedError: `No worker was running ${failedTask}`,
    });
    if (sweptRow) swept.push(row.id);
  }

  if (swept.length > 0 || deps.enqueueAdmit) {
    const admitDeps: EpisodeAdmitDeps = {
      pool: deps.pool,
      enqueueJob: deps.enqueueJob,
    };
    await deps.enqueueAdmit?.(await handleEpisodeAdmitJob(admitDeps));
  }

  return { swept };
}

async function sweepEpisode(
  pool: pg.Pool,
  input: { episodeId: string; runId: string; failedTask: string; failedError: string },
): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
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
    const traceId =
      (traceRes.rows[0] as { trace_id: string } | undefined)?.trace_id ?? 'sweeper';
    await client.query(
      `INSERT INTO run_events (run_id, seq, type, payload, trace_id, ts)
       VALUES ($1, $2, 'failed', $3::jsonb, $4, NOW())`,
      [
        input.runId,
        seq,
        JSON.stringify({ error: input.failedError, failedTask: input.failedTask }),
        traceId,
      ],
    );
    await client.query(`UPDATE runs SET status = 'failed', updated_at = NOW() WHERE id = $1`, [
      input.runId,
    ]);
    await client.query('COMMIT');
    return true;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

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
      const task = row.payload.taskName ?? row.payload.node;
      if (typeof task === 'string') return task;
    }
  }
  return currentStep
    ? `episode.${currentStep}.${currentStep === 'investigation' ? 'fact-sheet' : currentStep}`
    : 'episode.investigation.fact-sheet';
}
