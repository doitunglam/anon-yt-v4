import { useEffect, useRef, type ReactNode } from 'react';
import { expect, screen, userEvent, waitFor, within } from 'storybook/test';
import preview from '../../../.storybook/preview';
import { ToastProvider } from './ToastProvider';
import { useActionToast } from './useActionToast';

/**
 * UI layer (docs/testing-guide.md §6) for the shared action-toast surface. Two features backfilled
 * this file independently, each against its own pages, so it carries both story sets unchanged:
 *
 * - REQ-channel-015 (S1 pending, S1 success, S2 error, S3 dismissal) drives `useActionToast`, the
 *   wrapper every channel write uses, inside the preview's real `ToastProvider`.
 * - REQ-playbook-013.S1 / REQ-playbook-014.S1 / REQ-playbook-014.S4 drive the same provider with
 *   the Playbook copy: a pending toast, a pending-to-success transition, and a persistent error
 *   toast the owner dismisses.
 *
 * The preview decorators already mount `ToastProvider`, so neither demo adds a second provider.
 */

interface ChannelToastDemoProps {
  /** The action `runWithToast` runs; a promise that never settles keeps the pending toast. */
  action: () => Promise<string>;
  /** Runs once after mount, so the story opens on its toast state. */
  drive: () => Promise<void>;
}

/** The channel-page toast consumer: one write through `runWithToast`, with the channel copy. */
function ChannelToastDemo({ action, drive }: ChannelToastDemoProps): ReactNode {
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

interface PlaybookToastDemoProps {
  /** The action the consumer runs through `runWithToast`. */
  action: () => Promise<string>;
}

/** The Playbook toast consumer: a button that runs one action with the Playbook copy. */
function PlaybookToastDemo({ action }: PlaybookToastDemoProps) {
  const { runWithToast } = useActionToast();

  return (
    <div className="page">
      <button
        type="button"
        className="btn btn--primary"
        onClick={() => {
          void runWithToast(action, {
            pending: 'Resolving scene need…',
            success: 'Scene need resolved',
            errorPrefix: 'Failed to approve move version',
          }).catch(() => {});
        }}
      >
        Run Playbook action
      </button>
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
  component: PlaybookToastDemo,
});

/** [REQ-channel-015.S1] A pending toast is in the status region while the action is in flight. */
export const PendingToast = meta.story({
  name: '[REQ-channel-015.S1] Pending toast',
  render: () => <ChannelToastDemo action={heldAction()} drive={() => Promise.resolve()} />,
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
      <ChannelToastDemo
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
    <ChannelToastDemo
      action={() => Promise.reject(new Error('boom'))}
      drive={() => Promise.resolve()}
    />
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
    <ChannelToastDemo
      action={() => Promise.reject(new Error('boom'))}
      drive={() => Promise.resolve()}
    />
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

/**
 * [REQ-playbook-013.S1][REQ-playbook-014.S1] An action held at the server: the pending toast is up
 * immediately, carries `role="status"`, and has the pending tone.
 */
export const PendingToastPlaybook = meta.story({
  name: '[REQ-playbook-013.S1][REQ-playbook-014.S1] Pending toast',
  args: { action: () => new Promise<string>(() => {}) },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the run puts a pending toast on screen', async () => {
      await userEvent.click(canvas.getByRole('button', { name: 'Run Playbook action' }));
      const status = await canvas.findByRole('status');
      await expect(within(status).getByText('Resolving scene need…')).toBeInTheDocument();
      await expect(status.querySelector('.toast--pending')).not.toBeNull();
    });

    await step('the pending toast has no success or error tone', async () => {
      const status = canvas.getByRole('status');
      await expect(status.querySelector('.toast--success')).toBeNull();
      await expect(status.querySelector('.toast--error')).toBeNull();
    });
  },
});

/**
 * [REQ-playbook-013.S1][REQ-playbook-014.S1] A pending toast settling to success: the same toast
 * becomes the success message and no pending toast remains.
 */
export const SuccessToastPlaybook = meta.story({
  name: '[REQ-playbook-013.S1][REQ-playbook-014.S1] Success toast',
  args: {
    action: () => Promise.resolve('ok'),
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the run settles the toast to its success message', async () => {
      await userEvent.click(canvas.getByRole('button', { name: 'Run Playbook action' }));
      const status = await canvas.findByRole('status');
      await expect(await within(status).findByText('Scene need resolved')).toBeInTheDocument();
      await expect(status.querySelector('.toast--success')).not.toBeNull();
    });

    await step('no pending toast remains', async () => {
      const status = canvas.getByRole('status');
      await expect(status.querySelector('.toast--pending')).toBeNull();
      await expect(canvas.queryByText('Resolving scene need…')).toBeNull();
      await expect(status.querySelector('.toast--error')).toBeNull();
    });
  },
});

/**
 * [REQ-playbook-013.S1][REQ-playbook-014.S4] A refused action: the error toast carries the server
 * reason, persists until the owner dismisses it, and then leaves nothing behind.
 */
export const ErrorToastPlaybook = meta.story({
  name: '[REQ-playbook-013.S1][REQ-playbook-014.S4] Error toast',
  args: {
    action: () => Promise.reject(new Error('CONFLICT: version was rejected')),
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the refused action shows a persistent error toast', async () => {
      await userEvent.click(canvas.getByRole('button', { name: 'Run Playbook action' }));
      const status = await canvas.findByRole('status');
      await expect(
        await within(status).findByText(
          'Failed to approve move version: CONFLICT: version was rejected',
        ),
      ).toBeInTheDocument();
      await expect(status.querySelector('.toast--error')).not.toBeNull();
      await expect(status.querySelector('.toast--pending')).toBeNull();
    });

    await step('the error toast stays until the owner dismisses it', async () => {
      const status = canvas.getByRole('status');
      await expect(status).toBeInTheDocument();
      await expect(
        canvas.getByText('Failed to approve move version: CONFLICT: version was rejected'),
      ).toBeInTheDocument();
    });

    await step('Dismiss notification removes the toast', async () => {
      await userEvent.click(canvas.getByRole('button', { name: 'Dismiss notification' }));
      await waitFor(() => expect(canvas.queryByRole('status')).toBeNull());
      await expect(
        canvas.queryByText('Failed to approve move version: CONFLICT: version was rejected'),
      ).toBeNull();
    });
  },
});
