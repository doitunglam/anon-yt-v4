import { expect, userEvent, waitFor, within } from 'storybook/test';
import preview from '../../../.storybook/preview';
import { useActionToast } from './useActionToast';

/**
 * UI layer (docs/testing-guide.md §6) for the shared toast surface used by the Playbook pages
 * (REQ-playbook-013.S1, REQ-playbook-014.S1/S4): a pending toast, a pending-to-success transition,
 * and a persistent error toast the owner dismisses.
 *
 * `ToastProvider` is mounted by the preview decorator for every story, so each story renders a
 * consumer of `useActionToast` and drives the real provider with the action it is about (held,
 * resolved, or refused).
 */

interface ToastDemoProps {
  /** The action the consumer runs through `runWithToast`. */
  action: () => Promise<string>;
}

/** A button that runs one action through `useActionToast` with the Playbook copy. */
function ToastDemo({ action }: ToastDemoProps) {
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

const meta = preview.meta({
  title: 'Shared/ToastProvider',
  component: ToastDemo,
});

/**
 * [REQ-playbook-013.S1][REQ-playbook-014.S1] An action held at the server: the pending toast is up
 * immediately, carries `role="status"`, and has the pending tone.
 */
export const PendingToast = meta.story({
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
export const SuccessToast = meta.story({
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
export const ErrorToast = meta.story({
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
