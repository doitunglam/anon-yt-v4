import type { AgentEvent } from '@aio/agent-events';
import type { EventBus, RunRepository } from '../domain/ports.js';
import { isTerminalEvent, isTerminalStatus } from '../domain/run.js';

/** Redis notifications wake the reader; Postgres is the ordered source of truth. */
export async function* streamRunEvents(
  runId: string,
  afterSeq: number | undefined,
  runs: RunRepository,
  bus: EventBus,
  signal?: AbortSignal,
): AsyncGenerator<AgentEvent, void, void> {
  let aborted = signal?.aborted ?? false;
  let dirty = true;
  let notify: (() => void) | null = null;
  const buffered = new Map<number, AgentEvent>();
  const wake = () => {
    dirty = true;
    const resolve = notify;
    notify = null;
    resolve?.();
  };
  const onAbort = () => {
    aborted = true;
    wake();
  };
  signal?.addEventListener('abort', onAbort, { once: true });
  let unsubscribe: (() => Promise<void>) | undefined;
  try {
    unsubscribe = await bus.subscribeRunEvents(runId, (event) => {
      buffered.set(event.seq, event);
      wake();
    });
    let lastSeq = afterSeq ?? 0;
    while (!aborted) {
      if (!dirty) {
        await new Promise<void>((resolve) => {
          notify = resolve;
        });
        continue;
      }
      dirty = false;
      const events = await runs.listEventsAfter(runId, lastSeq);
      for (const event of events) {
        if (aborted) return;
        if (event.seq <= lastSeq) continue;
        lastSeq = event.seq;
        yield event;
        if (isTerminalEvent(event)) return;
      }
      // A notification may arrive during the read. Consume only contiguous buffered events;
      // a gap triggers a fresh ordered read rather than allowing a later event to skip it.
      for (const seq of buffered.keys()) {
        if (seq <= lastSeq) buffered.delete(seq);
      }
      while (buffered.has(lastSeq + 1)) {
        const event = buffered.get(lastSeq + 1)!;
        buffered.delete(event.seq);
        lastSeq = event.seq;
        yield event;
        if (isTerminalEvent(event)) return;
      }
      if (aborted) return;
      const run = await runs.findById(runId);
      if (run && isTerminalStatus(run.status)) {
        // A terminal transaction may have committed between the event query and the status read.
        const remaining = await runs.listEventsAfter(runId, lastSeq);
        if (remaining.length === 0) return;
        dirty = true;
      }
    }
  } finally {
    signal?.removeEventListener('abort', onAbort);
    await unsubscribe?.();
  }
}
