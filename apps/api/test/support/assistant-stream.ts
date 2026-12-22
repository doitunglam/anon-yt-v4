import type { AgentEvent } from '@aio/agent-events';
import { listenForStreams } from './series-sse.js';
import type { ApiE2eApp } from './api-e2e-app.js';

export { listenForStreams } from './series-sse.js';

/** The oRPC error envelope a refused assistant stream carries. */
export interface StreamErrorBody {
  defined?: boolean;
  code: string;
  status: number;
  message: string;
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

function payloadOf(frame: string): Record<string, unknown> | null {
  const data = frame
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice('data:'.length).trimStart())
    .join('\n');
  if (data.length === 0) return null;
  return JSON.parse(data) as Record<string, unknown>;
}

function eventOf(frame: string): AgentEvent | null {
  const payload = payloadOf(frame);
  if (!payload || Array.isArray(payload)) return null;
  return 'type' in payload && typeof payload.type === 'string' ? (payload as AgentEvent) : null;
}

/**
 * An open `assistant.stream` (`GET /assistant/runs/{runId}/stream`), read frame by frame as the
 * API writes it. Nothing here throws on a refused call: `status` and `body` carry what the server
 * answered, so a test states the spec's expectation (`200` and an event stream, or an error frame)
 * and fails on the server's real answer instead of on a reader error.
 */
export interface AssistantStream {
  /** The HTTP status the route answered (the spec's success path is 200). */
  readonly status: number;
  /** The response `Content-Type`. */
  readonly contentType: string;
  /** The parsed JSON body of a non-stream answer (the route is missing or refused). */
  readonly body: unknown;
  /** Every non-event frame the API sent (the oRPC error envelope of a refused stream). */
  readonly errors: Array<Record<string, unknown>>;
  /** Every event delivered so far, in arrival order. */
  readonly received: AgentEvent[];
  /** True once the server closed the stream (or the read failed). */
  readonly ended: boolean;
  /** Resolves with the next unconsumed event, or rejects when the stream ends first. */
  next(timeoutMs?: number): Promise<AgentEvent>;
  /** Resolves with the next unconsumed event of `type`, leaving the others queued. */
  nextOfType(type: AgentEvent['type'], timeoutMs?: number): Promise<AgentEvent>;
  /** Reads until the server closes the stream, answering every event it delivered. */
  readToEnd(timeoutMs?: number): Promise<AgentEvent[]>;
  /** Resolves with the stream's oRPC error envelope (a refused `assistant.stream` call). */
  nextError(timeoutMs?: number): Promise<StreamErrorBody>;
  /** Aborts the request, the way a browser dropping a reloaded page does. */
  drop(): Promise<void>;
}

/**
 * Opens `assistant.stream` for one run (optionally from `afterSeq`) and reads its SSE frames, the
 * oRPC `eventIterator` transport the contract publishes for this route. The reader never throws:
 * a 404 answer (no such route) leaves `status` at 404 and `received` empty, so the test's own
 * `expect(stream.status).toBe(200)` is what fails, for that reason.
 */
export async function openAssistantStream(
  baseUrl: string,
  runId: string,
  options: { afterSeq?: number } = {},
): Promise<AssistantStream> {
  const query = options.afterSeq === undefined ? '' : `?afterSeq=${options.afterSeq}`;
  const controller = new AbortController();
  const response = await fetch(`${baseUrl}/assistant/runs/${runId}/stream${query}`, {
    headers: { accept: 'text/event-stream' },
    signal: controller.signal,
  });
  const contentType = response.headers.get('content-type') ?? '';

  if (!contentType.startsWith('text/event-stream')) {
    const text = await response.text();
    let body: unknown = text;
    try {
      body = JSON.parse(text) as unknown;
    } catch {
      // A non-JSON answer stays as its raw text.
    }
    return {
      status: response.status,
      contentType,
      body,
      errors: [],
      received: [],
      ended: true,
      next() {
        return Promise.reject(
          new Error(
            `assistant.stream answered ${response.status} ${contentType}, not an event stream`,
          ),
        );
      },
      nextOfType(_type, _timeoutMs) {
        return Promise.reject(
          new Error(
            `assistant.stream answered ${response.status} ${contentType}, not an event stream`,
          ),
        );
      },
      readToEnd() {
        return Promise.resolve([]);
      },
      nextError() {
        // A refused (non-stream) answer is the error frame the spec's NOT_FOUND case expects.
        const parsed = body as { code?: unknown; status?: unknown; message?: unknown };
        return Promise.resolve({
          code: typeof parsed?.code === 'string' ? parsed.code : '',
          status: response.status,
          message: typeof parsed?.message === 'string' ? parsed.message : text,
        });
      },
      drop() {
        controller.abort();
        return Promise.resolve();
      },
    };
  }

  const received: AgentEvent[] = [];
  const consumed = new Set<AgentEvent>();
  const errors: Array<Record<string, unknown>> = [];
  const pending: AgentEvent[] = [];
  const waiters: Waiter[] = [];
  let ended = false;
  let failure: Error | null = null;
  let markEnded!: () => void;
  const closed = new Promise<void>((resolve) => (markEnded = resolve));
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
      fail(failure ?? new Error('The assistant stream ended'));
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
    if (ended) return Promise.reject(new Error('The assistant stream ended'));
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
    status: response.status,
    contentType,
    body: null,
    errors,
    received,
    get ended() {
      return ended;
    },
    next(timeoutMs = 5_000) {
      return waitFor(() => true, timeoutMs);
    },
    nextOfType(type, timeoutMs = 5_000) {
      return waitFor((event) => event.type === type, timeoutMs);
    },
    async readToEnd(timeoutMs = 5_000) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timedOut = new Promise<'timeout'>((resolve) => {
        timer = setTimeout(() => resolve('timeout'), timeoutMs);
      });
      const outcome = await Promise.race([closed.then(() => 'closed' as const), timedOut]);
      clearTimeout(timer);
      if (outcome === 'timeout') {
        throw new Error(`The assistant stream stayed open for ${timeoutMs}ms`);
      }
      if (failure) throw failure;
      return received.filter((event) => !consumed.has(event));
    },
    async nextError(timeoutMs = 5_000) {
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
      if (!first) throw new Error('The assistant stream ended without an error frame');
      return first as unknown as StreamErrorBody;
    },
    async drop() {
      controller.abort();
      await reader.cancel().catch(() => undefined);
    },
  };
}

/** A live event the worker publishes on `run:{runId}:events` during an assistant turn. */
export function assistantEvent(
  runId: string,
  seq: number,
  type: AgentEvent['type'],
  extra: Record<string, unknown> = {},
): AgentEvent {
  return {
    runId,
    seq,
    type,
    traceId: 't_live',
    ts: new Date().toISOString(),
    ...extra,
  } as AgentEvent;
}

/** Opens a fresh stream for one run of a booted app (the app must be listening). */
export async function openRunStream(
  e2e: ApiE2eApp,
  runId: string,
  options: { afterSeq?: number } = {},
): Promise<AssistantStream> {
  const baseUrl = await listenForStreams(e2e);
  return openAssistantStream(baseUrl, runId, options);
}
