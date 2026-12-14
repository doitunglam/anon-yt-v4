import type { AgentEvent } from '@aio/agent-events';
import type { ChannelDetail } from '@aio/contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeApiE2eApp, createApiE2eApp, type ApiE2eApp } from '../support/api-e2e-app.js';
import { createChannel, http } from '../support/channel-api.js';
import {
  createSeries,
  eventTypes,
  getSeries,
  openRedis,
  publishRunEvent,
  reworkPlan,
  seedSeriesState,
  startPlan,
  storedEvents,
} from '../support/series-api.js';
import { listenForStreams, openPlanEvents, type PlanEventStream } from '../support/series-sse.js';

/** One stored event of a run, as the stream must replay it. */
function eventAt(
  events: Array<{ seq: number; type: string }>,
  index: number,
): { seq: number; type: string } {
  return events[index]!;
}

/** A live event the worker would publish on `run:{runId}:events`. */
function liveEvent(runId: string, seq: number, type: AgentEvent['type']): AgentEvent {
  return {
    runId,
    seq,
    type,
    traceId: 't_live',
    ts: new Date().toISOString(),
    ...(type === 'failed' ? { error: 'boom', failedTask: 'series.plan.review' } : {}),
    ...(type === 'cancelled' ? { reason: 'Rework requested by owner' } : {}),
    ...(type === 'step' ? { node: 'series.plan.draft', detail: '3 episodes' } : {}),
    ...(type === 'awaiting_approval' ? { prompt: 'Approve the series plan?' } : {}),
  } as AgentEvent;
}

