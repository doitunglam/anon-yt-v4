import type { AgentEvent, RunControlMessage } from '@aio/agent-events';
import { describe, expect, it, vi } from 'vitest';
import {
  AssistantNotFoundError,
  type AssistantJobQueue,
  type AssistantRepository,
  deriveUnderstoodRequest,
} from '../domain/assistant.js';
import type { EventBus, RunRepository } from '../domain/ports.js';
import type { Run } from '../domain/run.js';
import type { ActionCatalogueService } from './action-catalogue.service.js';
import type { EventBusPort } from './assistant.service.js';
import { AssistantService } from './assistant.service.js';

/**
 * `AssistantService.streamRunEvents` (REQ-ai-support-002 M2, M5, N2) and the `understoodRequest` a
 * turn starts with (REQ-ai-support-003 M1, N1), through the service's required ports.
 */

function event(
  runId: string,
  seq: number,
  type: AgentEvent['type'],
  extra: Record<string, unknown> = {},
): AgentEvent {
  return {
    runId,
    seq,
    type,
    traceId: `t_${runId}`,
    ts: '2026-12-01T00:00:00.000Z',
    ...extra,
  } as AgentEvent;
}

/** A run store whose events are seeded per run, plus a live publish path for the stream. */
function createStreamHarness(options: { runs?: Record<string, Run>; events?: AgentEvent[] } = {}) {
  const runs = new Map<string, Run>(Object.entries(options.runs ?? {}));
  const eventsByRun = new Map<string, AgentEvent[]>();
  for (const stored of options.events ?? []) {
    const list = eventsByRun.get(stored.runId) ?? [];
    list.push(stored);
    eventsByRun.set(stored.runId, list);
  }
  const subscribers = new Map<string, Set<(event: AgentEvent) => void>>();

  const runRepository = {
    createRunWithEvent: vi.fn(async () => {}),
    findById: vi.fn(async (runId: string) => runs.get(runId) ?? null),
    listAll: vi.fn(async () => Array.from(runs.values())),
    listEventsAfter: vi.fn(async (runId: string, afterSeq?: number) => {
      const list = eventsByRun.get(runId) ?? [];
      return afterSeq === undefined ? [...list] : list.filter((ev) => ev.seq > afterSeq);
    }),
    checkHealth: vi.fn(async () => true),
  } as unknown as RunRepository;

  const eventBus: EventBusPort = {
    publishEvent: vi.fn(async () => {}),
    publishControl: vi.fn(async (_message: RunControlMessage) => {}),
    subscribeRunEvents: vi.fn(async (runId, onEvent) => {
      const set = subscribers.get(runId) ?? new Set();
      set.add(onEvent);
      subscribers.set(runId, set);
      return async () => {
        set.delete(onEvent);
      };
    }),
  };

  const service = new AssistantService({
    assistantRepository: {} as AssistantRepository,
    actionCatalogue: {} as ActionCatalogueService,
    assistantJobQueue: {} as AssistantJobQueue,
    eventBus: eventBus as unknown as EventBus,
    runRepository,
    idGenerator: {
      nextTurnId: () => 'turn_1',
      nextRunId: () => 'run_1',
      nextTraceId: () => 'trace_1',
      nextProposalId: () => 'prop_1',
    },
    clock: { now: () => new Date('2026-12-01T00:00:00.000Z') },
  });

  /** Publishes one live event the way the worker's Redis fan-out does. */
  const publish = async (live: AgentEvent): Promise<void> => {
    const list = eventsByRun.get(live.runId) ?? [];
    list.push(live);
    eventsByRun.set(live.runId, list);
    for (const listener of subscribers.get(live.runId) ?? []) listener(live);
  };

  return { service, runRepository, eventBus, publish, runs };
}

/** The next event a raw stream yields (`{ done: false, value }`). */
async function nextOf(
  iterator: AsyncGenerator<AgentEvent, AgentEvent | void, void>,
): Promise<AgentEvent> {
  const next = await iterator.next();
  if (next.done) throw new Error('The stream ended before the expected event');
  return next.value;
}

/** Reads an assistant stream to the end, keeping every yielded event. */
async function readAll(
  iterator: AsyncGenerator<AgentEvent, AgentEvent | void, void>,
): Promise<{ events: AgentEvent[]; returned: AgentEvent | void }> {
  const events: AgentEvent[] = [];
  for (;;) {
    const next = await iterator.next();
    if (next.done) return { events, returned: next.value };
    events.push(next.value);
  }
}

const runRow = (id: string, status: Run['status']): Run => ({
  id,
  status,
  prompt: 'assistant turn',
  createdAt: new Date('2026-12-01T00:00:00.000Z'),
  updatedAt: new Date('2026-12-01T00:00:00.000Z'),
});

