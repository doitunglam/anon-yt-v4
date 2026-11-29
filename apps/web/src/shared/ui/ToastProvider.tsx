import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

export type ToastStatus = 'pending' | 'success' | 'error';

export interface ToastItem {
  id: string;
  status: ToastStatus;
  message: string;
}

export interface ToastContextValue {
  addToast: (status: ToastStatus, message: string) => string;
  updateToast: (id: string, status: ToastStatus, message: string) => void;
  dismissToast: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export interface ToastProviderProps {
  children: ReactNode;
}

const AUTO_DISMISS_MS = 5000;

export function ToastProvider({ children }: ToastProviderProps) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const seqRef = useRef(0);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const clearTimer = useCallback((id: string) => {
    const existing = timersRef.current.get(id);
    if (existing) {
      clearTimeout(existing);
      timersRef.current.delete(id);
    }
  }, []);

  const dismissToast = useCallback(
    (id: string) => {
      clearTimer(id);
      setToasts((prev) => prev.filter((item) => item.id !== id));
    },
    [clearTimer],
  );

  const scheduleDismiss = useCallback(
    (id: string) => {
      clearTimer(id);
      const timer = setTimeout(() => {
        timersRef.current.delete(id);
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, AUTO_DISMISS_MS);
      timersRef.current.set(id, timer);
    },
    [clearTimer],
  );

  const addToast = useCallback(
    (status: ToastStatus, message: string): string => {
      seqRef.current += 1;
      const id = `toast-${seqRef.current}`;
      setToasts((prev) => [...prev, { id, status, message }]);
      if (status === 'success') {
        scheduleDismiss(id);
      }
      return id;
    },
    [scheduleDismiss],
  );

  const updateToast = useCallback(
    (id: string, status: ToastStatus, message: string) => {
      setToasts((prev) =>
        prev.map((item) => (item.id === id ? { ...item, status, message } : item)),
      );
      // Only success toasts dismiss themselves; pending and error toasts stay until settled or
      // dismissed by the owner (REQ-channel-015).
      if (status === 'success') {
        scheduleDismiss(id);
      } else {
        clearTimer(id);
      }
    },
    [clearTimer, scheduleDismiss],
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const value = useMemo<ToastContextValue>(
    () => ({ addToast, updateToast, dismissToast }),
    [addToast, updateToast, dismissToast],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      {toasts.length > 0 && (
        <div className="toast-region" role="status" aria-live="polite">
          {toasts.map((toast) => (
            <div key={toast.id} className={`toast toast--${toast.status}`}>
              <span className="toast__message">{toast.message}</span>
              <button
                type="button"
                className="toast__dismiss"
                aria-label="Dismiss notification"
                onClick={() => dismissToast(toast.id)}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}
    </ToastContext.Provider>
  );
}

export function useToastContext(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useActionToast must be used within a ToastProvider');
  }
  return ctx;
}
