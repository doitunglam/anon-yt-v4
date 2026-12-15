import type { AgentEvent } from '@aio/agent-events';
import { describe, expect, it } from 'vitest';
import {
  InvalidSeriesInputError,
  SeriesNotFoundError,
  SeriesPlanConflictError,
  type Series,
} from '../domain/series.js';
import {
  createSeriesHarness,
  FAILED_REVIEW,
  makeSeries,
  PASSED_REVIEW,
  SAMPLE_PLAN,
  type SeriesHarness,
} from '../testing/in-memory-series.js';

// Scenario tests of specs/changes/series (docs/spec-standard.md §3) on the in-memory double of
// the series repository port. Races are in infrastructure/db/series.pg.test.ts.

function setup() {
  const h = createSeriesHarness();
  h.seedFinanceChannel('ch_1');
  return h;
}

function seed(h: SeriesHarness, id: string, overrides: Partial<Series>, runStatus?: string) {
  h.seedSeries(id, makeSeries(id, overrides), runStatus ? { runStatus: runStatus as never } : {});
}

const snapshot = (h: SeriesHarness, id: string) => structuredClone(h.seriesMap.get(id));

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof SeriesPlanConflictError) return 'CONFLICT';
    if (error instanceof SeriesNotFoundError) return 'NOT_FOUND';
    if (error instanceof InvalidSeriesInputError) return 'BAD_REQUEST';
    return `other: ${(error as Error).name}: ${(error as Error).message}`;
  }
  return 'ok';
}

describe('series-management scenarios', () => {
  it('[REQ-series-001.S4] refuses out-of-limit input and writes nothing', async () => {
    const h = setup();
    seed(h, 'ser_1', { title: 'Kept' });
    const before = snapshot(h, 'ser_1');

    expect(await codeOf(h.seriesService.createSeries({ channelId: 'ch_1', title: '   ' }))).toBe(
      'BAD_REQUEST',
    );
    expect(
      await codeOf(h.seriesService.updateSeries({ seriesId: 'ser_1', episodeCount: 21 })),
    ).toBe('BAD_REQUEST');

    expect(h.seriesMap.size).toBe(1);
    expect(h.seriesMap.get('ser_1')).toEqual(before);
  });

  it('[REQ-series-001.S5] update writes only the metadata it names, never the plan columns', async () => {
    const h = setup();
    seed(h, 'ser_1', {
      planStatus: 'drafting',
      activeRunId: 'run_1',
      plan: SAMPLE_PLAN,
      topic: 'Original topic',
      episodeCount: 3,
    });
    const before = snapshot(h, 'ser_1')!;

    const res = await h.seriesService.updateSeries({ seriesId: 'ser_1', title: 'Renamed' });

    const after = h.seriesMap.get('ser_1')!;
    expect(after.title).toBe('Renamed');
    expect(res.title).toBe('Renamed');
    for (const key of [
      'planStatus',
      'plan',
      'reviewRun',
      'activeRunId',
      'failedTask',
      'failedError',
      'topic',
      'episodeCount',
    ] as const) {
      expect(after[key], key).toEqual(before[key]);
    }
  });

  it('[REQ-series-003.S3] refuses a fresh start on a proposed or approved plan', async () => {
    const h = setup();
    seed(h, 'ser_p', {
      planStatus: 'proposed',
      plan: SAMPLE_PLAN,
      reviewRun: PASSED_REVIEW,
      activeRunId: 'run_p',
    });
    seed(h, 'ser_a', {
      planStatus: 'approved',
      plan: SAMPLE_PLAN,
      reviewRun: PASSED_REVIEW,
      activeRunId: 'run_a',
    });

    for (const id of ['ser_p', 'ser_a']) {
      await expect(h.seriesService.startPlan({ seriesId: id })).rejects.toSatisfy(
        (e: unknown) => e instanceof SeriesPlanConflictError && /Rework/.test((e as Error).message),
      );
    }
    expect(h.startPayloads).toHaveLength(0);
    expect(h.runs.size).toBe(2);
    expect(h.runs.get('run_p')?.status).toBe('awaiting_approval');
    expect(h.seriesMap.get('ser_p')?.planStatus).toBe('proposed');
    expect(h.seriesMap.get('ser_a')?.planStatus).toBe('approved');
  });

  it('[REQ-series-003.S4] allows a fresh start after a task failure and after a checklist failure', async () => {
    const h = setup();
    seed(h, 'ser_t', {
      planStatus: 'failed',
      activeRunId: 'run_t',
      failedTask: 'series.plan.draft',
      failedError: 'boom',
    });
    seed(h, 'ser_c', {
      planStatus: 'failed',
      activeRunId: 'run_c',
      plan: SAMPLE_PLAN,
      reviewRun: FAILED_REVIEW,
      failedTask: 'series.plan.review',
      failedError: 'Checklist did not pass after 3 rounds',
    });

    for (const id of ['ser_t', 'ser_c']) {
      const res = await h.seriesService.startPlan({ seriesId: id });
      expect(h.seriesMap.get(id)).toMatchObject({
        planStatus: 'drafting',
        activeRunId: res.runId,
        reviewRun: null,
        failedTask: null,
        failedError: null,
      });
    }
    expect(h.startPayloads.map((p) => p.mode)).toEqual(['initial', 'initial']);
  });

  it('[REQ-series-004.S2] a deleted series no longer counts as activity', async () => {
    const h = setup();
    seed(h, 'ser_1', { planStatus: 'drafting', activeRunId: 'run_1' });
    expect((await h.channelsService.getChannel({ channelId: 'ch_1' })).activity.producing).toBe(
      true,
    );

    await h.seriesService.deleteSeries({ seriesId: 'ser_1' });

    expect((await h.channelsService.getChannel({ channelId: 'ch_1' })).activity).toEqual({
      producing: false,
      waitingCount: 0,
      activeItemsCount: 0,
    });
  });
});

