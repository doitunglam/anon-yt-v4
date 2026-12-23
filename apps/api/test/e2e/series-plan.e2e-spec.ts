import type {
  SeriesPlanResumeJobData,
  SeriesPlanRetryJobData,
  SeriesPlanStartJobData,
} from '@aio/agent-events';
import type { ChannelDetail, SeriesDetail } from '@aio/contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeApiE2eApp, createApiE2eApp, type ApiE2eApp } from '../support/api-e2e-app.js';
import {
  advanceClock,
  createChannel,
  http,
  savePlan,
  type OrpcErrorBody,
} from '../support/channel-api.js';
import {
  approvePlan,
  countEpisodes,
  countRowsWhere,
  createSeries,
  eventTypes,
  getSeries,
  listSeries,
  listSeriesJobs,
  retryPlanTask,
  reworkPlan,
  runStatus,
  runsOfSeries,
  seedSeriesState,
  startPlan,
  storedEvents,
  updateSeries,
} from '../support/series-api.js';

/** The one job of `kind` queued for a series. */
async function onlyJob(
  e2e: ApiE2eApp,
  seriesId: string,
  kind: string,
): Promise<{ jobId: string; data: Record<string, unknown> }> {
  const jobs = (await listSeriesJobs(e2e, seriesId)).filter((job) => job.data.kind === kind);
  expect(jobs).toHaveLength(1);
  return { jobId: jobs[0]!.jobId, data: jobs[0]!.data as unknown as Record<string, unknown> };
}

function startData(job: { data: Record<string, unknown> }): SeriesPlanStartJobData {
  return job.data as unknown as SeriesPlanStartJobData;
}

