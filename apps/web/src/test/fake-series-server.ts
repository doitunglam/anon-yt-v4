import type { AgentEvent, SeriesDetail } from '@aio/contract';

/**
 * A small in-memory stand-in for the series API whose `planEvents` really replays: it streams the
 * stored events of the series' active run (as it is when the stream opens) with `seq > afterSeq`,
 * then live ones, and ends right after that run's terminal event; `awaiting_approval` does not end
 * it (REQ-series-010 M1, M2). `approvePlan` moves a proposed series to drafting on the same run
 * (REQ-series-008). Tests drive the worker side with `commit()`: the series change and the event
 * land together, like the worker's one transaction (REQ-series-020).
 *
 * `duplicateLastBeforeAfterSeq` re-sends the stored event at `afterSeq` once at the start of a
 * resumed stream, the way an at-least-once SSE delivery can (the page must drop it,
 * REQ-series-015 M10).
 */

const TERMINAL = new Set(['completed', 'failed', 'cancelled']);

type EventInput = { type: string } & Record<string, unknown>;

interface Subscription {
  runId: string;
  input: { seriesId: string; afterSeq?: number };
  queue: AgentEvent[];
  wake: (() => void) | null;
  closed: boolean;
  /** True once every event stored when the stream opened has been handed to the page. */
  replayDone: boolean;
  replayLeft: number;
}

export interface FakeSeriesServer {
  get(): Promise<SeriesDetail>;
  approvePlan(): Promise<{ ok: true; runId: string }>;
  planEvents(
    input: { seriesId: string; afterSeq?: number },
    options?: { signal?: AbortSignal },
  ): Promise<AsyncIterable<AgentEvent>>;
  /** Applies a series change and appends one event to `runId` together. */
  commit(runId: string, event: EventInput, patch?: Partial<SeriesDetail>): AgentEvent;
  series(): SeriesDetail;
  events(runId: string): AgentEvent[];
  subscriptions(): Array<{
    input: { seriesId: string; afterSeq?: number };
    replayDone: boolean;
    closed: boolean;
  }>;
}

export function createFakeSeriesServer(
  initial: SeriesDetail,
  stored: Record<string, EventInput[]> = {},
  options: { duplicateLastBeforeAfterSeq?: boolean } = {},
): FakeSeriesServer {
  let series: SeriesDetail = structuredClone(initial);
  const logs = new Map<string, AgentEvent[]>();
  const subs: Subscription[] = [];

  function append(runId: string, event: EventInput): AgentEvent {
    const log = logs.get(runId) ?? [];
    const full = {
      ...event,
      runId,
      seq: log.length + 1,
      traceId: 't_fake',
      ts: new Date(Date.UTC(2026, 10, 30, 10, 0, log.length + 1)).toISOString(),
    } as unknown as AgentEvent;
    log.push(full);
    logs.set(runId, log);
    return full;
  }

  for (const [runId, list] of Object.entries(stored)) {
    for (const event of list) append(runId, event);
  }

  function deliver(sub: Subscription, event: AgentEvent) {
    if (sub.closed) return;
    sub.queue.push(event);
    const wake = sub.wake;
    sub.wake = null;
    wake?.();
  }

  return {
    async get() {
      return structuredClone(series);
    },

    async approvePlan() {
      const runId = series.activeRunId;
      if (series.planStatus !== 'proposed' || !runId) {
        throw new Error('CONFLICT');
      }
      series = { ...series, planStatus: 'drafting' };
      return { ok: true as const, runId };
    },

    async planEvents(input, opts) {
      const runId = series.activeRunId;
      if (!runId) throw new Error('No active run');
      const afterSeq = input.afterSeq ?? 0;
      const log = logs.get(runId) ?? [];
      const replay = log.filter((e) => e.seq > afterSeq);
      if (options.duplicateLastBeforeAfterSeq && input.afterSeq !== undefined) {
        const dup = log.find((e) => e.seq === input.afterSeq);
        if (dup) replay.unshift(dup);
      }
      const sub: Subscription = {
        runId,
        input: { ...input },
        queue: [...replay],
        wake: null,
        closed: false,
        replayDone: replay.length === 0,
        replayLeft: replay.length,
      };
      subs.push(sub);
      const close = () => {
        sub.closed = true;
        sub.replayDone = true;
        const wake = sub.wake;
        sub.wake = null;
        wake?.();
      };
      opts?.signal?.addEventListener('abort', close);

      async function* stream(): AsyncGenerator<AgentEvent> {
        try {
          for (;;) {
            if (sub.closed) return;
            const next = sub.queue.shift();
            if (!next) {
              await new Promise<void>((resolve) => (sub.wake = resolve));
              continue;
            }
            if (sub.replayLeft > 0) {
              sub.replayLeft -= 1;
              if (sub.replayLeft === 0) sub.replayDone = true;
            }
            yield next;
            if (TERMINAL.has(next.type)) return;
          }
        } finally {
          close();
        }
      }
      return stream();
    },

    commit(runId, event, patch) {
      if (patch) series = { ...series, ...patch };
      const full = append(runId, event);
      for (const sub of subs) if (sub.runId === runId) deliver(sub, full);
      return full;
    },

    series: () => structuredClone(series),
    events: (runId) => [...(logs.get(runId) ?? [])],
    subscriptions: () =>
      subs.map((s) => ({ input: s.input, replayDone: s.replayDone, closed: s.closed })),
  };
}