describe('series-planning-loop scenarios', () => {
  it('[REQ-series-007.S3] refuses Retry on a checklist-exhausted failure and creates nothing', async () => {
    const h = setup();
    seed(h, 'ser_x', {
      planStatus: 'failed',
      activeRunId: 'run_x',
      reviewRun: FAILED_REVIEW,
      failedTask: 'series.plan.review',
      failedError: 'Checklist did not pass after 3 rounds',
    });

    await expect(h.seriesService.retryPlanTask({ seriesId: 'ser_x' })).rejects.toSatisfy(
      (e: unknown) => e instanceof SeriesPlanConflictError && /Rework/.test((e as Error).message),
    );
    expect(h.retryPayloads).toHaveLength(0);
    expect(h.runs.size).toBe(1);
  });

  it('[REQ-series-007.S4] a stale reviewRun of run 1 never blocks Retry of run 2 task failure', async () => {
    const h = setup();
    seed(h, 'ser_r1', {
      planStatus: 'failed',
      activeRunId: 'run_r1',
      plan: SAMPLE_PLAN,
      reviewRun: FAILED_REVIEW,
      failedTask: 'series.plan.review',
      failedError: 'Checklist did not pass after 3 rounds',
    });
    await expect(h.seriesService.retryPlanTask({ seriesId: 'ser_r1' })).rejects.toBeInstanceOf(
      SeriesPlanConflictError,
    );

    const reworked = await h.seriesService.reworkPlan({
      seriesId: 'ser_r1',
      notes: 'Focus on primary 10-K filings',
    });
    expect(reworked.series.reviewRun).toBeNull();
    expect(h.seriesMap.get('ser_r1')?.reviewRun).toBeNull();

    // Run 2 fails on a task error (worker compare-and-set write).
    expect(
      h.workerWrite(reworked.runId, 'ser_r1', {
        planStatus: 'failed',
        failedTask: 'series.plan.draft',
        failedError: 'Model timeout',
      }),
    ).toBe(true);
    await h.workerEmit(reworked.runId, {
      type: 'failed',
      error: 'Model timeout',
      failedTask: 'series.plan.draft',
    } as never);

    const retry = await h.seriesService.retryPlanTask({ seriesId: 'ser_r1' });
    expect(retry.failedTask).toBe('series.plan.draft');
    expect(retry.runId).not.toBe(reworked.runId);
    expect(h.retryPayloads).toEqual([
      expect.objectContaining({
        runId: retry.runId,
        threadId: reworked.runId,
        seriesId: 'ser_r1',
        failedTask: 'series.plan.draft',
      }),
    ]);
  });

  it('[REQ-series-007.S5] the checklist-exhausted decision ignores the failedError text', async () => {
    const h = setup();
    seed(h, 'ser_a', {
      planStatus: 'failed',
      activeRunId: 'run_a',
      reviewRun: null,
      failedTask: 'series.plan.review',
      failedError: 'Checklist did not pass: upstream timeout',
    });
    seed(h, 'ser_b', {
      planStatus: 'failed',
      activeRunId: 'run_b',
      plan: SAMPLE_PLAN,
      reviewRun: FAILED_REVIEW,
      failedTask: 'series.plan.review',
      failedError: 'Review stopped',
    });

    expect(await codeOf(h.seriesService.retryPlanTask({ seriesId: 'ser_a' }))).toBe('ok');
    expect(await codeOf(h.seriesService.retryPlanTask({ seriesId: 'ser_b' }))).toBe('CONFLICT');
    expect(h.retryPayloads.map((p) => p.seriesId)).toEqual(['ser_a']);
  });

  it('[REQ-series-008.S3] a second approve is refused and the queue holds one resume', async () => {
    const h = setup();
    seed(h, 'ser_1', {
      planStatus: 'proposed',
      plan: SAMPLE_PLAN,
      reviewRun: PASSED_REVIEW,
      activeRunId: 'run_42',
    });

    expect(await h.seriesService.approvePlan({ seriesId: 'ser_1' })).toEqual({
      ok: true,
      runId: 'run_42',
    });
    expect(h.seriesMap.get('ser_1')?.planStatus).toBe('drafting');

    expect(await codeOf(h.seriesService.approvePlan({ seriesId: 'ser_1' }))).toBe('CONFLICT');
    expect(h.resumePayloads).toHaveLength(1);
  });

  it('[REQ-series-008.S5] approve of a cancelled run is refused', async () => {
    const h = setup();
    seed(
      h,
      'ser_1',
      { planStatus: 'proposed', plan: SAMPLE_PLAN, reviewRun: PASSED_REVIEW, activeRunId: 'run_1' },
      'cancelled',
    );
    const before = snapshot(h, 'ser_1');

    expect(await codeOf(h.seriesService.approvePlan({ seriesId: 'ser_1' }))).toBe('CONFLICT');
    expect(h.resumePayloads).toHaveLength(0);
    expect(h.seriesMap.get('ser_1')).toEqual(before);
  });

  it('[REQ-series-008.S6] approve is refused outside proposed', async () => {
    const h = setup();
    seed(h, 's_none', {});
    seed(h, 's_draft', { planStatus: 'drafting', activeRunId: 'run_d' });
    seed(h, 's_appr', {
      planStatus: 'approved',
      plan: SAMPLE_PLAN,
      reviewRun: PASSED_REVIEW,
      activeRunId: 'run_a',
    });
    seed(h, 's_fail', {
      planStatus: 'failed',
      activeRunId: 'run_f',
      failedTask: 'series.plan.draft',
      failedError: 'x',
    });

    for (const [id, status] of [
      ['s_none', 'none'],
      ['s_draft', 'drafting'],
      ['s_appr', 'approved'],
      ['s_fail', 'failed'],
    ] as const) {
      expect(await codeOf(h.seriesService.approvePlan({ seriesId: id })), id).toBe('CONFLICT');
      expect(h.seriesMap.get(id)?.planStatus).toBe(status);
    }
    expect(h.resumePayloads).toHaveLength(0);
  });

  it('[REQ-series-009.S2] rework of a proposed plan closes the paused run', async () => {
    const h = setup();
    seed(h, 'ser_1', {
      planStatus: 'proposed',
      plan: SAMPLE_PLAN,
      reviewRun: PASSED_REVIEW,
      activeRunId: 'run_1',
    });

    const res = await h.seriesService.reworkPlan({ seriesId: 'ser_1', notes: 'Sharper angles' });

    expect(h.runs.get('run_1')?.status).toBe('cancelled');
    expect(h.lastEvent('run_1')?.type).toBe('cancelled');
    expect(h.publishedEvents).toContainEqual(
      expect.objectContaining({ runId: 'run_1', type: 'cancelled' }),
    );
    expect(h.publishedControls).toContainEqual(
      expect.objectContaining({ action: 'cancel', runId: 'run_1' }),
    );
    expect(h.seriesMap.get('ser_1')?.activeRunId).toBe(res.runId);
    // A late job of run_1 can append nothing after its terminal event.
    expect(await h.workerEmit('run_1', { type: 'resumed', approved: true } as never)).toBeNull();
    expect(h.lastEvent('run_1')?.type).toBe('cancelled');
  });

  it('[REQ-series-009.S3] rework while a plan run is drafting supersedes it', async () => {
    const h = setup();
    seed(h, 'ser_1', { planStatus: 'drafting', activeRunId: 'run_1', plan: SAMPLE_PLAN });

    const res = await h.seriesService.reworkPlan({ seriesId: 'ser_1', notes: 'Different angle' });

    expect(res.runId).not.toBe('run_1');
    expect(h.runs.get('run_1')?.status).toBe('cancelled');
    expect(h.lastEvent('run_1')?.type).toBe('cancelled');
    expect(h.seriesMap.get('ser_1')).toMatchObject({
      planStatus: 'drafting',
      activeRunId: res.runId,
    });
    expect(h.startPayloads).toEqual([
      expect.objectContaining({ runId: res.runId, mode: 'rework' }),
    ]);
    const live = [...h.runs.values()].filter(
      (r) => !['completed', 'failed', 'cancelled'].includes(r.status),
    );
    expect(live.map((r) => r.id)).toEqual([res.runId]);
  });

  it('[REQ-series-009.S4] rework is refused on a series with no plan', async () => {
    const h = setup();
    seed(h, 'ser_1', {});

    expect(await codeOf(h.seriesService.reworkPlan({ seriesId: 'ser_1', notes: 'Anything' }))).toBe(
      'CONFLICT',
    );
    expect(h.runs.size).toBe(0);
    expect(h.startPayloads).toHaveLength(0);
    expect(h.publishedControls).toHaveLength(0);
  });

  it('[REQ-series-009.S7] empty rework notes are refused and write nothing', async () => {
    const h = setup();
    seed(h, 'ser_1', {
      planStatus: 'approved',
      plan: SAMPLE_PLAN,
      reviewRun: PASSED_REVIEW,
      activeRunId: 'run_1',
    });
    const before = snapshot(h, 'ser_1');

    expect(await codeOf(h.seriesService.reworkPlan({ seriesId: 'ser_1', notes: '   ' }))).toBe(
      'BAD_REQUEST',
    );
    expect(h.seriesMap.get('ser_1')).toEqual(before);
    expect(h.runs.size).toBe(1);
    expect(h.startPayloads).toHaveLength(0);
    expect(h.publishedControls).toHaveLength(0);
  });
});

