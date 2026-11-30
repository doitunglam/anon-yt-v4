import { useEffect, useMemo, useState } from 'react';
import type { AgentEvent } from '@aio/contract';
import type { AssistantApi } from './types';

/**
 * Streams one assistant run over the single oRPC WebSocket with `afterSeq` resume
 * (REQ-ai-support-002 M2, M5, N2).
 *
 * - Deltas are de-duplicated by `seq`, so a replayed event never doubles text.
 * - Events for another `runId` are ignored.
 * - The loop keeps reconnecting from the last applied `seq` even after an empty stream or a
 *   transient error, until a terminal event arrives or the panel unmounts.
 */

export type AssistantStreamState = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'closed';

export interface UseAssistantStreamResult {
  replyText: string;
  connectionState: AssistantStreamState;
  lastSeq: number | undefined;
}

const TERMINAL_TYPES = new Set(['completed', 'failed', 'cancelled']);

function waitAbortable(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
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

export function useAssistantStream(
  api: AssistantApi,
  runId: string | null | undefined,
  options: { reconnectDelayMs?: number } = {},
): UseAssistantStreamResult {
  const reconnectDelayMs = options.reconnectDelayMs ?? 25;
  const [replyText, setReplyText] = useState('');
  const [connectionState, setConnectionState] = useState<AssistantStreamState>('idle');
  const [lastSeq, setLastSeq] = useState<number | undefined>(undefined);

  useEffect(() => {
    if (!runId) {
      setConnectionState('idle');
      setReplyText('');
      setLastSeq(undefined);
      return;
    }

    const controller = new AbortController();
    // Deduplicate by seq: a replayed event never applies twice, and another run is ignored.
    const seen = new Set<number>();
    let cursor: number | undefined;
    let terminal = false;

    const activeRunId = runId;
    setReplyText('');
    setLastSeq(undefined);
    setConnectionState('connecting');

    async function loop() {
      while (!controller.signal.aborted && !terminal) {
        try {
          const input =
            cursor !== undefined ? { runId: activeRunId, afterSeq: cursor } : { runId: activeRunId };
          const iterator = await api.stream(input, { signal: controller.signal });
          if (controller.signal.aborted) return;
          setConnectionState('connected');

          for await (const event of iterator) {
            if (controller.signal.aborted) return;
            if (event.runId !== runId) continue;
            if (seen.has(event.seq)) continue;
            seen.add(event.seq);
            cursor = cursor === undefined ? event.seq : Math.max(cursor, event.seq);
            setLastSeq(cursor);

            if (event.type === 'message.delta') {
              const delta = (event as { delta: string }).delta;
              // Functional update: accumulate in arrival order without racing React batches.
              setReplyText((previous) => previous + delta);
            }
            if (TERMINAL_TYPES.has(event.type)) {
              terminal = true;
              setConnectionState('closed');
              return;
            }
          }

          // An empty stream that closed on its own still reconnects from the same `afterSeq`.
          if (controller.signal.aborted) return;
          setConnectionState('reconnecting');
        } catch (error) {
          if (controller.signal.aborted) return;
          // A transient reconnect error must not stop the loop.
          setConnectionState('reconnecting');
          void error;
        }
        await waitAbortable(reconnectDelayMs, controller.signal);
      }
    }

    void loop();
    return () => controller.abort();
  }, [api, runId, reconnectDelayMs]);

  return useMemo(
    () => ({ replyText, connectionState, lastSeq }),
    [replyText, connectionState, lastSeq],
  );
}
