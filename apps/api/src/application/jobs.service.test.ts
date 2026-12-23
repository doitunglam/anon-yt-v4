import type { AgentEvent, RunControlMessage } from '@aio/agent-events';
import { describe, expect, it, vi } from 'vitest';
import type {
  Clock,
  EventBus,
  IdGenerator,
  JobQueue,
  RunRepository,
} from '../domain/ports.js';
import {
  EpisodeRunManagedOnEpisodePageError,
  RunNotFoundError,
  PlaybookRunManagedOnPlaybookPageError,
  type Run,
} from '../domain/run.js';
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

  it.each<[string, Partial<Run>]>([
    ['episode', { kind: 'episode', episodeId: 'ep_1' }],
    ['series plan', { kind: 'series_plan', seriesId: 'ser_1' }],
    ['playbook move', { kind: 'playbook-move', moveId: 'mv_1' }],
  ])('marks every run but the newest of one %s as replaced', async (_, subject) => {
    const { service, runs } = createMocks();
    const add = (id: string, minute: number, status: Run['status'], extra: Partial<Run>) => {
      const at = new Date(Date.UTC(2026, 10, 29, 9, minute));
      runs.set(id, { id, status, prompt: 'p', createdAt: at, updatedAt: at, ...extra });
    };
    // Stored out of order: age is read from the run, not from its place in the list.
    add('newest', 3, 'cancelled', subject);
    add('oldest', 1, 'failed', subject);
    add('middle', 2, 'failed', subject);
    const otherSubject = Object.fromEntries(
      Object.entries(subject).map(([key, value]) => [key, key === 'kind' ? value : 'other']),
    );
    add('other', 0, 'failed', otherSubject);

    const replaced = (await service.listJobs()).filter((job) => job.replaced);

    expect(replaced.map((job) => job.runId).sort()).toEqual(['middle', 'oldest']);
  });

  it('never marks a run without an episode, series or move as replaced', async () => {
    const { service, runs, fixedDate } = createMocks();
    const later = new Date(fixedDate.getTime() + 60_000);
    for (const [kind, extra] of [
      ['job', {}],
      ['episode', { episodeId: null }],
      ['series_plan', { seriesId: null }],
      ['playbook-move', { moveId: null }],
    ] as const) {
      for (const [age, at] of [fixedDate, later].entries()) {
        const id = `${kind}-${age}`;
        runs.set(id, {
          id,
          kind,
          ...extra,
          status: 'failed',
          prompt: 'p',
          createdAt: at,
          updatedAt: at,
        });
      }
    }

    expect((await service.listJobs()).filter((job) => job.replaced)).toEqual([]);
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

  it('[REQ-playbook-018.S3] refuses to approve or cancel a playbook-move run before publishing a control or queueing a resume', async () => {
    const { service, runs, publishedControls, jobQueue, fixedDate } = createMocks();
    const moveRun: Run = {
      id: 'run-move-1',
      kind: 'playbook-move',
      moveId: 'move_1',
      status: 'awaiting_approval',
      prompt: 'playbook-move:number-lands:v1',
      createdAt: fixedDate,
      updatedAt: fixedDate,
    };
    runs.set(moveRun.id, moveRun);

    // Both generic decisions are refused, and the refusal names the page that owns the run.
    await expect(service.approveJob({ runId: moveRun.id, approved: true })).rejects.toMatchObject({
      name: 'PlaybookRunManagedOnPlaybookPageError',
      runId: moveRun.id,
      message: expect.stringMatching(/playbook/i),
    });
    await expect(service.cancelJob({ runId: moveRun.id })).rejects.toBeInstanceOf(
      PlaybookRunManagedOnPlaybookPageError,
    );

    // Refused before any side effect: nothing reached the worker and the run never moved.
    expect(publishedControls).toEqual([]);
    expect(jobQueue.enqueueResume).not.toHaveBeenCalled();
    expect(runs.get(moveRun.id)?.status).toBe('awaiting_approval');
  });

  it('[REQ-playbook-018.S4] reports the move a playbook-move run belongs to so the job page can link to it', async () => {
    const { service, runs, fixedDate } = createMocks();
    runs.set('run-move-2', {
      id: 'run-move-2',
      kind: 'playbook-move',
      moveId: 'move_2',
      status: 'running',
      prompt: 'playbook-move:mechanism-flow:v2',
      createdAt: fixedDate,
      updatedAt: fixedDate,
    });

    await expect(service.getJob({ runId: 'run-move-2' })).resolves.toMatchObject({
      runId: 'run-move-2',
      kind: 'playbook-move',
      moveId: 'move_2',
    });
  });

  it('[P4-R7] refuses to approve or cancel an episode run before publishing a control or queueing a resume', async () => {
    const { service, runs, publishedControls, jobQueue, fixedDate } = createMocks();
    const episodeRun: Run = {
      id: 'run-episode-1',
      kind: 'episode',
      episodeId: 'ep_1',
      status: 'awaiting_approval',
      prompt: 'episode:ep_1:investigation',
      createdAt: fixedDate,
      updatedAt: fixedDate,
    };
    runs.set(episodeRun.id, episodeRun);

    // Both generic decisions are refused, and the refusal names the page that owns the run.
    await expect(service.approveJob({ runId: episodeRun.id, approved: true })).rejects.toMatchObject({
      name: 'EpisodeRunManagedOnEpisodePageError',
      runId: episodeRun.id,
      message: expect.stringMatching(/episode/i),
    });
    await expect(service.cancelJob({ runId: episodeRun.id })).rejects.toBeInstanceOf(
      EpisodeRunManagedOnEpisodePageError,
    );

    // Refused before any side effect: nothing reached the worker and the run never moved.
    expect(publishedControls).toEqual([]);
    expect(jobQueue.enqueueResume).not.toHaveBeenCalled();
    expect(runs.get(episodeRun.id)?.status).toBe('awaiting_approval');
  });

  it('[P4-R7] reports the episode an episode run belongs to so the job page can link to it', async () => {
    const { service, runs, fixedDate } = createMocks();
    runs.set('run-episode-2', {
      id: 'run-episode-2',
      kind: 'episode',
      episodeId: 'ep_2',
      status: 'running',
      prompt: 'episode:ep_2:script',
      createdAt: fixedDate,
      updatedAt: fixedDate,
    });

    await expect(service.getJob({ runId: 'run-episode-2' })).resolves.toMatchObject({
      runId: 'run-episode-2',
      kind: 'episode',
      episodeId: 'ep_2',
    });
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
