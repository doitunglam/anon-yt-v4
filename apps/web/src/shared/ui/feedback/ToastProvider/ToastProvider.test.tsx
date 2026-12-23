import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../../../test/render';
import { EditorModal } from '../../overlays/EditorModal';
import { TID, UI } from '../../lib/test-ids';
import { useActionToast } from '../useActionToast';

/**
 * Inspects a rendered `TID.toastItem` for Mantine Notification color/icon status semantics
 * without CSS class or tag-structure locators:
 *   - `pending`: `cobalt` accent + `Loader`
 *   - `success`: `teal` accent + `CheckIcon`
 *   - `error`:   `red` accent + `WarningCircleIcon`
 */
function inspectToastVisual(item: HTMLElement) {
  const accentRoles = new Set<string>();
  const statusIcons = new Set<string>();
  let hasLoader = false;

  const inspectEl = (el: Element) => {
    const style = el.getAttribute('style') ?? '';
    for (const match of style.matchAll(/--mantine-color-(cobalt|teal|red)\b/g)) {
      if (match[1]) accentRoles.add(match[1]);
    }
    const cls = el.getAttribute('class') ?? '';
    if (cls.includes('mantine-Loader-root') || style.includes('--loader-color')) {
      hasLoader = true;
    }
    if (el.tagName.toLowerCase() === 'svg' && !el.closest('button')) {
      const icon = el.getAttribute('data-icon');
      if (icon) statusIcons.add(icon);
    }
  };

  inspectEl(item);
  const walker = document.createTreeWalker(item, NodeFilter.SHOW_ELEMENT);
  let node = walker.nextNode();
  while (node) {
    inspectEl(node as Element);
    node = walker.nextNode();
  }

  return {
    accentRoles: [...accentRoles],
    statusIcons: [...statusIcons],
    hasLoader,
  };
}

/** The live toast region (`UI.toastRegion`, ui-ids.md). */
const toastRegion = () => screen.getByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
const findToastRegion = () => screen.findByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
const queryToastRegion = () =>
  screen.queryByRole(UI.toastRegion.role, { name: UI.toastRegion.name });

function DemoToastConsumer({ action }: { action: () => Promise<string> }) {
  const { runWithToast } = useActionToast();

  return (
    <button
      type="button"
      onClick={() => {
        void runWithToast(action, {
          pending: 'Saving…',
          success: 'Saved',
          errorPrefix: 'Could not save changes',
        }).catch(() => {});
      }}
    >
      Trigger Save
    </button>
  );
}

/** The auto-close progress line of a toast (absent while the toast is pending or failed). */
const progressLine = () => screen.queryByTestId(TID.toastAutoCloseProgress);

