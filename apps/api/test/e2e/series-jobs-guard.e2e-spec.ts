import { AGENT_JOBS_QUEUE } from '@aio/agent-events';
import type { ChannelDetail } from '@aio/contract';
import { Queue } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeApiE2eApp, createApiE2eApp, type ApiE2eApp } from '../support/api-e2e-app.js';
import { createChannel, http, type OrpcErrorBody } from '../support/channel-api.js';
import { createSeries, reworkPlan, startPlan } from '../support/series-api.js';

describe('Jobs endpoints refuse Series plan runs (P2-R9)', () => {
  let e2e: ApiE2eApp;
  let finance: ChannelDetail;

  beforeAll(async () => {
    e2e = await createApiE2eApp();
    finance = await createChannel(e2e, { name: 'Jobs Guard', niche: 'finance' });
  });

  afterAll(async () => {
    await closeApiE2eApp(e2e);
  });

  async function countResumeJobs(runId: string): Promise<number> {
    const queue = new Queue(AGENT_JOBS_QUEUE, {
      connection: { url: process.env.REDIS_URL as string },
    });
    try {
      const jobs = await queue.getJobs(['waiting', 'delayed', 'active', 'prioritized']);
      return jobs.filter((job) => (job.data as { runId?: string })?.runId === runId && job.name === 'resume').length;
    } finally {
      await queue.close();
    }
  }

  it('[REQ-series-005.S4] refuses jobs.approve and jobs.cancel for active, superseded, finished, and deleted-series runs without queueing', async () => {
    // 1. Active proposed Series run
    const activeSeries = await createSeries(e2e, finance.id, { title: 'Active Series' });
    const started = await startPlan(e2e, activeSeries.id);
    const activeRunId = started.runId;

    const approveActive = await http(e2e)
      .post(`/jobs/${activeRunId}/approve`)
      .send({ approved: true })
      .expect(409);
    expect((approveActive.body as OrpcErrorBody).message).toMatch(/series page/i);
    expect(await countResumeJobs(activeRunId)).toBe(0);

    const cancelActive = await http(e2e)
      .post(`/jobs/${activeRunId}/cancel`)
      .send({})
      .expect(409);
    expect((cancelActive.body as OrpcErrorBody).message).toMatch(/series page/i);
    expect(await countResumeJobs(activeRunId)).toBe(0);

    // 2. Superseded run (after rework replaces active_run_id)
    const reworked = await reworkPlan(e2e, activeSeries.id, 'New direction');
    expect(reworked.runId).not.toBe(activeRunId);
    const approveSuperseded = await http(e2e)
      .post(`/jobs/${activeRunId}/approve`)
      .send({ approved: false })
      .expect(409);
    expect((approveSuperseded.body as OrpcErrorBody).message).toMatch(/series page/i);
    const cancelSuperseded = await http(e2e)
      .post(`/jobs/${activeRunId}/cancel`)
      .send({})
      .expect(409);
    expect((cancelSuperseded.body as OrpcErrorBody).message).toMatch(/series page/i);

    // 3. Finished (completed) run
    const finishedSeries = await createSeries(e2e, finance.id, { title: 'Finished Series' });
    const finishedRun = await startPlan(e2e, finishedSeries.id);
    await e2e.database.pool.query(`UPDATE runs SET status = 'completed' WHERE id = $1`, [
      finishedRun.runId,
    ]);
    await http(e2e).post(`/jobs/${finishedRun.runId}/approve`).send({ approved: true }).expect(409);
    await http(e2e).post(`/jobs/${finishedRun.runId}/cancel`).send({}).expect(409);

    // 4. Deleted-series run: runs row still exists, series row is gone
    const deletedSeries = await createSeries(e2e, finance.id, { title: 'Deleted Series' });
    const deletedRun = await startPlan(e2e, deletedSeries.id);
    await http(e2e).delete(`/series/${deletedSeries.id}`).expect(200);

    const jobAfterDelete = await http(e2e).get(`/jobs/${deletedRun.runId}`).expect(200);
    expect((jobAfterDelete.body as { kind?: string; seriesId?: string | null }).kind).toBe(
      'series_plan',
    );
    expect((jobAfterDelete.body as { seriesId?: string | null }).seriesId).toBeNull();

    await http(e2e).post(`/jobs/${deletedRun.runId}/approve`).send({ approved: true }).expect(409);
    await http(e2e).post(`/jobs/${deletedRun.runId}/cancel`).send({}).expect(409);
  });
});
