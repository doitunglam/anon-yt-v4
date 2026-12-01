import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../test/render';
import { UI } from './test-ids';
import { useActionToast } from './useActionToast';

/** The live toast region (`UI.toastRegion`, ui-ids.md). */
const toastRegion = () => screen.getByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
const findToastRegion = () =>
  screen.findByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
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
          errorPrefix: 'Save failed',
        }).catch(() => {});
      }}
    >
      Trigger Save
    </button>
  );
}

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
      expect(toast).toHaveTextContent(/Save failed/i);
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
      expect(toastRegion()).toHaveTextContent('Save failed: boom');

      await act(async () => {
        vi.advanceTimersByTime(60_000);
      });
      expect(queryToastRegion()).toHaveTextContent('Save failed: boom');

      fireEvent.click(screen.getByRole(UI.toastDismissButton.role, { name: UI.toastDismissButton.name }));
      expect(queryToastRegion()).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});
