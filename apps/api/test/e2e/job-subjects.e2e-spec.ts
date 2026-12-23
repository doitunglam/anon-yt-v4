import type { Job } from '@aio/contract';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { closeApiE2eApp, createApiE2eApp, type ApiE2eApp } from '../support/api-e2e-app.js';
import { http } from '../support/channel-api.js';
import {
  createVideoFixture,
  produceEpisode,
  removeEpisodeAdmit,
  seedEpisode,
} from '../support/video-api.js';

describe('Jobs say what they work on', () => {
  let e2e: ApiE2eApp;

  beforeAll(async () => {
    e2e = await createApiE2eApp();
  });

  afterEach(async () => {
    await removeEpisodeAdmit(e2e);
  });

  afterAll(async () => {
    await closeApiE2eApp(e2e);
  });

  async function insertRun(
    id: string,
    kind: string,
    link: { seriesId?: string; moveId?: string } = {},
  ): Promise<void> {
    await e2e.database.pool.query(
      `INSERT INTO runs (id, kind, series_id, move_id, status, prompt)
       VALUES ($1, $2, $3, $4, 'completed', $1)`,
      [id, kind, link.seriesId ?? null, link.moveId ?? null],
    );
  }

  /** The job as `jobs.get` and as `jobs.list` serve it, which must agree. */
  async function readJob(runId: string): Promise<Job> {
    const one = (await http(e2e).get(`/jobs/${runId}`).expect(200)).body as Job;
    const list = (await http(e2e).get('/jobs').expect(200)).body as Job[];
    expect(list.find((job) => job.runId === runId)).toEqual(one);
    return one;
  }

  it('names the channel, series and episode of an episode job, and none once they are deleted', async () => {
    const { channelId, seriesId } = await createVideoFixture(e2e, {
      channelName: 'Money Channel',
      seriesTitle: 'Rates Series',
    });
    await seedEpisode(
      e2e,
      { channelId, seriesId },
      {
        id: 'ep_subject',
        title: 'Why rates rise',
        status: 'planned',
      },
    );
    const { runId } = await produceEpisode(e2e, 'ep_subject');

    expect(await readJob(runId)).toMatchObject({
      kind: 'episode',
      episodeId: 'ep_subject',
      seriesId,
      channelId,
      episodeTitle: 'Why rates rise',
      seriesTitle: 'Rates Series',
      channelName: 'Money Channel',
    });

    await e2e.database.pool.query('DELETE FROM channels WHERE id = $1', [channelId]);
    expect(await readJob(runId)).toMatchObject({
      kind: 'episode',
      episodeId: null,
      seriesId: null,
      channelId: null,
      episodeTitle: null,
      seriesTitle: null,
      channelName: null,
    });
  });

  it('names the channel and series of a series plan job, and none once the series is deleted', async () => {
    const { channelId, seriesId } = await createVideoFixture(e2e, {
      channelName: 'Plan Channel',
      seriesTitle: 'Plan Series',
    });
    await insertRun('run_subject_plan', 'series_plan', { seriesId });

    expect(await readJob('run_subject_plan')).toMatchObject({
      seriesId,
      channelId,
      seriesTitle: 'Plan Series',
      channelName: 'Plan Channel',
    });

    await e2e.database.pool.query('DELETE FROM series WHERE id = $1', [seriesId]);
    expect(await readJob('run_subject_plan')).toMatchObject({
      channelId: null,
      seriesTitle: null,
      channelName: null,
    });
  });

  it('names the move of a playbook move job, and none once the move is deleted', async () => {
    await e2e.database.pool.query(
      `INSERT INTO playbook_moves (id, key, name) VALUES ('mv_subject', 'subject-move', 'Zoom on the figure')`,
    );
    await insertRun('run_subject_move', 'playbook-move', { moveId: 'mv_subject' });

    expect(await readJob('run_subject_move')).toMatchObject({
      moveId: 'mv_subject',
      moveName: 'Zoom on the figure',
    });

    await e2e.database.pool.query(`DELETE FROM playbook_moves WHERE id = 'mv_subject'`);
    expect(await readJob('run_subject_move')).toMatchObject({ moveName: null });
  });

  it('names nothing on a job the owner started', async () => {
    await insertRun('run_subject_plain', 'job');

    const job = await readJob('run_subject_plain');
    for (const field of ['channelName', 'seriesTitle', 'episodeTitle', 'moveName']) {
      expect(job).not.toHaveProperty(field);
    }
  });
});
