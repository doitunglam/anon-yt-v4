import { describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { FieldDefinition } from '@aio/contract';
import { ApiProvider } from '../../shared/api';
import { ToastProvider } from '../../shared/ui/ToastProvider';
import { makeDefaultChannelDetail } from '../../test/mock-api';
import { createFakeChannelServer, type FakeChannelServer } from '../../test/fake-channel-server';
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
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <ApiProvider client={server.client}>
        <ToastProvider>
          <ChannelDetailPage channelId="ch_1" />
        </ToastProvider>
      </ApiProvider>
    </QueryClientProvider>,
  );
}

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
    await screen.findByLabelText(/Channel description/i);
    const input = () => screen.getByLabelText('Tagline') as HTMLInputElement;
    await user.clear(input());
    await user.type(input(), 'New tagline');

    // The write commits; the read that follows it fails.
    server.failNext('get', 'Network down');
    const save = () => screen.getByRole('button', { name: 'Save description' });
    await user.click(save());

    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        'Saved, but refresh failed: Network down',
      ),
    );
    // N8: the confirmed write is never reported as a failed save.
    expect(screen.queryByText(/Save failed/)).not.toBeInTheDocument();
    expect(server.values('ch_1').tagline).toBe('New tagline');

    // M12: the saved input shows what the write returned and is clean: Save sends nothing.
    await waitFor(() => expect(save()).toBeEnabled());
    expect(input().value).toBe('New tagline');
    await user.click(save());
    expect(server.spies.channelsSetFieldValues).toHaveBeenCalledTimes(1);
    expect(server.spies.channelsUpdate).not.toHaveBeenCalled();
  });
});