describe('series plan events HTTP API', () => {
  let e2e: ApiE2eApp;
  let baseUrl: string;
  let finance: ChannelDetail;

  beforeAll(async () => {
    e2e = await createApiE2eApp();
    baseUrl = await listenForStreams(e2e);
    finance = await createChannel(e2e, { name: 'Plan Events', niche: 'finance' });
  });

  afterAll(async () => {
    await closeApiE2eApp(e2e);
  });

  it('[REQ-series-010.S1] GET /series/{id}/plan/events replays after afterSeq and streams the next live event', async () => {
    const created = await createSeries(e2e, finance.id, { title: 'Stream Replay' });
    const { runId } = await startPlan(e2e, created.id);
    // The worker's stored writes so far: queued (seq 1), running (2) and a step (3).
    await e2e.database.pool.query(`UPDATE runs SET status = 'running' WHERE id = $1`, [runId]);
    await e2e.database.pool.query(
      `INSERT INTO run_events (run_id, seq, type, payload, trace_id) VALUES
         ($1, 2, 'running', '{}'::jsonb, 't_job'),
         ($1, 3, 'step', '{"node":"series.plan.draft"}'::jsonb, 't_job')`,
      [runId],
    );
    const stored = await storedEvents(e2e, runId);
    expect(stored.map((event) => event.seq)).toEqual([1, 2, 3]);

    const stream: PlanEventStream = await openPlanEvents(baseUrl, created.id, { afterSeq: 2 });

    // M1: replay yields seq 3 only, then the live seq 4 — nothing at or below afterSeq.
    const replayed = await stream.next();
    expect(replayed).toMatchObject({ seq: eventAt(stored, 2).seq, type: 'step' });

    const redis = openRedis();
    try {
      await publishRunEvent(redis, liveEvent(runId, 4, 'completed'));
    } finally {
      await redis.quit();
    }
    const live = await stream.next();
    expect(live).toMatchObject({ runId, seq: 4, type: 'completed' });
    const delivered = await stream.readToEnd();
    // N1: no event with seq <= afterSeq is sent, and no event is sent twice.
    const seqs = [replayed.seq, live.seq, ...delivered.map((event) => event.seq)];
    expect(seqs.every((seq) => seq > 2)).toBe(true);
    expect(new Set(seqs).size).toBe(seqs.length);
    expect(stream.ended).toBe(true);
  });

  it('[REQ-series-010.S1] a fresh stream without afterSeq delivers every stored event in order', async () => {
    const created = await createSeries(e2e, finance.id, { title: 'Stream From Start' });
    const { runId } = await startPlan(e2e, created.id);
    await e2e.database.pool.query(`UPDATE runs SET status = 'completed' WHERE id = $1`, [runId]);
    await e2e.database.pool.query(
      `INSERT INTO run_events (run_id, seq, type, payload, trace_id) VALUES
         ($1, 2, 'running', '{}'::jsonb, 't_job'),
         ($1, 3, 'completed', '{}'::jsonb, 't_job')`,
      [runId],
    );

    const stream = await openPlanEvents(baseUrl, created.id);
    const delivered = await stream.readToEnd();

    expect(delivered.map((event) => [event.seq, event.type])).toEqual([
      [1, 'queued'],
      [2, 'running'],
      [3, 'completed'],
    ]);
    expect(stream.ended).toBe(true);
  });

  it('[REQ-series-010.S3] GET /series/{id}/plan/events after a retry delivers only the new run and stays open', async () => {
    const created = await createSeries(e2e, finance.id, { title: 'Stream After Retry' });
    const failedRun = await seedSeriesState(e2e, created.id, 'failed-task');
    // The owner's retry committed run_2 (the API's own route does that here).
    const retried = await http(e2e).post(`/series/${created.id}/plan/retry`).send({}).expect(200);
    const newRunId = (retried.body as { runId: string }).runId;
    expect(newRunId).not.toBe(failedRun);
    expect(await eventTypes(e2e, failedRun as string)).toEqual(['queued', 'running', 'failed']);

    const stream = await openPlanEvents(baseUrl, created.id);
    // M1: the retry run's stored `queued` (seq 1) is replayed as soon as the stream opens.
    expect(await stream.next()).toMatchObject({ runId: newRunId, seq: 1, type: 'queued' });

    const redis = openRedis();
    try {
      // The worker's new-run progress: running, a step, then the pause. The stream follows run_2.
      await publishRunEvent(redis, liveEvent(newRunId, 2, 'running'));
      expect(await stream.next()).toMatchObject({ runId: newRunId, seq: 2, type: 'running' });
      await publishRunEvent(redis, liveEvent(newRunId, 3, 'step'));
      expect(await stream.next()).toMatchObject({ runId: newRunId, seq: 3, type: 'step' });
      await publishRunEvent(redis, liveEvent(newRunId, 4, 'awaiting_approval'));
      expect(await stream.next()).toMatchObject({
        runId: newRunId,
        seq: 4,
        type: 'awaiting_approval',
      });
    } finally {
      await redis.quit();
    }

    // M2: `awaiting_approval` does not end the stream, and N3: none of run_1's events arrived.
    expect(stream.ended).toBe(false);
    const redis2 = openRedis();
    try {
      await publishRunEvent(redis2, liveEvent(newRunId, 5, 'completed'));
    } finally {
      await redis2.quit();
    }
    const completed = await stream.next();
    expect(completed).toMatchObject({ runId: newRunId, seq: 5, type: 'completed' });
    await stream.readToEnd();
    expect(stream.ended).toBe(true);

    // run_1's rows are untouched, and its detail is served by the same series.
    expect(await eventTypes(e2e, failedRun as string)).toEqual(['queued', 'running', 'failed']);
    expect((await getSeries(e2e, created.id)).activeRunId).toBe(newRunId);
  });

  it('[REQ-series-010.S4] GET /series/{id}/plan/events ends with the cancelled event when a rework supersedes the run', async () => {
    const created = await createSeries(e2e, finance.id, { title: 'Stream Superseded' });
    const { runId } = await startPlan(e2e, created.id);
    await e2e.database.pool.query(`UPDATE runs SET status = 'running' WHERE id = $1`, [runId]);
    await e2e.database.pool.query(
      `INSERT INTO run_events (run_id, seq, type, payload, trace_id)
       VALUES ($1, 2, 'running', '{}'::jsonb, 't_job')`,
      [runId],
    );

    const stream = await openPlanEvents(baseUrl, created.id);
    expect(await stream.next()).toMatchObject({ runId, seq: 1, type: 'queued' });
    expect(await stream.next()).toMatchObject({ runId, seq: 2, type: 'running' });

    // The owner reworks the series: run_1 is cancelled and published as a terminal event.
    const reworked = await reworkPlan(e2e, created.id, 'Pivot to cash-flow quality');
    expect(reworked.series.activeRunId).not.toBe(runId);

    const cancelled = await stream.next();
    expect(cancelled).toMatchObject({ runId, type: 'cancelled' });
    expect((cancelled as { reason?: string }).reason).toBe('Rework requested by owner');
    // M2: the stream ends right after the terminal event of the run it opened on.
    await stream.readToEnd();
    expect(stream.ended).toBe(true);
  });

  it('[REQ-series-001.S3] GET /series/{id}/plan/events of a nonexistent series answers a NOT_FOUND error frame', async () => {
    const stream = await openPlanEvents(baseUrl, 'ser_missing');

    const error = await stream.nextError();
    expect(error).toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
      message: 'Series ser_missing not found',
    });
    await stream.readToEnd();
    expect(stream.ended).toBe(true);
  });

  it('[REQ-series-001.S3] GET /series/{id}/plan/events of a deleted series answers a NOT_FOUND error frame', async () => {
    const created = await createSeries(e2e, finance.id, { title: 'Stream Deleted' });
    const { runId } = await startPlan(e2e, created.id);
    expect(await eventTypes(e2e, runId)).toEqual(['queued']);
    await http(e2e).delete(`/series/${created.id}`).expect(200);

    const stream = await openPlanEvents(baseUrl, created.id);

    // The delete removed the series, so the stream is refused the same way a missing one is.
    const error = await stream.nextError();
    expect(error).toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
      message: `Series ${created.id} not found`,
    });
    const delivered = await stream.readToEnd();
    expect(delivered).toEqual([]);
    expect(stream.ended).toBe(true);
  });

  it('[REQ-series-010.S1] GET /series/{id}/plan/events of a series with no active run ends without events', async () => {
    const created = await createSeries(e2e, finance.id, { title: 'Nothing Streaming' });

    const stream = await openPlanEvents(baseUrl, created.id);
    const delivered = await stream.readToEnd();

    expect(delivered).toEqual([]);
    expect(stream.errors).toEqual([]);
    expect(stream.ended).toBe(true);
  });
});
