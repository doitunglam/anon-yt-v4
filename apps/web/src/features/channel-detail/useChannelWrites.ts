import { useCallback, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ChannelDetail } from '@aio/contract';
import { useActionToast, type ActionToastMessages } from '../../shared/ui/useActionToast';

/** The toast copy of one write: its pending line, its settled line, and its error prefix. */
export type WriteMessages<T = unknown> = ActionToastMessages<T>;

function isNotFound(error: unknown): boolean {
  return Boolean(
    error && typeof error === 'object' && (error as { code?: unknown }).code === 'NOT_FOUND',
  );
}

export interface ChannelWrites {
  /** True while a write from this page is in flight (REQ-channel-018 M1). */
  writePending: boolean;
  /** Shows a confirmed write: a read still in flight was taken before it, so it is dropped. */
  applyUpdatedChannel: (updated: ChannelDetail) => Promise<void>;
  /**
   * Runs one owner write with its toast. Returns `undefined` when another write is pending
   * (nothing is sent) or when the write failed; after a failure the page re-reads the server so
   * it shows the server's state, not the attempt.
   */
  runWrite: <T>(
    action: () => Promise<T>,
    messages: WriteMessages<T>,
  ) => Promise<{ value: T } | undefined>;
}

/**
 * The one write path of the detail page (REQ-channel-015, REQ-channel-018).
 *
 * The page sends one write at a time: while one is in flight every control that starts a write is
 * disabled and a second attempt sends nothing. Every write runs through `useActionToast`, so it
 * has a live pending line and settles to success or a persistent error.
 */
export function useChannelWrites(channelId: string): ChannelWrites {
  const queryClient = useQueryClient();
  const { runWithToast } = useActionToast();

  // One write at a time from this page (REQ-channel-018): while it is pending every write
  // control is disabled and the editor inputs are read-only.
  const writePendingRef = useRef(false);
  const [writePending, setWritePending] = useState(false);

  const applyUpdatedChannel = useCallback(
    async (updated: ChannelDetail) => {
      await queryClient.cancelQueries({ queryKey: ['channels', channelId], exact: true });
      queryClient.setQueryData(['channels', channelId], updated);
      void queryClient.invalidateQueries({ queryKey: ['channels'], exact: true });
    },
    [queryClient, channelId],
  );

  const runWrite = useCallback(
    async <T>(action: () => Promise<T>, messages: WriteMessages<T>) => {
      if (writePendingRef.current) return undefined;
      writePendingRef.current = true;
      setWritePending(true);
      try {
        return { value: await runWithToast(action, messages) };
      } catch (error) {
        void queryClient.invalidateQueries({ queryKey: ['channels', channelId], exact: true });
        if (isNotFound(error)) {
          void queryClient.invalidateQueries({ queryKey: ['channels'], exact: true });
        }
        return undefined;
      } finally {
        writePendingRef.current = false;
        setWritePending(false);
      }
    },
    [queryClient, channelId, runWithToast],
  );

  return { writePending, applyUpdatedChannel, runWrite };
}
