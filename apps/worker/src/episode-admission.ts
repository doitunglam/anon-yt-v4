import { EPISODE_RESUME_JOB, EPISODE_START_JOB } from '@aio/agent-events';
import { selectAdmissions } from '@aio/domain-agent';
import type pg from 'pg';

export interface EpisodeAdmitDeps {
  pool: pg.Pool;
  /** The agent job queue enqueue (defaults to a no-op when a test only asserts DB state). */
  enqueueJob?: (name: string, payload: Record<string, unknown>) => Promise<void>;
  now?: () => Date;
}

/**
 * `episode:admit` runs in one transaction under `pg_advisory_xact_lock(hashtext('episode-admission'))`
 * so concurrent admissions and settings updates never exceed the cap (REQ-video-019 M3, REQ-video-002
 * M1). It admits waiting episodes in ascending `requestedAt` order and enqueues each one's
 * `pendingAction` job.
 */
export async function handleEpisodeAdmitJob(
  deps: EpisodeAdmitDeps,
): Promise<{ admitted: string[] }> {
  const client = await deps.pool.connect();
  const admitted: string[] = [];
  try {
    await client.query('BEGIN');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('episode-admission'))`);

    const settingsRes = await client.query(
      `SELECT episodes_in_production FROM production_settings WHERE id = 'default'`,
    );
    const cap = Number(
      (settingsRes.rows[0] as { episodes_in_production: number } | undefined)
        ?.episodes_in_production ?? 1,
    );

    const producingRes = await client.query(
      `SELECT count(*)::int AS n FROM episodes WHERE status = 'producing'`,
    );
    const producingCount = Number((producingRes.rows[0] as { n: number } | undefined)?.n ?? 0);

    const waitingRes = await client.query(
      `SELECT id, requested_at, pending_action FROM episodes
       WHERE status = 'waiting' ORDER BY requested_at ASC, id ASC`,
    );
    const waiting = waitingRes.rows as Array<{
      id: string;
      requested_at: Date | null;
      pending_action: { kind: string; failedTask?: string } | null;
    }>;

    const chosen = selectAdmissions({
      waiting: waiting.map((w) => ({ episodeId: w.id, requestedAt: w.requested_at ?? null })),
      producingCount,
      cap,
    });

    for (const episodeId of chosen) {
      const row = waiting.find((w) => w.id === episodeId);
      const claimed = await client.query(
        `UPDATE episodes SET status = 'producing', updated_at = NOW()
         WHERE id = $1 AND status = 'waiting' RETURNING active_run_id, thread_id`,
        [episodeId],
      );
      if (claimed.rowCount === 0) continue;
      const episode = claimed.rows[0] as {
        active_run_id: string | null;
        thread_id: string | null;
      };
      const runId = episode.active_run_id;
      if (!runId) continue;
      admitted.push(episodeId);

      const action = row?.pending_action ?? { kind: 'start' };
      const jobName =
        action.kind === 'resume' || action.kind === 'retry'
          ? EPISODE_RESUME_JOB
          : EPISODE_START_JOB;
      const payload: Record<string, unknown> = {
        kind: jobName,
        runId,
        episodeId,
        threadId: episode.thread_id ?? runId,
      };
      await deps.enqueueJob?.(jobName, payload);
    }

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
  return { admitted };
}
