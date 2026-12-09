import { useEffect, useRef, useState } from 'react';
import type { AgentEvent, SeriesDetail } from '@aio/contract';
import { useApi } from '../../../shared/api';

/**
 * The live progress of one series plan run (`REQ-series-015` M1–M12, `REQ-series-ui-005`).
 *
 * While the shown series is `drafting`, the hook follows its `activeRunId` over
 * `series.planEvents`, and it is the one place that knows how a stream behaves:
 *
 * - it keeps the highest seq it has seen per run id (M9) and drops anything at or below it, so a
 *   resumed stream can never show a step twice (M10, N3);
 * - it ignores an event of another run: nothing of it is shown or counted, and the series is
 *   re-read instead (M12, N2, N7);
 * - a stream that closes or throws before the terminal event, and a first subscribe that throws,
 *   reconnect for the same run after the highest seq with backoff (250 ms doubling to 5 s) that
 *   resets only when a stream delivered an event (M4, N6), reporting `reconnecting` while no stream
 *   is open (M8);
 * - it re-reads the series before every reconnect and on `awaiting_approval`, so the page follows
 *   the server's state instead of the stream's assumption (M1, M11).
 */

/** One step of the live run, as the activity zone renders it. */
export interface LiveStep {
  seq: number;
  node: string;
  detail?: string;
}

export interface UseSeriesLiveRunResult {
  /** The `step` events of the followed run, in seq order, never twice. */
  steps: LiveStep[];
  /** True between a closed or failed stream and the next open one (`REQ-series-015` M8). */
  reconnecting: boolean;
}

const FIRST_DELAY_MS = 250;
const MAX_DELAY_MS = 5000;

function stepsOf(events: ReadonlyArray<AgentEvent>): LiveStep[] {
  return events
    .filter((event): event is Extract<AgentEvent, { type: 'step' }> => event.type === 'step')
    .map((event) => ({
      seq: event.seq,
      node: event.node,
      ...(event.detail ? { detail: event.detail } : {}),
    }));
}

export function useSeriesLiveRun(
  series: SeriesDetail | undefined,
  onServerState: (fresh: SeriesDetail) => void,
): UseSeriesLiveRunResult {
  const { client } = useApi();
  const [liveEvents, setLiveEvents] = useState<AgentEvent[]>([]);
  const [reconnecting, setReconnecting] = useState(false);

  /** Highest seq seen per run id, kept across the series' state changes (M9). */
  const seenSeqByRun = useRef<Map<string, number>>(new Map());
  // The callback identity changes with the page's state; the stream must not restart for it.
  const serverStateRef = useRef(onServerState);
  serverStateRef.current = onServerState;
  /** The series/run whose events the list holds, so a new run starts from an empty list. */
  const followedKey = useRef<string | null>(null);

  const isDrafting = series?.planStatus === 'drafting';
  const activeRunId = series?.activeRunId ?? null;
  const seriesId = series?.id ?? null;

  useEffect(() => {
    /*
     * The steps belong to one run, not to the drafting state: once the run reaches `proposed` they
     * stay on the page as the record of what it did (`REQ-series-015` S9 asserts the reconnect
     * showed none of them twice). They are cleared only when the followed run changes.
     */
    const runKey = `${seriesId ?? ''}:${activeRunId ?? ''}`;
    if (followedKey.current !== runKey) {
      followedKey.current = runKey;
      setLiveEvents([]);
    }
    setReconnecting(false);
    if (!isDrafting || !activeRunId || !seriesId) return undefined;

    const runId = activeRunId;
    const id = seriesId;
    const controller = new AbortController();
    const eventsBySeq = new Map<number, AgentEvent>();
    const highestSeq = () => seenSeqByRun.current.get(runId) ?? 0;

    /** Re-reads the series and answers whether this run is still the drafting one (M1, M11, M12). */
    async function reReadRun(): Promise<boolean> {
      try {
        const fresh = await client.series.get({ seriesId: id });
        serverStateRef.current(fresh);
        return fresh.planStatus === 'drafting' && fresh.activeRunId === runId;
      } catch {
        // The stream keeps following while the re-read cannot say otherwise; the next reconnect
        // re-reads again (M4).
        return true;
      }
    }

    async function consume(): Promise<void> {
      let delay = FIRST_DELAY_MS;
      while (!controller.signal.aborted) {
        let delivered = false;
        try {
          const afterSeq = highestSeq();
          const iterator = await client.series.planEvents(
            afterSeq > 0 ? { seriesId: id, afterSeq } : { seriesId: id },
            { signal: controller.signal },
          );
          if (controller.signal.aborted) return;
          setReconnecting(false);

          for await (const event of iterator) {
            if (controller.signal.aborted) return;

            if (event.runId !== runId) {
              // Another run's event is never shown under this one (M12, N7); follow the server.
              await reReadRun();
              continue;
            }
            if (event.seq <= highestSeq()) continue;

            delivered = true;
            seenSeqByRun.current.set(runId, event.seq);
            eventsBySeq.set(event.seq, event);
            setLiveEvents(Array.from(eventsBySeq.values()).sort((a, b) => a.seq - b.seq));

            if (event.type === 'awaiting_approval') {
              const stillDrafting = await reReadRun();
              if (controller.signal.aborted) return;
              // An approve already resumed this run: keep following it (M11).
              if (stillDrafting) continue;
              return;
            }

            if (
              event.type === 'completed' ||
              event.type === 'failed' ||
              event.type === 'cancelled'
            ) {
              await reReadRun();
              return;
            }
          }
        } catch {
          if (controller.signal.aborted) return;
        }

        if (controller.signal.aborted) return;
        // The wait resets only after a stream delivered an event (M4): an empty open/close keeps
        // backing off (N6).
        if (delivered) delay = FIRST_DELAY_MS;
        if (!(await reReadRun())) return;
        if (controller.signal.aborted) return;
        setReconnecting(true);
        await new Promise((resolve) => setTimeout(resolve, delay));
        delay = Math.min(delay * 2, MAX_DELAY_MS);
      }
    }

    void consume();
    return () => controller.abort();
  }, [client, seriesId, isDrafting, activeRunId]);

  return { steps: stepsOf(liveEvents), reconnecting };
}
