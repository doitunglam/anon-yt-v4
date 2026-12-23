import { useEffect, useRef, useState } from 'react';
import type { AgentEvent, MoveDetail, MoveVersionDetail } from '@aio/contract';
import { useApi } from '../../../shared/api';
import { liveStepOf, type LiveStep } from '../model/moveDetailModel';

/**
 * The live build of the selected move version (`REQ-playbook-014` M5/M6, `REQ-playbook-ui-004`
 * M2, M5–M7).
 *
 * While the shown version is `building` on a run, the hook follows `playbook.moveEvents` for it and
 * is the one place that knows how the stream behaves:
 *
 * - it keeps the highest seq seen per run id and drops anything at or below it, so a resumed
 *   stream never shows a step twice and a replayed `awaiting_approval` cannot freeze the updates;
 * - an event of another run is never shown: the move is re-read instead;
 * - a stream that closes or throws before a terminal event (a first subscribe that throws
 *   included) reconnects after the highest seq with backoff from 250 ms doubling to 5 s, reset only
 *   when a stream delivered an event, and reports `reconnecting` while no stream is open;
 * - it re-reads the move before every reconnect, on `awaiting_approval` and on a terminal event,
 *   so the page follows the server's state; a re-read that still says `building` on the same run
 *   keeps the stream going.
 *
 * Switching versions (or the version leaving `building`) closes the stream and clears its steps at
 * once, so another version's live events are never shown under the selected one (`N4`).
 */

export interface UseMoveEventsStreamResult {
  steps: LiveStep[];
  reconnecting: boolean;
}

const FIRST_DELAY_MS = 250;
const MAX_DELAY_MS = 5000;

export function useMoveEventsStream(
  moveId: string,
  version: MoveVersionDetail | null,
  onServerState: (fresh: MoveDetail) => void,
): UseMoveEventsStreamResult {
  const { client } = useApi();
  const [events, setEvents] = useState<AgentEvent[]>([]);
  const [reconnecting, setReconnecting] = useState(false);

  /** Highest seq seen per run id, kept across the version's state changes. */
  const seenSeqByRun = useRef<Map<string, number>>(new Map());
  // The callback identity changes with the page's state; the stream must not restart for it.
  const serverStateRef = useRef(onServerState);
  serverStateRef.current = onServerState;

  const versionId = version?.id ?? null;
  const building = version?.buildStatus === 'building';
  const activeRunId = version?.activeRunId ?? null;

  useEffect(() => {
    setEvents([]);
    setReconnecting(false);
    if (!building || !activeRunId || !versionId) return undefined;

    const runId = activeRunId;
    const id = versionId;
    const controller = new AbortController();
    const eventsBySeq = new Map<number, AgentEvent>();
    const highestSeq = () => seenSeqByRun.current.get(runId) ?? 0;

    /** Re-reads the move and answers whether this run is still building this version. */
    async function reReadRun(): Promise<boolean> {
      try {
        const fresh = await client.playbook.getMove({ moveId });
        if (controller.signal.aborted) return false;
        serverStateRef.current(fresh);
        const freshVersion = fresh.versions.find((candidate) => candidate.id === id);
        return freshVersion?.buildStatus === 'building' && freshVersion.activeRunId === runId;
      } catch {
        // Keep following while the re-read cannot say otherwise; the next reconnect re-reads.
        return true;
      }
    }

    async function consume(): Promise<void> {
      let delay = FIRST_DELAY_MS;
      while (!controller.signal.aborted) {
        let delivered = false;
        try {
          const afterSeq = highestSeq();
          const iterator = await client.playbook.moveEvents(
            afterSeq > 0 ? { versionId: id, afterSeq } : { versionId: id },
            { signal: controller.signal },
          );
          if (controller.signal.aborted) return;
          setReconnecting(false);

          for await (const event of iterator) {
            if (controller.signal.aborted) return;
            if (event.runId !== runId) {
              await reReadRun();
              continue;
            }
            if (event.seq <= highestSeq()) continue;

            delivered = true;
            seenSeqByRun.current.set(runId, event.seq);
            eventsBySeq.set(event.seq, event);
            setEvents(Array.from(eventsBySeq.values()).sort((a, b) => a.seq - b.seq));

            if (event.type === 'awaiting_approval') {
              const stillBuilding = await reReadRun();
              if (controller.signal.aborted) return;
              // An approve already resumed this run: keep following it.
              if (stillBuilding) continue;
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
  }, [client, moveId, versionId, building, activeRunId]);

  return { steps: events.map(liveStepOf), reconnecting };
}
