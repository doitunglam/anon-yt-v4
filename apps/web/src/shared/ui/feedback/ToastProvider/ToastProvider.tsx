import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { ActionIcon, Box, Button, Group, Loader, Paper, Text, ThemeIcon } from '@mantine/core';
import { WarningCircleIcon, ArrowUUpLeftIcon, CheckIcon, XIcon } from '@phosphor-icons/react';
import {
  Notifications,
  createNotificationsStore,
  notifications,
  useNotifications,
  type NotificationData,
  type NotificationsStore,
} from '@mantine/notifications';
import { TID, UI } from '../../lib/test-ids';
import classes from './ToastProvider.module.css';

export type ToastStatus = 'pending' | 'success' | 'error';

export interface ToastAction {
  label: string;
  onClick: () => void;
  /** Minimum auto-dismiss duration when this action is shown (defaults to 6500ms). */
  autoCloseMs?: number;
}

export interface ToastItem {
  id: string;
  status: ToastStatus;
  message: string;
}

export interface ToastContextValue {
  addToast: (status: ToastStatus, message: string, action?: ToastAction) => string;
  updateToast: (id: string, status: ToastStatus, message: string, action?: ToastAction) => void;
  dismissToast: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

/**
 * Where the toast region renders in the DOM: `null` means beside the provider's children, a node
 * means the slot an open dialog or the assistant registers (`ToastSlot.tsx`). From `sm` up the
 * region is painted in the same viewport corner either way.
 */
interface ToastHostValue {
  registerSlot: (node: HTMLElement) => () => void;
  /** Whether any toast is on screen, so a slot returns its dialog to the band when one appears. */
  active: boolean;
}

const ToastHostContext = createContext<ToastHostValue | null>(null);

export interface ToastProviderProps {
  children: ReactNode;
}

/** A success toast dismisses itself after five seconds; pending and error toasts wait (REQ-channel-015). */
const AUTO_DISMISS_MS = 5000;
/** A success toast carrying an action (e.g. Undo) stays longer so the owner can act (REQ-channel-035). */
const AUTO_DISMISS_WITH_ACTION_MS = 6500;

const TOAST_COLOR: Record<ToastStatus, string> = {
  pending: 'cobalt',
  success: 'teal',
  error: 'red',
};

/**
 * The notification payload for one toast state (docs/ui-guide.md §4): it carries the lifecycle in
 * `data-status`, never auto-closes while pending or failed, and closes itself five seconds after it
 * settles into success (REQ-channel-015 M1–M3).
 */
function toastPayload(status: ToastStatus, message: string, action?: ToastAction) {
  const autoClose =
    status === 'pending'
      ? false
      : status === 'success'
        ? action
          ? (action.autoCloseMs ?? AUTO_DISMISS_WITH_ACTION_MS)
          : AUTO_DISMISS_MS
        : false;
  return {
    message,
    loading: status === 'pending',
    autoClose,
    withCloseButton: false,
    color: TOAST_COLOR[status],
    role: 'presentation' as const,
    'data-status': status,
    'data-action-label': action?.label,
  };
}

/**
 * The one visual mark of a toast's lifecycle (docs/ui-guide.md §4, REQ-channel-026.S5): a pending
 * toast carries a `Loader`, a settled success a `CheckIcon`, a failure a `WarningCircleIcon`, and
 * each also takes its own role colour. Text alone made the three states look identical in a
 * screenshot, so the accent and the icon — not the sentence — say which state the owner is in.
 *
 * The icon sits in a `ThemeIcon` of the toast's own role colour, which is what makes the accent part
 * of the toast's own markup (a `--mantine-color-<role>-light` tint plus the role's label colour)
 * rather than something a stylesheet happens to paint.
 */
function ToastStatusMark({ status }: { status: ToastStatus }) {
  if (status === 'pending') {
    return <Loader size="xs" color={TOAST_COLOR.pending} />;
  }
  return (
    <ThemeIcon
      size="sm"
      radius="xl"
      variant="light"
      color={TOAST_COLOR[status]}
      aria-hidden
      data-status-mark={status}
    >
      {status === 'success' ? (
        <CheckIcon size={14} data-icon="check" />
      ) : (
        <WarningCircleIcon size={14} data-icon="warning-circle" />
      )}
    </ThemeIcon>
  );
}

/** The toast body: its status mark, its message and the labelled dismiss control the registry names. */
function ToastBody({
  notification,
  store,
  action,
}: {
  notification: NotificationData;
  store: NotificationsStore;
  action?: ToastAction;
}) {
  const status = (notification['data-status'] as ToastStatus | undefined) ?? 'pending';
  const autoCloseMs = typeof notification.autoClose === 'number' ? notification.autoClose : null;
  // `pauseResetOnHover="notification"` restarts the countdown when the pointer or focus leaves,
  // so the progress line restarts too (a new key replays the CSS animation).
  const [progressCycle, setProgressCycle] = useState(0);
  const restartProgress = () => setProgressCycle((cycle) => cycle + 1);

  return (
    <Paper
      className={classes.toast}
      onMouseLeave={restartProgress}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) restartProgress();
      }}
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
        <ToastStatusMark status={status} />
        <Text size="sm" c="var(--mantine-color-text)" flex={1} miw={0} className={classes.wrap}>
          {notification.message}
        </Text>
        {action && status !== 'pending' ? (
          <Button
            variant="subtle"
            size="compact-xs"
            leftSection={<ArrowUUpLeftIcon size={14} />}
            className={classes.thumbTarget}
            onClick={() => {
              if (notification.id) notifications.hide(notification.id, store);
              action.onClick();
            }}
          >
            {action.label}
          </Button>
        ) : null}
        {/*
         * The dismiss control is a thumb target on a phone. `ActionIcon` derives its box from
         * `--ai-size` in an inline style, so a stylesheet rule on the button cannot grow it; the
         * wrapper takes the 44px floor below `sm` and the icon button fills it at every width
         * (`RULE-responsive`, B7). The floor is a stylesheet rule, never a responsive style prop:
         * Mantine renders a `<style>` element for those, and inside a toast that element sits in
         * the `role="status"` live region and in the item's own text.
         */}
        <Box className={classes.thumbTarget}>
          <ActionIcon
            variant="subtle"
            color="gray"
            size="sm"
            aria-label={UI.toastDismissButton.name}
            className={classes.thumbTargetButton}
            onClick={() => {
              if (notification.id) notifications.hide(notification.id, store);
            }}
          >
            <XIcon size={16} />
          </ActionIcon>
        </Box>
      </Group>
      {autoCloseMs !== null ? (
        // Mantine's `withAutoCloseProgress` line, drawn here because `renderNotification` replaces
        // the default body that would carry it: fills down until the toast closes itself.
        <Box
          key={progressCycle}
          aria-hidden
          data-testid={TID.toastAutoCloseProgress}
          className={classes.autoCloseProgress}
          __vars={{ '--toast-progress-duration': `${autoCloseMs}ms` }}
        />
      ) : null}
    </Paper>
  );
}

