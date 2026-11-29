export interface ActionToastMessages {
  pending: string;
  success: string;
  errorPrefix?: string;
}

export interface UseActionToastResult {
  runWithToast: <T>(action: () => Promise<T>, messages: ActionToastMessages) => Promise<T>;
}

export function useActionToast(): UseActionToastResult {
  throw new Error('NotImplemented');
}
