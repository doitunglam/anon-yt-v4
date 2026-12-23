import {
  PLAYBOOK_MOVE_RESUME_JOB,
  PLAYBOOK_MOVE_RETRY_JOB,
  PLAYBOOK_MOVE_START_JOB,
} from '@aio/agent-events';
import { Queue } from 'bullmq';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BullMqJobQueue } from './bullmq-job.queue.js';

describe('BullMqJobQueue playbook-move deterministic jobIds', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('[REQ-playbook-012.S2] passes deterministic jobIds for playbook-move:start, playbook-move:resume, and playbook-move:retry', async () => {
    const addSpy = vi.spyOn(Queue.prototype, 'add').mockResolvedValue({} as never);
    const closeSpy = vi.spyOn(Queue.prototype, 'close').mockResolvedValue();

    const queue = new BullMqJobQueue('redis://127.0.0.1:16379');
    try {
      const startPayload = {
        runId: 'run_pb_det_1',
        moveId: 'move_1',
        versionId: 'mv_1',
        key: 'number-lands',
        name: 'Number Lands',
        versionNumber: 1,
        mode: 'create' as const,
        initialSpec: {
          intent: 'Land one figure.',
          evidenceTypes: ['magnitude' as const],
          useWhen: '',
          avoidWhen: '',
          carries: 'graphic' as const,
          family: 'document' as const,
          slots: [{ name: 'value', material: 'figure' as const, maxChars: 24, required: true }],
          variants: ['default'],
          beats: [
            {
              name: 'land',
              anchor: 'number-spoken' as const,
              timing: 'moderate' as const,
              holdSec: 1.5,
            },
          ],
        },
        checklist: ['Move is general'],
        maxRounds: 3,
      };

      await queue.enqueuePlaybookMoveStart(startPayload);
      await queue.enqueuePlaybookMoveStart(startPayload);

      await queue.enqueuePlaybookMoveResume({
        runId: 'run_pb_det_1',
        moveId: 'move_1',
        versionId: 'mv_1',
        approved: true,
        note: 'Looks good',
      });

      await queue.enqueuePlaybookMoveRetry({
        runId: 'run_pb_det_1',
        moveId: 'move_1',
        versionId: 'mv_1',
        failedTask: 'playbook.move.review',
        retryCount: 1,
      });

      expect(addSpy).toHaveBeenCalledTimes(4);
      expect(addSpy).toHaveBeenNthCalledWith(
        1,
        PLAYBOOK_MOVE_START_JOB,
        expect.objectContaining({ kind: PLAYBOOK_MOVE_START_JOB, runId: 'run_pb_det_1' }),
        { jobId: 'run_pb_det_1-playbook-move-start' },
      );
      expect(addSpy).toHaveBeenNthCalledWith(
        2,
        PLAYBOOK_MOVE_START_JOB,
        expect.objectContaining({ kind: PLAYBOOK_MOVE_START_JOB, runId: 'run_pb_det_1' }),
        { jobId: 'run_pb_det_1-playbook-move-start' },
      );
      expect(addSpy).toHaveBeenNthCalledWith(
        3,
        PLAYBOOK_MOVE_RESUME_JOB,
        expect.objectContaining({ kind: PLAYBOOK_MOVE_RESUME_JOB, runId: 'run_pb_det_1' }),
        { jobId: 'run_pb_det_1-playbook-move-resume' },
      );
      expect(addSpy).toHaveBeenNthCalledWith(
        4,
        PLAYBOOK_MOVE_RETRY_JOB,
        expect.objectContaining({
          kind: PLAYBOOK_MOVE_RETRY_JOB,
          runId: 'run_pb_det_1',
          retryCount: 1,
        }),
        { jobId: 'run_pb_det_1-playbook-move-retry-1' },
      );
    } finally {
      await queue.close();
      expect(closeSpy).toHaveBeenCalled();
    }
  });
});
