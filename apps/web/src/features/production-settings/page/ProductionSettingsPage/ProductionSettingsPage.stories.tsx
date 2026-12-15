import { expect, screen, userEvent, waitFor, within } from 'storybook/test';
import preview from '../../../../../.storybook/preview';
import type { ApiClient } from '../../../../shared/api';
import { TID, UI } from '../../../../shared/ui';
import { ProductionSettingsPage } from './ProductionSettingsPage';

/**
 * UI layer (docs/testing-guide.md §6) for REQ-video-018.S4: one story per settings-page state
 * (the stored cap loaded, a save held at the server, a saved cap, and a refused save).
 *
 * The page reads `production.getSettings` and writes `production.updateSettings`; each story answers
 * those two calls with the state it is about (a never-settling promise, an applied write, a
 * rejection), so the rendered state comes from the page's own query and mutation.
 */

/** The settings form field the page owns. */
const CAP_LABEL = 'Episodes in production (1–10)';

/** A client backed by a mutable stored cap, with the write behaviours a story needs. */
function settingsClient(options: {
  /** The cap `production.getSettings` returns. */
  cap: number;
  /** When true the update never settles, so the page stays pending. */
  holdUpdate?: boolean;
  /** When set, the update rejects with this error instead of storing the cap. */
  failure?: Error;
  /** Receives each update payload the page sends. */
  onWrite?: (input: { episodesInProduction: number }) => void;
}): ApiClient {
  let cap = options.cap;
  return {
    production: {
      getSettings: async () => ({ episodesInProduction: cap }),
      updateSettings: async (input: { episodesInProduction: number }) => {
        options.onWrite?.(input);
        if (options.holdUpdate) return new Promise<{ episodesInProduction: number }>(() => {});
        if (options.failure) throw options.failure;
        cap = input.episodesInProduction;
        return { episodesInProduction: cap };
      },
    },
  } as unknown as ApiClient;
}

const meta = preview.meta({
  title: 'Features/ProductionSettingsPage',
  component: ProductionSettingsPage,
});

/** [REQ-video-018.S4] The stored cap loads into the field with an enabled Save button. */
export const DefaultLoaded = meta.story({
  name: '[REQ-video-018.S4] Default loaded',
  parameters: { apiClient: () => settingsClient({ cap: 1 }) },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the heading and the stored cap render', async () => {
      await expect(
        await canvas.findByRole('heading', { level: 1, name: 'Production settings' }),
      ).toBeInTheDocument();
      await expect(canvas.getByLabelText(CAP_LABEL)).toHaveValue(1);
      await expect(canvas.getByRole('button', { name: 'Save' })).toBeEnabled();
    });

    await step('an edit keeps the owner value without saving it', async () => {
      const input = canvas.getByLabelText(CAP_LABEL);
      await userEvent.clear(input);
      await userEvent.type(input, '4');
      await expect(input).toHaveValue(4);
      await expect(canvas.getByRole('button', { name: 'Save' })).toBeEnabled();
    });
  },
});

/**
 * [REQ-video-018.S4] A save held at the server: the button reads `Saving…` and is disabled, the
 * pending toast names the save, and no second request can be sent.
 *
 * Interaction-only: `Shared/ToastProvider` already captures the pending toast surface, and the
 * saved form below is what the visual layer needs.
 */
export const SavePendingDisabled = meta.story({
  name: '[REQ-video-018.S4] Save pending disabled',
  tags: ['no-visual'],
  parameters: { apiClient: () => settingsClient({ cap: 1, holdUpdate: true }) },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const input = await canvas.findByLabelText(CAP_LABEL);

    await step('the owner raises the cap and saves', async () => {
      await userEvent.clear(input);
      await userEvent.type(input, '3');
      await userEvent.click(canvas.getByRole('button', { name: 'Save' }));
    });

    await step('the button reads Saving…, is disabled and the pending toast is up', async () => {
      const saving = await canvas.findByRole('button', { name: 'Saving…' });
      await expect(saving).toBeDisabled();
      await expect(await canvas.findByText('Saving production settings…')).toBeInTheDocument();
      const status = await screen.findByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
      const pendingToast = within(status)
        .queryAllByTestId(TID.toastItem)
        .find((item) => item.getAttribute('data-status') === 'pending');
      await expect(pendingToast ?? null).not.toBeNull();
      await expect(input).toHaveValue(3);
    });
  },
});

/** The update payloads the success story's client received. */
const writes: Array<{ episodesInProduction: number }> = [];

/**
 * [REQ-video-018.S4] The owner raises the cap to 3 and saves: the page sends
 * `{ episodesInProduction: 3 }`, shows the success toast and keeps the saved value.
 *
 * Interaction-only, like the test plan says: the saved form itself is `Default loaded`.
 */
export const SaveSuccessToast = meta.story({
  name: '[REQ-video-018.S4] Save success toast',
  tags: ['no-visual'],
  parameters: {
    apiClient: () => {
      writes.length = 0;
      return settingsClient({ cap: 1, onWrite: (input) => writes.push(input) });
    },
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const input = await canvas.findByLabelText(CAP_LABEL);

    await step('the owner enters 3 and submits', async () => {
      await userEvent.clear(input);
      await userEvent.type(input, '3');
      await userEvent.click(canvas.getByRole('button', { name: 'Save' }));
    });

    await step('the page sent the new cap and confirms it', async () => {
      await expect(await canvas.findByText('Episodes in production set to 3')).toBeInTheDocument();
      await expect(writes).toEqual([{ episodesInProduction: 3 }]);
      await expect(input).toHaveValue(3);
      await expect(canvas.getByRole('button', { name: 'Save' })).toBeEnabled();
      const status = await screen.findByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
      const successToast = within(status)
        .queryAllByTestId(TID.toastItem)
        .find((item) => item.getAttribute('data-status') === 'success');
      await expect(successToast ?? null).not.toBeNull();
    });
  },
});

/**
 * [REQ-video-018.S4] The server refuses the save: the error toast carries the reason, stays until
 * dismissed, and the field keeps the owner's entered value.
 */
export const SaveErrorToast = meta.story({
  name: '[REQ-video-018.S4] Save error toast',
  parameters: {
    apiClient: () =>
      settingsClient({ cap: 1, failure: new Error('Another owner changed the cap first') }),
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const input = await canvas.findByLabelText(CAP_LABEL);
    const message = 'Could not save production settings: Another owner changed the cap first';

    await step('the refused save shows a persistent error toast', async () => {
      await userEvent.clear(input);
      await userEvent.type(input, '5');
      await userEvent.click(canvas.getByRole('button', { name: 'Save' }));
      await expect(await canvas.findByText(message)).toBeInTheDocument();
      const status = await screen.findByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
      const errorToast = within(status)
        .queryAllByTestId(TID.toastItem)
        .find((item) => item.getAttribute('data-status') === 'error');
      await expect(errorToast ?? null).not.toBeNull();
      await expect(input).toHaveValue(5);
    });

    await step('the save button returns and the toast waits for the owner', async () => {
      await expect(await canvas.findByRole('button', { name: 'Save' })).toBeEnabled();
      await expect(canvas.getByText(message)).toBeInTheDocument();
      await userEvent.click(canvas.getByRole('button', { name: 'Dismiss notification' }));
      await waitFor(() => expect(canvas.queryByRole('status')).toBeNull());
    });
  },
});
