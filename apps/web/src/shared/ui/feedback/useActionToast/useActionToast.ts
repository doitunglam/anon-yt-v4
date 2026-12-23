import { useCallback } from 'react';
import { useToastContext, type ToastAction } from '../ToastProvider';

export interface ActionToastMessages<T = unknown> {
  pending: string;
  /** The success text, or a function of the action's result when the outcome varies. */
  success: string | ((result: T) => string);
  errorPrefix?: string;
  /** Optional inline action (e.g. `Undo`) displayed once the toast settles to success. */
  action?: ToastAction | ((result: T) => ToastAction | undefined);
}

export interface ActionToastOptions<T = unknown> {
  quietError?: (error: unknown) => boolean;
  /**
   * Custom error text: receives the error and returns the toast message, or `null` when the failure
   * is already rendered in place after re-reading server state so the pending toast is dismissed
   * instead of duplicating the message (`RULE-explain`). If it throws, the default
   * `<errorPrefix>: <reason>` text is used.
   */
  onError?: (error: unknown) => Promise<string | null> | string | null;
  /**
   * Inspects a resolved result when the API answered normally but the outcome is a failure (for
   * example a `stale` proposal). Returning a non-empty message settles the pending toast as a
   * persistent error while still returning the result to the caller; returning `null` or
   * `undefined` keeps the normal success path.
   */
  resultError?: (result: T) => string | null | undefined;
}

export interface UseActionToastResult {
  runWithToast: <T>(
    action: () => Promise<T>,
    messages: ActionToastMessages<T>,
    options?: ActionToastOptions<T>,
  ) => Promise<T>;
  /**
   * Shows one settled toast with no action behind it, for a follow-up that is not the write itself
   * (`REQ-series-015` M7: the success of a confirmed action and the failure of its re-read are two
   * messages, never one sentence).
   */
  notify: (status: 'success' | 'error', message: string) => void;
  /**
   * The server's reason for a rejected action, as a toast shows it (REQ-channel-015 M3). Pure, so a
   * test can pin the mapping without a mounted provider.
   */
  toastReason: (error: unknown) => string;
  /**
   * One persistent error toast for a write that showed no pending toast: a passive-submit batch
   * (`RULE-passive-submit`) saves quietly and only speaks when it fails.
   */
  reportError: (error: unknown, errorPrefix?: string) => void;
}

/** One validation issue, as the API's shared `BAD_REQUEST` envelope reports it. */
interface ValidationIssue {
  message?: unknown;
}

function firstIssueMessage(error: unknown): string | null {
  if (!error || typeof error !== 'object') {
    return null;
  }
  const { code, data } = error as { code?: unknown; data?: unknown };
  if (code !== 'BAD_REQUEST' || !data || typeof data !== 'object') {
    return null;
  }
  const issues = (data as { issues?: unknown }).issues;
  if (!Array.isArray(issues) || issues.length === 0) {
    return null;
  }
  const [first] = issues as ValidationIssue[];
  return typeof first?.message === 'string' && first.message.trim().length > 0
    ? first.message.trim()
    : null;
}

/**
 * The `message` of a plain JSON error body (`{ code, message }`), which is what the oRPC client keeps
 * under `data.body` when a response is not a full oRPC envelope. A refusal from a gateway, a proxy or
 * a stubbed route must still reach the owner with its own words instead of the envelope's generic
 * `Bad Request` (REQ-series-013 N1).
 */
function plainBodyMessage(error: unknown): string | null {
  if (!error || typeof error !== 'object') {
    return null;
  }
  const body = (error as { data?: { body?: unknown } }).data?.body;
  if (!body || typeof body !== 'object') {
    return null;
  }
  const message = (body as { message?: unknown }).message;
  return typeof message === 'string' && message.trim().length > 0 ? message.trim() : null;
}

/**
 * The reason a toast shows for a failed action: `<server reason>`.
 *
 * A rejected input is answered with one shared envelope — `BAD_REQUEST`, message
 * `"Input validation failed"`, and the rule that was broken under `data.issues` — so the first
 * issue's message is the reason the owner needs (`"Description must be lean (at most 3 sentences and
 * 500 characters)"`). A rejection whose body is a plainer `{ code, message }` (a gateway or a
 * stubbed refusal) still reports its own message: the body the client could not read as an oRPC
 * envelope sits under `data.body`. Any other error keeps its own message, and an error without one
 * is reported as unexpected (REQ-channel-015 M3, N1; REQ-series-013 N1).
 */
export function toastReason(error: unknown): string {
  const issue = firstIssueMessage(error);
  if (issue !== null) {
    return issue;
  }
  const bodyMessage = plainBodyMessage(error);
  if (bodyMessage !== null) {
    return bodyMessage;
  }
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  if (typeof error === 'string' && error.trim().length > 0) {
    return error;
  }
  return 'Unexpected error';
}

export function useActionToast(): UseActionToastResult {
  const { addToast, updateToast, dismissToast } = useToastContext();

  const runWithToast = useCallback(
    async <T>(
      action: () => Promise<T>,
      messages: ActionToastMessages<T>,
      options?: ActionToastOptions<T>,
    ): Promise<T> => {
      const toastId = addToast('pending', messages.pending);
      try {
        const result = await action();
        const failure = options?.resultError?.(result);
        if (failure) {
          updateToast(toastId, 'error', failure);
          return result;
        }
        const success =
          typeof messages.success === 'function' ? messages.success(result) : messages.success;
        const resolvedAction =
          typeof messages.action === 'function' ? messages.action(result) : messages.action;
        updateToast(toastId, 'success', success, resolvedAction);
        return result;
      } catch (error) {
        if (options?.quietError?.(error)) {
          dismissToast(toastId);
        } else if (options?.onError) {
          let errorText: string | null;
          try {
            errorText = await options.onError(error);
          } catch {
            const reason = toastReason(error);
            errorText = messages.errorPrefix ? `${messages.errorPrefix}: ${reason}` : reason;
          }
          if (errorText === null) {
            dismissToast(toastId);
          } else {
            updateToast(toastId, 'error', errorText);
          }
        } else {
          const reason = toastReason(error);
          const errorText = messages.errorPrefix ? `${messages.errorPrefix}: ${reason}` : reason;
          updateToast(toastId, 'error', errorText);
        }
        throw error;
      }
    },
    [addToast, updateToast, dismissToast],
  );

  const notify = useCallback(
    (status: 'success' | 'error', message: string) => {
      addToast(status, message);
    },
    [addToast],
  );

  const reportError = useCallback(
    (error: unknown, errorPrefix?: string) => {
      const reason = toastReason(error);
      addToast('error', errorPrefix ? `${errorPrefix}: ${reason}` : reason);
    },
    [addToast],
  );

  return { runWithToast, notify, toastReason, reportError };
}
