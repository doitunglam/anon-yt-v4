import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { FieldDefinition } from '@aio/contract';
import { UI } from '../../shared/ui/test-ids';
import { makeDefaultChannelDetail } from '../../test/mock-api';
import { createFakeChannelServer, type FakeChannelServer } from '../../test/fake-channel-server';
import { renderWithProviders } from '../../test/render';
import { ChannelDetailPage } from './ChannelDetailPage';

// Round 4 web scenario (REQ-channel-019 M12, N8), against the stateful fake server.

const tagline: FieldDefinition = {
  key: 'tagline',
  label: 'Tagline',
  level: 'channel',
  kind: 'text',
  filledBy: 'owner',
  instruction: '',
  givenTo: [],
  removed: false,
};

function renderPage(server: FakeChannelServer) {
  renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });
}

const openEditModal = async (user: ReturnType<typeof userEvent.setup>) => {
  const btn = await screen.findByRole(UI.editChannelButton.role, {
    name: UI.editChannelButton.name,
  });
  await user.click(btn);
  return screen.findByRole(UI.editChannelModal.role, { name: UI.editChannelModal.name });
};
const taglineInput = (modal: HTMLElement) => {
  const id = UI.channelCustomFieldInput('Tagline');
  return within(modal).getByRole(id.role, { name: id.name }) as HTMLInputElement;
};
const saveDescriptionButton = (modal: HTMLElement) =>
  within(modal).getByRole(UI.saveDescriptionButton.role, { name: UI.saveDescriptionButton.name });
const toastRegion = () => screen.getByRole(UI.toastRegion.role, { name: UI.toastRegion.name });

describe('REQ-channel-019 a confirmed values save whose re-read fails', () => {
  it('[REQ-channel-019.S11] a failed re-read after a confirmed values save is not shown as a failed save', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([
      makeDefaultChannelDetail({
        fieldDefinitions: [tagline],
        channelFieldValues: { tagline: 'Follow the money' },
      }),
    ]);
    renderPage(server);
    const modal = await openEditModal(user);
    await user.clear(taglineInput(modal));
    await user.type(taglineInput(modal), 'New tagline');

    // The write commits; the read that follows it fails.
    server.failNext('get', 'Network down');
    await user.click(saveDescriptionButton(modal));

    await waitFor(() =>
      expect(toastRegion()).toHaveTextContent('Saved, but refresh failed: Network down'),
    );
    // N8: the confirmed write is never reported as a failed save.
    expect(screen.queryByText(/Save failed/)).not.toBeInTheDocument();
    expect(server.values('ch_1').tagline).toBe('New tagline');

    // M12: the saved input shows what the write returned and is clean: Save sends nothing.
    await waitFor(() => expect(saveDescriptionButton(modal)).toBeEnabled());
    expect(taglineInput(modal).value).toBe('New tagline');
    await user.click(saveDescriptionButton(modal));
    expect(server.spies.channelsSetFieldValues).toHaveBeenCalledTimes(1);
    expect(server.spies.channelsUpdate).not.toHaveBeenCalled();
  });
});
