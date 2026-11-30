import type { AgentEvent } from '@aio/agent-events';
import type { ApiE2eApp } from './api-e2e-app.js';

/**
 * Puts the booted app on an ephemeral port for SSE. Supertest buffers a whole response, so a
 * stream that stays open needs a real socket: `fetch` talks to this listener.
 */
export async function listenForStreams(e2e: ApiE2eApp): Promise<string> {
  const server = e2e.app.getHttpServer() as { listening?: boolean; address?: () => unknown };
  if (!server.listening) {
    await e2e.app.listen(0);
  }
  const address = server.address?.() as { port: number } | null;
  if (!address || typeof address.port !== 'number') {
    throw new Error('The API e2e app is not listening on a port');
  }
  return `http://127.0.0.1:${address.port}`;
}

/** An open `series.planEvents` stream, read frame by frame as the API writes it. */
export interface PlanEventStream {
  /** True once the server closed the stream. */
  readonly ended: boolean;
  /** Every non-event frame the API sent (the oRPC error envelope of a refused stream). */
  readonly errors: Array<Record<string, unknown>>;
  /** Resolves with the next unconsumed event, or rejects when the stream ends first. */
  next(timeoutMs?: number): Promise<AgentEvent>;
  /** Resolves with the next unconsumed event of `type`, leaving the others queued. */
  nextOfType(type: AgentEvent['type'], timeoutMs?: number): Promise<AgentEvent>;
  /** Reads until the server closes the stream, answering every event it delivered. */
  readToEnd(timeoutMs?: number): Promise<AgentEvent[]>;
  /** Resolves with the stream's oRPC error envelope (a refused `planEvents` call). */
  nextError(timeoutMs?: number): Promise<StreamErrorBody>;
  /** Aborts the request, the way a browser dropping a reloaded page does. */
  drop(): Promise<void>;
}

interface Waiter {
  predicate: (event: AgentEvent) => boolean;
  resolve: (event: AgentEvent) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

function parseFrames(buffer: string): { frames: string[]; rest: string } {
  const frames: string[] = [];
  let rest = buffer;
  for (;;) {
    const boundary = rest.indexOf('\n\n');
    if (boundary === -1) return { frames, rest };
    frames.push(rest.slice(0, boundary));
    rest = rest.slice(boundary + 2);
  }
}

function eventOf(frame: string): AgentEvent | null {
  const parsed = payloadOf(frame);
  if (!parsed || Array.isArray(parsed)) return null;
  return 'type' in parsed && typeof parsed.type === 'string' ? (parsed as AgentEvent) : null;
}

function payloadOf(frame: string): Record<string, unknown> | null {
  const data = frame
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice('data:'.length).trimStart())
    .join('\n');
  if (data.length === 0) return null;
  return JSON.parse(data) as Record<string, unknown>;
}

/** The oRPC error envelope a `series.planEvents` stream carries when the call is refused. */
export interface StreamErrorBody {
  defined?: boolean;
  code: string;
  status: number;
  message: string;
}

/**
 * Opens `GET /series/{seriesId}/plan/events` (optionally from `afterSeq`) and reads its SSE
 * frames. The server closes the stream after that run's terminal event.
 */