describe('series-job-execution scenarios', () => {
  it("[REQ-series-010.S3] after Retry the stream delivers the new run's progress, never the old run's", async () => {
    const h = setup();
    seed(h, 'ser_1', {
      planStatus: 'failed',
      activeRunId: 'run_old',
      failedTask: 'series.plan.review',
      failedError: 'Model timeout',
    });

    const retry = await h.seriesService.retryPlanTask({ seriesId: 'ser_1' });
    expect(retry.runId).not.toBe('run_old');

    const iter = h.seriesService.streamPlanEvents({ seriesId: 'ser_1' });
    const received: AgentEvent[] = [];
    const first = await iter.next();
    received.push(first.value as AgentEvent);

    for (const partial of [
      { type: 'running', workerId: 'w1' },
      { type: 'step', node: 'series.plan.review' },
      { type: 'awaiting_approval', prompt: 'Approve series plan' },
    ]) {
      const next = iter.next();
      await h.workerEmit(retry.runId, partial as never);
      const ev = await next;
      expect(ev.done).toBe(false);
      received.push(ev.value as AgentEvent);
    }

    expect(received.map((e) => [e.runId, e.type])).toEqual([
      [retry.runId, 'queued'],
      [retry.runId, 'running'],
      [retry.runId, 'step'],
      [retry.runId, 'awaiting_approval'],
    ]);
    expect(received.some((e) => e.runId === 'run_old')).toBe(false);
    await iter.return();
  });

  it('[REQ-series-010.S4] a stream of a superseded run ends with its cancelled event', async () => {
    const h = setup();
    seed(h, 'ser_1', { planStatus: 'drafting', activeRunId: 'run_1', plan: SAMPLE_PLAN });

    const iter = h.seriesService.streamPlanEvents({ seriesId: 'ser_1', afterSeq: 2 });
    const pending = iter.next();
    await h.seriesService.reworkPlan({ seriesId: 'ser_1', notes: 'Change course' });

    const ev = await pending;
    expect(ev.done).toBe(false);
    expect(ev.value).toMatchObject({ runId: 'run_1', type: 'cancelled' });
    expect((await iter.next()).done).toBe(true);
  });

  it('[REQ-series-011.S2] retry is refused in none, drafting, proposed and approved', async () => {
    const h = setup();
    seed(h, 's_none', {});
    seed(h, 's_draft', { planStatus: 'drafting', activeRunId: 'run_d' });
    seed(h, 's_prop', {
      planStatus: 'proposed',
      plan: SAMPLE_PLAN,
      reviewRun: PASSED_REVIEW,
      activeRunId: 'run_p',
    });
    seed(h, 's_appr', {
      planStatus: 'approved',
      plan: SAMPLE_PLAN,
      reviewRun: PASSED_REVIEW,
      activeRunId: 'run_a',
    });
    const runsBefore = h.runs.size;

    for (const id of ['s_none', 's_draft', 's_prop', 's_appr']) {
      expect(await codeOf(h.seriesService.retryPlanTask({ seriesId: id })), id).toBe('CONFLICT');
    }
    expect(h.runs.size).toBe(runsBefore);
    expect(h.retryPayloads).toHaveLength(0);
  });
});

