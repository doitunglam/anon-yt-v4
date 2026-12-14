import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeApiE2eApp, createApiE2eApp, type ApiE2eApp } from '../support/api-e2e-app.js';
import {
  appendRunEvent,
  createMove,
  jobsOfVersionKind,
  listPlaybookJobs,
  moveBody,
  openRedis,
  PASSED_REVIEW,
  readVersion,
  retryMoveBuild,
  setRunStatus,
  storedEvents,
  updateVersion,
} from '../support/playbook-api.js';
import {
  listenForStreams,
  moveEvent,
  openMoveEvents,
  publishMoveEvent,
} from '../support/playbook-sse.js';

describe('playbook move events HTTP API', () => {
  let e2e: ApiE2eApp;
  let baseUrl: string;

  beforeAll(async () => {
    e2e = await createApiE2eApp();
    baseUrl = await listenForStreams(e2e);
  });

  afterAll(async () => {
    await closeApiE2eApp(e2e);
  });

  it('[REQ-playbook-010.S1] GET /playbook/versions/{id}/events replays after afterSeq, survives a historical failed event while building, streams live events without duplicates, and closes on awaiting_approval', async () => {
    const created = await createMove(
      e2e,
      moveBody({
        key: 'number-lands-events-replay',
        name: 'Number Lands Events Replay',
        startBuild: true,
      }),
    );
    const versionId = created.move.versions[0]!.id;
    const runId = created.runId!;
    // The worker's stored writes: queued (1), running (2), a historical failed (3) and a
    // historical awaiting_approval (4) — a version that paused once, was resumed into the
    // _approving_ state and is building again. The stream must close on neither historical event
    // while the version is still building (REQ-playbook-010.S1).
    await setRunStatus(e2e, runId, 'running');
    await appendRunEvent(e2e, runId, 'running');
    await appendRunEvent(e2e, runId, 'failed', {
      error: 'Model timeout',
      failedTask: 'playbook.move.review',
    });
    await appendRunEvent(e2e, runId, 'awaiting_approval', { prompt: 'Approve the first pass?' });
    const stored = await storedEvents(e2e, runId);
    expect(stored.map((event) => event.seq)).toEqual([1, 2, 3, 4]);
    expect(stored.map((event) => event.type)).toEqual([
      'queued',
      'running',
      'failed',
      'awaiting_approval',
    ]);
    expect(await readVersion(e2e, versionId)).toMatchObject({ buildStatus: 'building' });

    const stream = await openMoveEvents(baseUrl, versionId, { afterSeq: 1 });

    // M1: the replay starts after afterSeq — seq 2, the historical failed (3) and the historical
    // awaiting_approval (4) arrive in order without closing the stream.
    const replayedRunning = await stream.next();
    expect(replayedRunning).toMatchObject({ runId, seq: 2, type: 'running' });
    const replayedFailed = await stream.next();
    expect(replayedFailed).toMatchObject({ runId, seq: 3, type: 'failed' });
    expect((replayedFailed as { failedTask?: string }).failedTask).toBe('playbook.move.review');
    const replayedPause = await stream.next();
    expect(replayedPause).toMatchObject({ runId, seq: 4, type: 'awaiting_approval' });
    expect(stream.ended).toBe(false);

    // M1/N1: live retry steps continue without a duplicate seq, then the new pause closes the
    // stream. Seq 5 is published twice on purpose: a redelivered live event must be de-duplicated.
    const redis = openRedis();
    try {
      await publishMoveEvent(redis, moveEvent(runId, 5, 'step', { node: 'playbook.move.measure' }));
      await publishMoveEvent(redis, moveEvent(runId, 5, 'step', { node: 'playbook.move.measure' }));
      await publishMoveEvent(redis, moveEvent(runId, 6, 'step', { node: 'playbook.move.review' }));
      await publishMoveEvent(
        redis,
        moveEvent(runId, 7, 'awaiting_approval', { prompt: 'Approve the move?' }),
      );
    } finally {
      await redis.quit();
    }

    const live = await stream.readToEnd();
    const seqs = [
      replayedRunning.seq,
      replayedFailed.seq,
      replayedPause.seq,
      ...live.map((event) => event.seq),
    ];
    expect(seqs).toEqual([2, 3, 4, 5, 6, 7]);
    expect(live.map((event) => event.type)).toEqual(['step', 'step', 'awaiting_approval']);
    // N1: no event at or below afterSeq was sent and none was sent twice, including the seq 5
    // that was published twice.
    expect(seqs.every((seq) => seq > 1)).toBe(true);
    expect(new Set(seqs).size).toBe(seqs.length);
    expect(seqs.filter((seq) => seq === 5)).toHaveLength(1);
    expect(stream.ended).toBe(true);
    expect(stream.errors).toEqual([]);
  });

  it('[REQ-playbook-010.S1] a fresh stream without afterSeq delivers every stored event in order and closes on the terminal event', async () => {
    const created = await createMove(
      e2e,
      moveBody({
        key: 'number-lands-events-whole',
        name: 'Number Lands Events Whole',
        startBuild: true,
      }),
    );
    const versionId = created.move.versions[0]!.id;
    const runId = created.runId!;
    await setRunStatus(e2e, runId, 'running');
    await appendRunEvent(e2e, runId, 'running');
    await appendRunEvent(e2e, runId, 'completed');
    await setRunStatus(e2e, runId, 'completed');
    await updateVersion(e2e, versionId, {
      status: 'approved',
      buildStatus: 'ready',
      reviewRun: PASSED_REVIEW,
    });

    const stream = await openMoveEvents(baseUrl, versionId);
    const delivered = await stream.readToEnd();

    expect(delivered.map((event) => [event.seq, event.type])).toEqual([
      [1, 'queued'],
      [2, 'running'],
      [3, 'completed'],
    ]);
    expect(stream.ended).toBe(true);
    expect(stream.errors).toEqual([]);
  });

  it('[REQ-playbook-010.S1] GET /playbook/versions/{id}/events after a retry replays the retry run and follows its live progress to the pause', async () => {
    const created = await createMove(
      e2e,
      moveBody({
        key: 'number-lands-events-retry',
        name: 'Number Lands Events Retry',
        startBuild: true,
      }),
    );
    const versionId = created.move.versions[0]!.id;
    const failedRun = created.runId!;
    await setRunStatus(e2e, failedRun, 'failed');
    await appendRunEvent(e2e, failedRun, 'running');
    await appendRunEvent(e2e, failedRun, 'failed', {
      error: 'Model timeout',
      failedTask: 'playbook.move.review',
    });
    await updateVersion(e2e, versionId, {
      buildStatus: 'failed',
      failedTask: 'playbook.move.review',
      failedError: 'Model timeout',
    });

    const retried = await retryMoveBuild(e2e, versionId);
    expect(
      jobsOfVersionKind(await listPlaybookJobs(), versionId, 'playbook-move:retry'),
    ).toHaveLength(1);

    const stream = await openMoveEvents(baseUrl, versionId);

    // M1: the retry run's stored seq-1 queued event is replayed as soon as the stream opens, and
    // the failed run's events never appear on it.
    expect(await stream.next()).toMatchObject({ runId: retried.runId, seq: 1, type: 'queued' });

    const redis = openRedis();
    try {
      await publishMoveEvent(redis, moveEvent(retried.runId, 2, 'running'));
      expect(await stream.next()).toMatchObject({ runId: retried.runId, seq: 2, type: 'running' });
      await publishMoveEvent(
        redis,
        moveEvent(retried.runId, 3, 'step', { node: 'playbook.move.review' }),
      );
      expect(await stream.next()).toMatchObject({ runId: retried.runId, seq: 3, type: 'step' });
      await publishMoveEvent(
        redis,
        moveEvent(retried.runId, 4, 'awaiting_approval', { prompt: 'Approve the move?' }),
      );
    } finally {
      await redis.quit();
    }

    const pause = await stream.next();
    expect(pause).toMatchObject({ runId: retried.runId, seq: 4, type: 'awaiting_approval' });
    // N1: the stream closes on the pause, so nothing more arrives.
    const rest = await stream.readToEnd();
    expect(rest).toEqual([]);
    expect(stream.ended).toBe(true);
    // run_1's rows are untouched.
    expect((await storedEvents(e2e, failedRun)).map((event) => event.type)).toEqual([
      'queued',
      'running',
      'failed',
    ]);
  });

  it('[REQ-playbook-010.S1] GET /playbook/versions/{id}/events of a version with no active run ends without events', async () => {
    const created = await createMove(
      e2e,
      moveBody({ key: 'number-lands-events-idle', name: 'Number Lands Events Idle' }),
    );

    const stream = await openMoveEvents(baseUrl, created.move.versions[0]!.id);
    const delivered = await stream.readToEnd();

    expect(delivered).toEqual([]);
    expect(stream.errors).toEqual([]);
    expect(stream.ended).toBe(true);
  });

  it('[REQ-playbook-001.S4] GET /playbook/versions/{id}/events of an unknown versionId answers a NOT_FOUND error frame', async () => {
    const stream = await openMoveEvents(baseUrl, 'mv_missing');

    const error = await stream.nextError();
    expect(error).toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
      message: 'Move version "mv_missing" was not found',
    });
    expect(await stream.readToEnd()).toEqual([]);
    expect(stream.ended).toBe(true);
  });
});
