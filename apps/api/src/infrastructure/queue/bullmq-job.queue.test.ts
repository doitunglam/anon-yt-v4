import {
  SERIES_PLAN_RESUME_JOB,
  SERIES_PLAN_RETRY_JOB,
  SERIES_PLAN_START_JOB,
} from '@aio/agent-events';
import { Queue } from 'bullmq';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BullMqJobQueue } from './bullmq-job.queue.js';

describe('BullMqJobQueue series-plan job ids', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('[REQ-series-017.S9] passes a deterministic jobId per runId when enqueueing series-plan:resume', async () => {
    const addSpy = vi.spyOn(Queue.prototype, 'add').mockResolvedValue({} as never);
    const closeSpy = vi.spyOn(Queue.prototype, 'close').mockResolvedValue();

    const queue = new BullMqJobQueue('redis://127.0.0.1:16379');
    try {
      await queue.enqueueSeriesPlanResume({
        runId: 'run_det_1',
        seriesId: 'ser_1',
        approved: true,
        note: 'First click',
      });
      await queue.enqueueSeriesPlanResume({
        runId: 'run_det_1',
        seriesId: 'ser_1',
        approved: true,
        note: 'Second click',
      });

      expect(addSpy).toHaveBeenCalledTimes(2);
      expect(addSpy).toHaveBeenNthCalledWith(
        1,
        SERIES_PLAN_RESUME_JOB,
        expect.objectContaining({
          kind: SERIES_PLAN_RESUME_JOB,
          runId: 'run_det_1',
          seriesId: 'ser_1',
          approved: true,
        }),
        { jobId: 'run_det_1-series-plan-resume' },
      );
      expect(addSpy).toHaveBeenNthCalledWith(
        2,
        SERIES_PLAN_RESUME_JOB,
        expect.objectContaining({
          kind: SERIES_PLAN_RESUME_JOB,
          runId: 'run_det_1',
        }),
        { jobId: 'run_det_1-series-plan-resume' },
      );
    } finally {
      await queue.close();
      expect(closeSpy).toHaveBeenCalled();
    }
  });

  it('[REQ-series-017.S9] gives start and retry jobs deterministic ids too', async () => {
    const addSpy = vi.spyOn(Queue.prototype, 'add').mockResolvedValue({} as never);
    vi.spyOn(Queue.prototype, 'close').mockResolvedValue();

    const queue = new BullMqJobQueue('redis://127.0.0.1:16379');
    try {
      await queue.enqueueSeriesPlanStart({
        runId: 'run_7',
        seriesId: 'ser_1',
        channelId: 'ch_1',
        title: 'T',
        topic: '',
        episodeCount: 3,
        channelBrief: '',
        customFields: {},
        planBrief: '',
        checklist: ['C1'],
        approver: 'owner',
        mode: 'initial',
        previousPlan: null,
        lockedEpisodes: [],
        maxRounds: 3,
      });
      await queue.enqueueSeriesPlanRetry({
        runId: 'run_7',
        seriesId: 'ser_1',
        failedTask: 'series.plan.review',
        threadId: 'run_6',
      });

      expect(addSpy).toHaveBeenNthCalledWith(
        1,
        SERIES_PLAN_START_JOB,
        expect.objectContaining({ kind: SERIES_PLAN_START_JOB, runId: 'run_7' }),
        expect.objectContaining({ jobId: 'run_7-series-plan-start' }),
      );
      expect(addSpy).toHaveBeenNthCalledWith(
        2,
        SERIES_PLAN_RETRY_JOB,
        expect.objectContaining({ kind: SERIES_PLAN_RETRY_JOB, runId: 'run_7', threadId: 'run_6' }),
        expect.objectContaining({ jobId: 'run_7-series-plan-retry' }),
      );
    } finally {
      await queue.close();
    }
  });
});
