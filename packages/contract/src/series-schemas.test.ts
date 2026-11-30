import { OpenAPIGenerator } from '@orpc/openapi';
import { ZodToJsonSchemaConverter } from '@orpc/zod/zod4';
import { describe, expect, it } from 'vitest';
import {
  AgentEventSchema,
  ApproveSeriesPlanInputSchema,
  ApproveSeriesPlanOutputSchema,
  CreateSeriesInputSchema,
  DeleteSeriesInputSchema,
  FailedEventSchema,
  GetSeriesInputSchema,
  ListSeriesInputSchema,
  PlanReviewRunSchema,
  PlannedEpisodeSchema,
  RetrySeriesPlanTaskInputSchema,
  RetrySeriesPlanTaskOutputSchema,
  ReworkSeriesPlanInputSchema,
  SERIES_PLAN_STATUSES,
  SERIES_PLAN_TASK_NAMES,
  SeriesDetailSchema,
  SeriesPlanEventsInputSchema,
  SeriesPlanSchema,
  SeriesSummarySchema,
  StartSeriesPlanInputSchema,
  UpdateSeriesInputSchema,
  contract,
} from './index.js';

describe('@aio/contract series schemas', () => {
  it('[REQ-series-001.S6] validates CreateSeriesInput, UpdateSeriesInput, ListSeriesInput, GetSeriesInput, DeleteSeriesInput', () => {
    expect(
      CreateSeriesInputSchema.parse({
        channelId: 'ch_1',
        title: '  Hidden Balance Sheets  ',
        topic: '  Off-balance-sheet leases  ',
        episodeCount: 4,
      }),
    ).toEqual({
      channelId: 'ch_1',
      title: 'Hidden Balance Sheets',
      topic: 'Off-balance-sheet leases',
      episodeCount: 4,
    });

    expect(
      CreateSeriesInputSchema.parse({
        channelId: 'ch_1',
        title: 'Minimal Series',
      }),
    ).toEqual({
      channelId: 'ch_1',
      title: 'Minimal Series',
    });

    expect(() =>
      CreateSeriesInputSchema.parse({ channelId: 'ch_1', title: '   ' }),
    ).toThrow();
    expect(() =>
      CreateSeriesInputSchema.parse({ channelId: 'ch_1', title: 'a'.repeat(161) }),
    ).toThrow();
    expect(() =>
      CreateSeriesInputSchema.parse({ channelId: 'ch_1', title: 'Valid', episodeCount: 0 }),
    ).toThrow();
    expect(() =>
      CreateSeriesInputSchema.parse({ channelId: 'ch_1', title: 'Valid', episodeCount: 21 }),
    ).toThrow();

    expect(
      UpdateSeriesInputSchema.parse({
        seriesId: 'ser_1',
        title: 'Updated Title',
        episodeCount: 6,
      }),
    ).toEqual({
      seriesId: 'ser_1',
      title: 'Updated Title',
      episodeCount: 6,
    });

    expect(ListSeriesInputSchema.parse({ channelId: 'ch_1' })).toEqual({ channelId: 'ch_1' });
    expect(GetSeriesInputSchema.parse({ seriesId: 'ser_1' })).toEqual({ seriesId: 'ser_1' });
    expect(DeleteSeriesInputSchema.parse({ seriesId: 'ser_1' })).toEqual({ seriesId: 'ser_1' });
  });

  it('[REQ-series-005.S3] validates SeriesPlanSchema, PlanReviewRunSchema, PlannedEpisodeSchema, SeriesSummarySchema, and SeriesDetailSchema', () => {
    expect(SERIES_PLAN_STATUSES).toEqual(['none', 'drafting', 'proposed', 'approved', 'failed']);

    const plan = SeriesPlanSchema.parse({
      premise: 'Public companies hide debt in operating leases.',
      promise: 'Read any 10-K footnote and spot real leverage in 5 minutes.',
      episodes: [
        {
          order: 1,
          title: 'The Lease Illusion',
          question: 'How do operating leases distort debt-to-equity?',
          pitch: 'Walk through a real retail 10-K lease footnote.',
          demand: 'High search interest around debt ratios',
          surprise: 'Lease liabilities can double effective debt',
          cost: 'Low — SEC filings + charts',
        },
      ],
    });
    expect(plan.episodes).toHaveLength(1);

    const reviewRun = PlanReviewRunSchema.parse({
      passed: true,
      rounds: [
        {
          round: 1,
          allPassed: true,
          checks: [
            {
              criterion: 'Premise and viewer promise are specific',
              passed: true,
              note: 'Clear and specific',
            },
          ],
        },
      ],
    });
    expect(reviewRun.passed).toBe(true);

    const episode = PlannedEpisodeSchema.parse({
      id: 'ep_1',
      seriesId: 'ser_1',
      channelId: 'ch_1',
      order: 1,
      title: 'The Lease Illusion',
      question: 'How do operating leases distort debt-to-equity?',
      pitch: 'Walk through a real retail 10-K lease footnote.',
      demand: 'High',
      surprise: 'Double debt',
      cost: 'Low',
      status: 'planned',
      createdAt: '2026-11-29T00:00:00.000Z',
      updatedAt: '2026-11-29T00:00:00.000Z',
    });
    expect(episode.status).toBe('planned');

    const summary = SeriesSummarySchema.parse({
      id: 'ser_1',
      channelId: 'ch_1',
      title: 'Hidden Balance Sheets',
      topic: 'Operating leases',
      episodeCount: 4,
      planStatus: 'proposed',
      plannedEpisodeCount: 0,
      activeRunId: 'run_1',
      failedTask: null,
      createdAt: '2026-11-29T00:00:00.000Z',
      updatedAt: '2026-11-29T00:00:00.000Z',
    });
    expect(summary.planStatus).toBe('proposed');

    const detail = SeriesDetailSchema.parse({
      id: 'ser_1',
      channelId: 'ch_1',
      title: 'Hidden Balance Sheets',
      topic: 'Operating leases',
      episodeCount: 4,
      planStatus: 'approved',
      plan,
      reviewRun,
      activeRunId: 'run_1',
      failedTask: null,
      failedError: null,
      episodes: [episode],
      fieldDefinitions: [],
      fieldValues: {},
      createdAt: '2026-11-29T00:00:00.000Z',
      updatedAt: '2026-11-29T00:00:00.000Z',
    });
    expect(detail.episodes).toHaveLength(1);
  });

  it('[REQ-series-001.S6] validates plan action inputs and outputs (start, approve, rework, retry, events)', () => {
    expect(StartSeriesPlanInputSchema.parse({ seriesId: 'ser_1' })).toEqual({ seriesId: 'ser_1' });
    expect(
      ApproveSeriesPlanInputSchema.parse({ seriesId: 'ser_1', note: 'Looks sharp' }),
    ).toEqual({ seriesId: 'ser_1', note: 'Looks sharp' });
    expect(ApproveSeriesPlanOutputSchema.parse({ ok: true, runId: 'run_1' })).toEqual({
      ok: true,
      runId: 'run_1',
    });
    expect(
      ReworkSeriesPlanInputSchema.parse({
        seriesId: 'ser_1',
        notes: 'Focus more on 2024 SEC filings',
      }),
    ).toEqual({
      seriesId: 'ser_1',
      notes: 'Focus more on 2024 SEC filings',
    });
    expect(() => ReworkSeriesPlanInputSchema.parse({ seriesId: 'ser_1', notes: '  ' })).toThrow();
    expect(RetrySeriesPlanTaskInputSchema.parse({ seriesId: 'ser_1' })).toEqual({
      seriesId: 'ser_1',
    });
    expect(
      RetrySeriesPlanTaskOutputSchema.parse({
        runId: 'run_1',
        failedTask: 'series.plan.review',
      }),
    ).toEqual({
      runId: 'run_1',
      failedTask: 'series.plan.review',
    });
    expect(SeriesPlanEventsInputSchema.parse({ seriesId: 'ser_1', afterSeq: 2 })).toEqual({
      seriesId: 'ser_1',
      afterSeq: 2,
    });
  });

  it('[REQ-series-011.S1] supports optional failedTask on FailedEventSchema and defines canonical series plan task names', () => {
    expect(SERIES_PLAN_TASK_NAMES).toEqual([
      'series.plan.draft',
      'series.plan.measure',
      'series.plan.review',
      'series.plan.revise',
      'series.plan.materialize',
    ]);

    const parsed = FailedEventSchema.parse({
      type: 'failed',
      runId: 'run_1',
      seq: 5,
      traceId: 'trace_1',
      ts: '2026-11-29T00:00:00.000Z',
      error: 'Model timeout',
      failedTask: 'series.plan.review',
    });
    expect(parsed.failedTask).toBe('series.plan.review');

    const unionParsed = AgentEventSchema.parse(parsed);
    expect(unionParsed.type).toBe('failed');
  });

  it('[REQ-series-001.S6] generates OpenAPI paths for all contract.series procedures', async () => {
    const generator = new OpenAPIGenerator({
      schemaConverters: [new ZodToJsonSchemaConverter()],
    });
    const spec = await generator.generate(contract, {
      info: { title: 'Test', version: '0.0.1' },
    });

    const paths = Object.keys(spec.paths ?? {});
    expect(paths).toContain('/channels/{channelId}/series');
    expect(paths).toContain('/series/{seriesId}');
    expect(paths).toContain('/series/{seriesId}/plan');
    expect(paths).toContain('/series/{seriesId}/plan/approve');
    expect(paths).toContain('/series/{seriesId}/plan/rework');
    expect(paths).toContain('/series/{seriesId}/plan/retry');
    expect(paths).toContain('/series/{seriesId}/plan/events');
  });
});
