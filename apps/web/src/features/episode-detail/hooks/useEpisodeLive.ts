import type { AgentEvent, EpisodeDetail } from '@aio/contract';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useApi } from '../../../shared/api';
import type { EpisodeLiveStep } from '../components/EpisodeActivityZone';

/** The detail query every server read of the page records into. */
export function episodeDetailKey(episodeId: string) {
  return ['episodes', 'detail', episodeId] as const;
}

export function episodeCompositionKey(episodeId: string) {
  return ['episodes', 'composition', episodeId] as const;
}

/** A step event's canonical task name; a legacy payload's `taskName` is still read. */
function stepOf(event: AgentEvent): EpisodeLiveStep | null {
  if (event.type !== 'step') return null;
  const legacy = (event as unknown as { payload?: { taskName?: string } }).payload?.taskName;
  const node = event.node ?? legacy;
  if (!node) return null;
  return { seq: event.seq, node, detail: event.detail };
}

export interface EpisodeLive {
  steps: EpisodeLiveStep[];
  reconnecting: boolean;
}

/**
 * The episode's live state (`REQ-video-ui-004` M2–M5, `REQ-video-018` M6, M7).
 *
 * - While `waiting`, re-reads `episodes.get` every second, so admission turns the page `Producing`
 *   without a reload.
 * - While `producing`, follows `episodes.events` for the active run: resumes with `afterSeq` = the
 *   highest `seq` seen, drops replays at or below it, never shows another run's events (they trigger
 *   a re-read instead), keeps reconnecting with backoff (`250ms` → `5s`, reset only by a stream that
 *   delivered an event) after an empty close or a failed reconnect, and does not stop on a replayed
 *   pre-approve `awaiting_approval` while the server still says `producing`.
 * - `Reconnecting to live updates…` shows from a dropped stream until a reopened one delivers.
 * - Switching episodes or runs clears the previous run's steps.
 */
export function useEpisodeLive(episodeId: string, episode: EpisodeDetail | undefined): EpisodeLive {
  const { client } = useApi();
  const queryClient = useQueryClient();
  const [steps, setSteps] = useState<EpisodeLiveStep[]>([]);
  const [reconnecting, setReconnecting] = useState(false);
  const seenSeqByRun = useRef<Map<string, number>>(new Map());

  const activeRunId = episode?.activeRunId ?? null;
  const isLive = episode?.status === 'producing';
  const isWaiting = episode?.status === 'waiting';

  useEffect(() => {
    if (!isWaiting) return undefined;
    const timer = setInterval(() => {
      void client.episodes.get({ episodeId }).then(
        (fresh) => queryClient.setQueryData(episodeDetailKey(episodeId), fresh),
        () => {
          // A failed poll keeps the current view; the next interval tries again.
        },
      );
    }, 1000);
    return () => clearInterval(timer);
  }, [client, episodeId, isWaiting, queryClient]);

  useEffect(() => {
    seenSeqByRun.current.clear();
    setSteps([]);
    setReconnecting(false);
  }, [episodeId]);

  useEffect(() => {
    if (!isLive || !activeRunId) {
      setSteps([]);
      setReconnecting(false);
      return undefined;
    }

    const runId = activeRunId;
    const controller = new AbortController();
    const stepsBySeq = new Map<number, EpisodeLiveStep>();
    setSteps([]);
    setReconnecting(false);

    const highestSeq = () => seenSeqByRun.current.get(runId) ?? 0;

    async function reRead(): Promise<boolean> {
      try {
        const fresh = await client.episodes.get({ episodeId });
        queryClient.setQueryData(episodeDetailKey(episodeId), fresh);
        return fresh.status === 'producing' && fresh.activeRunId === runId;
      } catch {
        // Keep following while the re-read cannot say otherwise; the next reconnect re-reads.
        return true;
      }
    }

    async function consume(): Promise<void> {
      let delay = 250;
      while (!controller.signal.aborted) {
        let delivered = false;
        try {
          const afterSeq = highestSeq();
          const iterator = await client.episodes.events(
            afterSeq > 0 ? { episodeId, afterSeq } : { episodeId },
            { signal: controller.signal },
          );
          for await (const event of iterator) {
            if (controller.signal.aborted) return;
            if (event.runId !== runId) {
              await reRead();
              continue;
            }
            if (event.seq <= highestSeq()) continue;
            delivered = true;
            // A stream is open once it delivers: the banner clears on its first new event.
            setReconnecting(false);
            seenSeqByRun.current.set(runId, event.seq);
            const step = stepOf(event);
            if (step) {
              stepsBySeq.set(step.seq, step);
              setSteps(Array.from(stepsBySeq.values()).sort((a, b) => a.seq - b.seq));
            }
            if (event.type === 'awaiting_approval') {
              const stillProducing = await reRead();
              if (controller.signal.aborted || !stillProducing) return;
              continue;
            }
            if (event.type === 'completed' || event.type === 'failed' || event.type === 'cancelled') {
              await reRead();
              return;
            }
          }
        } catch {
          if (controller.signal.aborted) return;
        }
        if (controller.signal.aborted) return;
        if (delivered) delay = 250;
        if (!(await reRead())) return;
        if (controller.signal.aborted) return;
        setReconnecting(true);
        await new Promise((resolve) => setTimeout(resolve, delay));
        delay = Math.min(delay * 2, 5000);
      }
    }

    void consume();
    return () => controller.abort();
  }, [client, episodeId, isLive, activeRunId, queryClient]);

  return { steps, reconnecting };
}
