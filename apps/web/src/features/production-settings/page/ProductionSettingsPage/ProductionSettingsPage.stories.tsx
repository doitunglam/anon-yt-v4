import type { UpdateProductionSettingsInput } from '@aio/contract';
import { expect, screen, userEvent, waitFor, within } from 'storybook/test';
import preview from '../../../../../.storybook/preview';
import type { ApiClient } from '../../../../shared/api';
import { TID, UI } from '../../../../shared/ui';
import { ProductionSettingsPage } from './ProductionSettingsPage';

/**
 * UI layer (docs/testing-guide.md §6) for REQ-video-ui-009 (`TL-V015`): one story per
 * settings-page state (loading, load error, loaded, save pending, saved, and refused save).
 */

const ROUNDS = {
  seriesPlanReviewRounds: 3,
  playbookMoveReviewRounds: 3,
  episodeReviewRounds: 3,
};

function settingsClient(options: {
  cap?: number;
  holdLoad?: boolean;
  loadError?: Error;
  holdUpdate?: boolean;
  failure?: Error;
  onWrite?: (input: UpdateProductionSettingsInput) => void;
}): ApiClient {
  let settings = { episodesInProduction: options.cap ?? 1, ...ROUNDS };
  return {
    newItemDefaults: {
      get: async () => ({ language: 'English', episodesPerSeries: 5 }),
      update: async (input: object) => input,
    },
    production: {
      getSettings: async () => {
        if (options.holdLoad) return new Promise<never>(() => {});
        if (options.loadError) throw options.loadError;
        return { ...settings };
      },
      updateSettings: async (input: UpdateProductionSettingsInput) => {
        options.onWrite?.(input);
        if (options.holdUpdate) return new Promise<never>(() => {});
        if (options.failure) throw options.failure;
        settings = { ...settings, ...input } as typeof settings;
        return { ...settings };
      },
    },
  } as unknown as ApiClient;
}

const meta = preview.meta({
  title: 'Features/ProductionSettingsPage',
  component: ProductionSettingsPage,
});

/** [REQ-video-ui-009.S3] Loading renders layout-preserving Skeleton (`TID.settingsLoading`). */
export const Loading = meta.story({
  name: '[REQ-video-ui-009.S3] Loading',
  parameters: { apiClient: () => settingsClient({ holdLoad: true }) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByTestId(TID.settingsLoading)).toBeInTheDocument();
  },
});

/** [REQ-video-ui-009.S3] Load error renders Alert (`TID.settingsLoadError`) with server reason. */
export const LoadError = meta.story({
  name: '[REQ-video-ui-009.S3] Load error',
  parameters: {
    apiClient: () => settingsClient({ loadError: new Error('Settings unavailable') }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const alert = await canvas.findByTestId(TID.settingsLoadError);
    await expect(alert).toHaveTextContent('Could not load settings: Settings unavailable');
    await expect(within(alert).getByRole('button', { name: 'Retry' })).toBeEnabled();
  },
});

/** [REQ-video-ui-009.S1] [REQ-video-ui-010.S3] Stored cap loads into Mantine NumberInput with (i) info. */
export const DefaultLoaded = meta.story({
  name: '[REQ-video-ui-009.S1] Default loaded',
  parameters: { apiClient: () => settingsClient({ cap: 1 }) },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the heading, info trigger, and stored cap render', async () => {
      await expect(
        await canvas.findByRole(UI.settingsHeading.role, {
          level: 1,
          name: UI.settingsHeading.name,
        }),
      ).toBeInTheDocument();
      await expect(
        canvas.getByRole(UI.episodesInProductionInput.role, {
          name: UI.episodesInProductionInput.name,
        }),
      ).toHaveValue('1');
      await expect(
        canvas.getByRole(UI.settingsInfoButton.role, { name: UI.settingsInfoButton.name }),
      ).toBeEnabled();
      await expect(
        canvas.getByRole(UI.saveSettingsButton.role, { name: UI.saveSettingsButton.name }),
      ).toBeDisabled();
    });

    await step('an edit keeps the owner value without saving it', async () => {
      const input = canvas.getByRole(UI.episodesInProductionInput.role, {
        name: UI.episodesInProductionInput.name,
      });
      await userEvent.clear(input);
      await userEvent.type(input, '4');
      await expect(input).toHaveValue('4');
      await expect(
        canvas.getByRole(UI.saveSettingsButton.role, { name: UI.saveSettingsButton.name }),
      ).toBeEnabled();
    });
  },
});

/** [REQ-video-ui-009.S2] A save held at the server disables Save (`Saving…`) and shows pending toast. */
export const SavePendingDisabled = meta.story({
  name: '[REQ-video-ui-009.S2] Save pending disabled',
  tags: ['no-visual'],
  parameters: { apiClient: () => settingsClient({ cap: 1, holdUpdate: true }) },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const input = await canvas.findByRole(UI.episodesInProductionInput.role, {
      name: UI.episodesInProductionInput.name,
    });

    await step('the owner raises the cap and saves', async () => {
      await userEvent.clear(input);
      await userEvent.type(input, '3');
      await userEvent.click(
        canvas.getByRole(UI.saveSettingsButton.role, { name: UI.saveSettingsButton.name }),
      );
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
      await expect(input).toHaveValue('3');
    });
  },
});

const writes: UpdateProductionSettingsInput[] = [];

