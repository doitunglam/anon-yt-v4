import { describe, expect, it } from 'vitest';
import {
  SERIES_PLAN_RETRY_JOB,
  SeriesPlanJobDataSchema,
  SeriesPlanRetryJobDataSchema,
} from './index.js';

// specs/changes/series REQ-series-011 M5: a retry payload carries the failed attempt's start input
// so a retry of an empty plan thread can run from it.

const START_INPUT = {
  seriesId: 'ser_1',
  channelId: 'ch_1',
  title: 'Hidden Balance Sheets',
  topic: 'Leases',
  episodeCount: 3,
  channelBrief: 'Channel: Anon Analyst',
  customFields: { audience: 'Retail investors' },
  planBrief: 'Plan brief',
  checklist: ['Premise is specific'],
  approver: 'owner',
  mode: 'rework',
  ownerNotes: 'Sharper angle',
  previousPlan: null,
  lockedEpisodes: [],
  maxRounds: 3,
};

const retry = (startInput: unknown) => ({
  kind: SERIES_PLAN_RETRY_JOB,
  runId: 'run_2',
  seriesId: 'ser_1',
  failedTask: 'series.plan.draft',
  threadId: 'run_1',
  startInput,
});

describe('@aio/agent-events series-plan:retry start input', () => {
  it('[REQ-series-011.S7] the retry payload keeps its start input', () => {
    const parsed = SeriesPlanRetryJobDataSchema.parse(retry(START_INPUT)) as Record<
      string,
      unknown
    >;
    expect(parsed.startInput).toEqual(START_INPUT);

    const viaUnion = SeriesPlanJobDataSchema.parse(retry(START_INPUT)) as Record<string, unknown>;
    expect(viaUnion.startInput).toEqual(START_INPUT);

    const { title: _omit, ...withoutTitle } = START_INPUT;
    expect(SeriesPlanRetryJobDataSchema.safeParse(retry(withoutTitle)).success).toBe(false);

    // Still optional: older retry payloads without it stay valid.
    expect(SeriesPlanRetryJobDataSchema.safeParse(retry(undefined)).success).toBe(true);
  });
});
