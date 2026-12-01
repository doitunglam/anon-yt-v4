import { call, ORPCError } from '@orpc/server';
import { describe, expect, it, vi } from 'vitest';
import type { AgentEvent } from '@aio/agent-events';
import { AssistantNotFoundError } from '../domain/assistant.js';
import { buildOrpcWsRouter } from './ws.adapter.js';

/**
 * The single oRPC WebSocket stack (REQ-ai-support-002 M2, N1): `assistant.stream` is served by the
 * same router as `jobs.cancel`, it yields the run's ordered events, and a missing run answers a
 * `NOT_FOUND` error inside the stream (never a second transport, never a silent empty stream).
 */

function assistantEvent(seq: number, type: AgentEvent['type'], runId = 'run_1', extra = {}) {
  return {
    runId,
    seq,
    type,
    traceId: `t_${runId}`,
    ts: '2026-12-01T00:00:00.000Z',
    ...extra,
  } as AgentEvent;
}

/** Reads a called event-iterator procedure to the end, answering every yielded event. */
async function readStream(iterator: Awaited<ReturnType<typeof call>>): Promise<AgentEvent[]> {
  const events: AgentEvent[] = [];
  for await (const event of iterator as AsyncIterable<AgentEvent>) {
    events.push(event);
  }
  return events;
}

describe('oRPC WebSocket router', () => {
  it('[REQ-ai-support-002.S1] assistant.stream yields the run events in order and closes on the terminal one', async () => {
    const events = [
      assistantEvent(1, 'queued'),
      assistantEvent(2, 'running'),
      assistantEvent(3, 'tool.call', 'run_1', { callId: 'call_1', toolName: 'channel.update' }),
      assistantEvent(4, 'message.delta', 'run_1', { delta: 'Proposed ' }),
      assistantEvent(5, 'completed'),
    ];
    const assistantService = {
      streamRunEvents: vi.fn(async function* () {
        for (const event of events) yield event;
      }),
    };
    const router = buildOrpcWsRouter({
      jobsService: { cancelJob: vi.fn() },
      assistantService,
    });

    const delivered = await readStream(
      await call(router.assistant.stream, { runId: 'run_1', afterSeq: 0 }),
    );

    expect(delivered.map((event) => [event.seq, event.type])).toEqual([
      [1, 'queued'],
      [2, 'running'],
      [3, 'tool.call'],
      [4, 'message.delta'],
      [5, 'completed'],
    ]);
    expect(assistantService.streamRunEvents).toHaveBeenCalledWith(
      { runId: 'run_1', afterSeq: 0 },
      undefined,
    );
  });

  it('[REQ-ai-support-014.S2] assistant.stream of a missing run answers a NOT_FOUND error frame', async () => {
    const assistantService = {
      // The service rethrows inside the handler's guard, the way the app's own guard maps it.
      streamRunEvents: vi.fn(async function* () {
        throw new AssistantNotFoundError('Run run_missing not found');
        yield assistantEvent(1, 'queued');
      }),
    };
    const router = buildOrpcWsRouter({
      jobsService: { cancelJob: vi.fn() },
      assistantService,
    });

    await expect(
      readStream(await call(router.assistant.stream, { runId: 'run_missing' })),
    ).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof ORPCError &&
        error.code === 'NOT_FOUND' &&
        error.message === 'Run run_missing not found',
    );
  });

  it('[REQ-ai-support-002.N1] jobs.cancel stays the only other long-lived procedure on the same stack', async () => {
    const cancelJob = vi.fn(async () => ({ ok: true as const }));
    const router = buildOrpcWsRouter({
      jobsService: { cancelJob },
      assistantService: { streamRunEvents: vi.fn() },
    });

    expect(Object.keys(router).sort()).toEqual(['assistant', 'jobs']);
    expect(Object.keys(router.assistant)).toEqual(['stream']);
    expect(await call(router.jobs.cancel, { runId: 'run_1' })).toEqual({ ok: true });
    expect(cancelJob).toHaveBeenCalledWith({ runId: 'run_1' });
  });
});
