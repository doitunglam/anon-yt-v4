import { useEffect, useState } from 'react';
import type { AgentEvent } from '@aio/contract';
import { useApi } from '../../../shared/api';

export type StreamConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'closed' | 'error';

export interface UseJobEventsOptions {
  reconnectDelayMs?: number;
}

export interface UseJobEventsResult {
  events: AgentEvent[];
  connectionState: StreamConnectionState;
  streamError: string | null;
}

function isTerminalEvent(event: AgentEvent): boolean {
  return event.type === 'completed' || event.type === 'failed' || event.type === 'cancelled';
}

function waitAbortable(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export function useJobEvents(
  runId: string,
  options: UseJobEventsOptions = {},
): UseJobEventsResult {
  const { client } = useApi();
  const reconnectDelayMs = options.reconnectDelayMs ?? 1500;

  const [events, setEvents] = useState<AgentEvent[]>([]);
  const [connectionState, setConnectionState] = useState<StreamConnectionState>('connecting');
  const [streamError, setStreamError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const eventsBySeq = new Map<number, AgentEvent>();
    let lastSeq: number | undefined;
    let attempt = 0;

    setEvents([]);
    setConnectionState('connecting');
    setStreamError(null);

    async function consumeLoop() {
      while (!controller.signal.aborted) {
        setConnectionState(attempt === 0 ? 'connecting' : 'reconnecting');
        attempt += 1;

        let reachedTerminal = false;

        try {
          const input = lastSeq !== undefined ? { runId, afterSeq: lastSeq } : { runId };
          const iterator = await client.jobs.events(input, { signal: controller.signal });

          if (controller.signal.aborted) {
            return;
          }

          setConnectionState('connected');
          setStreamError(null);

          for await (const event of iterator) {
            if (controller.signal.aborted) {
              return;
            }
            eventsBySeq.set(event.seq, event);
            lastSeq = lastSeq === undefined ? event.seq : Math.max(lastSeq, event.seq);
            const ordered = Array.from(eventsBySeq.values()).sort((a, b) => a.seq - b.seq);
            setEvents(ordered);

            if (isTerminalEvent(event)) {
              reachedTerminal = true;
            }
          }

          if (controller.signal.aborted) {
            return;
          }

          if (reachedTerminal) {
            setConnectionState('closed');
            return;
          }

          setConnectionState('reconnecting');
        } catch (error) {
          if (controller.signal.aborted) {
            return;
          }
          setStreamError(error instanceof Error ? error.message : 'Event stream disconnected');
          setConnectionState('reconnecting');
        }

        await waitAbortable(reconnectDelayMs, controller.signal);
      }
    }

    void consumeLoop();

    return () => {
      controller.abort();
    };
  }, [client, runId, reconnectDelayMs]);

  return { events, connectionState, streamError };
}
