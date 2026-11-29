import { SERIES_PLAN_START_JOB, type AgentEvent } from '@aio/agent-events';
import { MemorySaver, SERIES_PLAN_DEFAULT_CHECKLIST } from '@aio/domain-agent';
import { describe, expect, it, vi } from 'vitest';
import {
  executeSeriesPlanJob,
  type EmitSeriesPlanEventInput,
  type SeriesPlanEventEmitter,
} from './series-plan-handler.js';
import type { SeriesPlanStorePort } from './series-plan-store.js';

describe('worker series-plan cancellation (N2)', () => {
  it('resets series planStatus via markCancelled and emits cancelled when aborted mid-draft', async () => {
    const emitted: EmitSeriesPlanEventInput[] = [];
    let seq = 1;
    const eventEmitter: SeriesPlanEventEmitter = {
      emit: vi.fn(async (event) => {
        emitted.push(event);
        return {
          ...event,
          seq: seq++,
          ts: '2026-11-29T00:00:00.000Z',
        } as AgentEvent;
      }),
    };

    const markCancelled = vi.fn(async () => {});
    const seriesStore: SeriesPlanStorePort = {
      saveDraft: vi.fn(async () => {}),
      markProposed: vi.fn(async () => {}),
      approveAndMaterializeEpisodes: vi.fn(async () => {}),
      markFailed: vi.fn(async () => {}),
      clearFailure: vi.fn(async () => {}),
      markCancelled,
    };

    const controller = new AbortController();
    controller.abort('User cancelled');

    await executeSeriesPlanJob(
      {
        kind: SERIES_PLAN_START_JOB,
        runId: 'run_cancel',
        seriesId: 'ser_cancel',
        channelId: 'ch_1',
        title: 'Cancelled Series',
        topic: 'Topic',
        episodeCount: 3,
        channelBrief: 'Channel: Anon Analyst',
        customFields: {},
        planBrief: 'Plan brief',
        checklist: [...SERIES_PLAN_DEFAULT_CHECKLIST],
        approver: 'owner',
        mode: 'initial',
        lockedEpisodes: [],
        maxRounds: 3,
        traceId: 'trace_1',
      },
      {
        checkpointer: new MemorySaver(),
        eventEmitter,
        seriesStore,
        workerId: 'worker_1',
        signal: controller.signal,
      },
    );

    expect(markCancelled).toHaveBeenCalledWith('ser_cancel');
    expect(emitted).toContainEqual(
      expect.objectContaining({
        type: 'cancelled',
        runId: 'run_cancel',
      }),
    );
  });
});