/** [REQ-video-ui-009.S1] Raising the cap to 3 saves once and shows the success toast. */
export const SaveSuccessToast = meta.story({
  name: '[REQ-video-ui-009.S1] Save success toast',
  tags: ['no-visual'],
  parameters: {
    apiClient: () => {
      writes.length = 0;
      return settingsClient({ cap: 1, onWrite: (input) => writes.push(input) });
    },
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const input = await canvas.findByRole(UI.episodesInProductionInput.role, {
      name: UI.episodesInProductionInput.name,
    });

    await step('the owner enters 3 and submits', async () => {
      await userEvent.clear(input);
      await userEvent.type(input, '3');
      await userEvent.click(
        canvas.getByRole(UI.saveSettingsButton.role, { name: UI.saveSettingsButton.name }),
      );
    });

    await step('the page sent the new cap and confirms it', async () => {
      await expect(await canvas.findByText('Episodes in production set to 3')).toBeInTheDocument();
      await expect(writes).toEqual([{ episodesInProduction: 3 }]);
      await expect(input).toHaveValue('3');
      await expect(
        canvas.getByRole(UI.saveSettingsButton.role, { name: UI.saveSettingsButton.name }),
      ).toBeDisabled();
      const status = await screen.findByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
      const successToast = within(status)
        .queryAllByTestId(TID.toastItem)
        .find((item) => item.getAttribute('data-status') === 'success');
      await expect(successToast ?? null).not.toBeNull();
    });
  },
});

/** [REQ-video-ui-009.S2] Refused save shows persistent error toast and keeps entered value. */
export const SaveErrorToast = meta.story({
  name: '[REQ-video-ui-009.S2] Save error toast',
  parameters: {
    apiClient: () =>
      settingsClient({ cap: 1, failure: new Error('Another owner changed the cap first') }),
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const input = await canvas.findByRole(UI.episodesInProductionInput.role, {
      name: UI.episodesInProductionInput.name,
    });
    const message = 'Could not save production settings: Another owner changed the cap first';

    await step('the refused save shows a persistent error toast', async () => {
      await userEvent.clear(input);
      await userEvent.type(input, '5');
      await userEvent.click(
        canvas.getByRole(UI.saveSettingsButton.role, { name: UI.saveSettingsButton.name }),
      );
      await expect(await canvas.findByText(message)).toBeInTheDocument();
      const status = await screen.findByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
      const errorToast = within(status)
        .queryAllByTestId(TID.toastItem)
        .find((item) => item.getAttribute('data-status') === 'error');
      await expect(errorToast ?? null).not.toBeNull();
      await expect(input).toHaveValue('5');
    });

    await step('the save button returns and the toast waits for the owner', async () => {
      await expect(
        await canvas.findByRole(UI.saveSettingsButton.role, { name: UI.saveSettingsButton.name }),
      ).toBeEnabled();
      await expect(canvas.getByText(message)).toBeInTheDocument();
      await userEvent.click(canvas.getByRole('button', { name: 'Dismiss notification' }));
      await waitFor(() => expect(canvas.queryByRole('status')).toBeNull());
    });
  },
});

/** [REQ-video-018.S4] Production settings updates episodesInProduction with toast feedback. */
export const UpdateCapVisual = meta.story({
  name: '[REQ-video-018.S4] Production settings updates episodesInProduction with toast',
  parameters: {
    apiClient: () => settingsClient({ cap: 1 }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const input = await canvas.findByRole(UI.episodesInProductionInput.role, {
      name: UI.episodesInProductionInput.name,
    });
    await userEvent.clear(input);
    await userEvent.type(input, '3');
    await userEvent.click(
      canvas.getByRole(UI.saveSettingsButton.role, { name: UI.saveSettingsButton.name }),
    );
    await expect(await canvas.findByText('Episodes in production set to 3')).toBeInTheDocument();
    await expect(input).toHaveValue('3');
  },
});

/** [REQ-video-ui-009.S4] Only the changed review rounds are sent, and the toast names them. */
export const SaveReviewRounds = meta.story({
  name: '[REQ-video-ui-009.S4] Save review rounds',
  tags: ['no-visual'],
  parameters: {
    apiClient: () => {
      writes.length = 0;
      return settingsClient({ onWrite: (input) => writes.push(input) });
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const input = await canvas.findByRole(UI.episodeReviewRoundsInput.role, {
      name: UI.episodeReviewRoundsInput.name,
    });
    await userEvent.clear(input);
    await userEvent.type(input, '5');
    await userEvent.click(
      canvas.getByRole(UI.saveSettingsButton.role, { name: UI.saveSettingsButton.name }),
    );
    await expect(await canvas.findByText('Episode review rounds set to 5')).toBeInTheDocument();
    await expect(writes).toEqual([{ episodeReviewRounds: 5 }]);
  },
});

/** [SETTINGS-defaults] Saving what new channels and series start with names what was saved. */
export const SaveDefaults = meta.story({
  name: '[SETTINGS-defaults] Save new channel and series defaults',
  tags: ['no-visual'],
  parameters: { apiClient: () => settingsClient({}) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const input = await canvas.findByRole(UI.episodesPerSeriesInput.role, {
      name: UI.episodesPerSeriesInput.name,
    });
    await expect(
      canvas.getByRole(UI.defaultLanguageInput.role, { name: UI.defaultLanguageInput.name }),
    ).toHaveValue('English');
    const save = canvas.getByRole(UI.saveDefaultsButton.role, {
      name: UI.saveDefaultsButton.name,
    });
    await expect(save).toBeDisabled();

    await userEvent.clear(input);
    await userEvent.type(input, '8');
    await userEvent.click(save);

    await expect(await canvas.findByText('Episodes per series set to 8')).toBeInTheDocument();
    await expect(input).toHaveValue('8');
    await expect(
      canvas.getByRole(UI.newItemDefaultsSection.role, { name: UI.newItemDefaultsSection.name }),
    ).toBeInTheDocument();
  },
});
