import type { AgentEvent, RunControlMessage } from '@aio/agent-events';
import { describe, expect, it, vi } from 'vitest';
import type {
  Clock,
  EventBus,
  IdGenerator,
  JobQueue,
  RunRepository,
} from '../domain/ports.js';
import { RunNotFoundError, type Run } from '../domain/run.js';
import { JobsService } from './jobs.service.js';

function createMocks() {
  const runs = new Map<string, Run>();
  const eventsByRun = new Map<string, AgentEvent[]>();
  const subscribers = new Map<string, Set<(event: AgentEvent) => void>>();
  const publishedControls: RunControlMessage[] = [];
  const publishedEvents: AgentEvent[] = [];

  const runRepository: RunRepository = {
    createRunWithEvent: vi.fn(async (run, initialEvent) => {
      runs.set(run.id, run);
      eventsByRun.set(run.id, [initialEvent]);
    }),
    findById: vi.fn(async (runId) => runs.get(runId) ?? null),
    listAll: vi.fn(async () => Array.from(runs.values())),
    listEventsAfter: vi.fn(async (runId, afterSeq) => {
      const list = eventsByRun.get(runId) ?? [];
      return afterSeq === undefined
        ? list
        : list.filter((ev) => ev.seq > afterSeq);
    }),
    checkHealth: vi.fn(async () => true),
  };

  const jobQueue: JobQueue = {
    enqueueStart: vi.fn(async () => {}),
    enqueueResume: vi.fn(async () => {}),
  };

  const eventBus: EventBus = {
    publishEvent: vi.fn(async (event) => {
      publishedEvents.push(event);
      for (const listener of subscribers.get(event.runId) ?? []) {
        listener(event);
      }
    }),
    publishControl: vi.fn(async (msg) => {
      publishedControls.push(msg);
    }),
    subscribeRunEvents: vi.fn(async (runId, onEvent) => {
      let set = subscribers.get(runId);
      if (!set) {
        set = new Set();
        subscribers.set(runId, set);
      }
      set.add(onEvent);
      return async () => {
        set.delete(onEvent);
      };
    }),
  };

  const idGenerator: IdGenerator = {
    nextRunId: vi.fn(() => 'run-1'),
    nextTraceId: vi.fn(() => 'trace-1'),
  };

  const fixedDate = new Date('2026-11-29T10:00:00.000Z');
  const clock: Clock = {
    now: vi.fn(() => fixedDate),
  };

  const service = new JobsService({
    runRepository,
    jobQueue,
    eventBus,
    idGenerator,
    clock,
    version: '0.0.1-test',
  });

  return {
    service,
    runs,
    eventsByRun,
    subscribers,
    publishedControls,
    publishedEvents,
    runRepository,
    jobQueue,
    eventBus,
    fixedDate,
  };
}

