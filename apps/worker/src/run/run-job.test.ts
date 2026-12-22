import type { AgentState, DomainAgentObserver } from '@aio/domain-agent';
import { INTERRUPT } from '@aio/domain-agent';
import type { Job } from 'bullmq';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentEventInput } from './event-store.js';
import { isResumeJob, runResumeJob, runStartJob } from './run-job.js';
import type { RunJobDeps, WorkerRunGraph } from './run-job-types.js';

/**
 * In-memory doubles for one worker job run (docs/testing-guide.md §8): the event store
 * records what the runner emitted, the control listener keeps its cancel handler so a
 * test can publish a cancel, and the graph is a scripted `invoke`. No Redis or Postgres
 * is created anywhere in this file — that is the `.pg.test.ts` layer's job.
 */
function createHarness(
  options: {
    invoke?: (
      input: unknown,
      config: { configurable: { thread_id: string }; signal: AbortSignal },
    ) => Promise<AgentState>;
    latestTraceId?: string | null;
  } = {},
) {
  const events: AgentEventInput[] = [];
  const cancelHandlers = new Map<string, (reason: string) => void>();
  const invoke = vi.fn(
    options.invoke ??
      (async () => ({ finalOutput: 'done', outcome: 'completed' }) as unknown as AgentState),
  );
  const graph: WorkerRunGraph = { invoke };
  const graphFactory = vi.fn<RunJobDeps['graphFactory']>(() => graph);
  const unsubscribeCancel = vi.fn(async () => {});
  const eventStore = {
    ensureRunRow: vi.fn(async () => {}),
    findLatestTraceId: vi.fn(async () => options.latestTraceId ?? null),
    emit: vi.fn(async (input: AgentEventInput) => {
      events.push(input);
      return input;
    }),
  };
  const controlListener = {
    subscribeCancel: vi.fn(async (runId: string, onCancel: (reason: string) => void) => {
      cancelHandlers.set(runId, onCancel);
      return unsubscribeCancel;
    }),
  };
  const logger = { info: vi.fn(), error: vi.fn() };

  const deps: RunJobDeps = {
    eventStore,
    controlListener,
    graphFactory,
    workerId: 'worker-test',
    stepDelayMs: 0,
    logger,
  };

  return {
    deps,
    events,
    invoke,
    graphFactory,
    eventStore,
    controlListener,
    unsubscribeCancel,
    logger,
    /** Publishes a cancel on the run's control channel, as Redis would. */
    cancel(runId: string, reason = 'User cancelled') {
      const handler = cancelHandlers.get(runId);
      if (!handler) {
        throw new Error(`No cancel handler is subscribed for ${runId}`);
      }
      handler(reason);
    },
    types(): string[] {
      return events.map((event) => event.type);
    },
  };
}

function job(name: string, data: unknown): Job {
  return { name, data } as unknown as Job;
}

const startData = {
  kind: 'start' as const,
  runId: 'run-1',
  prompt: 'Summarize the channel brief',
  traceId: 'trace-from-payload',
};

const resumeData = {
  kind: 'resume' as const,
  runId: 'run-1',
  approved: true,
  note: 'Ship it',
  traceId: 'trace-from-payload',
};

