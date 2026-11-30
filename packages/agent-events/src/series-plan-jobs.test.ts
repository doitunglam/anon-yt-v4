import { describe, expect, it } from 'vitest';
import {
  SERIES_PLAN_RESUME_JOB,
  SERIES_PLAN_RETRY_JOB,
  SERIES_PLAN_START_JOB,
  SeriesPlanJobDataSchema,
  SeriesPlanResumeJobDataSchema,
  SeriesPlanRetryJobDataSchema,
  SeriesPlanStartJobDataSchema,
} from './index.js';

describe('@aio/agent-events series-plan jobs', () => {
  it('[REQ-series-010.S5] validates series-plan:start, series-plan:resume, and series-plan:retry BullMQ payloads', () => {
    expect(SERIES_PLAN_START_JOB).toBe('series-plan:start');
    expect(SERIES_PLAN_RESUME_JOB).toBe('series-plan:resume');
    expect(SERIES_PLAN_RETRY_JOB).toBe('series-plan:retry');

    const startPayload = SeriesPlanStartJobDataSchema.parse({
      kind: SERIES_PLAN_START_JOB,
      runId: 'run_1',
      seriesId: 'ser_1',
      channelId: 'ch_1',
      title: 'Hidden Balance Sheets',
      topic: 'Operating leases',
      episodeCount: 4,
      channelBrief: 'Channel: Anon Analyst',
      customFields: { target_audience: 'Retail investors' },
      planBrief: 'Plan a 4-episode finance series',
      checklist: ['Premise is specific'],
      approver: 'owner',
      mode: 'initial',
    });
    expect(startPayload.maxRounds).toBe(3);
    expect(startPayload.lockedEpisodes).toEqual([]);
    expect(SeriesPlanJobDataSchema.parse(startPayload).kind).toBe('series-plan:start');

    const resumePayload = SeriesPlanResumeJobDataSchema.parse({
      kind: SERIES_PLAN_RESUME_JOB,
      runId: 'run_1',
      seriesId: 'ser_1',
      approved: true,
      note: 'Looks sharp',
    });
    expect(SeriesPlanJobDataSchema.parse(resumePayload).kind).toBe('series-plan:resume');

    const retryPayload = SeriesPlanRetryJobDataSchema.parse({
      kind: SERIES_PLAN_RETRY_JOB,
      runId: 'run_1',
      seriesId: 'ser_1',
      failedTask: 'series.plan.review',
    });
    expect(SeriesPlanJobDataSchema.parse(retryPayload).kind).toBe('series-plan:retry');
  });
});