describe('series plan lifecycle HTTP API', () => {
  let e2e: ApiE2eApp;
  let finance: ChannelDetail;

  beforeAll(async () => {
    e2e = await createApiE2eApp();
    finance = await createChannel(e2e, { name: 'Plan Lifecycle', niche: 'finance' });
  });

  afterAll(async () => {
    await closeApiE2eApp(e2e);
  });

  it('[REQ-series-003.S4][REQ-series-004.S1] POST /series/{id}/plan starts a fresh plan from none and moves channel activity', async () => {
    const channel = await createChannel(e2e, { name: 'Fresh Start Channel', niche: 'finance' });
    const created = await createSeries(e2e, channel.id, {
      title: 'Fresh Start',
      topic: 'Leases',
      episodeCount: 3,
    });

    const started = await startPlan(e2e, created.id);

    expect(started.runId).toMatch(/^[0-9a-f-]{36}$/);
    expect(started.series).toMatchObject({
      id: created.id,
      planStatus: 'drafting',
      plan: null,
      reviewRun: null,
      activeRunId: started.runId,
      failedTask: null,
      failedError: null,
      episodes: [],
    });
    // The run row and its seq-1 `queued` event exist, and one start job carries the series.
    expect(await runStatus(e2e, started.runId)).toBe('queued');
    expect(await eventTypes(e2e, started.runId)).toEqual(['queued']);
    const job = await onlyJob(e2e, created.id, 'series-plan:start');
    expect(job.jobId).toBe(`${started.runId}-series-plan-start`);
    expect(startData(job)).toMatchObject({
      runId: started.runId,
      seriesId: created.id,
      channelId: channel.id,
      title: 'Fresh Start',
      topic: 'Leases',
      episodeCount: 3,
      mode: 'initial',
    });
    expect(startData(job).ownerNotes).toBeUndefined();

    // M1: the drafting series makes its channel produce and counts it as one active item.
    const detail = (await http(e2e).get(`/channels/${channel.id}`).expect(200))
      .body as ChannelDetail;
    expect(detail.activity).toEqual({ producing: true, waitingCount: 0, activeItemsCount: 1 });
    const summary = (await listSeries(e2e, channel.id)).find((s) => s.id === created.id);
    expect(summary).toMatchObject({ planStatus: 'drafting', activeRunId: started.runId });
  });

  it('[REQ-series-003.S4] POST /series/{id}/plan is allowed after a task failure and starts a clean run', async () => {
    const created = await createSeries(e2e, finance.id, { title: 'Start After Failure' });
    const failedRun = await seedSeriesState(e2e, created.id, 'failed-task');
    expect(failedRun).not.toBeNull();

    const started = await startPlan(e2e, created.id);

    expect(started.runId).not.toBe(failedRun);
    expect(started.series).toMatchObject({
      planStatus: 'drafting',
      reviewRun: null,
      activeRunId: started.runId,
      failedTask: null,
      failedError: null,
    });
    expect(startData(await onlyJob(e2e, created.id, 'series-plan:start'))).toMatchObject({
      mode: 'initial',
      runId: started.runId,
    });
    // The failed run stays failed; the new run is the only live one.
    expect(await runStatus(e2e, failedRun as string)).toBe('failed');
  });

  it('[REQ-series-003.S1] POST /series/{id}/plan on a channel with no outputs answers 400 and enqueues nothing', async () => {
    const custom = await createChannel(e2e, { name: 'No Outputs', niche: 'custom' });
    expect(custom.planValidation).toMatchObject({ valid: false, refusal: 'No outputs' });
    const created = await createSeries(e2e, custom.id, { title: 'Blocked' });

    const rejected = await http(e2e).post(`/series/${created.id}/plan`).send({});

    expect(rejected.status).toBe(400);
    expect(rejected.headers['content-type']).toMatch(/^application\/json/);
    const body = rejected.body as OrpcErrorBody;
    expect(body).toMatchObject({ code: 'BAD_REQUEST', status: 400 });
    expect(body.message).toContain('No outputs');

    // N1: no job, no run, and the series is still `none`.
    expect(await listSeriesJobs(e2e, created.id)).toEqual([]);
    expect(await runsOfSeries(e2e, created.id)).toEqual([]);
    expect((await getSeries(e2e, created.id)).planStatus).toBe('none');
  });

  it('[REQ-series-003.S2] a second POST /series/{id}/plan while drafting answers 409 and keeps one run and one job', async () => {
    const created = await createSeries(e2e, finance.id, { title: 'Already Drafting' });
    const first = await startPlan(e2e, created.id);

    const conflict = await http(e2e).post(`/series/${created.id}/plan`).send({});

    expect(conflict.status).toBe(409);
    expect(conflict.headers['content-type']).toMatch(/^application\/json/);
    expect(conflict.body as OrpcErrorBody).toMatchObject({
      code: 'CONFLICT',
      status: 409,
      message: 'Series plan is already drafting',
    });
    // N1: exactly one start job and one run exist.
    const jobs = (await listSeriesJobs(e2e, created.id)).filter(
      (job) => job.data.kind === 'series-plan:start',
    );
    expect(jobs).toHaveLength(1);
    expect((await runsOfSeries(e2e, created.id)).map((run) => run.id)).toEqual([first.runId]);
  });

  it('[REQ-series-003.S2] two POSTs /series/{id}/plan at once start exactly one run: one succeeds, one answers CONFLICT', async () => {
    const created = await createSeries(e2e, finance.id, { title: 'Racing Starts' });

    const [a, b] = await Promise.all([
      http(e2e).post(`/series/${created.id}/plan`).send({}),
      http(e2e).post(`/series/${created.id}/plan`).send({}),
    ]);

    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([200, 409]);
    const winner = a.status === 200 ? a : b;
    const loser = a.status === 200 ? b : a;
    expect((loser.body as OrpcErrorBody).code).toBe('CONFLICT');
    expect((loser.body as OrpcErrorBody).message).toBe('Series plan is already drafting');
    // N1: exactly one run row, one `queued` event and one start job for the series.
    const runs = await runsOfSeries(e2e, created.id);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.id).toBe((winner.body as { runId: string }).runId);
    expect(await eventTypes(e2e, runs[0]!.id)).toEqual(['queued']);
    expect(
      (await listSeriesJobs(e2e, created.id)).filter((j) => j.data.kind === 'series-plan:start'),
    ).toHaveLength(1);
  });

  it('[REQ-series-003.S3] POST /series/{id}/plan on proposed or approved answers 409 naming Rework and keeps the paused run', async () => {
    const proposed = await createSeries(e2e, finance.id, { title: 'Proposed Plan' });
    const pausedRun = await seedSeriesState(e2e, proposed.id, 'proposed');
    const proposedBefore = await getSeries(e2e, proposed.id);

    const proposedConflict = await http(e2e).post(`/series/${proposed.id}/plan`).send({});
    expect(proposedConflict.status).toBe(409);
    const proposedBody = proposedConflict.body as OrpcErrorBody;
    expect(proposedBody).toMatchObject({ code: 'CONFLICT', status: 409 });
    expect(proposedBody.message).toContain('Rework');
    // N1: no job, no new run, the paused run is still awaiting approval, status unchanged.
    expect(await listSeriesJobs(e2e, proposed.id)).toEqual([]);
    expect((await runsOfSeries(e2e, proposed.id)).map((run) => run.id)).toEqual([pausedRun]);
    expect(await runStatus(e2e, pausedRun as string)).toBe('awaiting_approval');
    expect((await getSeries(e2e, proposed.id)).planStatus).toBe('proposed');

    const approved = await createSeries(e2e, finance.id, { title: 'Approved Plan' });
    await seedSeriesState(e2e, approved.id, 'approved');
    const approvedBefore = await getSeries(e2e, approved.id);

    const approvedConflict = await http(e2e).post(`/series/${approved.id}/plan`).send({});
    expect(approvedConflict.status).toBe(409);
    expect((approvedConflict.body as OrpcErrorBody).message).toContain('Rework');
    expect(await listSeriesJobs(e2e, approved.id)).toEqual([]);
    expect(await getSeries(e2e, approved.id)).toMatchObject({
      planStatus: 'approved',
      activeRunId: approvedBefore.activeRunId,
      plan: approvedBefore.plan,
    });
    expect(proposedBefore.planStatus).toBe('proposed');
  });

  it('[REQ-series-004.S1] channel activity reports one drafting, two proposed and one approved series', async () => {
    const channel = await createChannel(e2e, { name: 'Activity Mix', niche: 'finance' });
    const drafting = await createSeries(e2e, channel.id, { title: 'Activity Drafting' });
    await startPlan(e2e, drafting.id);
    const proposed1 = await createSeries(e2e, channel.id, { title: 'Activity Proposed 1' });
    await seedSeriesState(e2e, proposed1.id, 'proposed');
    const proposed2 = await createSeries(e2e, channel.id, { title: 'Activity Proposed 2' });
    await seedSeriesState(e2e, proposed2.id, 'proposed');
    const approved = await createSeries(e2e, channel.id, { title: 'Activity Approved' });
    await seedSeriesState(e2e, approved.id, 'approved');

    const detail = (await http(e2e).get(`/channels/${channel.id}`).expect(200))
      .body as ChannelDetail;
    expect(detail.activity).toEqual({ producing: true, waitingCount: 2, activeItemsCount: 3 });

    const summaries = (await http(e2e).get('/channels').expect(200)).body as Array<{
      id: string;
      activity: unknown;
    }>;
    expect(summaries.find((summary) => summary.id === channel.id)?.activity).toEqual({
      producing: true,
      waitingCount: 2,
      activeItemsCount: 3,
    });
  });

  it('[REQ-series-004.S2] deleting the only drafting series resets the channel activity to idle', async () => {
    const channel = await createChannel(e2e, { name: 'Activity Delete', niche: 'finance' });
    const only = await createSeries(e2e, channel.id, { title: 'Only Drafting' });
    await startPlan(e2e, only.id);
    expect(
      ((await http(e2e).get(`/channels/${channel.id}`).expect(200)).body as ChannelDetail).activity,
    ).toEqual({ producing: true, waitingCount: 0, activeItemsCount: 1 });

    await http(e2e).delete(`/series/${only.id}`).expect(200);

    const detail = (await http(e2e).get(`/channels/${channel.id}`).expect(200))
      .body as ChannelDetail;
    expect(detail.activity).toEqual({ producing: false, waitingCount: 0, activeItemsCount: 0 });
    expect(await listSeries(e2e, channel.id)).toEqual([]);
  });

  it('[REQ-series-008.S1] POST /series/{id}/plan/approve moves a proposed plan to drafting and enqueues one resume', async () => {
    const created = await createSeries(e2e, finance.id, { title: 'Approve Me' });
    const runId = await seedSeriesState(e2e, created.id, 'proposed');

    const approved = await approvePlan(e2e, created.id, 'Looks sharp');

    expect(approved).toStrictEqual({ ok: true, runId });
    // M1: the series already reads drafting (approving) when the call answers.
    expect((await getSeries(e2e, created.id)).planStatus).toBe('drafting');
    // M2: exactly one resume job for the run, with the note and the plan thread.
    const job = await onlyJob(e2e, created.id, 'series-plan:resume');
    const data = job.data as unknown as SeriesPlanResumeJobData;
    expect(job.jobId).toBe(`${runId}-series-plan-resume`);
    expect(data).toMatchObject({
      runId,
      seriesId: created.id,
      approved: true,
      note: 'Looks sharp',
      threadId: runId,
    });
    expect(await runStatus(e2e, runId as string)).toBe('awaiting_approval');
  });

  it('[REQ-series-008.S3] a second POST /series/{id}/plan/approve answers 409 and keeps one resume job', async () => {
    const created = await createSeries(e2e, finance.id, { title: 'Approve Twice' });
    const runId = await seedSeriesState(e2e, created.id, 'proposed');
    await approvePlan(e2e, created.id, 'First');

    const second = await http(e2e)
      .post(`/series/${created.id}/plan/approve`)
      .send({ note: 'Again' });

    expect(second.status).toBe(409);
    expect(second.body as OrpcErrorBody).toMatchObject({ code: 'CONFLICT', status: 409 });
    const resumes = (await listSeriesJobs(e2e, created.id)).filter(
      (job) => job.data.kind === 'series-plan:resume',
    );
    expect(resumes).toHaveLength(1);
    expect(resumes[0]!.jobId).toBe(`${runId}-series-plan-resume`);
  });

  it('[REQ-series-008.S3] two approves at once resume the run once: one succeeds, one answers CONFLICT', async () => {
    const created = await createSeries(e2e, finance.id, { title: 'Racing Approves' });
    const runId = await seedSeriesState(e2e, created.id, 'proposed');

    const [a, b] = await Promise.all([
      http(e2e).post(`/series/${created.id}/plan/approve`).send({ note: 'A' }),
      http(e2e).post(`/series/${created.id}/plan/approve`).send({ note: 'B' }),
    ]);

    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const loser = a.status === 409 ? a : b;
    expect((loser.body as OrpcErrorBody).code).toBe('CONFLICT');
    // N2: one resume job for the paused run, never a second.
    const resumes = (await listSeriesJobs(e2e, created.id)).filter(
      (job) => job.data.kind === 'series-plan:resume',
    );
    expect(resumes).toHaveLength(1);
    expect(resumes[0]!.jobId).toBe(`${runId}-series-plan-resume`);
    expect((await getSeries(e2e, created.id)).planStatus).toBe('drafting');
  });

  it('[REQ-series-008.S6] POST /series/{id}/plan/approve outside proposed answers 409 and keeps the status', async () => {
    for (const state of ['none', 'drafting', 'approved', 'failed-task'] as const) {
      const created = await createSeries(e2e, finance.id, { title: `Approve In ${state}` });
      if (state === 'drafting') await startPlan(e2e, created.id);
      else if (state !== 'none') await seedSeriesState(e2e, created.id, state);
      const before = await getSeries(e2e, created.id);
      const jobsBefore = (await listSeriesJobs(e2e, created.id)).filter(
        (job) => job.data.kind === 'series-plan:resume',
      );

      const rejected = await http(e2e).post(`/series/${created.id}/plan/approve`).send({});

      expect(rejected.status).toBe(409);
      expect(rejected.body as OrpcErrorBody).toMatchObject({ code: 'CONFLICT', status: 409 });
      // N2: no resume job and the status is unchanged.
      expect(
        (await listSeriesJobs(e2e, created.id)).filter(
          (job) => job.data.kind === 'series-plan:resume',
        ),
      ).toHaveLength(jobsBefore.length);
      expect((await getSeries(e2e, created.id)).planStatus).toBe(before.planStatus);
    }
  });

  it('[REQ-series-007.S2] POST /series/{id}/plan/approve on a failed checklist answers 409 and enqueues no resume', async () => {
    const created = await createSeries(e2e, finance.id, { title: 'Failed Checklist Approve' });
    await seedSeriesState(e2e, created.id, 'failed-checklist');
    expect((await getSeries(e2e, created.id)).reviewRun?.passed).toBe(false);

    const rejected = await http(e2e).post(`/series/${created.id}/plan/approve`).send({});

    expect(rejected.status).toBe(409);
    expect(rejected.body as OrpcErrorBody).toMatchObject({ code: 'CONFLICT', status: 409 });
    expect(await listSeriesJobs(e2e, created.id)).toEqual([]);
  });

  it('[REQ-series-008.S6] an approve held after a rework cancelled the run answers 409 and resumes nothing', async () => {
    const created = await createSeries(e2e, finance.id, { title: 'Stale Approve' });
    const cancelledRun = await seedSeriesState(e2e, created.id, 'proposed');
    // The owner reworks the proposed plan: the paused run becomes cancelled, a new run starts.
    const reworked = await reworkPlan(e2e, created.id, 'Sharper angle');
    expect(await runStatus(e2e, cancelledRun as string)).toBe('cancelled');

    const stale = await http(e2e).post(`/series/${created.id}/plan/approve`).send({});

    expect(stale.status).toBe(409);
    expect(stale.body as OrpcErrorBody).toMatchObject({
      code: 'CONFLICT',
      status: 409,
      message: 'Cannot approve series plan while status is "drafting"',
    });
    // N4: the cancelled run is never resumed, and only the rework's start job exists.
    const resumes = (await listSeriesJobs(e2e, created.id)).filter(
      (job) => job.data.kind === 'series-plan:resume',
    );
    expect(resumes).toEqual([]);
    expect((await getSeries(e2e, created.id)).planStatus).toBe('drafting');
    expect(reworked.series.activeRunId).not.toBe(cancelledRun);
  });

  it('[REQ-series-009.S1] GET, PATCH and POST plan/rework of a series with a kept episode each answer 200 with that episode', async () => {
    const created = await createSeries(e2e, finance.id, {
      title: 'Rework Approved',
      topic: 'Leases',
      episodeCount: 3,
    });
    const approvedRun = await seedSeriesState(e2e, created.id, 'approved');
    // The episodes an approved plan leaves behind: one is already in production (a _kept_
    // episode), the other is still `planned`, so a rework may replace it.
    await e2e.database.pool.query(
      `INSERT INTO episodes (id, series_id, channel_id, "order", title, question, pitch, status)
       VALUES ('ep_kept_rework', $1, $2, 1, 'Started', 'Q1?', 'P1', 'scripting'),
              ('ep_planned_rework', $1, $2, 2, 'Planned', 'Q2?', 'P2', 'planned')`,
      [created.id, finance.id],
    );
    const before = await getSeries(e2e, created.id);
    expect(before.plan).not.toBeNull();

    // GET answers 200 and carries the kept episode (it is not `planned`).
    expect(before.episodes.map((episode) => [episode.id, episode.order, episode.status])).toEqual([
      ['ep_kept_rework', 1, 'scripting'],
      ['ep_planned_rework', 2, 'planned'],
    ]);

    // PATCH answers 200 with the kept episode and writes only the metadata it names.
    advanceClock(e2e, 1_000);
    const updated = await updateSeries(e2e, created.id, { title: 'Renamed While Kept' });
    expect(updated).toMatchObject({ title: 'Renamed While Kept', planStatus: 'approved' });
    expect(updated.episodes.map((episode) => episode.id)).toEqual([
      'ep_kept_rework',
      'ep_planned_rework',
    ]);

    // POST plan/rework answers 200 with the kept episode in the body.
    const reworked = await reworkPlan(e2e, created.id, '  Focus more on 2024 SEC filings  ');
    expect(reworked.runId).not.toBe(approvedRun);
    expect(reworked.series).toMatchObject({
      id: created.id,
      planStatus: 'drafting',
      activeRunId: reworked.runId,
      reviewRun: null,
      failedTask: null,
      failedError: null,
    });
    expect(reworked.series.episodes.map((episode) => [episode.id, episode.status])).toEqual([
      ['ep_kept_rework', 'scripting'],
      ['ep_planned_rework', 'planned'],
    ]);

    // M2: the job carries the notes, the previous plan and only the kept episode as locked.
    const data = startData(await onlyJob(e2e, created.id, 'series-plan:start'));
    expect(data).toMatchObject({
      runId: reworked.runId,
      mode: 'rework',
      ownerNotes: 'Focus more on 2024 SEC filings',
      previousPlan: before.plan,
    });
    expect((data.lockedEpisodes ?? []).map((episode) => episode.id)).toEqual(['ep_kept_rework']);
    // The approved run was completed already, so it is not cancelled.
    expect(await runStatus(e2e, approvedRun as string)).toBe('completed');
  });

  it('[REQ-series-009.S2] reworking a proposed plan cancels the paused run and starts a new one', async () => {
    const created = await createSeries(e2e, finance.id, { title: 'Rework Proposed' });
    const pausedRun = await seedSeriesState(e2e, created.id, 'proposed');

    const reworked = await reworkPlan(e2e, created.id, 'Fresh look');

    // M3: the paused run ends cancelled with a terminal `cancelled` event and no live state.
    expect(await runStatus(e2e, pausedRun as string)).toBe('cancelled');
    expect((await eventTypes(e2e, pausedRun as string)).at(-1)).toBe('cancelled');
    const events = await storedEvents(e2e, pausedRun as string);
    const cancelled = events.at(-1)!;
    expect(cancelled.payload).toMatchObject({ reason: 'Rework requested by owner' });
    // N1: the series follows only the new run.
    expect(reworked.series).toMatchObject({
      planStatus: 'drafting',
      activeRunId: reworked.runId,
    });
    expect(reworked.runId).not.toBe(pausedRun);
    expect(startData(await onlyJob(e2e, created.id, 'series-plan:start'))).toMatchObject({
      mode: 'rework',
    });
  });

  it('[REQ-series-009.S3] rework while the plan run is drafting supersedes the running run', async () => {
    const created = await createSeries(e2e, finance.id, { title: 'Rework While Drafting' });
    const started = await startPlan(e2e, created.id);
    // The worker's committed effect: the queued run is now running.
    await e2e.database.pool.query(`UPDATE runs SET status = 'running' WHERE id = $1`, [
      started.runId,
    ]);
    await e2e.database.pool.query(
      `INSERT INTO run_events (run_id, seq, type, payload, trace_id)
       VALUES ($1, 2, 'running', '{}'::jsonb, 't_seed')`,
      [started.runId],
    );

    const reworked = await reworkPlan(e2e, created.id, 'Pivot to cash-flow quality');

    expect(reworked.series).toMatchObject({ planStatus: 'drafting', activeRunId: reworked.runId });
    expect(await runStatus(e2e, started.runId)).toBe('cancelled');
    // N1: the superseded run's last event is `cancelled`, carrying the rework reason.
    expect((await eventTypes(e2e, started.runId)).at(-1)).toBe('cancelled');
    const cancelled = (await storedEvents(e2e, started.runId)).at(-1)!;
    expect(cancelled).toMatchObject({
      type: 'cancelled',
      payload: { reason: 'Rework requested by owner' },
    });
    expect(reworked.runId).not.toBe(started.runId);
    // M2: the new run is a rework run, not a fresh start.
    const startJobs = (await listSeriesJobs(e2e, created.id)).filter(
      (job) => job.data.kind === 'series-plan:start',
    );
    expect(startJobs).toHaveLength(2);
    const reworkJob = startJobs.find((job) => job.jobId.startsWith(reworked.runId));
    expect(reworkJob).toBeDefined();
    expect(
      startData({ data: reworkJob!.data as unknown as Record<string, unknown> }),
    ).toMatchObject({
      runId: reworked.runId,
      mode: 'rework',
      ownerNotes: 'Pivot to cash-flow quality',
    });
  });

  it('[REQ-series-003.S1] POST /series/{id}/plan/rework on a custom channel with no outputs answers 400 and writes nothing', async () => {
    const custom = await createChannel(e2e, { name: 'Rework No Outputs', niche: 'custom' });
    expect(custom.planValidation).toMatchObject({ valid: false, refusal: 'No outputs' });
    const created = await createSeries(e2e, custom.id, { title: 'Rework Blocked' });
    // A series with a plan to rework; only the channel's plan readiness may refuse the call.
    const approvedRun = await seedSeriesState(e2e, created.id, 'approved');
    const before = await getSeries(e2e, created.id);
    const runsBefore = await runsOfSeries(e2e, created.id);

    const rejected = await http(e2e).post(`/series/${created.id}/plan/rework`).send({
      notes: 'Focus on 2024 filings',
    });

    expect(rejected.status).toBe(400);
    expect(rejected.headers['content-type']).toMatch(/^application\/json/);
    const body = rejected.body as OrpcErrorBody;
    expect(body).toMatchObject({ code: 'BAD_REQUEST', status: 400 });
    // M1: the message carries the channel's `planValidation.refusal`.
    expect(body.message).toBe(custom.planValidation.refusal);
    expect(body.message).toContain('No outputs');

    // N4: no run, no job, and the stored series is unchanged.
    expect(await listSeriesJobs(e2e, created.id)).toEqual([]);
    expect(await runsOfSeries(e2e, created.id)).toEqual(runsBefore);
    expect(await runStatus(e2e, approvedRun as string)).toBe('completed');
    expect(await getSeries(e2e, created.id)).toEqual(before);
  });

  it('[REQ-series-003.S1] POST /series/{id}/plan/rework on a channel whose plan lost its prerequisite answers 400 with that refusal', async () => {
    const finance = await createChannel(e2e, { name: 'Rework Invalid Plan', niche: 'finance' });
    // Remove the fact sheet the later types name in their prerequisites.
    const withoutResearch = finance.outputPlan.types.filter((type) => type.name !== 'Research');
    const saved = await savePlan(e2e, finance.id, {
      types: withoutResearch,
      basePlan: finance.outputPlan,
    });
    expect(saved.planValidation).toMatchObject({
      valid: false,
      refusal: 'Clippings needs Fact sheet',
    });
    const created = await createSeries(e2e, finance.id, { title: 'Invalid Plan Rework' });
    await seedSeriesState(e2e, created.id, 'approved');
    const before = await getSeries(e2e, created.id);

    const rejected = await http(e2e).post(`/series/${created.id}/plan/rework`).send({
      notes: 'Another angle',
    });

    expect(rejected.status).toBe(400);
    const body = rejected.body as OrpcErrorBody;
    expect(body).toMatchObject({ code: 'BAD_REQUEST', status: 400 });
    expect(body.message).toBe(saved.planValidation.refusal);
    expect(await listSeriesJobs(e2e, created.id)).toEqual([]);
    expect(await getSeries(e2e, created.id)).toEqual(before);
  });

  it('[REQ-series-009.S4] POST /series/{id}/plan/rework on a series with no plan answers 409 and writes nothing', async () => {
    const created = await createSeries(e2e, finance.id, { title: 'No Plan Yet' });

    const rejected = await http(e2e).post(`/series/${created.id}/plan/rework`).send({
      notes: 'Try again',
    });

    expect(rejected.status).toBe(409);
    expect(rejected.body as OrpcErrorBody).toMatchObject({
      code: 'CONFLICT',
      status: 409,
      message: 'Generate a plan first',
    });
    // N4: no run, no job.
    expect(await runsOfSeries(e2e, created.id)).toEqual([]);
    expect(await listSeriesJobs(e2e, created.id)).toEqual([]);
    expect((await getSeries(e2e, created.id)).planStatus).toBe('none');
  });

  it('[REQ-series-009.S7] POST /series/{id}/plan/rework with blank notes answers 400 and changes nothing', async () => {
    const created = await createSeries(e2e, finance.id, { title: 'Blank Rework Notes' });
    const approvedRun = await seedSeriesState(e2e, created.id, 'approved');
    const before = await getSeries(e2e, created.id);
    const runsBefore = await runsOfSeries(e2e, created.id);
    const jobsBefore = await listSeriesJobs(e2e, created.id);

    const rejected = await http(e2e).post(`/series/${created.id}/plan/rework`).send({
      notes: '   ',
    });

    expect(rejected.status).toBe(400);
    const body = rejected.body as OrpcErrorBody;
    expect(body).toMatchObject({ code: 'BAD_REQUEST', status: 400 });
    expect(body.data?.issues).toContainEqual(expect.objectContaining({ path: ['notes'] }));
    // N4: series, runs and queue are unchanged.
    expect(await getSeries(e2e, created.id)).toEqual(before);
    expect(await runsOfSeries(e2e, created.id)).toEqual(runsBefore);
    expect(await listSeriesJobs(e2e, created.id)).toEqual(jobsBefore);
    expect(await runStatus(e2e, approvedRun as string)).toBe('completed');
  });

  it('[REQ-series-009.S7] POST /series/{id}/plan/rework with a missing notes field answers 400', async () => {
    const created = await createSeries(e2e, finance.id, { title: 'Missing Notes' });
    await seedSeriesState(e2e, created.id, 'approved');

    const rejected = await http(e2e).post(`/series/${created.id}/plan/rework`).send({});

    expect(rejected.status).toBe(400);
    expect(rejected.body as OrpcErrorBody).toMatchObject({ code: 'BAD_REQUEST', status: 400 });
    expect(await listSeriesJobs(e2e, created.id)).toEqual([]);
  });

  it('[REQ-series-011.S3] POST /series/{id}/plan/retry starts a new run on the same plan thread', async () => {
    const created = await createSeries(e2e, finance.id, { title: 'Retry Task Failure' });
    const failedRun = await seedSeriesState(e2e, created.id, 'failed-task');
    expect(failedRun).not.toBeNull();

    const retried = await retryPlanTask(e2e, created.id);

    expect(retried).toMatchObject({ failedTask: 'series.plan.review' });
    expect(retried.runId).not.toBe(failedRun);
    const retry = (await listSeriesJobs(e2e, created.id)).filter(
      (job) => job.data.kind === 'series-plan:retry',
    );
    expect(retry).toHaveLength(1);
    const data = retry[0]!.data as unknown as SeriesPlanRetryJobData;
    expect(retry[0]!.jobId).toBe(`${retried.runId}-series-plan-retry`);
    expect(data).toMatchObject({
      runId: retried.runId,
      threadId: failedRun,
      failedTask: 'series.plan.review',
    });
    // The new run exists with its `queued` event, the old run stays failed, and the series drafts.
    expect(await runStatus(e2e, retried.runId)).toBe('queued');
    expect(await eventTypes(e2e, retried.runId)).toEqual(['queued']);
    expect(await runStatus(e2e, failedRun as string)).toBe('failed');
    expect((await eventTypes(e2e, failedRun as string)).at(-1)).toBe('failed');
    expect(await getSeries(e2e, created.id)).toMatchObject({
      planStatus: 'drafting',
      activeRunId: retried.runId,
      failedTask: null,
      failedError: null,
    });
  });

  it('[REQ-series-007.S3] POST /series/{id}/plan/retry on a checklist-exhausted failure answers 409 naming Rework', async () => {
    const created = await createSeries(e2e, finance.id, { title: 'Retry Checklist' });
    const failedRun = await seedSeriesState(e2e, created.id, 'failed-checklist');

    const rejected = await http(e2e).post(`/series/${created.id}/plan/retry`).send({});

    expect(rejected.status).toBe(409);
    const body = rejected.body as OrpcErrorBody;
    expect(body).toMatchObject({ code: 'CONFLICT', status: 409 });
    expect(body.message).toContain('Rework');
    // N2: no retry job and no new run.
    expect(await listSeriesJobs(e2e, created.id)).toEqual([]);
    expect((await runsOfSeries(e2e, created.id)).map((run) => run.id)).toEqual([failedRun]);
  });

  it('[REQ-series-011.S2] POST /series/{id}/plan/retry outside a task failure answers 409 and creates nothing', async () => {
    for (const state of ['none', 'drafting', 'proposed', 'approved'] as const) {
      const created = await createSeries(e2e, finance.id, { title: `Retry In ${state}` });
      if (state === 'drafting') await startPlan(e2e, created.id);
      else if (state !== 'none') await seedSeriesState(e2e, created.id, state);
      const runsBefore = await runsOfSeries(e2e, created.id);

      const rejected = await http(e2e).post(`/series/${created.id}/plan/retry`).send({});

      expect(rejected.status).toBe(409);
      expect(rejected.body as OrpcErrorBody).toMatchObject({ code: 'CONFLICT', status: 409 });
      // N2: no run, no retry job.
      expect(await runsOfSeries(e2e, created.id)).toEqual(runsBefore);
      expect(
        (await listSeriesJobs(e2e, created.id)).filter(
          (job) => job.data.kind === 'series-plan:retry',
        ),
      ).toEqual([]);
    }
  });

  it('[REQ-series-011.S2] two POSTs /series/{id}/plan/retry at once create one run: one succeeds, one answers CONFLICT', async () => {
    const created = await createSeries(e2e, finance.id, { title: 'Racing Retries' });
    const failedRun = await seedSeriesState(e2e, created.id, 'failed-task');

    const [a, b] = await Promise.all([
      http(e2e).post(`/series/${created.id}/plan/retry`).send({}),
      http(e2e).post(`/series/${created.id}/plan/retry`).send({}),
    ]);

    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const loser = a.status === 409 ? a : b;
    expect((loser.body as OrpcErrorBody).code).toBe('CONFLICT');
    // N2/N4: one new run and one retry job.
    const runs = await runsOfSeries(e2e, created.id);
    expect(runs.map((run) => run.status).sort()).toEqual(['failed', 'queued']);
    expect(runs.map((run) => run.id)).toContain(failedRun);
    expect(
      (await listSeriesJobs(e2e, created.id)).filter(
        (job) => job.data.kind === 'series-plan:retry',
      ),
    ).toHaveLength(1);
  });

  it('[REQ-series-018.S1] DELETE /series/{id} of a drafting series cancels its running run', async () => {
    const created = await createSeries(e2e, finance.id, { title: 'Delete Drafting' });
    const runId = await seedSeriesState(e2e, created.id, 'drafting');

    const deleted = await http(e2e).delete(`/series/${created.id}`);

    expect(deleted.status).toBe(200);
    expect(deleted.body).toStrictEqual({ ok: true });
    // M1: the run ends cancelled with the terminal `cancelled` event.
    expect(await runStatus(e2e, runId as string)).toBe('cancelled');
    const events = await storedEvents(e2e, runId as string);
    expect(events.at(-1)).toMatchObject({
      type: 'cancelled',
      payload: { reason: 'Series deleted' },
    });
    // N3: the deleted series answers NOT_FOUND with the stored id named.
    const fetched = await http(e2e).get(`/series/${created.id}`);
    expect(fetched.status).toBe(404);
    expect(fetched.body as OrpcErrorBody).toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
      message: `Series ${created.id} not found`,
    });
  });

  it('[REQ-series-018.S2] DELETE /series/{id} of a proposed series closes its paused run', async () => {
    const created = await createSeries(e2e, finance.id, { title: 'Delete Proposed' });
    const pausedRun = await seedSeriesState(e2e, created.id, 'proposed');

    const deleted = await http(e2e).delete(`/series/${created.id}`);

    expect(deleted.status).toBe(200);
    expect(deleted.body).toStrictEqual({ ok: true });
    expect(await runStatus(e2e, pausedRun as string)).toBe('cancelled');
    expect((await eventTypes(e2e, pausedRun as string)).at(-1)).toBe('cancelled');
    expect(await listSeriesJobs(e2e, created.id)).toEqual([]);
  });

  it('[REQ-series-017.S3] a plan action whose series is deleted first answers 404 and leaves no run, event or job', async () => {
    const created = await createSeries(e2e, finance.id, { title: 'Deleted Before Action' });
    const pausedRun = await seedSeriesState(e2e, created.id, 'proposed');
    await http(e2e).delete(`/series/${created.id}`).expect(200);
    // The delete cancels the paused run; the run row itself stays (`cancelled`).
    const runsAfterDelete = await runsOfSeries(e2e, created.id);
    expect(runsAfterDelete).toEqual([{ id: pausedRun, status: 'cancelled' }]);
    const jobsAfterDelete = await listSeriesJobs(e2e, created.id);

    for (const action of [
      http(e2e).post(`/series/${created.id}/plan`).send({}),
      http(e2e).post(`/series/${created.id}/plan/approve`).send({}),
      http(e2e).post(`/series/${created.id}/plan/rework`).send({ notes: 'Too late' }),
      http(e2e).post(`/series/${created.id}/plan/retry`).send({}),
    ]) {
      const response = await action;
      expect(response.status).toBe(404);
      expect(response.body as OrpcErrorBody).toMatchObject({
        code: 'NOT_FOUND',
        status: 404,
        message: `Series ${created.id} not found`,
      });
    }

    // No action of a deleted series creates a run, an event or a job.
    expect(await runsOfSeries(e2e, created.id)).toEqual(runsAfterDelete);
    expect(await listSeriesJobs(e2e, created.id)).toEqual(jobsAfterDelete);
    expect(await eventTypes(e2e, pausedRun as string)).toEqual([
      'queued',
      'running',
      'awaiting_approval',
      'cancelled',
    ]);
  });

  it('[REQ-series-017.S13] PATCH and DELETE of a series whose delete already committed answer 404', async () => {
    const created = await createSeries(e2e, finance.id, { title: 'Gone Already' });
    await http(e2e).delete(`/series/${created.id}`).expect(200);

    for (const action of [
      http(e2e).patch(`/series/${created.id}`).send({ topic: 'Later' }),
      http(e2e).delete(`/series/${created.id}`),
    ]) {
      const response = await action;
      expect(response.status).toBe(404);
      expect(response.body as OrpcErrorBody).toMatchObject({ code: 'NOT_FOUND', status: 404 });
    }
    expect(await runsOfSeries(e2e, created.id)).toEqual([]);
    expect(await countEpisodes(e2e, created.id)).toBe(0);
  });

  it('[REQ-series-017.S13] an update racing a delete never leaves a row behind and confirms Not Found either way', async () => {
    const created = await createSeries(e2e, finance.id, {
      title: 'Update Delete Race',
      topic: 'Original',
    });

    const [update, deleted] = await Promise.all([
      http(e2e).patch(`/series/${created.id}`).send({ topic: 'Late edit' }),
      http(e2e).delete(`/series/${created.id}`),
    ]);

    // The delete is the only outcome the caller may rely on; the update is 200 or NOT_FOUND.
    expect(deleted.status).toBe(200);
    expect(deleted.body).toStrictEqual({ ok: true });
    expect([200, 404]).toContain(update.status);
    if (update.status === 404) {
      expect(update.body as OrpcErrorBody).toMatchObject({
        code: 'NOT_FOUND',
        status: 404,
        message: `Series ${created.id} not found`,
      });
    }
    // Whatever the order, the series is gone and no write resurrects it.
    expect(await countRowsWhere(e2e, 'series', 'id', created.id)).toBe(0);
    const fetched = await http(e2e).get(`/series/${created.id}`);
    expect(fetched.status).toBe(404);
    expect(fetched.body as OrpcErrorBody).toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
      message: `Series ${created.id} not found`,
    });
    expect(await countEpisodes(e2e, created.id)).toBe(0);
  });

  it('[REQ-series-008.S1] a failed chained action leaves the proposed plan readable and still approvable', async () => {
    const created = await createSeries(e2e, finance.id, { title: 'Approve After A Miss' });
    await seedSeriesState(e2e, created.id, 'proposed');
    advanceClock(e2e, 1_000);

    // A bad approve input is refused at the schema, never touching the stored plan.
    const badNote = await http(e2e).post(`/series/${created.id}/plan/approve`).send({ note: 42 });
    expect(badNote.status).toBe(400);
    const still = await getSeries(e2e, created.id);
    expect(still.planStatus).toBe('proposed');
    expect(still.reviewRun?.passed).toBe(true);

    const approved = await approvePlan(e2e, created.id);
    expect((await getSeries(e2e, created.id)).planStatus).toBe('drafting');
    expect(approved.runId).toBe(still.activeRunId);
    expect(await countEpisodes(e2e, created.id)).toBe(0);
    const detail: SeriesDetail = await getSeries(e2e, created.id);
    expect(detail.episodes).toEqual([]);
  });
});
