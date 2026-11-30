import { useEffect, useRef, type ReactNode } from 'react';
import { expect, screen, userEvent, waitFor, within } from 'storybook/test';
import preview from '../../../.storybook/preview';
import { useActionToast } from './useActionToast';
import { ToastProvider } from './ToastProvider';

/**
 * UI layer (docs/testing-guide.md §6) for REQ-channel-015: the action-toast states a person sees —
 * a pending toast, the same toast settling to success, and an error toast that waits for its
 * dismissal. The stories drive `useActionToast`, the wrapper every channel write uses, inside the
 * preview's real `ToastProvider`.
 *
 * The preview decorators already mount `ToastProvider`, so the demo consumes that context instead
 * of adding a second provider.
 */

interface ToastDemoProps {
  /** The action `runWithToast` runs; a promise that never settles keeps the pending toast. */
  action: () => Promise<string>;
  /** Runs once after mount, so the story opens on its toast state. */
  drive: () => Promise<void>;
}

function ToastDemo({ action, drive }: ToastDemoProps): ReactNode {
  const { runWithToast } = useActionToast();
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    drive();
    // The driver runs once for this mount; it is what brings the story to its state.
  }, []);

  return (
    <div className="page-stack">
      <section className="card">
        <h2 className="card__title">Action feedback</h2>
        <p className="muted">One write goes through the shared toast wrapper.</p>
        <div className="form-actions">
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => {
              void runWithToast(action, {
                pending: 'Saving…',
                success: 'Saved',
                errorPrefix: 'Save failed',
              }).catch(() => {});
            }}
          >
            Start save
          </button>
        </div>
      </section>
    </div>
  );
}

/** A promise that never settles: the toast stays in its pending state. */
function heldAction(): () => Promise<string> {
  return () => new Promise<string>(() => {});
}

/** A promise the story settles on demand, so it controls when pending becomes success. */
function controlledAction() {
  let settle: (value: string) => void = () => {};
  const action = () =>
    new Promise<string>((resolve) => {
      settle = resolve;
    });
  return { action, succeed: (value: string) => settle(value) };
}

/**
 * Starts the demo's action and resolves once `check` holds. The demo's own button click is the
 * owner action, exactly as on a channel page.
 */
async function startSave(check: () => Promise<void>): Promise<void> {
  await userEvent.click(await screen.findByRole('button', { name: 'Start save' }));
  await check();
}

const meta = preview.meta({
  title: 'Shared/ToastProvider',
  component: ToastProvider,
});

/** [REQ-channel-015.S1] A pending toast is in the status region while the action is in flight. */
export const PendingToast = meta.story({
  name: '[REQ-channel-015.S1] Pending toast',
  render: () => <ToastDemo action={heldAction()} drive={() => Promise.resolve()} />,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the pending toast is announced in the status region', async () => {
      await startSave(async () =>
        waitFor(() => expect(canvas.getByRole('status')).toHaveTextContent('Saving…')),
      );
      const region = await canvas.findByRole('status');
      await expect(region).toHaveTextContent('Saving…');
      await expect(region.querySelector('.toast--pending')).not.toBeNull();
      await expect(region.querySelector('.toast--success')).toBeNull();
    });

    await step('the pending toast stays while the action is unsettled', async () => {
      await expect(canvas.getByRole('status')).toHaveTextContent('Saving…');
      await expect(canvas.getByRole('status')).not.toHaveTextContent('Saved');
    });
  },
});

/** [REQ-channel-015.S1] The pending toast becomes the success message and none stay pending. */
export const SuccessToast = meta.story({
  name: '[REQ-channel-015.S1] Success toast',
  render: () => {
    const controlled = controlledAction();
    return (
      <ToastDemo
        action={controlled.action}
        drive={async () => {
          await startSave(async () =>
            waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Saving…')),
          );
          controlled.succeed('ok');
        }}
      />
    );
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the same toast settled to success', async () => {
      await waitFor(() => expect(canvas.getByRole('status')).toHaveTextContent('Saved'));
      await expect(canvas.getByRole('status')).not.toHaveTextContent('Saving…');
      await expect(canvas.getByRole('status').querySelector('.toast--success')).not.toBeNull();
    });

    await step('N2: no pending toast is left behind', async () => {
      await expect(canvas.getByRole('status').querySelector('.toast--pending')).toBeNull();
      await expect(canvas.getAllByRole('status')).toHaveLength(1);
    });
  },
});

/**
 * [REQ-channel-015.S2] The error toast carries the prefix and the reason, and replaces the pending
 * message instead of stacking a second toast.
 */
export const ErrorToast = meta.story({
  name: '[REQ-channel-015.S2] Error toast',
  render: () => (
    <ToastDemo action={() => Promise.reject(new Error('boom'))} drive={() => Promise.resolve()} />
  ),
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('S2: the toast turns into the error with the server reason', async () => {
      await startSave(async () =>
        waitFor(() => expect(canvas.getByRole('status')).toHaveTextContent('Save failed: boom')),
      );
      const region = canvas.getByRole('status');
      await expect(region).toHaveTextContent('Save failed: boom');
      await expect(region).not.toHaveTextContent('Saving…');
      await expect(region.querySelector('.toast--error')).not.toBeNull();
      await expect(region.querySelector('.toast--pending')).toBeNull();
      await expect(canvas.getAllByRole('status')).toHaveLength(1);
    });
  },
});

/**
 * [REQ-channel-015.S3] An error toast waits for the owner and `Dismiss notification` removes it.
 * Interaction-only: the error surface itself is `ErrorToast`.
 */
export const ErrorToastDismissed = meta.story({
  name: '[REQ-channel-015.S3] Error toast stays until dismissed',
  tags: ['no-visual'],
  render: () => (
    <ToastDemo action={() => Promise.reject(new Error('boom'))} drive={() => Promise.resolve()} />
  ),
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('N1: the error toast is still shown before the owner acts', async () => {
      await startSave(async () =>
        waitFor(() => expect(canvas.getByRole('status')).toHaveTextContent('Save failed: boom')),
      );
      await expect(canvas.getByRole('status')).toHaveTextContent('Save failed: boom');
      await expect(
        canvas.getByRole('button', { name: 'Dismiss notification' }),
      ).toBeInTheDocument();
    });

    await step('Dismiss notification removes the toast', async () => {
      await userEvent.click(canvas.getByRole('button', { name: 'Dismiss notification' }));
      await waitFor(() => expect(canvas.queryByRole('status')).toBeNull());
      await expect(canvas.queryByText('Save failed: boom')).toBeNull();
    });
  },
});
