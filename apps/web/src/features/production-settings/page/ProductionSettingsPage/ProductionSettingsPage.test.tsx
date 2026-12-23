import type { UpdateProductionSettingsInput } from '@aio/contract';
import { QueryClient } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../../../../shared/api';
import { TID, UI } from '../../../../shared/ui';
import { renderWithProviders } from '../../../../test/render';
import { ProductionSettingsPage } from './ProductionSettingsPage';

const ROUNDS = {
  seriesPlanReviewRounds: 3,
  playbookMoveReviewRounds: 3,
  episodeReviewRounds: 3,
};

function makeSettingsClient(options: {
  getSettings?: () => Promise<{ episodesInProduction: number }>;
  updateSettings?: (input: UpdateProductionSettingsInput) => Promise<object>;
}) {
  const stored = options.getSettings ?? (async () => ({ episodesInProduction: 1 }));
  const getSettings = vi.fn(async () => ({ ...ROUNDS, ...(await stored()) }));
  const updateSettings = vi.fn(
    options.updateSettings ?? (async (input: UpdateProductionSettingsInput) => input),
  );
  const client = {
    newItemDefaults: {
      get: async () => ({ language: 'English', episodesPerSeries: 5 }),
      update: async (input: object) => input,
    },
    production: {
      getSettings,
      updateSettings: async (input: UpdateProductionSettingsInput) => ({
        episodesInProduction: 1,
        ...ROUNDS,
        ...(await updateSettings(input)),
      }),
    },
  } as unknown as ApiClient;
  return { client, getSettings, updateSettings };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ProductionSettingsPage', () => {
  it('[REQ-video-ui-009.S1] loads Mantine NumberInput, updates cap via useActionToast, and persists', async () => {
    const user = userEvent.setup();
    let storedCap = 1;
    const { client, updateSettings } = makeSettingsClient({
      getSettings: async () => ({ episodesInProduction: storedCap }),
      updateSettings: async (input) => {
        storedCap = input.episodesInProduction!;
        return { episodesInProduction: storedCap };
      },
    });

    renderWithProviders(<ProductionSettingsPage />, { client });

    expect(
      await screen.findByRole(UI.settingsHeading.role, { name: UI.settingsHeading.name, level: 1 }),
    ).toBeInTheDocument();
    const input = screen.getByRole(UI.episodesInProductionInput.role, {
      name: UI.episodesInProductionInput.name,
    });
    expect(input).toHaveValue('1');

    const saveButton = screen.getByRole(UI.saveSettingsButton.role, {
      name: UI.saveSettingsButton.name,
    });
    expect(saveButton).toHaveAttribute('data-variant', 'filled');

    await user.clear(input);
    await user.type(input, '3');
    await user.click(saveButton);

    expect(await screen.findByText('Episodes in production set to 3')).toBeInTheDocument();
    expect(updateSettings).toHaveBeenCalledTimes(1);
    expect(updateSettings).toHaveBeenCalledWith({ episodesInProduction: 3 });
    expect(input).toHaveValue('3');
  });

  it('[REQ-video-ui-009.S2] validates 1..10 client-side, locks pending double-click, and preserves draft on error', async () => {
    const user = userEvent.setup();
    let releaseSave!: () => void;
    const saveGate = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });
    let shouldFail = false;

    const { client, updateSettings } = makeSettingsClient({
      getSettings: async () => ({ episodesInProduction: 1 }),
      updateSettings: async (input) => {
        if (shouldFail) throw new Error('Database down');
        await saveGate;
        return input;
      },
    });

    renderWithProviders(<ProductionSettingsPage />, { client });

    const input = await screen.findByRole(UI.episodesInProductionInput.role, {
      name: UI.episodesInProductionInput.name,
    });
    const saveButton = screen.getByRole(UI.saveSettingsButton.role, {
      name: UI.saveSettingsButton.name,
    });

    for (const invalid of ['0', '11']) {
      await user.clear(input);
      await user.type(input, invalid);
      await user.click(saveButton);
      expect(input).toHaveAttribute('aria-invalid', 'true');
      expect(updateSettings).not.toHaveBeenCalled();
    }

    await user.clear(input);
    await user.type(input, '4');
    await user.click(saveButton);
    const savingButton = await screen.findByRole('button', { name: 'Saving…' });
    expect(savingButton).toBeDisabled();
    await user.click(savingButton);
    expect(updateSettings).toHaveBeenCalledTimes(1);

    releaseSave();
    expect(await screen.findByText('Episodes in production set to 4')).toBeInTheDocument();

    shouldFail = true;
    await user.clear(input);
    await user.type(input, '6');
    await user.click(
      screen.getByRole(UI.saveSettingsButton.role, { name: UI.saveSettingsButton.name }),
    );
    expect(
      await screen.findByText('Could not save production settings: Database down'),
    ).toBeInTheDocument();
    expect(input).toHaveValue('6');
  });

  it('[REQ-video-ui-009.S3] distinguishes loading and load error and preserves dirty input across background refresh', async () => {
    const user = userEvent.setup();
    let phase: 'loading' | 'error' | 'loaded' = 'loading';
    let cap = 1;
    let resolvePending!: (val: { episodesInProduction: number }) => void;

    const { client } = makeSettingsClient({
      getSettings: () => {
        if (phase === 'loading') {
          return new Promise((resolve) => {
            resolvePending = resolve;
          });
        }
        if (phase === 'error') {
          return Promise.reject(new Error('Settings unavailable'));
        }
        return Promise.resolve({ episodesInProduction: cap });
      },
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
    });

    renderWithProviders(<ProductionSettingsPage />, { client, queryClient });
    expect(screen.getByTestId(TID.settingsLoading)).toBeInTheDocument();

    phase = 'error';
    resolvePending({ episodesInProduction: 1 });
    await screen.findByRole(UI.episodesInProductionInput.role, {
      name: UI.episodesInProductionInput.name,
    });
    await queryClient.invalidateQueries();

    const errorAlert = await screen.findByTestId(TID.settingsLoadError);
    expect(errorAlert).toHaveTextContent('Could not load settings: Settings unavailable');

    phase = 'loaded';
    await user.click(within(errorAlert).getByRole('button', { name: 'Retry' }));

    const input = await screen.findByRole(UI.episodesInProductionInput.role, {
      name: UI.episodesInProductionInput.name,
    });
    expect(input).toHaveValue('1');

    await user.clear(input);
    await user.type(input, '5');
    expect(input).toHaveValue('5');

    cap = 2;
    await queryClient.invalidateQueries();
    await waitFor(() => expect(input).toHaveValue('5'));
    expect(input).toHaveValue('5');
  });

  it('[REQ-video-ui-009.S4] sends only the changed values and names what was saved', async () => {
    const user = userEvent.setup();
    const stored = { episodesInProduction: 1, ...ROUNDS };
    const { client, updateSettings } = makeSettingsClient({
      getSettings: async () => ({ ...stored }),
      updateSettings: async (input) => ({ ...Object.assign(stored, input) }),
    });
    renderWithProviders(<ProductionSettingsPage />, { client });

    const field = (name: string) => screen.getByRole('textbox', { name });
    await screen.findByRole('textbox', { name: UI.episodeReviewRoundsInput.name });
    expect(
      screen.getByRole(UI.productionSettingsSection.role, {
        name: UI.productionSettingsSection.name,
      }),
    ).toContainElement(field(UI.episodeReviewRoundsInput.name));
    for (const { name } of [
      UI.seriesPlanReviewRoundsInput,
      UI.playbookMoveReviewRoundsInput,
      UI.episodeReviewRoundsInput,
    ]) {
      expect(field(name)).toHaveValue('3');
    }
    const save = screen.getByRole(UI.saveSettingsButton.role, {
      name: UI.saveSettingsButton.name,
    });
    expect(save).toBeDisabled();

    await user.clear(field(UI.playbookMoveReviewRoundsInput.name));
    await user.type(field(UI.playbookMoveReviewRoundsInput.name), '6');
    await user.click(save);
    expect(field(UI.playbookMoveReviewRoundsInput.name)).toHaveAttribute('aria-invalid', 'true');
    expect(updateSettings).not.toHaveBeenCalled();

    await user.clear(field(UI.playbookMoveReviewRoundsInput.name));
    await user.type(field(UI.playbookMoveReviewRoundsInput.name), '5');
    await user.clear(field(UI.episodeReviewRoundsInput.name));
    await user.type(field(UI.episodeReviewRoundsInput.name), '1');
    await user.click(save);

    expect(
      await screen.findByText(
        'Playbook move review rounds set to 5, Episode review rounds set to 1',
      ),
    ).toBeInTheDocument();
    expect(updateSettings).toHaveBeenCalledWith({
      playbookMoveReviewRounds: 5,
      episodeReviewRounds: 1,
    });
    await waitFor(() => expect(save).toBeDisabled());
  });

  it('[REQ-video-ui-010.S3] opens About production settings on click/Enter only and restores focus on Escape', async () => {
    const user = userEvent.setup();
    const { client } = makeSettingsClient({});
    renderWithProviders(<ProductionSettingsPage />, { client });

    const trigger = await screen.findByRole(UI.settingsInfoButton.role, {
      name: UI.settingsInfoButton.name,
    });
    await user.hover(trigger);
    expect(screen.queryByTestId(TID.infoTipPopover)).not.toBeInTheDocument();

    await user.click(trigger);
    expect(await screen.findByTestId(TID.infoTipPopover)).toBeInTheDocument();

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId(TID.infoTipPopover)).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });
});
