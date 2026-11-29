import { useCallback } from 'react';
import { useToastContext } from './ToastProvider';

export interface ActionToastMessages<T = unknown> {
  pending: string;
  /** The success text, or a function of the action's result when the outcome varies. */
  success: string | ((result: T) => string);
  errorPrefix?: string;
}

export interface UseActionToastResult {
  runWithToast: <T>(action: () => Promise<T>, messages: ActionToastMessages<T>) => Promise<T>;
}

function extractErrorMessage(error: unknown): string {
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
    async <T>(action: () => Promise<T>, messages: ActionToastMessages<T>): Promise<T> => {
      const toastId = addToast('pending', messages.pending);
      try {
        const result = await action();
        const success =
          typeof messages.success === 'function' ? messages.success(result) : messages.success;
        updateToast(toastId, 'success', success);
        return result;
      } catch (error) {
        const reason = extractErrorMessage(error);
        const errorText = messages.errorPrefix ? `${messages.errorPrefix}: ${reason}` : reason;
        updateToast(toastId, 'error', errorText);
        throw error;
      }
    },
    [addToast, updateToast],
  );

  return { runWithToast };
}
