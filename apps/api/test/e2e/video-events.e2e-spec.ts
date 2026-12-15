import type { AgentEvent } from '@aio/agent-events';
import { EPISODE_TASK_NAME_REGEX } from '@aio/contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeApiE2eApp, createApiE2eApp, type ApiE2eApp } from '../support/api-e2e-app.js';
import {
  createVideoFixture,
  getEpisode,
  openRedis,
  publishRunEvent,
  seedEpisode,
  type VideoFixture,
} from '../support/video-api.js';
import { listenForEpisodeStreams, openEpisodeEvents } from '../support/video-sse.js';

/** A live event the worker publishes on `run:{runId}:events` while a step runs. */
function liveEvent(runId: string, seq: number, event: Record<string, unknown>): AgentEvent {
  return {
    runId,
    seq,
    traceId: 't_live',
    ts: new Date().toISOString(),
    ...event,
  } as AgentEvent;
}

/** The store's own writes before the stream opens: queued (1), running (2) and two step events. */
async function storeProgress(
  e2e: ApiE2eApp,
  runId: string,
  events: Array<{ seq: number; type: string; payload?: Record<string, unknown> }>,
): Promise<void> {
  for (const event of events) {
    await e2e.database.pool.query(
      `INSERT INTO run_events (run_id, seq, type, payload, trace_id)
       VALUES ($1, $2, $3, $4::jsonb, 't_job')`,
      [runId, event.seq, event.type, JSON.stringify(event.payload ?? {})],
    );
  }
}

