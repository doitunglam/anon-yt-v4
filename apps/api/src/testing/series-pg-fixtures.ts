import type { SeriesPlan } from '@aio/contract';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';

/*
 * SQL fixtures for the Series Postgres scenario tests. `seedState` writes a series and its active
 * run the way the real writes leave them; `jobCommit` applies a job write as its committed effect
 * (design.md → Definitions → Committed effect: the REQ-series-016 M1 statement).
 */

export const PLAN: SeriesPlan = {
  premise: 'Leases hide leverage',
  promise: 'Read any 10-K in 5 minutes',
  episodes: [1, 2, 3].map((order) => ({
    order,
    title: `Ep ${order}`,
    question: `Q${order}?`,
    pitch: `P${order}`,
    demand: 'D',
    surprise: 'S',
    cost: 'C',
  })),
};

export const JOB_PLAN: SeriesPlan = {
  premise: 'Job premise',
  promise: 'Job promise',
  episodes: [1, 2].map((order) => ({
    order,
    title: `Job ep ${order}`,
    question: `JQ${order}?`,
    pitch: `JP${order}`,
    demand: '',
    surprise: '',
    cost: '',
  })),
};

export const PASSED = {
  passed: true,
  rounds: [{ round: 1, allPassed: true, checks: [{ criterion: 'C1', passed: true, note: 'OK' }] }],
};

export const FAILED = {
  passed: false,
  rounds: [
    { round: 3, allPassed: false, checks: [{ criterion: 'C1', passed: false, note: 'No' }] },
  ],
};

export type SeedState =
  'none' | 'drafting' | 'approving' | 'proposed' | 'approved' | 'failed-task' | 'failed-checklist';

const RUN_EVENTS: Record<SeedState, { status: string; events: string[] } | null> = {
  none: null,
  drafting: { status: 'running', events: ['queued', 'running'] },
  approving: { status: 'awaiting_approval', events: ['queued', 'running', 'awaiting_approval'] },
  proposed: { status: 'awaiting_approval', events: ['queued', 'running', 'awaiting_approval'] },
  approved: { status: 'completed', events: ['queued', 'running', 'completed'] },
  'failed-task': { status: 'failed', events: ['queued', 'running', 'failed'] },
  'failed-checklist': { status: 'failed', events: ['queued', 'running', 'failed'] },
};

export async function insertRun(
  pool: pg.Pool,
  runId: string,
  seriesId: string,
  status: string,
  events: string[],
): Promise<void> {
  await pool.query(`INSERT INTO runs (id, status, prompt) VALUES ($1, $2, $3)`, [
    runId,
    status,
    `series-plan:${seriesId}`,
  ]);
  for (const [i, type] of events.entries()) {
    await pool.query(
      `INSERT INTO run_events (run_id, seq, type, payload, trace_id) VALUES ($1, $2, $3, $4::jsonb, 't_seed')`,
      [runId, i + 1, type, JSON.stringify(type === 'failed' ? { error: 'Model timeout' } : {})],
    );
  }
}

/** Puts `seriesId` into `state` with a fresh active run; returns that run id (or null). */
export async function seedState(
  pool: pg.Pool,
  seriesId: string,
  state: SeedState,
): Promise<string | null> {
  const run = RUN_EVENTS[state];
  if (!run) return null;
  const runId = `run_${randomUUID()}`;
  await insertRun(pool, runId, seriesId, run.status, run.events);
  const planStatus =
    state === 'approving'
      ? 'drafting'
      : state === 'failed-task' || state === 'failed-checklist'
        ? 'failed'
        : state;
  const hasPlan = state !== 'drafting' && state !== 'failed-task';
  const review =
    state === 'failed-checklist'
      ? FAILED
      : state === 'failed-task' || state === 'drafting'
        ? null
        : PASSED;
  await pool.query(
    `UPDATE series SET plan_status = $2, plan = $3::jsonb, plan_review_run = $4::jsonb,
       active_run_id = $5, plan_thread_id = $5, failed_task = $6, failed_error = $7
     WHERE id = $1`,
    [
      seriesId,
      planStatus,
      hasPlan ? JSON.stringify(PLAN) : null,
      review ? JSON.stringify(review) : null,
      runId,
      state.startsWith('failed') ? 'series.plan.review' : null,
      state === 'failed-checklist'
        ? 'Checklist did not pass after 3 rounds'
        : state === 'failed-task'
          ? 'Model timeout'
          : null,
    ],
  );
  return runId;
}

