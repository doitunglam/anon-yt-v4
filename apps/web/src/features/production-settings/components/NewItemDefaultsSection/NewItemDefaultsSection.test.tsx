import type { NewItemDefaults, UpdateNewItemDefaultsInput } from '@aio/contract';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../../../../shared/api';
import { UI } from '../../../../shared/ui';
import { renderWithProviders } from '../../../../test/render';
import { NewItemDefaultsSection } from './NewItemDefaultsSection';

function makeClient(get: () => Promise<NewItemDefaults>) {
  const update = vi.fn(async (input: UpdateNewItemDefaultsInput) => ({
    ...(await get()),
    ...input,
  }));
  return { client: { newItemDefaults: { get, update } } as unknown as ApiClient, update };
}

const stored = async () => ({ language: 'English', episodesPerSeries: 5 });
const episodes = () => screen.findByRole('textbox', { name: UI.episodesPerSeriesInput.name });
const save = () => screen.getByRole('button', { name: UI.saveDefaultsButton.name });

describe('NewItemDefaultsSection', () => {
  it('shows the stored values and saves only the changed one', async () => {
    const user = userEvent.setup();
    const { client, update } = makeClient(stored);
    renderWithProviders(<NewItemDefaultsSection />, { client });

    const input = await episodes();
    expect(input).toHaveValue('5');
    expect(screen.getByRole('combobox', { name: 'Language' })).toHaveValue('English');
    expect(save()).toBeDisabled();

    await user.clear(input);
    await user.type(input, '9');
    await user.click(save());

    expect(await screen.findByText('Episodes per series set to 9')).toBeInTheDocument();
    expect(update).toHaveBeenCalledOnce();
    expect(update.mock.calls[0]![0]).toEqual({ episodesPerSeries: 9 });
    expect(input).toHaveValue('9');
  });

  it('refuses a count outside 1 to 20 without sending it', async () => {
    const user = userEvent.setup();
    const { client, update } = makeClient(stored);
    renderWithProviders(<NewItemDefaultsSection />, { client });

    const input = await episodes();
    await user.clear(input);
    await user.type(input, '21');
    await user.click(save());

    expect(screen.getByText('Enter a whole number from 1 to 20')).toBeInTheDocument();
    expect(update).not.toHaveBeenCalled();
  });

  it('shows the load error with a retry', async () => {
    const { client } = makeClient(async () => {
      throw new Error('Settings are offline');
    });
    renderWithProviders(<NewItemDefaultsSection />, { client });

    expect(await screen.findByText('Could not load defaults: Settings are offline')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });
});
