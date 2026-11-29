import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ToastProvider } from './ToastProvider';
import { useActionToast } from './useActionToast';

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

    render(
      <ToastProvider>
        <DemoToastConsumer action={() => pendingPromise} />
      </ToastProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'Trigger Save' }));

    const status = await screen.findByRole('status');
    expect(status).toHaveTextContent('Saving…');

    resolveAction('ok');

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('Saved');
    });
    expect(screen.getByRole('status')).not.toHaveTextContent('Saving…');
  });

  it('[REQ-channel-015.S2] transitions a pending toast to an error message with the server reason when the action rejects', async () => {
    const user = userEvent.setup();
    let rejectAction!: (err: Error) => void;
    const pendingPromise = new Promise<string>((_resolve, reject) => {
      rejectAction = reject;
    });

    render(
      <ToastProvider>
        <DemoToastConsumer action={() => pendingPromise} />
      </ToastProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'Trigger Save' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Saving…');

    rejectAction(new Error('Description must be lean (at most 3 sentences and 500 characters)'));

    await waitFor(() => {
      const toast = screen.getByRole('status');
      expect(toast).toHaveTextContent(/Save failed/i);
      expect(toast).toHaveTextContent(/3 sentences/i);
    });
  });

  it('[REQ-channel-015.S3] keeps an error toast until the owner dismisses it', async () => {
    vi.useFakeTimers();
    try {
      render(
        <ToastProvider>
          <DemoToastConsumer action={() => Promise.reject(new Error('boom'))} />
        </ToastProvider>,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Trigger Save' }));
      await act(async () => {
        await Promise.resolve();
      });
      expect(screen.getByRole('status')).toHaveTextContent('Save failed: boom');

      await act(async () => {
        vi.advanceTimersByTime(60_000);
      });
      expect(screen.queryByRole('status')).toHaveTextContent('Save failed: boom');

      fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification' }));
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});
