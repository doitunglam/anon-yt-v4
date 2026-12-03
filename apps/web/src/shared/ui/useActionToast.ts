import { useCallback } from 'react';
import { useToastContext, type ToastAction } from './ToastProvider';

export interface ActionToastMessages<T = unknown> {
  pending: string;
  /** The success text, or a function of the action's result when the outcome varies. */
  success: string | ((result: T) => string);
  errorPrefix?: string;
  /** Optional inline action (e.g. `Undo`) displayed once the toast settles to success. */
  action?: ToastAction | ((result: T) => ToastAction | undefined);
}

export interface UseActionToastResult {
  runWithToast: <T>(
    action: () => Promise<T>,
    messages: ActionToastMessages<T>,
    options?: {
      /** Optional handler for errors. Receives the error and can return a custom error message.
       *  If provided, the handler is responsible for any side effects (e.g., refresh) and the
       *  returned string becomes the error toast message. If it throws, the original error is used.
       */
      onError?: (error: unknown) => Promise<string> | string;
    },
  ) => Promise<T>;
  /**
   * The server's reason for a rejected action, as a toast shows it (REQ-channel-015 M3). Pure, so a
   * test can pin the mapping without a mounted provider.
   */
  toastReason: (error: unknown) => string;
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
 * The reason a toast shows for a failed action: `<server reason>`.
 *
 * A rejected input is answered with one shared envelope — `BAD_REQUEST`, message
 * `"Input validation failed"`, and the rule that was broken under `data.issues` — so the first
 * issue's message is the reason the owner needs (`"Description must be lean (at most 3 sentences and
 * 500 characters)"`). Any other error keeps its own message, and an error without one is reported
 * as unexpected (REQ-channel-015 M3, N1).
 */
export function toastReason(error: unknown): string {
  const issue = firstIssueMessage(error);
  if (issue !== null) {
    return issue;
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
  const { addToast, updateToast } = useToastContext();

  const runWithToast = useCallback(
    async <T>(
      action: () => Promise<T>,
      messages: ActionToastMessages<T>,
      options?: {
        onError?: (error: unknown) => Promise<string> | string;
      },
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
        if (options?.onError) {
          try {
            const customErrorMessage = await options.onError(error);
            updateToast(toastId, 'error', customErrorMessage);
          } catch {
            // If the error handler throws, fall back to the default error message
            const reason = toastReason(error);
            const errorText = messages.errorPrefix
              ? `${messages.errorPrefix}: ${reason}`
              : reason;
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
    [addToast, updateToast],
  );

  return { runWithToast, toastReason };
}
