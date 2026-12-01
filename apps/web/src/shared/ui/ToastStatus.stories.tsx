import { useState, type ReactNode } from 'react';
import { expect, screen, userEvent, waitFor } from 'storybook/test';
import preview from '../../../.storybook/preview';
import { TID, UI } from './test-ids';
import { ToastProvider } from './ToastProvider';
import { useActionToast } from './useActionToast';

/**
 * UI & Visual layers (docs/testing-guide.md §6) for REQ-channel-026.S5: action toasts at mobile
 * viewport must render `TID.toastItem` inside `UI.toastRegion` with `data-status="pending"`,
 * `"success"`, or `"error"`.
 */

interface ToastStatusDemoProps {
  mode: 'pending' | 'success' | 'error';
}

function ToastStatusDemo({ mode }: ToastStatusDemoProps): ReactNode {
  const { runWithToast } = useActionToast();
  const [statusLabel, setStatusLabel] = useState('Idle');

  function trigger() {
    if (mode === 'pending') {
      setStatusLabel('Pending');
      void runWithToast(() => new Promise<string>(() => {}), {
        pending: 'Saving…',
        success: 'Saved',
        errorPrefix: 'Save failed',
      }).catch(() => {});
      return;
    }

    if (mode === 'success') {
      setStatusLabel('Success');
      void runWithToast(async () => 'ok', {
        pending: 'Saving…',
        success: 'Saved',
        errorPrefix: 'Save failed',
      }).catch(() => {});
      return;
    }

    setStatusLabel('Error');
    void runWithToast(
      async () => {
        throw new Error('Server rejected write');
      },
      {
        pending: 'Saving…',
        success: 'Saved',
        errorPrefix: 'Save failed',
      },
    ).catch(() => {});
  }

  return (
    <div style={{ padding: 16 }}>
      <button type="button" onClick={trigger}>
        Trigger toast ({statusLabel})
      </button>
    </div>
  );
}

const meta = preview.meta({
  title: 'Shared/ToastStatus',
  component: ToastProvider,
  globals: {
    viewport: { value: 'mobile1', isRotated: false },
  },
});

export const PendingToastStatus = meta.story({
  name: '[REQ-channel-026.S5] Toast item exposes data-status pending on mobile',
  render: () => <ToastStatusDemo mode="pending" />,
  play: async () => {
    await userEvent.click(await screen.findByRole('button', { name: /Trigger toast/i }));
    await waitFor(async () => {
      const region = screen.getByRole(UI.toastRegion.role);
      expect(region).toBeInTheDocument();
      const item = screen.getByTestId(TID.toastItem);
      expect(item).toHaveAttribute('data-status', 'pending');
    });
  },
});

export const SuccessToastStatus = meta.story({
  name: '[REQ-channel-026.S5] Toast item exposes data-status success on mobile',
  render: () => <ToastStatusDemo mode="success" />,
  play: async () => {
    await userEvent.click(await screen.findByRole('button', { name: /Trigger toast/i }));
    await waitFor(async () => {
      const region = screen.getByRole(UI.toastRegion.role);
      expect(region).toBeInTheDocument();
      const item = screen.getByTestId(TID.toastItem);
      expect(item).toHaveAttribute('data-status', 'success');
    });
  },
});

export const ErrorToastStatus = meta.story({
  name: '[REQ-channel-026.S5] Toast item exposes data-status error on mobile',
  render: () => <ToastStatusDemo mode="error" />,
  play: async () => {
    await userEvent.click(await screen.findByRole('button', { name: /Trigger toast/i }));
    await waitFor(async () => {
      const region = screen.getByRole(UI.toastRegion.role);
      expect(region).toBeInTheDocument();
      const item = screen.getByTestId(TID.toastItem);
      expect(item).toHaveAttribute('data-status', 'error');
    });
  },
});
