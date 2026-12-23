import { EventEmitter } from 'node:events';
import { createServer, type IncomingMessage } from 'node:http';
import { call, ORPCError } from '@orpc/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WebSocket } from 'ws';
import type { AgentEvent } from '@aio/agent-events';
import type { JobsService } from '../application/jobs.service.js';
import { AssistantNotFoundError } from '../domain/assistant.js';
import { attachOrpcWebSocket, buildOrpcWsRouter } from './ws.adapter.js';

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
      await call(router.assistant!.stream, { runId: 'run_1', afterSeq: 0 }),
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
      readStream(await call(router.assistant!.stream, { runId: 'run_missing' })),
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
    expect(Object.keys(router.assistant!)).toEqual(['stream']);
    expect(await call(router.jobs.cancel, { runId: 'run_1' })).toEqual({ ok: true });
    expect(cancelJob).toHaveBeenCalledWith({ runId: 'run_1' });
  });
});

describe('WebSocket heartbeat', () => {
  afterEach(() => vi.useRealTimers());

  it('[SKEL] pings idle peers, retains responsive peers, and terminates peers missing a pong', async () => {
    vi.useFakeTimers();
    const httpServer = createServer();
    const wss = attachOrpcWebSocket(httpServer, {} as JobsService, '/ws', 25_000);
    const responsive = Object.assign(new EventEmitter(), {
      ping: vi.fn(),
      terminate: vi.fn(),
      addEventListener: vi.fn(),
    });
    const silent = Object.assign(new EventEmitter(), {
      ping: vi.fn(),
      terminate: vi.fn(),
      addEventListener: vi.fn(),
    });
    wss.clients.add(responsive as unknown as WebSocket);
    wss.clients.add(silent as unknown as WebSocket);
    wss.emit('connection', responsive as unknown as WebSocket, {} as IncomingMessage);
    wss.emit('connection', silent as unknown as WebSocket, {} as IncomingMessage);

    await vi.advanceTimersByTimeAsync(25_000);
    expect(responsive.ping).toHaveBeenCalledTimes(1);
    expect(silent.ping).toHaveBeenCalledTimes(1);
    responsive.emit('pong');
    await vi.advanceTimersByTimeAsync(25_000);
    expect(responsive.ping).toHaveBeenCalledTimes(2);
    expect(responsive.terminate).not.toHaveBeenCalled();
    expect(silent.terminate).toHaveBeenCalledTimes(1);
    wss.clients.clear();
    wss.close();
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
