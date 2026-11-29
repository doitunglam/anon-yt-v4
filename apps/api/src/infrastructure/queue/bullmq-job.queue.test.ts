import { SERIES_PLAN_RESUME_JOB } from '@aio/agent-events';
import { Queue } from 'bullmq';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BullMqJobQueue } from './bullmq-job.queue.js';

describe('BullMqJobQueue series-plan resume deduplication (B1)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('passes a deterministic jobId per runId when enqueueing series-plan:resume', async () => {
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
});
