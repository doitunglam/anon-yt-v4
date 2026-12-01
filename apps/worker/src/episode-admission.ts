import { EPISODE_RESUME_JOB, EPISODE_RETRY_JOB, EPISODE_START_JOB } from '@aio/agent-events';
import { selectAdmissions } from '@aio/domain-agent';
import type pg from 'pg';

export interface EpisodeAdmitDeps {
  pool: pg.Pool;
  /** The agent job queue enqueue (defaults to a no-op when a test only asserts DB state). */
  enqueueJob?: (name: string, payload: Record<string, unknown>) => Promise<void>;
  now?: () => Date;
}

interface WaitingEpisode {
  id: string;
  requested_at: Date | null;
  pending_action:
    | { kind: 'start' }
    | { kind: 'resume' }
    | { kind: 'rework'; fromStep: string; notes?: string }
    | { kind: 'retry'; failedTask?: string }
    | null;
  retry_count: number;
}

interface AdmittedJob {
  name: string;
  payload: Record<string, unknown>;
}

/**
 * `episode:admit` runs in one transaction under `pg_advisory_xact_lock(hashtext('episode-admission'))`
 * so concurrent admissions and settings updates never exceed the cap (REQ-video-019 M3, REQ-video-002
 * M1). It admits waiting episodes in ascending `requestedAt` order, commits their new `producing`
 * state, and only then enqueues each one's `pendingAction` job — a `retry` always stays a
 * `episode:retry` carrying its `failedTask`/`retryCount`, never a resume (REQ-video-019 S10).
 */
export async function handleEpisodeAdmitJob(
  deps: EpisodeAdmitDeps,
): Promise<{ admitted: string[] }> {
  const client = await deps.pool.connect();
  const admitted: string[] = [];
  const jobs: AdmittedJob[] = [];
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
      `SELECT id, requested_at, pending_action, retry_count FROM episodes
       WHERE status = 'waiting' ORDER BY requested_at ASC, id ASC`,
    );
    const waiting = waitingRes.rows as WaitingEpisode[];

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
      const threadId = episode.thread_id ?? runId;
      jobs.push(admissionJob(action, { episodeId, runId, threadId, retryCount: row?.retry_count }));
    }

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }

  // Enqueue after COMMIT so the job never outruns the committed `producing` state, and a failed
  // enqueue is closed by the API's `failQueuedRun` rather than admitted against a rollback.
  for (const job of jobs) {
    await deps.enqueueJob?.(job.name, job.payload);
  }
  return { admitted };
}

/**
 * The job one admitted episode's `pending_action` maps to (design.md decision 5,
 * REQ-video-019 S10): `start`/`rework` → `episode:start`, `resume` → `episode:resume`,
 * `retry` → `episode:retry` with its exact `failedTask` and `retryCount`.
 */
function admissionJob(
  action: NonNullable<WaitingEpisode['pending_action']>,
  ids: { episodeId: string; runId: string; threadId: string; retryCount?: number },
): AdmittedJob {
  const base = { episodeId: ids.episodeId, runId: ids.runId, threadId: ids.threadId };
  if (action.kind === 'resume') {
    return { name: EPISODE_RESUME_JOB, payload: { kind: EPISODE_RESUME_JOB, ...base, approved: true } };
  }
  if (action.kind === 'retry') {
    return {
      name: EPISODE_RETRY_JOB,
      payload: {
        kind: EPISODE_RETRY_JOB,
        ...base,
        failedTask: action.failedTask ?? 'episode.investigation.fact-sheet',
        retryCount: ids.retryCount && ids.retryCount > 0 ? ids.retryCount : 1,
      },
    };
  }
  if (action.kind === 'rework') {
    return {
      name: EPISODE_START_JOB,
      payload: {
        kind: EPISODE_START_JOB,
        ...base,
        startInput: undefined,
        fromStep: action.fromStep,
        notes: action.notes ?? null,
      },
    };
  }
  return { name: EPISODE_START_JOB, payload: { kind: EPISODE_START_JOB, ...base } };
}
