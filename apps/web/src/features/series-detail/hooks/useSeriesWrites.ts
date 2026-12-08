import { useCallback, useRef, useState } from 'react';
import type { SeriesDetail } from '@aio/contract';
import { useApi } from '../../../shared/api';
import { toastReason, useActionToast, type ActionToastMessages } from '../../../shared/ui';

/**
 * The one write path of the Series detail page (`REQ-series-015` M6, M7, M13; `RULE-single-writer`).
 *
 * Every action — basics and fields save, delete, generate, approve, rework, retry — goes through one
 * in-flight lock: while any of them is pending every action control is disabled and a second attempt
 * sends nothing (M6).
 *
 * Each write answers with one `useActionToast` lifecycle (pending → success/error) and then re-reads
 * the series so the page shows the server's state rather than the pre-action one. A failed re-read is
 * reported with its own message — `Refresh failed: <reason>` beside a confirmed success — and is
 * never folded into it, so a confirmed action is never reported as failed (M7, N4). After an action
 * error the page re-reads too, so the server's state (for example `Failed` with `Retry`) replaces the
 * stale one, and a failed re-read is still reported (M13, N8).
 */

export interface WriteMessages {
  pending: string;
  success: string;
  errorPrefix: string;
}

export interface WriteOutcome<T> {
  /** False when the action was refused, or when another write was already pending. */
  ok: boolean;
  /** The action's own result when it succeeded. */
  result?: T;
  /** The server's reason when the action was refused. */
  reason?: string;
}

export interface SeriesWrites {
  /** True while any write from this page is in flight (M6). */
  writePending: boolean;
  /**
   * Runs one write. `refresh: false` skips the follow-up read, for a delete whose series is gone;
   * `quietError: true` dismisses the pending toast instead of settling it, for a caller that shows
   * the server's reason in its own place (an open editor's alert).
   */
  run: <T>(
    action: () => Promise<T>,
    messages: WriteMessages,
    options?: { refresh?: boolean; quietError?: boolean },
  ) => Promise<WriteOutcome<T>>;
}

export interface SeriesWritesOptions {
  seriesId: string;
  /** Applies the state a re-read returned, so the page never keeps an older answer. */
  onServerState: (series: SeriesDetail) => void;
  /** Runs after a confirmed delete, so the page can leave the deleted series. */
  onDeleted?: () => void;
}

export function useSeriesWrites({
  seriesId,
  onServerState,
}: SeriesWritesOptions): SeriesWrites {
  const { client } = useApi();
  const { runWithToast, notify } = useActionToast();

  const pendingRef = useRef(false);
  const [writePending, setWritePending] = useState(false);

  const run = useCallback(
    async <T,>(
      action: () => Promise<T>,
      messages: WriteMessages,
      options: { refresh?: boolean; quietError?: boolean } = {},
    ): Promise<WriteOutcome<T>> => {
      if (pendingRef.current) return { ok: false };
      pendingRef.current = true;
      setWritePending(true);

      /** Re-reads the series; answers the server's reason when that read fails. */
      const refresh = async (): Promise<string | null> => {
        try {
          const fresh = await client.series.get({ seriesId });
          onServerState(fresh);
          return null;
        } catch (error) {
          return toastReason(error);
        }
      };

      const messagesForToast: ActionToastMessages<unknown> = {
        pending: messages.pending,
        success: messages.success,
        errorPrefix: messages.errorPrefix,
      };

      try {
        const settled = await runWithToast(
          async () => {
            const result = await action();
            // M7: a confirmed action stays successful even when this follow-up read fails.
            const refreshReason = options.refresh === false ? null : await refresh();
            return { result, refreshReason };
          },
          messagesForToast,
          options.quietError ? { quietError: () => true } : undefined,
        );
        if (settled.refreshReason !== null) {
          notify('error', `Refresh failed: ${settled.refreshReason}`);
        }
        return { ok: true, result: settled.result };
      } catch (error) {
        // M13: show the server's state after an error, and report a failed re-read separately.
        const reason = toastReason(error);
        if (options.refresh !== false) {
          const refreshReason = await refresh();
          if (refreshReason !== null) notify('error', `Refresh failed: ${refreshReason}`);
        }
        return { ok: false, reason };
      } finally {
        pendingRef.current = false;
        setWritePending(false);
      }
    },
    [client, notify, onServerState, runWithToast, seriesId],
  );

  return { writePending, run };
}
