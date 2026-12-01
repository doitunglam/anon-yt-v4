import {
  createContext,
  use,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  ActionIcon,
  Group,
  Loader,
  MantineContext,
  MantineProvider,
  Paper,
  Text,
} from '@mantine/core';
import { IconX } from '@tabler/icons-react';
import {
  Notifications,
  createNotificationsStore,
  notifications,
  useNotifications,
  type NotificationData,
  type NotificationsStore,
} from '@mantine/notifications';
import { theme } from './theme';
import { TID, UI } from './test-ids';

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

/** A success toast dismisses itself after five seconds; pending and error toasts wait (REQ-channel-015). */
const AUTO_DISMISS_MS = 5000;

const TOAST_COLOR: Record<ToastStatus, string> = {
  pending: 'blue',
  success: 'teal',
  error: 'red',
};

/**
 * The notification payload for one toast state (docs/ui-guide.md §4): it carries the lifecycle in
 * `data-status`, never auto-closes while pending or failed, and closes itself five seconds after it
 * settles into success (REQ-channel-015 M1–M3).
 */
function toastPayload(status: ToastStatus, message: string) {
  return {
    message,
    loading: status === 'pending',
    autoClose: status === 'pending' ? false : status === 'success' ? AUTO_DISMISS_MS : false,
    withCloseButton: false,
    color: TOAST_COLOR[status],
    role: 'presentation' as const,
    'data-status': status,
  };
}

/** The toast body: its message and the labelled dismiss control the registry names. */
function ToastBody({
  notification,
  store,
}: {
  notification: NotificationData;
  store: NotificationsStore;
}) {
  const status = (notification['data-status'] as ToastStatus | undefined) ?? 'pending';

  return (
    <Paper
      data-testid={TID.toastItem}
      data-status={status}
      withBorder
      shadow="xs"
      p="sm"
      radius="md"
      bg="var(--mantine-color-body)"
      w="100%"
    >
      <Group gap="sm" wrap="nowrap" align="center">
        {status === 'pending' ? <Loader size="xs" color={TOAST_COLOR.pending} /> : null}
        <Text
          size="sm"
          c="var(--mantine-color-text)"
          style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}
        >
          {notification.message}
        </Text>
        <ActionIcon
          variant="subtle"
          color="gray"
          size="sm"
          aria-label={UI.toastDismissButton.name}
          onClick={() => {
            if (notification.id) notifications.hide(notification.id, store);
          }}
        >
          <IconX size={16} />
        </ActionIcon>
      </Group>
    </Paper>
  );
}

/**
 * A `MantineProvider` for the toast surface only when nothing above it supplies one.
 *
 * It is required, not a convenience: Storybook applies the preview's decorator list with the
 * *first* entry innermost, so `withFakeApi` (which mounts this `ToastProvider`) ends up **outside**
 * `withMantine`. The toast region renders beside `children` inside this provider, i.e. above the
 * story's `MantineProvider`, and would have no theme without its own. A unit test that mounts
 * `ToastProvider` alone has no ancestor provider either. In the app shell (`main.tsx`) Mantine is
 * genuinely outermost, so the fallback stays inert there and nothing is nested twice.
 */
function ToastMantine({ children }: { children: ReactNode }) {
  if (use(MantineContext) !== null) {
    return <>{children}</>;
  }
  return (
    <MantineProvider theme={theme} defaultColorScheme="auto" env="test">
      {children}
    </MantineProvider>
  );
}

/** The `role="status"` live region every toast is announced in (`UI.toastRegion`). */
function ToastRegion({ store }: { store: NotificationsStore }) {
  return (
    <div role={UI.toastRegion.role} aria-live="polite">
      <Notifications
        store={store}
        withinPortal={false}
        renderNotification={(notification) => (
          <ToastBody notification={notification} store={store} />
        )}
      />
    </div>
  );
}

/**
 * Action feedback for every async mutation (REQ-channel-015, docs/ui-guide.md §4).
 *
 * The provider owns a private `@mantine/notifications` store: `notifications.show` opens the
 * pending toast and `notifications.update` settles that same toast into success or error. Toasts
 * render inside one `role="status"` live region, so an assistive technology announces them and a
 * test reads them all from the same place; the region exists only while at least one toast does.
 *
 * `addToast` / `updateToast` / `dismissToast` keep the public API `useActionToast` and the feature
 * tests already consume. The toast region renders beside `children` inside this provider, so it
 * needs a Mantine provider at that depth: the app shell mounts one outermost and the region finds
 * it, while the Storybook preview nests `ToastProvider` outside `MantineProvider` and a component
 * test renders without one at all — see `ToastMantine`.
 */
export function ToastProvider({ children }: ToastProviderProps) {
  const [store] = useState<NotificationsStore>(() => createNotificationsStore());
  const { notifications: active, queue } = useNotifications(store);
  const hasToasts = active.length + queue.length > 0;

  const addToast = useCallback(
    (status: ToastStatus, message: string): string =>
      notifications.show(toastPayload(status, message), store),
    [store],
  );

  const updateToast = useCallback(
    (id: string, status: ToastStatus, message: string) => {
      notifications.update({ id, ...toastPayload(status, message) }, store);
    },
    [store],
  );

  const dismissToast = useCallback(
    (id: string) => {
      notifications.hide(id, store);
    },
    [store],
  );

  const value = useMemo<ToastContextValue>(
    () => ({ addToast, updateToast, dismissToast }),
    [addToast, updateToast, dismissToast],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      {hasToasts ? (
        <ToastMantine>
          <ToastRegion store={store} />
        </ToastMantine>
      ) : null}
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
