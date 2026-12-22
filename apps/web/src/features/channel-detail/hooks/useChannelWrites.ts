import { useCallback, useRef, useState } from 'react';
import { isNotFound } from '../model/channelError';
import type { ChannelDetail } from '@aio/contract';
import { useChannelCache } from '../../../shared/api';
import { useActionToast, type ActionToastMessages } from '../../../shared/ui';

/** The toast copy of one write: its pending line, its settled line, and its error prefix. */
export type WriteMessages<T = unknown> = ActionToastMessages<T>;

/** How one write answers a failure. */
export interface WriteOptions {
  /** Runs after acquiring the write guard but before starting the toast or request. */
  prepare?: () => Promise<boolean>;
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
  /**
   * The same answer read synchronously from the write guard, for event handlers that can run
   * before React re-renders the disabled controls (REQ-channel-018.S3).
   */
  isWritePending: () => boolean;
  /** Shows a confirmed write: a read still in flight was taken before it, so it is dropped. */
  applyUpdatedChannel: (updated: ChannelDetail) => Promise<void>;
  getCachedChannel: () => ChannelDetail | undefined;
  refreshChannel: (channelId?: string) => Promise<ChannelDetail>;
  invalidateChannel: (channelId?: string) => Promise<void>;
  invalidateList: () => Promise<void>;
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
  const cache = useChannelCache();
  const { runWithToast } = useActionToast();

  // One write at a time from this page (REQ-channel-018): while it is pending every write
  // control is disabled and the editor inputs are read-only.
  const writePendingRef = useRef(false);
  const [writePending, setWritePending] = useState(false);

  const applyUpdatedChannel = useCallback(
    (updated: ChannelDetail) => cache.apply(updated.id, updated),
    [cache.apply],
  );
  const getCachedChannel = useCallback(() => cache.get(channelId), [cache.get, channelId]);
  const refreshChannel = useCallback(
    (targetId = channelId) => cache.refresh(targetId),
    [cache.refresh, channelId],
  );
  const invalidateChannel = useCallback(
    (targetId = channelId) => cache.invalidateChannel(targetId),
    [cache.invalidateChannel, channelId],
  );
  const invalidateList = cache.invalidateList;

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
        if (options?.prepare && !(await options.prepare())) return null;
        return { ok: true, value: await runWithToast(action, messages, options) };
      } catch (error) {
        void invalidateChannel();
        if (isNotFound(error)) {
          void invalidateList();
        }
        return { ok: false, error };
      } finally {
        writePendingRef.current = false;
        setWritePending(false);
      }
    },
    [invalidateChannel, invalidateList, runWithToast],
  );

  const isWritePending = useCallback(() => writePendingRef.current, []);

  const runWrite = useCallback(
    async <T>(action: () => Promise<T>, messages: WriteMessages<T>, options?: WriteOptions) => {
      const result = await runAttempt(action, messages, options);
      return result?.ok ? { value: result.value } : undefined;
    },
    [runAttempt],
  );

  return {
    writePending,
    isWritePending,
    applyUpdatedChannel,
    getCachedChannel,
    refreshChannel,
    invalidateChannel,
    invalidateList,
    runWrite,
    runAttempt,
  };
}