describe('ToastProvider & useActionToast', () => {
  it('[REQ-channel-015.S1] immediately displays a pending toast while an action is in flight and transitions to success', async () => {
    const user = userEvent.setup();
    let resolveAction!: (value: string) => void;
    const pendingPromise = new Promise<string>((resolve) => {
      resolveAction = resolve;
    });

    renderWithProviders(<DemoToastConsumer action={() => pendingPromise} />);

    await user.click(screen.getByRole('button', { name: 'Trigger Save' }));

    const status = await findToastRegion();
    expect(status).toHaveTextContent('Saving…');

    resolveAction('ok');

    await waitFor(() => {
      expect(toastRegion()).toHaveTextContent('Saved');
    });
    expect(toastRegion()).not.toHaveTextContent('Saving…');
  });

  it('[REQ-channel-015.S2] transitions a pending toast to an error message with the server reason when the action rejects', async () => {
    const user = userEvent.setup();
    let rejectAction!: (err: Error) => void;
    const pendingPromise = new Promise<string>((_resolve, reject) => {
      rejectAction = reject;
    });

    renderWithProviders(<DemoToastConsumer action={() => pendingPromise} />);

    await user.click(screen.getByRole('button', { name: 'Trigger Save' }));

    expect(await findToastRegion()).toHaveTextContent('Saving…');

    rejectAction(new Error('Description must be lean (at most 3 sentences and 500 characters)'));

    await waitFor(() => {
      const toast = toastRegion();
      expect(toast).toHaveTextContent(/Could not save changes/i);
      expect(toast).toHaveTextContent(/3 sentences/i);
    });
  });

  it('[REQ-channel-015.S3] keeps an error toast until the owner dismisses it', async () => {
    vi.useFakeTimers();
    try {
      renderWithProviders(<DemoToastConsumer action={() => Promise.reject(new Error('boom'))} />);
      fireEvent.click(screen.getByRole('button', { name: 'Trigger Save' }));
      await act(async () => {
        await Promise.resolve();
      });
      expect(toastRegion()).toHaveTextContent('Could not save changes: boom');

      await act(async () => {
        vi.advanceTimersByTime(60_000);
      });
      expect(queryToastRegion()).toHaveTextContent('Could not save changes: boom');

      fireEvent.click(
        screen.getByRole(UI.toastDismissButton.role, { name: UI.toastDismissButton.name }),
      );
      expect(queryToastRegion()).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('[REQ-playbook-ui-004.S7] [REQ-series-015.S8] keeps a success on screen beside a later error, and lets the next action replace it', async () => {
    const user = userEvent.setup();
    function Notifier() {
      const { notify } = useActionToast();
      return (
        <>
          <button type="button" onClick={() => notify('success', 'Plan approved')}>
            Succeed
          </button>
          <button type="button" onClick={() => notify('error', 'Refresh failed: Network down')}>
            Fail refresh
          </button>
          <button type="button" onClick={() => notify('success', 'Plan reworked')}>
            Succeed again
          </button>
        </>
      );
    }
    renderWithProviders(<Notifier />);
    const messages = () => screen.getAllByTestId(TID.toastItem).map((item) => item.textContent);

    await user.click(screen.getByRole('button', { name: 'Succeed' }));
    await user.click(screen.getByRole('button', { name: 'Fail refresh' }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 400)));
    expect(messages()).toEqual(['Plan approved', 'Refresh failed: Network down']);

    await user.click(screen.getByRole('button', { name: 'Succeed again' }));
    await waitFor(() =>
      expect(messages()).toEqual(['Refresh failed: Network down', 'Plan reworked']),
    );
  });

  it('[REQ-channel-015.S5] draws the auto-close progress line only on a self-closing success toast, draining over its autoClose time', async () => {
    const user = userEvent.setup();
    let settle!: (ok: boolean) => void;
    const runControlled = () =>
      new Promise<string>((resolve, reject) => {
        settle = (ok) => (ok ? resolve('ok') : reject(new Error('Disk full')));
      });

    renderWithProviders(<DemoToastConsumer action={runControlled} />);

    // Pending: no line, because a pending toast never closes itself.
    await user.click(screen.getByRole('button', { name: 'Trigger Save' }));
    await findToastRegion();
    expect(screen.getByTestId(TID.toastItem)).toHaveAttribute('data-status', 'pending');
    expect(progressLine()).toBeNull();

    // Success: the line is present and its CSS drain length is the toast's own autoClose window
    // (5s for an actionless success), so it cannot drift from the countdown it mirrors.
    act(() => settle(true));
    await waitFor(() => {
      expect(screen.getByTestId(TID.toastItem)).toHaveAttribute('data-status', 'success');
    });
    const successLine = progressLine();
    expect(successLine).not.toBeNull();
    expect(successLine!.style.getPropertyValue('--toast-progress-duration')).toBe('5000ms');

    // Leaving the toast restarts the line from full width (`pauseResetOnHover`): the element is
    // remounted under a new key, so the CSS animation replays instead of resuming mid-drain. The
    // hover-paused frame itself needs real `:hover`, so it is proved in the Chromium story.
    const toast = screen.getByTestId(TID.toastItem);
    await user.hover(toast);
    expect(progressLine()).toBe(successLine);
    await user.unhover(toast);
    await waitFor(() => expect(progressLine()).not.toBe(successLine));
    expect(progressLine()!.style.getPropertyValue('--toast-progress-duration')).toBe('5000ms');

    await user.click(
      screen.getByRole(UI.toastDismissButton.role, { name: UI.toastDismissButton.name }),
    );
    await waitFor(() => expect(queryToastRegion()).toBeNull());

    // Error: no line, because a failed toast waits for the owner (N1).
    await user.click(screen.getByRole('button', { name: 'Trigger Save' }));
    await findToastRegion();
    act(() => settle(false));
    await waitFor(() => {
      expect(screen.getByTestId(TID.toastItem)).toHaveAttribute('data-status', 'error');
    });
    expect(progressLine()).toBeNull();
  });

  it.each([
    { surface: 'page toast', inDialog: false },
    { surface: 'dialog status band', inDialog: true },
  ])(
    '[REQ-channel-026.S5] renders status-specific accent and icon (blue+Loader, teal+CheckIcon, red+WarningCircleIcon) in $surface',
    async ({ inDialog }) => {
      const user = userEvent.setup();
      let settle!: (ok: boolean) => void;
      const runControlled = () =>
        new Promise<string>((resolve, reject) => {
          settle = (ok) => (ok ? resolve('ok') : reject(new Error('Disk full')));
        });

      const content = <DemoToastConsumer action={runControlled} />;
      renderWithProviders(
        inDialog ? (
          <EditorModal
            opened
            onClose={vi.fn()}
            title="Edit channel"
            closeLabel="Close edit channel"
          >
            {content}
          </EditorModal>
        ) : (
          content
        ),
      );

      // 1. Pending: cobalt accent + Loader
      await user.click(screen.getByRole('button', { name: 'Trigger Save' }));
      await findToastRegion();
      const pendingItem = screen.getByTestId(TID.toastItem);
      expect(pendingItem).toHaveAttribute('data-status', 'pending');
      const pendingVisual = inspectToastVisual(pendingItem);
      expect(pendingVisual.hasLoader).toBe(true);
      expect(pendingVisual.accentRoles).toContain('cobalt');
      expect(pendingVisual.statusIcons).not.toContain('check');
      expect(pendingVisual.statusIcons).not.toContain('warning-circle');

      // 2. Success: teal accent + CheckIcon (no Loader)
      act(() => settle(true));
      await waitFor(() => {
        expect(screen.getByTestId(TID.toastItem)).toHaveAttribute('data-status', 'success');
      });
      const successVisual = inspectToastVisual(screen.getByTestId(TID.toastItem));
      expect(successVisual.hasLoader).toBe(false);
      expect(successVisual.accentRoles).toContain('teal');
      expect(successVisual.statusIcons).toContain('check');
      expect(successVisual.statusIcons).not.toContain('warning-circle');

      await user.click(
        screen.getByRole(UI.toastDismissButton.role, { name: UI.toastDismissButton.name }),
      );
      await waitFor(() => expect(queryToastRegion()).toBeNull());

      // 3. Error: red accent + WarningCircleIcon (no Loader)
      await user.click(screen.getByRole('button', { name: 'Trigger Save' }));
      await findToastRegion();
      act(() => settle(false));
      await waitFor(() => {
        expect(screen.getByTestId(TID.toastItem)).toHaveAttribute('data-status', 'error');
      });
      const errorVisual = inspectToastVisual(screen.getByTestId(TID.toastItem));
      expect(errorVisual.hasLoader).toBe(false);
      expect(errorVisual.accentRoles).toContain('red');
      expect(errorVisual.statusIcons).toContain('warning-circle');
      expect(errorVisual.statusIcons).not.toContain('check');
    },
  );

  it('[REQ-channel-015.S2] settles as a persistent error when resultError reports a resolved domain failure', async () => {
    vi.useFakeTimers();
    try {
      let returned: { status: 'stale' | 'applied' } | undefined;
      function OutcomeConsumer({ status }: { status: 'stale' | 'applied' }) {
        const { runWithToast } = useActionToast();
        return (
          <button
            type="button"
            onClick={() => {
              void runWithToast(
                () => Promise.resolve({ status }),
                {
                  pending: 'Applying…',
                  success: 'Apply finished',
                  errorPrefix: 'Could not apply proposal',
                },
                {
                  resultError: (res) =>
                    res.status === 'stale'
                      ? 'Could not apply proposal: Changed since proposed'
                      : null,
                },
              ).then((res) => {
                returned = res;
              });
            }}
          >
            Run
          </button>
        );
      }

      const { rerender } = renderWithProviders(<OutcomeConsumer status="stale" />);
      fireEvent.click(screen.getByRole('button', { name: 'Run' }));
      await act(async () => {
        await Promise.resolve();
      });

      expect(returned).toEqual({ status: 'stale' });
      const item = screen.getByTestId(TID.toastItem);
      expect(item).toHaveAttribute('data-status', 'error');
      expect(item).toHaveTextContent('Could not apply proposal: Changed since proposed');
      expect(progressLine()).toBeNull();

      await act(async () => {
        vi.advanceTimersByTime(60_000);
      });
      expect(queryToastRegion()).toHaveTextContent(
        'Could not apply proposal: Changed since proposed',
      );

      fireEvent.click(
        screen.getByRole(UI.toastDismissButton.role, { name: UI.toastDismissButton.name }),
      );
      expect(queryToastRegion()).not.toBeInTheDocument();

      rerender(<OutcomeConsumer status="applied" />);
      fireEvent.click(screen.getByRole('button', { name: 'Run' }));
      await act(async () => {
        await Promise.resolve();
      });
      expect(returned).toEqual({ status: 'applied' });
      expect(screen.getByTestId(TID.toastItem)).toHaveAttribute('data-status', 'success');
      expect(screen.getByTestId(TID.toastItem)).toHaveTextContent('Apply finished');
    } finally {
      vi.useRealTimers();
    }
  });
});