/** The `role="status"` live region every toast is announced in (`UI.toastRegion`). */
function ToastRegion({
  store,
  actionsRef,
  inSlot = false,
}: {
  store: NotificationsStore;
  actionsRef: React.RefObject<Map<string, ToastAction>>;
  inSlot?: boolean;
}) {
  return (
    <Box role={UI.toastRegion.role} aria-live="polite">
      <Notifications
        store={store}
        limit={15}
        // No enter or exit motion: a leaving toast keeps its full box while its row collapses, so it
        // slid over its neighbour and held the corner the newest toast belongs in.
        transitionDuration={0}
        containerWidth={360}
        pauseResetOnHover="notification"
        withAutoCloseProgress
        // One place for every toast (RULE-toast-place, owner 2026-12-22): the viewport's top-left
        // corner, just under the app header, whichever page or dialog raised it.
        position="top-left"
        withinPortal={false}
        classNames={inSlot ? { root: classes.slotRoot } : undefined}
        renderNotification={(notification) => (
          <ToastBody
            notification={notification}
            store={store}
            action={notification.id ? actionsRef.current.get(notification.id) : undefined}
          />
        )}
      />
    </Box>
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
 * tests already consume. The toast region renders beside `children` inside this provider, one level
 * below whatever mounts this provider, so `MantineProvider` must be outermost: the app shell
 * (`main.tsx`), the Storybook preview (`withMantine` is the last decorator) and `renderWithProviders`
 * all mount it above this component. The region therefore never mounts a provider of its own, and a
 * story's forced dark scheme is not overwritten by a second provider's `auto` one.
 */
export function ToastProvider({ children }: ToastProviderProps) {
  const [store] = useState<NotificationsStore>(() => createNotificationsStore());
  const actionsRef = useRef<Map<string, ToastAction>>(new Map());
  const { notifications: active, queue } = useNotifications(store);
  const hasToasts = active.length + queue.length > 0;
  const [slotNodes, setSlotNodes] = useState<HTMLElement[]>([]);
  const slotNode = slotNodes.at(-1) ?? null;

  const registerSlot = useCallback((node: HTMLElement) => {
    setSlotNodes((current) => [...current, node]);
    return () => setSlotNodes((current) => current.filter((item) => item !== node));
  }, []);

  const host = useMemo<ToastHostValue>(
    () => ({ registerSlot, active: hasToasts }),
    [registerSlot, hasToasts],
  );

  const addToast = useCallback(
    (status: ToastStatus, message: string, action?: ToastAction): string => {
      // Dismiss previously settled actionless success toasts so rapid sequential actions
      // replace old confirmations instead of stacking them. An error is not a new action: a failed
      // re-read shows beside the confirmation it follows (REQ-series-015.S8), never instead of it.
      const existing = status === 'error' ? [] : store.getState().notifications;
      for (const item of existing) {
        if (item['data-status'] === 'success' && !item['data-action-label'] && item.id) {
          notifications.hide(item.id, store);
        }
      }
      const id = notifications.show(
        {
          ...toastPayload(status, message, action),
          onClose: (data) => {
            if (data.id) actionsRef.current.delete(data.id);
          },
        },
        store,
      );
      if (action) actionsRef.current.set(id, action);
      return id;
    },
    [store],
  );

  const updateToast = useCallback(
    (id: string, status: ToastStatus, message: string, action?: ToastAction) => {
      if (action) actionsRef.current.set(id, action);
      else actionsRef.current.delete(id);
      notifications.update({ id, ...toastPayload(status, message, action) }, store);
    },
    [store],
  );

  const dismissToast = useCallback(
    (id: string) => {
      actionsRef.current.delete(id);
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
      <ToastHostContext.Provider value={host}>
        {children}
        {hasToasts && slotNode
          ? createPortal(<ToastRegion store={store} actionsRef={actionsRef} inSlot />, slotNode)
          : null}
        {hasToasts && !slotNode ? <ToastRegion store={store} actionsRef={actionsRef} /> : null}
      </ToastHostContext.Provider>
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

/**
 * Registers the DOM node the toast region renders into while this component is mounted
 * (`ToastSlot.tsx`): the toast host inside an editor `Modal`. Using the hook keeps
 * the slot a plain layout `Box` that the provider portals into, so no modal re-implements the
 * region and every toast keeps one host. `active` lets the slot scroll its dialog back to the band
 * in the commit a toast appears, before the browser paints.
 */
export function useToastSlot(): ToastHostValue {
  const ctx = useContext(ToastHostContext);
  if (!ctx) {
    throw new Error('ToastSlot must be used within a ToastProvider');
  }
  return ctx;
}
