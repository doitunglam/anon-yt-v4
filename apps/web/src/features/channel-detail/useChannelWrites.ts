import { useCallback, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ChannelDetail } from '@aio/contract';
import { useToastContext } from '../../shared/ui/ToastProvider';
import { toastReason, type ActionToastMessages } from '../../shared/ui/useActionToast';

/** The toast copy of one write: its pending line, its settled line, and its error prefix. */
export type WriteMessages<T = unknown> = ActionToastMessages<T>;

function isNotFound(error: unknown): boolean {
  return Boolean(
    error && typeof error === 'object' && (error as { code?: unknown }).code === 'NOT_FOUND',
  );
}

/** How one write answers a failure. */
export interface WriteOptions {
  /**
   * A failure the caller answers in place (for example a definitions `CONFLICT` the editor turns
   * into `Load latest fields`): its pending toast is dismissed instead of settling to a
   * persistent error, so the owner is not left with a dead-end message.
   */
  quietError?: (error: unknown) => boolean;
}

/** What one attempt through the page's write path answered. */
export type WriteResult<T> = { ok: true; value: T } | { ok: false; error: unknown };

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
    options?: WriteOptions,
  ) => Promise<{ value: T } | undefined>;
  /**
   * The same write, answered with the rejection instead of swallowing it, for an overlay form
   * that maps the server's field errors back onto its inputs (`form.setFieldError`,
   * `RULE-mantine-full`). `null` means another write is pending, so nothing was sent.
   */
  runAttempt: <T>(
    action: () => Promise<T>,
    messages: WriteMessages<T>,
    options?: WriteOptions,
  ) => Promise<WriteResult<T> | null>;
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
  const { addToast, updateToast, dismissToast } = useToastContext();

  /** `useActionToast`'s pending → success / error toast, with the caller's quiet failures. */
  const runWithToast = useCallback(
    async <T>(
      action: () => Promise<T>,
      messages: WriteMessages<T>,
      options?: WriteOptions,
    ): Promise<T> => {
      const toastId = addToast('pending', messages.pending);
      try {
        const result = await action();
        const success =
          typeof messages.success === 'function' ? messages.success(result) : messages.success;
        const resolvedAction =
          typeof messages.action === 'function' ? messages.action(result) : messages.action;
        updateToast(toastId, 'success', success, resolvedAction);
        return result;
      } catch (error) {
        if (options?.quietError?.(error)) {
          dismissToast(toastId);
        } else {
          const reason = toastReason(error);
          updateToast(
            toastId,
            'error',
            messages.errorPrefix ? `${messages.errorPrefix}: ${reason}` : reason,
          );
        }
        throw error;
      }
    },
    [addToast, updateToast, dismissToast],
  );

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

  const runAttempt = useCallback(
    async <T>(
      action: () => Promise<T>,
      messages: WriteMessages<T>,
      options?: WriteOptions,
    ): Promise<WriteResult<T> | null> => {
      if (writePendingRef.current) return null;
      writePendingRef.current = true;
      setWritePending(true);
      try {
        return { ok: true, value: await runWithToast(action, messages, options) };
      } catch (error) {
        void queryClient.invalidateQueries({ queryKey: ['channels', channelId], exact: true });
        if (isNotFound(error)) {
          void queryClient.invalidateQueries({ queryKey: ['channels'], exact: true });
        }
        return { ok: false, error };
      } finally {
        writePendingRef.current = false;
        setWritePending(false);
      }
    },
    [queryClient, channelId, runWithToast],
  );

  const runWrite = useCallback(
    async <T>(action: () => Promise<T>, messages: WriteMessages<T>, options?: WriteOptions) => {
      const result = await runAttempt(action, messages, options);
      return result?.ok ? { value: result.value } : undefined;
    },
    [runAttempt],
  );

  return { writePending, applyUpdatedChannel, runWrite, runAttempt };
}
