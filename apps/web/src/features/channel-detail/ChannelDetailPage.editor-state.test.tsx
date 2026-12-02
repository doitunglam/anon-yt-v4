import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient } from '@tanstack/react-query';
import { TID, UI } from '../../shared/ui/test-ids';
import { createMockApiClient, makeDefaultChannelDetail } from '../../test/mock-api';
import { renderWithProviders } from '../../test/render';
import { ChannelDetailPage } from './ChannelDetailPage';

const openEditModal = async (user: ReturnType<typeof userEvent.setup>) => {
  const btn = await screen.findByRole(UI.editChannelButton.role, {
    name: UI.editChannelButton.name,
  });
  await user.click(btn);
  return screen.findByRole(UI.editChannelModal.role, { name: UI.editChannelModal.name });
};
const getDescriptionInput = (modal: HTMLElement) =>
  within(modal).getByRole(UI.channelDetailDescriptionInput.role, {
    name: UI.channelDetailDescriptionInput.name,
  }) as HTMLTextAreaElement;
const scriptKeepGoingRadio = () => {
  const step = screen.getByTestId(TID.stepTimelineItem('script'));
  const id = UI.stepGateRadio('Keep going');
  return within(step).getByRole(id.role, { name: id.name });
};
const saveChangesButton = (modal: HTMLElement) =>
  within(modal).getByRole(UI.saveChannelChangesButton.role, {
    name: UI.saveChannelChangesButton.name,
  });

describe('ChannelDetailPage editor state persistence', () => {
  it('[REQ-channel-019.S1] preserves unsaved description edits across refetches and unrelated mutations', async () => {
    const user = userEvent.setup();
    const initial = makeDefaultChannelDetail({
      id: 'ch_1',
      description: 'Original server description.',
    });
    let current = initial;

    const { client } = createMockApiClient({
      channelsGet: async () => ({ ...current }),
      channelsSetStepReview: async () => {
        current = {
          ...current,
          reviewMap: {
            ...current.reviewMap,
            steps: current.reviewMap.steps.map((s) =>
              s.step === 'script' ? { ...s, mode: 'auto', ownerApprovedCount: 0 } : s,
            ),
          },
        };
        return current;
      },
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client, queryClient });

    const modal = await openEditModal(user);
    const descInput = getDescriptionInput(modal);
    expect(descInput.value).toBe('Original server description.');

    await user.clear(descInput);
    await user.type(descInput, 'Unsaved draft edit.');
    expect(descInput.value).toBe('Unsaved draft edit.');

    // Trigger an unrelated mutation + refetch on the same channel
    await user.click(scriptKeepGoingRadio());
    await queryClient.refetchQueries({ queryKey: ['channels', 'ch_1'] });

    await waitFor(() => {
      expect(getDescriptionInput(modal).value).toBe('Unsaved draft edit.');
    });
  });

  it('[REQ-channel-019.S2] reinitializes form state when channelId changes and syncs after a successful save', async () => {
    const user = userEvent.setup();
    const ch1 = makeDefaultChannelDetail({
      id: 'ch_1',
      name: 'Channel One',
      description: 'First channel.',
    });
    const ch2 = makeDefaultChannelDetail({
      id: 'ch_2',
      name: 'Channel Two',
      description: 'Second channel.',
    });

    const { client } = createMockApiClient({
      channelsGet: async ({ channelId }) => (channelId === 'ch_1' ? ch1 : ch2),
      channelsUpdate: async (input) => ({
        ...(input.channelId === 'ch_1' ? ch1 : ch2),
        description: (input.description ?? '').trim(),
      }),
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const { rerender } = renderWithProviders(<ChannelDetailPage channelId="ch_1" />, {
      client,
      queryClient,
    });

    const modal1 = await openEditModal(user);
    const descInput = getDescriptionInput(modal1);
    await user.clear(descInput);
    await user.type(descInput, '  Trimmed after save.  ');
    await user.click(saveChangesButton(modal1));

    await waitFor(() => {
      expect(getDescriptionInput(modal1).value).toBe('Trimmed after save.');
    });
    await user.click(
      within(modal1).getByRole(UI.cancelModalButton.role, { name: UI.cancelModalButton.name }),
    );
    await waitFor(() => {
      expect(screen.getByText('Trimmed after save.')).toBeInTheDocument();
    });

    rerender(<ChannelDetailPage channelId="ch_2" />);

    await screen.findByText('Channel Two');
    const modal2 = await openEditModal(user);
    await waitFor(() => {
      expect(getDescriptionInput(modal2).value).toBe('Second channel.');
    });
  });
});
