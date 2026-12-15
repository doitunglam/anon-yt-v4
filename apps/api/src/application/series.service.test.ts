import type { AgentEvent } from '@aio/agent-events';
import { describe, expect, it } from 'vitest';
import { ChannelNotFoundError } from '../domain/channel.js';
import {
  SeriesNotFoundError,
  SeriesPlanConflictError,
  SeriesPlanNotReadyError,
  type Series,
} from '../domain/series.js';
import { createSeriesHarness } from '../testing/in-memory-series.js';

const createHarness = createSeriesHarness;

describe('SeriesService', () => {
  it('[REQ-series-001.S1] creates, lists, updates, fetches, and deletes a series under an existing channel', async () => {
    const h = createHarness();
    h.seedFinanceChannel('ch_1');

    const created = await h.seriesService.createSeries({
      channelId: 'ch_1',
      title: 'Hidden Balance Sheets',
      topic: 'How off-balance-sheet leases distort leverage ratios',
      episodeCount: 4,
    });

    expect(created.channelId).toBe('ch_1');
    expect(created.title).toBe('Hidden Balance Sheets');
    expect(created.episodeCount).toBe(4);
    expect(created.planStatus).toBe('none');
    expect(created.plan).toBeNull();
    expect(created.episodes).toEqual([]);

    const listed = await h.seriesService.listSeries({ channelId: 'ch_1' });
    expect(listed).toHaveLength(1);
    expect(listed[0]?.id).toBe(created.id);

    const updated = await h.seriesService.updateSeries({
      seriesId: created.id,
      title: 'Balance Sheet Traps',
      episodeCount: 6,
    });
    expect(updated.title).toBe('Balance Sheet Traps');
    expect(updated.episodeCount).toBe(6);
    expect(Date.parse(updated.updatedAt)).toBeGreaterThan(Date.parse(created.updatedAt));

    // Seed planned episode + series custom field value to verify cascade on delete
    h.episodesBySeries.set(created.id, [
      {
        id: 'ep_1',
        seriesId: created.id,
        channelId: 'ch_1',
        order: 1,
        title: 'Ep 1',
        question: 'Q1?',
        pitch: 'P1',
        demand: '',
        surprise: '',
        cost: '',
        status: 'planned',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);
    h.fieldValues.set(h.fvKey('ch_1', 'series', created.id), { target_audience: 'Retail' });

    const del = await h.seriesService.deleteSeries({ seriesId: created.id });
    expect(del).toEqual({ ok: true });
    await expect(h.seriesService.getSeries({ seriesId: created.id })).rejects.toBeInstanceOf(
      SeriesNotFoundError,
    );
    expect(h.episodesBySeries.has(created.id)).toBe(false);
    expect(h.fieldValues.has(h.fvKey('ch_1', 'series', created.id))).toBe(false);
  });

  it('[REQ-series-001.S2] throws ChannelNotFoundError when creating a series under a nonexistent channel', async () => {
    const h = createHarness();
    await expect(
      h.seriesService.createSeries({
        channelId: 'ch_missing',
        title: 'Orphan Series',
      }),
    ).rejects.toBeInstanceOf(ChannelNotFoundError);
  });

  it('[REQ-series-002.S1][REQ-series-002.S2] exposes active series-level custom fields on get and scopes givenTo fields + lean brief on startPlan', async () => {
    const h = createHarness();
    const channel = h.seedFinanceChannel('ch_1');
    const seriesPlanType = channel.outputPlan.types.find((t) => t.kind === 'series-plan')!;
    channel.fieldDefinitions = [
      {
        key: 'target_audience',
        label: 'Target Audience',
        level: 'series',
        kind: 'text',
        filledBy: 'owner',
        instruction: '',
        givenTo: [seriesPlanType.id],
        removed: false,
      },
      {
        key: 'internal_memo',
        label: 'Internal Memo',
        level: 'series',
        kind: 'text',
        filledBy: 'owner',
        instruction: '',
        givenTo: [],
        removed: false,
      },
      {
        key: 'old_note',
        label: 'Old Note',
        level: 'series',
        kind: 'text',
        filledBy: 'owner',
        instruction: '',
        givenTo: [seriesPlanType.id],
        removed: true,
      },
    ];

    const created = await h.seriesService.createSeries({
      channelId: 'ch_1',
      title: 'SEC Deep Dives',
      topic: 'Annual 10-K red flags',
      episodeCount: 4,
    });
    h.fieldValues.set(h.fvKey('ch_1', 'series', created.id), {
      target_audience: 'Retail investors',
      internal_memo: 'Do not send to model',
    });

    const detail = await h.seriesService.getSeries({ seriesId: created.id });
    expect(detail.fieldDefinitions.map((d) => d.key)).toEqual(['target_audience', 'internal_memo']);
    expect(detail.fieldValues).toEqual({
      target_audience: 'Retail investors',
      internal_memo: 'Do not send to model',
    });

    const started = await h.seriesService.startPlan({ seriesId: created.id });
    expect(started.runId).toBeTruthy();
    expect(started.series.planStatus).toBe('drafting');
    expect(h.startPayloads).toHaveLength(1);
    expect(h.startPayloads[0]?.channelBrief).toContain('Anon Analyst');
    expect(h.startPayloads[0]?.customFields).toEqual({
      target_audience: 'Retail investors',
    });
    expect(h.startPayloads[0]?.customFields).not.toHaveProperty('internal_memo');
  });

  it('[REQ-series-003.S1][REQ-series-003.S2] refuses startPlan when channel output plan is invalid or series is already drafting', async () => {
    const h = createHarness();
    h.seedCustomEmptyChannel('ch_custom');

    const customSeries = await h.seriesService.createSeries({
      channelId: 'ch_custom',
      title: 'Blocked Series',
    });

    await expect(h.seriesService.startPlan({ seriesId: customSeries.id })).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof SeriesPlanNotReadyError && err.message.includes('No outputs'),
    );
    expect(h.startPayloads).toHaveLength(0);

    h.seedFinanceChannel('ch_1');
    const draftingSeries = await h.seriesService.createSeries({
      channelId: 'ch_1',
      title: 'Already Drafting',
    });
    await h.seriesService.startPlan({ seriesId: draftingSeries.id });

    await expect(h.seriesService.startPlan({ seriesId: draftingSeries.id })).rejects.toBeInstanceOf(
      SeriesPlanConflictError,
    );
    expect(h.startPayloads).toHaveLength(1);
  });

  it('[REQ-series-004.S1] computes real ChannelActivitySummary on channels.get and channels.list from series statuses', async () => {
    const h = createHarness();
    h.seedFinanceChannel('ch_1');

    const now = new Date();
    const mkSeries = (id: string, planStatus: Series['planStatus']): Series => ({
      id,
      channelId: 'ch_1',
      title: id,
      topic: '',
      episodeCount: 3,
      planStatus,
      plan: null,
      reviewRun: null,
      activeRunId: null,
      failedTask: null,
      failedError: null,
      createdAt: now,
      updatedAt: now,
    });

    h.seedSeries('s1', mkSeries('s1', 'drafting'));
    h.seedSeries('s2', mkSeries('s2', 'proposed'));
    h.seedSeries('s3', mkSeries('s3', 'proposed'));
    h.seedSeries('s4', mkSeries('s4', 'approved'));

    const detail = await h.channelsService.getChannel({ channelId: 'ch_1' });
    expect(detail.activity).toEqual({
      producing: true,
      waitingCount: 2,
      activeItemsCount: 3,
    });

    const list = await h.channelsService.listChannels();
    expect(list[0]?.activity).toEqual({
      producing: true,
      waitingCount: 2,
      activeItemsCount: 3,
    });
  });

  it('[REQ-series-007.S2] refuses approvePlan when plan is failed or checklist did not pass', async () => {
    const h = createHarness();
    h.seedFinanceChannel('ch_1');
    const now = new Date();
    h.seedSeries('ser_failed', {
      id: 'ser_failed',
      channelId: 'ch_1',
      title: 'Failed Series',
      topic: 'Topic',
      episodeCount: 3,
      planStatus: 'failed',
      plan: null,
      reviewRun: {
        passed: false,
        rounds: [
          {
            round: 1,
            allPassed: false,
            checks: [{ criterion: 'C1', passed: false, note: 'Not specific' }],
          },
        ],
      },
      activeRunId: 'run_failed',
      failedTask: 'series.plan.review',
      failedError: 'Checklist did not pass after 3 rounds',
      createdAt: now,
      updatedAt: now,
    });

    await expect(h.seriesService.approvePlan({ seriesId: 'ser_failed' })).rejects.toBeInstanceOf(
      SeriesPlanConflictError,
    );
    expect(h.resumePayloads).toHaveLength(0);
  });

  it('[REQ-series-008.S1] moves a proposed plan to approving and enqueues one series-plan:resume', async () => {
    const h = createHarness();
    h.seedFinanceChannel('ch_1');
    const now = new Date();
    h.seedSeries('ser_proposed', {
      id: 'ser_proposed',
      channelId: 'ch_1',
      title: 'Proposed Series',
      topic: 'Topic',
      episodeCount: 3,
      planStatus: 'proposed',
      plan: {
        premise: 'Premise',
        promise: 'Promise',
        episodes: [
          {
            order: 1,
            title: 'Ep 1',
            question: 'Q1?',
            pitch: 'P1',
            demand: 'D',
            surprise: 'S',
            cost: 'C',
          },
        ],
      },
      reviewRun: {
        passed: true,
        rounds: [
          {
            round: 1,
            allPassed: true,
            checks: [{ criterion: 'C1', passed: true, note: 'OK' }],
          },
        ],
      },
      activeRunId: 'run_42',
      failedTask: null,
      failedError: null,
      createdAt: now,
      updatedAt: now,
    });

    const res = await h.seriesService.approvePlan({
      seriesId: 'ser_proposed',
      note: 'Looks sharp',
    });
    expect(res).toEqual({ ok: true, runId: 'run_42' });
    expect(h.seriesMap.get('ser_proposed')?.planStatus).toBe('drafting');
    expect(h.resumePayloads).toHaveLength(1);
    expect(h.resumePayloads[0]).toMatchObject({
      runId: 'run_42',
      seriesId: 'ser_proposed',
      approved: true,
      note: 'Looks sharp',
      threadId: 'run_42',
    });
  });

  it('[REQ-series-009.S1] enqueues rework job with owner notes, previousPlan, and locked non-planned episodes', async () => {
    const h = createHarness();
    h.seedFinanceChannel('ch_1');
    const now = new Date();
    h.seedSeries('ser_rework', {
      id: 'ser_rework',
      channelId: 'ch_1',
      title: 'Rework Series',
      topic: 'Topic',
      episodeCount: 3,
      planStatus: 'approved',
      plan: {
        premise: 'Old premise',
        promise: 'Old promise',
        episodes: [
          {
            order: 1,
            title: 'Ep 1',
            question: 'Q1?',
            pitch: 'P1',
            demand: 'D',
            surprise: 'S',
            cost: 'C',
          },
        ],
      },
      reviewRun: { passed: true, rounds: [] },
      activeRunId: 'run_old',
      failedTask: null,
      failedError: null,
      createdAt: now,
      updatedAt: now,
    });
    h.episodesBySeries.set('ser_rework', [
      {
        id: 'ep_started',
        seriesId: 'ser_rework',
        channelId: 'ch_1',
        order: 1,
        title: 'Already Scripting',
        question: 'Q1?',
        pitch: 'P1',
        demand: '',
        surprise: '',
        cost: '',
        status: 'scripting',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'ep_planned',
        seriesId: 'ser_rework',
        channelId: 'ch_1',
        order: 2,
        title: 'Still Planned',
        question: 'Q2?',
        pitch: 'P2',
        demand: '',
        surprise: '',
        cost: '',
        status: 'planned',
        createdAt: now,
        updatedAt: now,
      },
    ]);

    const res = await h.seriesService.reworkPlan({
      seriesId: 'ser_rework',
      notes: 'Focus more on 2024 SEC filings',
    });

    expect(res.series.planStatus).toBe('drafting');
    expect(h.startPayloads).toHaveLength(1);
    expect(h.startPayloads[0]).toMatchObject({
      seriesId: 'ser_rework',
      mode: 'rework',
      ownerNotes: 'Focus more on 2024 SEC filings',
    });
    expect(h.startPayloads[0]?.previousPlan?.premise).toBe('Old premise');
    expect(h.startPayloads[0]?.lockedEpisodes).toEqual([
      expect.objectContaining({ id: 'ep_started', status: 'scripting' }),
    ]);
  });

  it('[REQ-series-010.S1] replays missed planEvents after afterSeq and streams live events without duplicates', async () => {
    const h = createHarness();
    h.seedFinanceChannel('ch_1');
    const now = new Date();
    h.seedSeries('ser_stream', {
      id: 'ser_stream',
      channelId: 'ch_1',
      title: 'Streaming Series',
      topic: 'Topic',
      episodeCount: 3,
      planStatus: 'drafting',
      plan: null,
      reviewRun: null,
      activeRunId: 'run_stream',
      failedTask: null,
      failedError: null,
      createdAt: now,
      updatedAt: now,
    });
    h.eventsByRun.set('run_stream', [
      {
        type: 'queued',
        runId: 'run_stream',
        seq: 1,
        traceId: 't1',
        ts: now.toISOString(),
      },
      {
        type: 'step',
        runId: 'run_stream',
        seq: 2,
        traceId: 't1',
        ts: now.toISOString(),
        node: 'series.plan.draft',
      },
      {
        type: 'step',
        runId: 'run_stream',
        seq: 3,
        traceId: 't1',
        ts: now.toISOString(),
        node: 'series.plan.measure',
      },
    ]);

    const received: AgentEvent[] = [];
    const iter = h.seriesService.streamPlanEvents({ seriesId: 'ser_stream', afterSeq: 2 });

    const first = await iter.next();
    expect(first.done).toBe(false);
    received.push(first.value as AgentEvent);

    const nextPromise = iter.next();
    await h.eventBus.publishEvent({
      type: 'awaiting_approval',
      runId: 'run_stream',
      seq: 4,
      traceId: 't1',
      ts: now.toISOString(),
      prompt: 'Approve series plan',
    });
    const second = await nextPromise;
    expect(second.done).toBe(false);
    received.push(second.value as AgentEvent);

    expect(received.map((e) => e.seq)).toEqual([3, 4]);
    await iter.return();
  });

  it('[REQ-series-011.S2][REQ-series-011.S3] starts a new retry run on the same plan thread and rejects retry when not failed', async () => {
    const h = createHarness();
    h.seedFinanceChannel('ch_1');
    const now = new Date();
    h.seedSeries('ser_fail', {
      id: 'ser_fail',
      channelId: 'ch_1',
      title: 'Failed Task Series',
      topic: 'Topic',
      episodeCount: 3,
      planStatus: 'failed',
      plan: null,
      reviewRun: null,
      activeRunId: 'run_fail',
      failedTask: 'series.plan.review',
      failedError: 'Model timeout',
      createdAt: now,
      updatedAt: now,
    });

    const retry = await h.seriesService.retryPlanTask({ seriesId: 'ser_fail' });
    expect(retry.failedTask).toBe('series.plan.review');
    expect(retry.runId).not.toBe('run_fail');
    expect(h.runs.get(retry.runId)?.status).toBe('queued');
    expect(h.eventsByRun.get(retry.runId)?.map((e) => e.type)).toEqual(['queued']);
    expect(h.seriesMap.get('ser_fail')).toMatchObject({
      planStatus: 'drafting',
      activeRunId: retry.runId,
      failedTask: null,
      failedError: null,
    });
    expect(h.retryPayloads).toHaveLength(1);
    expect(h.retryPayloads[0]).toMatchObject({
      runId: retry.runId,
      threadId: 'run_fail',
      seriesId: 'ser_fail',
      failedTask: 'series.plan.review',
    });
    // The failed run stays failed and gets no event after its terminal one (N3).
    expect(h.runs.get('run_fail')?.status).toBe('failed');
    expect(h.lastEvent('run_fail')?.type).toBe('failed');

    h.seedSeries('ser_ok', {
      id: 'ser_ok',
      channelId: 'ch_1',
      title: 'Proposed Series',
      topic: 'Topic',
      episodeCount: 3,
      planStatus: 'proposed',
      plan: null,
      reviewRun: null,
      activeRunId: 'run_ok',
      failedTask: null,
      failedError: null,
      createdAt: now,
      updatedAt: now,
    });
    await expect(h.seriesService.retryPlanTask({ seriesId: 'ser_ok' })).rejects.toBeInstanceOf(
      SeriesPlanConflictError,
    );
    expect(h.retryPayloads).toHaveLength(1);
    expect(h.runs.size).toBe(3);
  });
});