export async function openPlanEvents(
  baseUrl: string,
  seriesId: string,
  options: { afterSeq?: number; timeoutMs?: number } = {},
): Promise<PlanEventStream> {
  const query = options.afterSeq === undefined ? '' : `?afterSeq=${options.afterSeq}`;
  const controller = new AbortController();
  const response = await fetch(`${baseUrl}/series/${seriesId}/plan/events${query}`, {
    headers: { accept: 'text/event-stream' },
    signal: controller.signal,
  });
  if (response.status !== 200) {
    throw new Error(`planEvents answered ${response.status}`);
  }
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.startsWith('text/event-stream')) {
    throw new Error(`planEvents did not answer an event stream but ${contentType}`);
  }

  const received: AgentEvent[] = [];
  const consumed = new Set<AgentEvent>();
  const errors: Array<Record<string, unknown>> = [];
  const pending: AgentEvent[] = [];
  const waiters: Waiter[] = [];
  let ended = false;
  let failure: Error | null = null;
  /** Resolves once the server closed the stream (or the read failed); never rejects. */
  let markEnded!: () => void;
  const closed = new Promise<void>((resolve) => (markEnded = resolve));
  /** Resolves as soon as an error frame arrives, so a refused stream needs no polling. */
  let markErrored!: () => void;
  const errored = new Promise<void>((resolve) => (markErrored = resolve));

  const fail = (error: Error): void => {
    for (const waiter of waiters.splice(0)) {
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
  };
  const deliver = (event: AgentEvent): void => {
    received.push(event);
    const index = waiters.findIndex((waiter) => waiter.predicate(event));
    if (index === -1) {
      pending.push(event);
      return;
    }
    const waiter = waiters.splice(index, 1)[0]!;
    clearTimeout(waiter.timer);
    waiter.resolve(event);
  };

  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  void (async () => {
    let buffer = '';
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parsed = parseFrames(buffer);
        buffer = parsed.rest;
        for (const frame of parsed.frames) {
          const event = eventOf(frame);
          if (event) {
            deliver(event);
            continue;
          }
          const payload = payloadOf(frame);
          if (payload && typeof payload.code === 'string') {
            errors.push(payload);
            markErrored();
          }
        }
      }
    } catch (error) {
      failure = error instanceof Error ? error : new Error(String(error));
    } finally {
      ended = true;
      markEnded();
      fail(failure ?? new Error('The event stream ended'));
    }
  })();

  function waitFor(
    predicate: (event: AgentEvent) => boolean,
    timeoutMs: number,
  ): Promise<AgentEvent> {
    const index = pending.findIndex(predicate);
    if (index !== -1) {
      const event = pending.splice(index, 1)[0]!;
      consumed.add(event);
      return Promise.resolve(event);
    }
    if (failure) return Promise.reject(failure);
    if (ended) return Promise.reject(new Error('The event stream ended'));
    return new Promise<AgentEvent>((resolve, reject) => {
      const waiter: Waiter = {
        predicate,
        resolve: (event) => {
          consumed.add(event);
          resolve(event);
        },
        reject,
        timer: setTimeout(() => {
          const at = waiters.indexOf(waiter);
          if (at !== -1) waiters.splice(at, 1);
          reject(new Error(`No matching event within ${timeoutMs}ms`));
        }, timeoutMs),
      };
      waiters.push(waiter);
    });
  }

  return {
    get ended() {
      return ended;
    },
    errors,
    next(timeoutMs = 5_000) {
      return waitFor(() => true, timeoutMs);
    },
    nextOfType(type, timeoutMs = 5_000) {
      return waitFor((event) => event.type === type, timeoutMs);
    },
    async readToEnd(timeoutMs = 5_000) {
      // Wait for the server to close the stream instead of sampling `ended` on a timer.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timedOut = new Promise<'timeout'>((resolve) => {
        timer = setTimeout(() => resolve('timeout'), timeoutMs);
      });
      const outcome = await Promise.race([closed.then(() => 'closed' as const), timedOut]);
      clearTimeout(timer);
      if (outcome === 'timeout') {
        throw new Error(`The event stream stayed open for ${timeoutMs}ms`);
      }
      if (failure) throw failure;
      // Every event the caller has not consumed yet, in arrival order.
      return received.filter((event) => !consumed.has(event));
    },
    async nextError(timeoutMs = 5_000) {
      // The first error frame resolves `errored`; a stream that ends first is an error too.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timedOut = new Promise<'timeout'>((resolve) => {
        timer = setTimeout(() => resolve('timeout'), timeoutMs);
      });
      const outcome = await Promise.race([
        errored.then(() => 'error' as const),
        closed.then(() => 'closed' as const),
        timedOut,
      ]);
      clearTimeout(timer);
      if (outcome === 'timeout') throw new Error(`No error frame within ${timeoutMs}ms`);
      const first = errors[0];
      if (!first) throw new Error('The event stream ended without an error frame');
      return first as unknown as StreamErrorBody;
    },
    async drop() {
      controller.abort();
      await reader.cancel().catch(() => undefined);
    },
  };
}