describe('JobsService', () => {
  it('returns ok health when repository is healthy and degraded otherwise', async () => {
    const { service, runRepository } = createMocks();
    await expect(service.getHealth()).resolves.toEqual({
      status: 'ok',
      version: '0.0.1-test',
    });

    vi.mocked(runRepository.checkHealth).mockResolvedValueOnce(false);
    await expect(service.getHealth()).resolves.toEqual({
      status: 'degraded',
      version: '0.0.1-test',
    });
  });

  it('creates a job, appends queued event, and enqueues BullMQ start job', async () => {
    const { service, runRepository, jobQueue, publishedEvents, fixedDate } =
      createMocks();

    const result = await service.createJob({ prompt: 'Summarize docs' });

    expect(result).toEqual({ runId: 'run-1' });
    expect(runRepository.createRunWithEvent).toHaveBeenCalledWith(
      {
        id: 'run-1',
        status: 'queued',
        prompt: 'Summarize docs',
        createdAt: fixedDate,
        updatedAt: fixedDate,
      },
      {
        runId: 'run-1',
        seq: 1,
        traceId: 'trace-1',
        ts: fixedDate.toISOString(),
        type: 'queued',
      },
    );
    expect(jobQueue.enqueueStart).toHaveBeenCalledWith({
      runId: 'run-1',
      prompt: 'Summarize docs',
      traceId: 'trace-1',
    });
    expect(publishedEvents).toHaveLength(1);
    expect(publishedEvents[0]?.type).toBe('queued');
  });

  it('gets and lists jobs, throwing RunNotFoundError when missing', async () => {
    const { service } = createMocks();

    await expect(service.getJob({ runId: 'missing' })).rejects.toBeInstanceOf(
      RunNotFoundError,
    );

    await service.createJob({ prompt: 'Hello' });

    const job = await service.getJob({ runId: 'run-1' });
    expect(job).toEqual({
      runId: 'run-1',
      status: 'queued',
      prompt: 'Hello',
      createdAt: '2026-11-29T10:00:00.000Z',
      updatedAt: '2026-11-29T10:00:00.000Z',
    });

    const list = await service.listJobs();
    expect(list).toHaveLength(1);
    expect(list[0]?.runId).toBe('run-1');
  });

  it('approves a job by publishing control message and enqueueing resume', async () => {
    const { service, publishedControls, jobQueue } = createMocks();
    await service.createJob({ prompt: 'Need approval' });

    const res = await service.approveJob({
      runId: 'run-1',
      approved: true,
      note: 'looks good',
    });

    expect(res).toEqual({ ok: true });
    expect(publishedControls).toEqual([
      {
        action: 'approve',
        runId: 'run-1',
        approved: true,
        note: 'looks good',
      },
    ]);
    expect(jobQueue.enqueueResume).toHaveBeenCalledWith({
      runId: 'run-1',
      approved: true,
      note: 'looks good',
    });
  });

  it('cancels a job by publishing cancel control message', async () => {
    const { service, publishedControls, jobQueue } = createMocks();
    await service.createJob({ prompt: 'Long task' });

    const res = await service.cancelJob({ runId: 'run-1' });

    expect(res).toEqual({ ok: true });
    expect(publishedControls).toEqual([
      {
        action: 'cancel',
        runId: 'run-1',
      },
    ]);
    expect(jobQueue.enqueueResume).not.toHaveBeenCalled();
  });

  it('streams replayed events after afterSeq, deduplicates live events, and ends on terminal event', async () => {
    const { service, eventsByRun, eventBus, subscribers } = createMocks();
    await service.createJob({ prompt: 'Stream test' });

    eventsByRun.get('run-1')!.push({
      runId: 'run-1',
      seq: 2,
      traceId: 'trace-1',
      ts: '2026-11-29T10:00:01.000Z',
      type: 'running',
    });

    const received: AgentEvent[] = [];
    const streamPromise = (async () => {
      for await (const ev of service.streamJobEvents({
        runId: 'run-1',
        afterSeq: 1,
      })) {
        received.push(ev);
      }
    })();

    // Wait a tick for subscription + replay
    await new Promise((r) => setTimeout(r, 10));

    // Emit duplicate seq 2 (should be skipped) and then live seq 3 + terminal seq 4
    await eventBus.publishEvent({
      runId: 'run-1',
      seq: 2,
      traceId: 'trace-1',
      ts: '2026-11-29T10:00:01.000Z',
      type: 'running',
    });
    await eventBus.publishEvent({
      runId: 'run-1',
      seq: 3,
      traceId: 'trace-1',
      ts: '2026-11-29T10:00:02.000Z',
      type: 'message.delta',
      delta: 'hi',
    });
    await eventBus.publishEvent({
      runId: 'run-1',
      seq: 4,
      traceId: 'trace-1',
      ts: '2026-11-29T10:00:03.000Z',
      type: 'completed',
      output: 'done',
    });

    await streamPromise;

    expect(received.map((e) => [e.seq, e.type])).toEqual([
      [2, 'running'],
      [3, 'message.delta'],
      [4, 'completed'],
    ]);
    // Subscription should be cleaned up
    expect(subscribers.get('run-1')?.size ?? 0).toBe(0);
  });
});