export async function insertEpisodes(
  pool: pg.Pool,
  seriesId: string,
  channelId: string,
  rows: Array<{ id?: string; order: number; status?: string; title?: string }>,
): Promise<string[]> {
  const ids: string[] = [];
  for (const row of rows) {
    const id = row.id ?? `ep_${randomUUID()}`;
    ids.push(id);
    await pool.query(
      `INSERT INTO episodes (id, series_id, channel_id, "order", title, question, pitch, status)
       VALUES ($1, $2, $3, $4, $5, 'Q?', 'P', $6)`,
      [
        id,
        seriesId,
        channelId,
        row.order,
        row.title ?? `Episode ${row.order}`,
        row.status ?? 'planned',
      ],
    );
  }
  return ids;
}

/** The committed effect of a job write of run `runId` (REQ-series-016 M1). */
export async function jobCommit(
  pool: pg.Pool,
  seriesId: string,
  runId: string,
  kind: 'draft' | 'proposed' | 'materialize',
): Promise<number> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const set =
      kind === 'draft'
        ? `plan = $3::jsonb`
        : kind === 'proposed'
          ? `plan_status = 'proposed', plan = $3::jsonb, plan_review_run = $4::jsonb`
          : `plan_status = 'approved', plan = $3::jsonb, plan_review_run = $4::jsonb`;
    const res = await client.query(
      `UPDATE series SET ${set}, updated_at = now()
       WHERE id = $1 AND active_run_id = $2 AND plan_status = 'drafting'`,
      kind === 'draft'
        ? [seriesId, runId, JSON.stringify(JOB_PLAN)]
        : [seriesId, runId, JSON.stringify(JOB_PLAN), JSON.stringify(PASSED)],
    );
    if (kind === 'materialize' && res.rowCount === 1) {
      const ch = await client.query(`SELECT channel_id FROM series WHERE id = $1`, [seriesId]);
      await client.query(`DELETE FROM episodes WHERE series_id = $1 AND status = 'planned'`, [
        seriesId,
      ]);
      for (const ep of JOB_PLAN.episodes) {
        await client.query(
          `INSERT INTO episodes (id, series_id, channel_id, "order", title, question, pitch, status)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'planned')`,
          [
            `ep_${randomUUID()}`,
            seriesId,
            ch.rows[0].channel_id,
            ep.order,
            ep.title,
            ep.question,
            ep.pitch,
          ],
        );
      }
    }
    if (res.rowCount === 1 && kind !== 'draft') {
      const status = kind === 'proposed' ? 'awaiting_approval' : 'completed';
      await client.query(`UPDATE runs SET status = $2 WHERE id = $1`, [runId, status]);
      await client.query(
        `INSERT INTO run_events (run_id, seq, type, payload, trace_id)
         SELECT $1, COALESCE(MAX(seq), 0) + 1, $2, '{}'::jsonb, 't_job' FROM run_events WHERE run_id = $1`,
        [runId, kind === 'proposed' ? 'awaiting_approval' : 'completed'],
      );
    }
    await client.query('COMMIT');
    return res.rowCount ?? 0;
  } finally {
    client.release();
  }
}

export async function runStatus(pool: pg.Pool, runId: string): Promise<string | null> {
  const res = await pool.query(`SELECT status FROM runs WHERE id = $1`, [runId]);
  return (res.rows[0] as { status: string } | undefined)?.status ?? null;
}

export async function eventTypes(pool: pg.Pool, runId: string): Promise<string[]> {
  const res = await pool.query(`SELECT type FROM run_events WHERE run_id = $1 ORDER BY seq`, [
    runId,
  ]);
  return res.rows.map((r: { type: string }) => r.type);
}

export async function seriesRow(pool: pg.Pool, seriesId: string) {
  const res = await pool.query(`SELECT * FROM series WHERE id = $1`, [seriesId]);
  return (res.rows[0] as Record<string, unknown> | undefined) ?? null;
}

export async function runsOfSeries(pool: pg.Pool, seriesId: string) {
  const res = await pool.query(
    `SELECT id, status FROM runs WHERE prompt = $1 ORDER BY created_at, id`,
    [`series-plan:${seriesId}`],
  );
  return res.rows as Array<{ id: string; status: string }>;
}