describe('series-concurrency scenarios (in-memory)', () => {
  it('[REQ-series-017.S8] a failed enqueue leaves nothing drafting', async () => {
    const h = setup();
    seed(h, 'ser_a', {});
    seed(h, 'ser_b', {
      planStatus: 'proposed',
      plan: SAMPLE_PLAN,
      reviewRun: PASSED_REVIEW,
      activeRunId: 'run_b',
    });
    h.queue.failWith = 'Redis down';

    expect(await codeOf(h.seriesService.startPlan({ seriesId: 'ser_a' }))).not.toBe('ok');
    expect(await codeOf(h.seriesService.approvePlan({ seriesId: 'ser_b' }))).not.toBe('ok');

    const a = h.seriesMap.get('ser_a')!;
    expect(a).toMatchObject({
      planStatus: 'failed',
      failedTask: 'series.plan.draft',
      failedError: 'Could not queue the job: Redis down',
    });
    expect(h.runs.get(a.activeRunId!)?.status).toBe('failed');
    expect(h.lastEvent(a.activeRunId!)?.type).toBe('failed');
    expect(h.seriesMap.get('ser_b')).toMatchObject({
      planStatus: 'proposed',
      activeRunId: 'run_b',
    });
    expect(h.runs.get('run_b')?.status).toBe('awaiting_approval');
  });

  it('[REQ-series-018.S1] deleting a drafting series cancels its running run', async () => {
    const h = setup();
    seed(h, 'ser_1', { planStatus: 'drafting', activeRunId: 'run_1' });

    expect(await h.seriesService.deleteSeries({ seriesId: 'ser_1' })).toEqual({ ok: true });

    expect(h.seriesMap.has('ser_1')).toBe(false);
    expect(h.runs.get('run_1')?.status).toBe('cancelled');
    expect(h.lastEvent('run_1')).toMatchObject({ type: 'cancelled', reason: 'Series deleted' });
    expect(h.publishedEvents).toContainEqual(
      expect.objectContaining({ runId: 'run_1', type: 'cancelled' }),
    );
    expect(h.publishedControls).toContainEqual({
      action: 'cancel',
      runId: 'run_1',
      reason: 'Series deleted',
    });
  });

  it('[REQ-series-018.S2] deleting a proposed series closes its paused run', async () => {
    const h = setup();
    seed(h, 'ser_1', {
      planStatus: 'proposed',
      plan: SAMPLE_PLAN,
      reviewRun: PASSED_REVIEW,
      activeRunId: 'run_1',
    });

    await h.seriesService.deleteSeries({ seriesId: 'ser_1' });

    expect(h.runs.get('run_1')?.status).toBe('cancelled');
    expect(h.lastEvent('run_1')?.type).toBe('cancelled');
    const live = [...h.runs.values()].filter((r) =>
      ['queued', 'running', 'awaiting_approval'].includes(r.status),
    );
    expect(live).toHaveLength(0);
  });
});
