import { AGENT_JOBS_QUEUE } from '@aio/agent-events';
import { Queue } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeApiE2eApp, createApiE2eApp, type ApiE2eApp } from '../support/api-e2e-app.js';
import { http, type OrpcErrorBody } from '../support/channel-api.js';
import {
  buildVersion,
  createMove,
  insertVersion,
  moveBody,
  runStatus,
  setRunStatus,
} from '../support/playbook-api.js';

/**
 * P3-R6: a Playbook move-build run is decided only on its move page
 * (`playbook.approveVersion` / `playbook.rejectVersion`), which keeps the version row and the run
 * atomic (`REQ-playbook-018` M1). The generic Jobs endpoints must refuse it before any side effect.
 */
describe('Jobs endpoints refuse Playbook move runs (P3-R6)', () => {
  let e2e: ApiE2eApp;

  beforeAll(async () => {
    e2e = await createApiE2eApp();
  });

  afterAll(async () => {
    await closeApiE2eApp(e2e);
  });

  /** How many `resume` jobs the generic decision path left on the shared agent queue. */
  async function countResumeJobs(runId: string): Promise<number> {
    const queue = new Queue(AGENT_JOBS_QUEUE, {
      connection: { url: process.env.REDIS_URL as string },
    });
    try {
      const jobs = await queue.getJobs([
        'waiting',
        'delayed',
        'active',
        'prioritized',
        'waiting-children',
      ]);
      return jobs.filter(
        (job) =>
          (job.data as { runId?: string })?.runId === runId &&
          (job.name === 'resume' || job.name === 'playbook-move:resume'),
      ).length;
    } finally {
      await queue.close();
    }
  }

  /** A run row the move-build worker owns, with the stored events a decision path would move. */
  async function seedPlaybookRun(
    runId: string,
    status: string,
    events: Array<{ type: string; payload?: Record<string, unknown> }>,
  ): Promise<void> {
    await e2e.database.pool.query(
      `INSERT INTO runs (id, kind, status, prompt) VALUES ($1, 'playbook-move', $2, 'playbook-move:seed')`,
      [runId, status],
    );
    for (const [index, event] of events.entries()) {
      await e2e.database.pool.query(
        `INSERT INTO run_events (run_id, seq, type, payload, trace_id)
         VALUES ($1, $2, $3, $4::jsonb, 'trace_seed')`,
        [runId, index + 1, event.type, JSON.stringify(event.payload ?? {})],
      );
    }
  }

  it('[REQ-playbook-018.S3] refuses jobs.approve and jobs.cancel for a building, paused, finished, and detached playbook-move run without queueing', async () => {
    // 1. Building: the run the Playbook build endpoint just queued for `v1`.
    const building = await createMove(
      e2e,
      moveBody({ key: 'red-guard-move', name: 'Red Guard Move' }),
    );
    const buildingRun = await buildVersion(e2e, building.move.versions[0]!.id);

    const approveBuilding = await http(e2e)
      .post(`/jobs/${buildingRun.runId}/approve`)
      .send({ approved: true })
      .expect(409);
    expect((approveBuilding.body as OrpcErrorBody).message).toMatch(/playbook/i);
    expect(await countResumeJobs(buildingRun.runId)).toBe(0);

    const cancelBuilding = await http(e2e)
      .post(`/jobs/${buildingRun.runId}/cancel`)
      .send({})
      .expect(409);
    expect((cancelBuilding.body as OrpcErrorBody).message).toMatch(/playbook/i);
    expect(await countResumeJobs(buildingRun.runId)).toBe(0);
    expect(await runStatus(e2e, buildingRun.runId)).toBe('queued');

    // 2. Paused at the approval gate, linked to a `proposed + ready` version.
    const pausedRunId = 'run_pb_guard_paused';
    await seedPlaybookRun(pausedRunId, 'awaiting_approval', [
      {
        type: 'queued',
        payload: { startInput: { versionId: 'mv_pb_guard_paused', mode: 'create' } },
      },
      { type: 'running' },
      { type: 'awaiting_approval', payload: { prompt: 'Approve the move build?' } },
    ]);
    await insertVersion(e2e, {
      id: 'mv_pb_guard_paused',
      moveId: building.move.id,
      versionNumber: 2,
      intent: 'A paused guard check.',
      status: 'proposed',
      buildStatus: 'ready',
      activeRunId: pausedRunId,
      threadId: pausedRunId,
      reviewRun: { passed: true, rounds: [] },
    });

    const approvePaused = await http(e2e)
      .post(`/jobs/${pausedRunId}/approve`)
      .send({ approved: true, note: 'Ship it from the jobs page' })
      .expect(409);
    expect((approvePaused.body as OrpcErrorBody).message).toMatch(/playbook/i);
    expect(await countResumeJobs(pausedRunId)).toBe(0);

    const cancelPaused = await http(e2e).post(`/jobs/${pausedRunId}/cancel`).send({}).expect(409);
    expect((cancelPaused.body as OrpcErrorBody).message).toMatch(/playbook/i);
    expect(await countResumeJobs(pausedRunId)).toBe(0);
    expect(await runStatus(e2e, pausedRunId)).toBe('awaiting_approval');

    // 3. Finished: a terminal run is still owned by the move page, never re-decided here.
    await setRunStatus(e2e, pausedRunId, 'completed');
    await http(e2e).post(`/jobs/${pausedRunId}/approve`).send({ approved: true }).expect(409);
    await http(e2e).post(`/jobs/${pausedRunId}/cancel`).send({}).expect(409);
    expect(await runStatus(e2e, pausedRunId)).toBe('completed');

    // 4. Detached: the move (and its version rows) is gone, the run row still exists.
    await e2e.database.pool.query(`DELETE FROM playbook_moves WHERE id = $1`, [building.move.id]);
    await http(e2e)
      .post(`/jobs/${buildingRun.runId}/approve`)
      .send({ approved: false })
      .expect(409);
    await http(e2e).post(`/jobs/${buildingRun.runId}/cancel`).send({}).expect(409);
  });

  it('[REQ-playbook-018.S4] reports the move a playbook-move run belongs to, and none once the move is gone', async () => {
    const created = await createMove(
      e2e,
      moveBody({ key: 'red-guard-link', name: 'Red Guard Link' }),
    );
    const built = await buildVersion(e2e, created.move.versions[0]!.id);

    const job = await http(e2e).get(`/jobs/${built.runId}`).expect(200);
    expect(job.body).toMatchObject({
      runId: built.runId,
      kind: 'playbook-move',
      moveId: created.move.id,
    });

    await e2e.database.pool.query(`DELETE FROM playbook_moves WHERE id = $1`, [created.move.id]);
    const detached = await http(e2e).get(`/jobs/${built.runId}`).expect(200);
    expect(detached.body).toMatchObject({ runId: built.runId, kind: 'playbook-move' });
    expect((detached.body as { moveId?: string | null }).moveId ?? null).toBeNull();
  });
});
