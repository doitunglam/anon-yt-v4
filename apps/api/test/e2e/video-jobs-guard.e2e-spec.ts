import { AGENT_JOBS_QUEUE } from '@aio/agent-events';
import { Queue } from 'bullmq';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { closeApiE2eApp, createApiE2eApp, type ApiE2eApp } from '../support/api-e2e-app.js';
import { http, type OrpcErrorBody } from '../support/channel-api.js';
import {
  createVideoFixture,
  produceEpisode,
  removeEpisodeAdmit,
  runStatus,
  seedEpisode,
} from '../support/video-api.js';

/**
 * P4-R7: an episode production run is decided only on its episode page
 * (`episodes.approveOutput` / `episodes.cancel`), which keeps `episodes.status`, `episode_steps`,
 * `episode_outputs`, `activeRunId`, and `runs.status` atomic. The generic Jobs endpoints must
 * refuse it before any side effect.
 */
describe('Jobs endpoints refuse episode runs (P4-R7)', () => {
  let e2e: ApiE2eApp;

  beforeAll(async () => {
    e2e = await createApiE2eApp();
  });

  afterEach(async () => {
    await removeEpisodeAdmit(e2e);
  });

  afterAll(async () => {
    await removeEpisodeAdmit(e2e);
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
        (job) => (job.data as { runId?: string })?.runId === runId && job.name === 'resume',
      ).length;
    } finally {
      await queue.close();
    }
  }

  async function setRunStatus(runId: string, status: string): Promise<void> {
    await e2e.database.pool.query('UPDATE runs SET status = $2 WHERE id = $1', [runId, status]);
  }

  it('[P4-R7] refuses jobs.approve and jobs.cancel for a waiting, producing, held, finished, and detached episode run without queueing', async () => {
    const fixture = await createVideoFixture(e2e, {
      channelName: 'Video Guard Channel',
      seriesTitle: 'Video Guard Series',
    });

    // 1. Waiting: the run `episodes.produce` just queued.
    await seedEpisode(e2e, fixture, { id: 'ep_guard_waiting', status: 'planned' });
    const waitingRun = await produceEpisode(e2e, 'ep_guard_waiting');

    const approveWaiting = await http(e2e)
      .post(`/jobs/${waitingRun.runId}/approve`)
      .send({ approved: true })
      .expect(409);
    expect((approveWaiting.body as OrpcErrorBody).message).toMatch(/episode/i);
    expect(await countResumeJobs(waitingRun.runId)).toBe(0);

    const cancelWaiting = await http(e2e)
      .post(`/jobs/${waitingRun.runId}/cancel`)
      .send({})
      .expect(409);
    expect((cancelWaiting.body as OrpcErrorBody).message).toMatch(/episode/i);
    expect(await countResumeJobs(waitingRun.runId)).toBe(0);
    expect(await runStatus(e2e, waitingRun.runId)).toBe('queued');

    // 2. Producing: actively running episode run.
    await seedEpisode(e2e, fixture, { id: 'ep_guard_producing', status: 'planned' });
    const producingRun = await produceEpisode(e2e, 'ep_guard_producing');
    await setRunStatus(producingRun.runId, 'running');

    const approveProducing = await http(e2e)
      .post(`/jobs/${producingRun.runId}/approve`)
      .send({ approved: true })
      .expect(409);
    expect((approveProducing.body as OrpcErrorBody).message).toMatch(/episode/i);
    expect(await countResumeJobs(producingRun.runId)).toBe(0);

    const cancelProducing = await http(e2e)
      .post(`/jobs/${producingRun.runId}/cancel`)
      .send({})
      .expect(409);
    expect((cancelProducing.body as OrpcErrorBody).message).toMatch(/episode/i);
    expect(await countResumeJobs(producingRun.runId)).toBe(0);
    expect(await runStatus(e2e, producingRun.runId)).toBe('running');

    // 3. Held at an owner-approval gate (`awaiting_approval`).
    await setRunStatus(producingRun.runId, 'awaiting_approval');
    const approveHeld = await http(e2e)
      .post(`/jobs/${producingRun.runId}/approve`)
      .send({ approved: true, note: 'Ship it from the jobs page' })
      .expect(409);
    expect((approveHeld.body as OrpcErrorBody).message).toMatch(/episode/i);
    expect(await countResumeJobs(producingRun.runId)).toBe(0);

    const cancelHeld = await http(e2e)
      .post(`/jobs/${producingRun.runId}/cancel`)
      .send({})
      .expect(409);
    expect((cancelHeld.body as OrpcErrorBody).message).toMatch(/episode/i);
    expect(await countResumeJobs(producingRun.runId)).toBe(0);
    expect(await runStatus(e2e, producingRun.runId)).toBe('awaiting_approval');

    // 4. Finished: a terminal run is still owned by the episode page, never re-decided here.
    await setRunStatus(producingRun.runId, 'completed');
    await http(e2e).post(`/jobs/${producingRun.runId}/approve`).send({ approved: true }).expect(409);
    await http(e2e).post(`/jobs/${producingRun.runId}/cancel`).send({}).expect(409);
    expect(await runStatus(e2e, producingRun.runId)).toBe('completed');

    // 5. Detached: the episode is gone, the run row still exists with `kind = 'episode'`.
    await e2e.database.pool.query('DELETE FROM episodes WHERE id = $1', ['ep_guard_waiting']);
    await http(e2e)
      .post(`/jobs/${waitingRun.runId}/approve`)
      .send({ approved: false })
      .expect(409);
    await http(e2e).post(`/jobs/${waitingRun.runId}/cancel`).send({}).expect(409);
  });

  it('[P4-R7] reports the episode an episode run belongs to, and none once the episode is gone', async () => {
    const fixture = await createVideoFixture(e2e, {
      channelName: 'Video Link Channel',
      seriesTitle: 'Video Link Series',
    });
    await seedEpisode(e2e, fixture, { id: 'ep_guard_link', status: 'planned' });
    const built = await produceEpisode(e2e, 'ep_guard_link');

    const job = await http(e2e).get(`/jobs/${built.runId}`).expect(200);
    expect(job.body).toMatchObject({
      runId: built.runId,
      kind: 'episode',
      episodeId: 'ep_guard_link',
    });

    await e2e.database.pool.query('DELETE FROM episodes WHERE id = $1', ['ep_guard_link']);
    const detached = await http(e2e).get(`/jobs/${built.runId}`).expect(200);
    expect(detached.body).toMatchObject({ runId: built.runId, kind: 'episode' });
    expect((detached.body as { episodeId?: string | null }).episodeId ?? null).toBeNull();
  });
});
