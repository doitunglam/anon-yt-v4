import { useCallback, useEffect, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { outputPlanEquals, type ChannelDetail, type OutputPlan } from '@aio/contract';
import { useApi } from '../../../shared/api';
import { useActionToast } from '../../../shared/ui';
import type { ChannelWrites } from './useChannelWrites';

/** The quiet window after the last passive change before the batch is sent (`RULE-passive-submit`). */
export const PASSIVE_SUBMIT_DEBOUNCE_MS = 250;

export interface PassivePlanCommit {
  /** The unsent (or in-flight) plan of this channel the page shows instead of the cached one. */
  draft: OutputPlan | null;
  /** Applies one passive change to the shown plan now and (re)starts the 250 ms batch timer. */
  edit: (change: (plan: OutputPlan) => OutputPlan) => void;
  /**
   * Sends the waiting batch now and resolves once every batch has settled. Explicit writes await
   * it first so they build on the confirmed plan; `false` when a batch failed.
   */
  flush: () => Promise<boolean>;
  /** Discards edits that have not yet been sent, such as before deleting the channel. */
  discard: () => void;
}

/** One channel's batch: its last server-confirmed channel, the shown plan and edit counters. */
interface Batch {
  channelId: string;
  /** The server-confirmed channel the next request uses as its `basePlan`. */
  base: ChannelDetail;
  /** The plan the page shows; `null` once everything is confirmed. */
  plan: OutputPlan | null;
  /** Bumped by every edit; `sent` is the edit count the last request carried. */
  edits: number;
  sent: number;
  inFlight: Promise<boolean> | null;
  recovering: boolean;
  recoveryEdits: Array<(plan: OutputPlan) => OutputPlan>;
}

/**
 * The channel's passive-submit batch (`RULE-passive-submit`, `docs/ui-guide.md` §13).
 *
 * Step gates, output approvers, the salvage mode and reorders all change only the output plan, so
 * every passive change made within one quiet window becomes ONE `channels.updateOutputPlan` with
 * `basePlan` = the last server-confirmed plan. No pending/success toast and no disabled controls;
 * a failure restores the server state and raises one persistent error toast.
 */
export function usePassivePlanCommit(
  channel: ChannelDetail | undefined,
  writes: ChannelWrites,
): PassivePlanCommit {
  const { orpc } = useApi();
  const { reportError } = useActionToast();
  const updatePlan = useMutation(orpc.channels.updateOutputPlan.mutationOptions());
  const [shown, setShown] = useState<{ channelId: string; plan: OutputPlan } | null>(null);

  const batchRef = useRef<Batch | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const channelRef = useRef(channel);
  channelRef.current = channel;

  const show = useCallback((batch: Batch) => {
    setShown(batch.plan ? { channelId: batch.channelId, plan: batch.plan } : null);
  }, []);

  const recover = useCallback(
    async (batch: Batch): Promise<boolean> => {
      try {
        await writes.invalidateChannel(batch.channelId);
        batch.base = await writes.refreshChannel(batch.channelId);
        if (batch.recoveryEdits.length) {
          batch.plan = batch.recoveryEdits.reduce(
            (plan, edit) => edit(plan),
            batch.base.outputPlan,
          );
          if (batchRef.current === batch) show(batch);
        }
        batch.recovering = false;
        batch.recoveryEdits = [];
        return true;
      } catch {
        // Retain subsequent edits until a fresh server base can be read on a later attempt.
        return false;
      }
    },
    [show, writes],
  );

  const send = useCallback(
    async (batch: Batch): Promise<boolean> => {
      if (batch.recovering && !(await recover(batch))) return false;
      const plan = batch.plan;
      if (!plan || batch.sent === batch.edits) return true;
      const seq = batch.edits;
      batch.sent = seq;
      // Changes that cancel out (on → off inside one window) send nothing.
      if (outputPlanEquals(plan, batch.base.outputPlan)) {
        batch.plan = null;
        if (batchRef.current === batch) show(batch);
        return true;
      }
      let updated: ChannelDetail;
      try {
        updated = await updatePlan.mutateAsync({
          channelId: batch.channelId,
          types: plan.types,
          salvage: plan.salvage,
          basePlan: batch.base.outputPlan,
        });
      } catch (error) {
        batch.plan = null;
        batch.sent = batch.edits;
        batch.recovering = true;
        if (batchRef.current === batch) show(batch);
        reportError(error, 'Could not save changes');
        await recover(batch);
        return false;
      }
      batch.base = updated;
      await writes.applyUpdatedChannel(updated);
      if (batch.edits === seq) batch.plan = null;
      if (batchRef.current === batch) show(batch);
      return true;
    },
    [recover, reportError, show, updatePlan, writes],
  );

  const flushBatch = useCallback(
    async (batch: Batch | null): Promise<boolean> => {
      if (!batch) return true;
      // Settle the request in flight, then send whatever changed meanwhile, until nothing is left.
      for (;;) {
        if (batch.inFlight) {
          if (!(await batch.inFlight)) return false;
          continue;
        }
        if (!batch.plan || batch.sent === batch.edits) return true;
        batch.inFlight = send(batch).finally(() => {
          batch.inFlight = null;
        });
      }
    },
    [send],
  );

  const flush = useCallback(async () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    return flushBatch(batchRef.current);
  }, [flushBatch]);

  const discard = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    const batch = batchRef.current;
    if (!batch) return;
    batch.plan = null;
    batch.sent = batch.edits;
    batch.recoveryEdits = [];
    show(batch);
  }, [show]);

  const sendAfterQuietWindow = useCallback(
    async (batch: Batch) => {
      if (batch.inFlight) await batch.inFlight;
      // A later edit owns a new timer, so this expired window must not send it early.
      if (timerRef.current || !batch.plan || batch.sent === batch.edits) return;
      batch.inFlight = send(batch).finally(() => {
        batch.inFlight = null;
      });
      await batch.inFlight;
    },
    [send],
  );

  const edit = useCallback(
    (change: (plan: OutputPlan) => OutputPlan) => {
      const current = channelRef.current;
      if (!current) return;
      // While another write (a delete, a save) is pending no plan change may start, even when a
      // click lands before the disabled controls re-render (REQ-channel-018.S3).
      if (writes.isWritePending()) return;
      let batch = batchRef.current;
      if (!batch || batch.channelId !== current.id) {
        if (batch) {
          if (timerRef.current) clearTimeout(timerRef.current);
          timerRef.current = null;
          void flushBatch(batch);
        }
        batch = {
          channelId: current.id,
          base: current,
          plan: null,
          edits: 0,
          sent: 0,
          inFlight: null,
          recovering: false,
          recoveryEdits: [],
        };
        batchRef.current = batch;
      }
      // A new batch starts from the latest server state; a running one chains on its own plan.
      if (!batch.plan && !batch.inFlight && !batch.recovering)
        batch.base = writes.getCachedChannel() ?? current;
      if (batch.recovering) batch.recoveryEdits.push(change);
      batch.plan = change(batch.plan ?? batch.base.outputPlan);
      batch.edits += 1;
      show(batch);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        void sendAfterQuietWindow(batch);
      }, PASSIVE_SUBMIT_DEBOUNCE_MS);
    },
    [flushBatch, sendAfterQuietWindow, show, writes],
  );

  // Leaving the page, switching channel or hiding the tab sends the waiting batch at once.
  const flushRef = useRef(flush);
  useEffect(() => {
    flushRef.current = flush;
  }, [flush]);
  const channelId = channel?.id;
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') void flushRef.current();
    };
    const onPageHide = () => {
      void flushRef.current();
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onPageHide);
      if (batchRef.current?.channelId === channelId) void flushRef.current();
    };
  }, [channelId]);

  const draft = shown && channel && shown.channelId === channel.id ? shown.plan : null;
  return { draft, edit, flush, discard };
}