describe('AssistantService.streamRunEvents', () => {
  it('[REQ-ai-support-002.S2] replays only seq > afterSeq once, then streams the missed live events in order', async () => {
    const harness = createStreamHarness({
      runs: { run_1: runRow('run_1', 'running') },
      events: [
        event('run_1', 1, 'queued'),
        event('run_1', 2, 'running'),
        event('run_1', 3, 'message.delta', { delta: 'First part. ' }),
        event('run_1', 4, 'message.delta', { delta: 'Second part. ' }),
      ],
    });

    const stream = harness.service.streamRunEvents({ runId: 'run_1', afterSeq: 3 });

    // The missed stored event 4 arrives first, then the terminal live event 5 closes the stream.
    expect(await nextOf(stream)).toEqual(
      event('run_1', 4, 'message.delta', { delta: 'Second part. ' }),
    );
    await harness.publish(event('run_1', 5, 'completed'));
    const result = await readAll(stream);

    expect(result.events.map((event) => event.seq)).toEqual([5]);
    expect(result.events.map((event) => event.type)).toEqual(['completed']);
    // The terminal event is also the iterator's return, so the last frame is the terminal one.
    expect(result.returned).toMatchObject({ runId: 'run_1', seq: 5, type: 'completed' });
    // N2: no seq at or below afterSeq was sent, and nothing was sent twice.
    const seqs = [4, ...result.events.map((event) => event.seq)];
    expect(seqs.every((seq) => seq > 3)).toBe(true);
    expect(new Set(seqs).size).toBe(seqs.length);
  });

  it('[REQ-ai-support-002.S2] never yields an event of another run', async () => {
    const harness = createStreamHarness({
      runs: { run_1: runRow('run_1', 'running'), run_other: runRow('run_other', 'running') },
      events: [event('run_1', 1, 'queued')],
    });

    const stream = harness.service.streamRunEvents({ runId: 'run_1' });
    expect(await nextOf(stream)).toMatchObject({ runId: 'run_1', seq: 1, type: 'queued' });

    // Another run's live events are on their own channel and never reach this stream.
    await harness.publish(event('run_other', 2, 'message.delta', { delta: 'Not mine. ' }));
    await harness.publish(event('run_1', 2, 'completed'));
    const result = await readAll(stream);

    expect(result.events.map((value) => [value.runId, value.seq])).toEqual([['run_1', 2]]);
  });

  it('[REQ-ai-support-002.S5] an empty stream keeps the connection open until the terminal event arrives', async () => {
    const harness = createStreamHarness({ runs: { run_1: runRow('run_1', 'queued') } });

    const stream = harness.service.streamRunEvents({ runId: 'run_1' });
    const first = nextOf(stream);
    // Nothing is stored yet: the stream waits instead of closing on its own.
    await harness.publish(event('run_1', 1, 'queued'));
    expect(await first).toMatchObject({ seq: 1, type: 'queued' });

    await harness.publish(event('run_1', 2, 'completed'));
    const rest = await readAll(stream);
    expect(rest.events.map((value) => value.seq)).toEqual([2]);
    expect(rest.returned).toMatchObject({ seq: 2, type: 'completed' });
  });

  it('[REQ-ai-support-002.S1] a run that ended while the stream was open ends after its stored terminal event', async () => {
    const harness = createStreamHarness({
      runs: { run_1: runRow('run_1', 'running') },
      events: [event('run_1', 1, 'queued'), event('run_1', 2, 'running')],
    });

    const stream = harness.service.streamRunEvents({ runId: 'run_1', afterSeq: 1 });
    expect(await nextOf(stream)).toMatchObject({ seq: 2, type: 'running' });

    // The run finishes without a live publish reaching this subscriber: the stored terminal event
    // is delivered and the stream ends instead of waiting forever.
    harness.runs.get('run_1')!.status = 'completed';
    const finished = harness.runs.get('run_1')!;
    harness.runs.set('run_1', { ...finished, status: 'completed' });
    (
      harness.runRepository.listEventsAfter as unknown as ReturnType<typeof vi.fn>
    ).mockImplementation(async (runId: string, afterSeq?: number) => {
      const list = [
        event('run_1', 1, 'queued'),
        event('run_1', 2, 'running'),
        event('run_1', 3, 'completed'),
      ];
      return afterSeq === undefined ? list : list.filter((value) => value.seq > afterSeq);
    });

    const result = await readAll(stream);
    expect(result.events.map((value) => value.seq)).toEqual([3]);
    // A stored terminal event is delivered once and then ends the stream (N2).
    expect(result.returned).toBeUndefined();
  });

  it('[REQ-ai-support-014.S2] an unknown run answers NOT_FOUND before any event', async () => {
    const harness = createStreamHarness();
    const stream = harness.service.streamRunEvents({ runId: 'run_missing' });

    await expect(stream.next()).rejects.toBeInstanceOf(AssistantNotFoundError);
    await expect(harness.service.streamRunEvents({ runId: 'run_missing' }).next()).rejects.toThrow(
      'Run run_missing not found',
    );
  });
});

describe('deriveUnderstoodRequest', () => {
  it('[REQ-ai-support-003.S1] derives a non-empty understood request with the turn mode and target', () => {
    const target = { kind: 'channel' as const, id: 'ch_1', title: 'Macro Watch' };

    expect(
      deriveUnderstoodRequest({
        message: '  Update Macro Watch description  ',
        mode: 'propose',
        selection: target,
      }),
    ).toEqual({
      summary: 'Update Macro Watch description',
      intent: 'channel.update',
      mode: 'propose',
      targetItem: target,
    });
  });

  it('[REQ-ai-support-003.N1] every understood request has a non-empty summary and intent, never a pending placeholder', () => {
    for (const message of ['', '   ', 'Start the series plan', 'Produce episode 2', 'Delete it']) {
      const understood = deriveUnderstoodRequest({ message, mode: 'yolo' });
      expect(understood.summary.length).toBeGreaterThan(0);
      expect(understood.intent.length).toBeGreaterThan(0);
      expect(understood.intent).not.toBe('pending');
      expect(understood.mode).toBe('yolo');
      expect(understood).not.toHaveProperty('targetItem');
    }
  });
});