describe('worker run-job', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('runs a start job: upserts the run, emits running then completed, and invokes the graph with the prompt', async () => {
    const h = createHarness();

    await runStartJob(h.deps, job('start', startData));

    expect(h.eventStore.ensureRunRow).toHaveBeenCalledWith('run-1', 'Summarize the channel brief');
    expect(h.types()).toEqual(['running', 'completed']);
    expect(h.events[0]).toMatchObject({
      type: 'running',
      runId: 'run-1',
      traceId: 'trace-from-payload',
      workerId: 'worker-test',
    });
    expect(h.events[1]).toMatchObject({
      type: 'completed',
      runId: 'run-1',
      traceId: 'trace-from-payload',
      output: 'done',
    });
    expect(h.invoke).toHaveBeenCalledTimes(1);
    expect(h.invoke.mock.calls[0]?.[0]).toEqual({
      prompt: 'Summarize the channel brief',
    });
    expect(h.invoke.mock.calls[0]?.[1]).toMatchObject({
      configurable: { thread_id: 'run-1' },
    });
    expect(h.unsubscribeCancel).toHaveBeenCalledTimes(1);
  });

  it('runs a resume job: emits resumed then completed and resumes the checkpoint with the owner decision', async () => {
    const h = createHarness();

    await runResumeJob(h.deps, job('resume', resumeData));

    expect(h.eventStore.ensureRunRow).not.toHaveBeenCalled();
    expect(h.types()).toEqual(['resumed', 'completed']);
    expect(h.events[0]).toMatchObject({
      type: 'resumed',
      runId: 'run-1',
      approved: true,
      note: 'Ship it',
    });
    const command = h.invoke.mock.calls[0]?.[0] as {
      lg_name: string;
      resume: { approved: boolean; note: string };
    };
    expect(command.lg_name).toBe('Command');
    expect(command.resume).toEqual({ approved: true, note: 'Ship it' });
  });

  it('interrupts for approval: emits awaiting_approval with the request and completes nothing', async () => {
    const h = createHarness({
      invoke: async () =>
        ({
          [INTERRUPT]: [
            {
              value: {
                interruptId: 'approval-1.0.0-12',
                prompt: 'Approve research (12 words) before drafting final output?',
                summary: 'notes',
                wordCount: 12,
                graphVersion: '1.0.0',
              },
            },
          ],
        }) as unknown as AgentState,
    });

    await runStartJob(h.deps, job('start', startData));

    expect(h.types()).toEqual(['running', 'awaiting_approval']);
    expect(h.events[1]).toMatchObject({
      type: 'awaiting_approval',
      runId: 'run-1',
      prompt: 'Approve research (12 words) before drafting final output?',
      interruptId: 'approval-1.0.0-12',
    });
    expect(h.logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ runId: 'run-1', status: 'awaiting_approval' }),
      'agent run awaiting approval',
    );
  });

  it('cancels an aborted run: emits cancelled with the control-channel reason and not failed', async () => {
    const h = createHarness({
      invoke: async (_input, config) => {
        // Publish the cancel the moment the graph starts, as the API would over Redis.
        h.cancel('run-1', 'Owner pressed Cancel');
        config.signal.throwIfAborted();
        throw new DOMException('Owner pressed Cancel', 'AbortError');
      },
    });

    await runStartJob(h.deps, job('start', startData));

    expect(h.types()).toEqual(['running', 'cancelled']);
    expect(h.events[1]).toMatchObject({
      type: 'cancelled',
      runId: 'run-1',
      reason: 'Owner pressed Cancel',
    });
    expect(h.events.some((event) => event.type === 'failed')).toBe(false);
    expect(h.logger.error).not.toHaveBeenCalled();
  });

  it('rejects an invalid start payload before any event: no run row, no graph call', async () => {
    const h = createHarness();

    await expect(
      runStartJob(h.deps, job('start', { runId: 'run-1', prompt: '' })),
    ).rejects.toThrow();

    expect(h.eventStore.ensureRunRow).not.toHaveBeenCalled();
    expect(h.eventStore.emit).not.toHaveBeenCalled();
    expect(h.graphFactory).not.toHaveBeenCalled();
    expect(h.controlListener.subscribeCancel).not.toHaveBeenCalled();
  });

  it('rejects an invalid resume payload before any event: no graph call', async () => {
    const h = createHarness();

    await expect(runResumeJob(h.deps, job('resume', { runId: 'run-1' }))).rejects.toThrow();

    expect(h.eventStore.emit).not.toHaveBeenCalled();
    expect(h.graphFactory).not.toHaveBeenCalled();
  });

  it('ends a rejected resume at the gate: emits cancelled with the owner note and never completes', async () => {
    const h = createHarness({
      invoke: async () => ({ finalOutput: '', outcome: 'rejected' }) as unknown as AgentState,
    });

    await runResumeJob(
      h.deps,
      job('resume', { ...resumeData, approved: false, note: 'Not needed' }),
    );

    expect(h.types()).toEqual(['resumed', 'cancelled']);
    expect(h.events[1]).toMatchObject({
      type: 'cancelled',
      runId: 'run-1',
      reason: 'Not needed',
    });
  });

  it('fails a run whose graph throws: emits failed, logs the error, and rethrows', async () => {
    const h = createHarness({
      invoke: async () => {
        throw new Error('graph exploded');
      },
    });

    await expect(runStartJob(h.deps, job('start', startData))).rejects.toThrow('graph exploded');

    expect(h.types()).toEqual(['running', 'failed']);
    expect(h.events[1]).toMatchObject({
      type: 'failed',
      runId: 'run-1',
      error: 'graph exploded',
    });
    expect(h.logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ runId: 'run-1', status: 'failed' }),
      'agent run failed',
    );
    expect(h.unsubscribeCancel).toHaveBeenCalledTimes(1);
  });

  it('resolves the trace id from the latest stored event when the payload names none', async () => {
    const h = createHarness({ latestTraceId: 'trace-from-store' });

    await runStartJob(h.deps, job('start', { runId: 'run-1', prompt: 'No trace id here' }));

    expect(h.eventStore.findLatestTraceId).toHaveBeenCalledWith('run-1');
    expect(h.events[0]).toMatchObject({
      type: 'running',
      traceId: 'trace-from-store',
    });
  });

  it('identifies a resume job by queue name or payload kind', () => {
    expect(isResumeJob(job('resume', { runId: 'r' }))).toBe(true);
    expect(isResumeJob(job('agent-job', { kind: 'resume', runId: 'r' }))).toBe(true);
    expect(isResumeJob(job('start', { kind: 'start', runId: 'r' }))).toBe(false);
    expect(isResumeJob(job('agent-job', { runId: 'r' }))).toBe(false);
  });

  it('builds an observer that turns graph activity into run events', async () => {
    let observer: DomainAgentObserver | undefined;
    const h = createHarness();
    h.graphFactory.mockImplementation((nextObserver) => {
      observer = nextObserver;
      return { invoke: h.invoke };
    });

    await runStartJob(h.deps, job('start', startData));
    await observer!.onStep!({ node: 'researcher', detail: 'notes' });
    await observer!.onMessageDelta!({ delta: 'hello' });

    expect(h.events.slice(2)).toEqual([
      {
        type: 'step',
        runId: 'run-1',
        traceId: 'trace-from-payload',
        node: 'researcher',
        detail: 'notes',
      },
      { type: 'message.delta', runId: 'run-1', traceId: 'trace-from-payload', delta: 'hello' },
    ]);
  });
});