describe('episode events HTTP API', () => {
  let e2e: ApiE2eApp;
  let baseUrl: string;
  let fixture: VideoFixture;

  beforeAll(async () => {
    e2e = await createApiE2eApp();
    baseUrl = await listenForEpisodeStreams(e2e);
    fixture = await createVideoFixture(e2e, {
      channelName: 'Episode Streams',
      seriesTitle: 'Episode Streams Series',
    });
  });

  afterAll(async () => {
    await closeApiE2eApp(e2e);
  });

  it('[REQ-video-007.S1] GET /episodes/{id}/events replays after afterSeq, streams live steps without gaps and closes on the terminal event', async () => {
    const seeded = await seedEpisode(e2e, fixture, {
      id: 'ep_007s1',
      status: 'producing',
      currentStep: 'script',
    });
    const runId = seeded.runId!;
    // The run's store so far: the gate held at seq 4 and was resumed at seq 5.
    await storeProgress(e2e, runId, [
      { seq: 3, type: 'step', payload: { node: 'episode.investigation.fact-sheet' } },
      { seq: 4, type: 'awaiting_approval', payload: { prompt: 'Approve Research' } },
      { seq: 5, type: 'resumed', payload: { approved: true, note: 'Looks right' } },
    ]);

    const stream = await openEpisodeEvents(baseUrl, 'ep_007s1', { afterSeq: 3 });

    // M1: the replay starts strictly after `afterSeq`, in order, and the historical
    // `awaiting_approval` does not close the stream while the episode is still producing.
    const replayed = [await stream.next(), await stream.next()];
    expect(replayed.map((event) => [event.seq, event.type])).toEqual([
      [4, 'awaiting_approval'],
      [5, 'resumed'],
    ]);
    expect(stream.ended).toBe(false);

    // M1/M2: live events follow, and each `step` carries a canonical task name.
    const redis = openRedis();
    try {
      await publishRunEvent(
        redis,
        liveEvent(runId, 6, { type: 'step', node: 'episode.script.voice-over' }),
      );
      const liveStep = (await stream.next()) as { type: string; node: string };
      expect(liveStep).toMatchObject({ runId, seq: 6, type: 'step' });
      expect(liveStep.node).toMatch(EPISODE_TASK_NAME_REGEX);

      await publishRunEvent(redis, liveEvent(runId, 7, { type: 'completed', output: 'draft.mp4' }));
      const terminal = await stream.next();
      expect(terminal).toMatchObject({ runId, seq: 7, type: 'completed' });
    } finally {
      await redis.quit();
    }

    // N1: the stream closes on the terminal event, the delivered seqs have no gap and no repeat.
    const rest = await stream.readToEnd();
    expect(rest).toEqual([]);
    expect(stream.ended).toBe(true);
    const seqs = [...replayed, ...stream.received.slice(replayed.length)].map((event) => event.seq);
    expect(seqs).toEqual([4, 5, 6, 7]);
    expect(new Set(seqs).size).toBe(seqs.length);
  });

  it('[REQ-video-007.S1] a fresh GET /episodes/{id}/events delivers every stored event in order', async () => {
    const seeded = await seedEpisode(e2e, fixture, {
      id: 'ep_007s1_full',
      status: 'held',
      currentStep: 'script',
    });
    const runId = seeded.runId!;
    await storeProgress(e2e, runId, [
      { seq: 3, type: 'step', payload: { node: 'episode.investigation.fact-sheet' } },
      { seq: 4, type: 'step', payload: { node: 'episode.script.script' } },
      { seq: 5, type: 'awaiting_approval', payload: { prompt: 'Approve Script' } },
    ]);

    const stream = await openEpisodeEvents(baseUrl, 'ep_007s1_full');
    const delivered = await stream.readToEnd(2_000).catch((error: Error) => error);

    // A held run has no terminal event yet, so the stream stays open after replaying it.
    expect(delivered).toBeInstanceOf(Error);
    expect(stream.received.map((event) => [event.seq, event.type])).toEqual([
      [1, 'queued'],
      [2, 'running'],
      [3, 'step'],
      [4, 'step'],
      [5, 'awaiting_approval'],
    ]);
    expect(stream.ended).toBe(false);
    const taskNames = stream.received
      .filter((event) => event.type === 'step')
      .map((event) => (event as { node: string }).node);
    expect(taskNames).toEqual(['episode.investigation.fact-sheet', 'episode.script.script']);
    for (const node of taskNames) expect(node).toMatch(EPISODE_TASK_NAME_REGEX);

    // The same request from `afterSeq` 4 replays only what follows it.
    const resumed = await openEpisodeEvents(baseUrl, 'ep_007s1_full', { afterSeq: 4 });
    expect((await resumed.next()).seq).toBe(5);
    // Both streams are still open on this held run: drop them so the app can close.
    await resumed.drop();
    await stream.drop();
  });

  it('[REQ-video-007.S1] GET /episodes/{id}/events ends on a cancelled run and delivers no event twice', async () => {
    const seeded = await seedEpisode(e2e, fixture, {
      id: 'ep_007s1_cancelled',
      status: 'cancelled',
      currentStep: 'script',
    });
    const runId = seeded.runId!;

    const stream = await openEpisodeEvents(baseUrl, 'ep_007s1_cancelled');
    const delivered = await stream.readToEnd(2_000);

    expect(delivered.map((event) => [event.seq, event.type])).toEqual([
      [1, 'queued'],
      [2, 'running'],
      [3, 'cancelled'],
    ]);
    expect(delivered.at(-1)).toMatchObject({ runId, type: 'cancelled' });
    expect(new Set(delivered.map((event) => event.seq)).size).toBe(3);
    expect(stream.ended).toBe(true);
    // The episode's own state agrees with the event the stream ended on.
    expect((await getEpisode(e2e, 'ep_007s1_cancelled')).status).toBe('cancelled');
  });

  it('[REQ-video-007.S1] GET /episodes/{id}/events of a nonexistent episode answers a NOT_FOUND error frame', async () => {
    const stream = await openEpisodeEvents(baseUrl, 'ep_007s1_missing');

    // test-plan 1.7 and REQ-video-001.S3: a stream for an episode that does not exist is refused
    // with the same NOT_FOUND envelope the plan-events stream sends (REQ-series-010).
    const error = await stream.nextError();
    // The whole envelope: the oRPC error frame carries `defined: false` and the code's status.
    expect(error).toEqual({
      defined: false,
      code: 'NOT_FOUND',
      status: 404,
      message: 'Episode ep_007s1_missing not found',
    });
    const delivered = await stream.readToEnd(2_000);
    expect(delivered).toEqual([]);
    expect(stream.ended).toBe(true);
  });

  it('[REQ-video-007.S1] GET /episodes/{id}/events of an episode with no active run ends without events', async () => {
    await seedEpisode(e2e, fixture, { id: 'ep_007s1_norun', status: 'planned' });

    const stream = await openEpisodeEvents(baseUrl, 'ep_007s1_norun');
    const delivered = await stream.readToEnd(2_000);

    expect(delivered).toEqual([]);
    expect(stream.errors).toEqual([]);
    expect(stream.ended).toBe(true);
  });
});
