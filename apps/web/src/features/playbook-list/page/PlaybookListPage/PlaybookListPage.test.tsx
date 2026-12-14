import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ApiProvider } from '../../../../shared/api';
import { ToastProvider, studioTheme } from '../../../../shared/ui';
import { createMockApiClient, makeDefaultMoveCard } from '../../../../test/mock-api';
import { PlaybookListPage } from './PlaybookListPage';

function renderPlaybookList(client: ReturnType<typeof createMockApiClient>['client']) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    <MantineProvider theme={studioTheme}>
      <QueryClientProvider client={queryClient}>
        <ApiProvider client={client}>
          <ToastProvider>
            <PlaybookListPage />
          </ToastProvider>
        </ApiProvider>
      </QueryClientProvider>
    </MantineProvider>,
  );
}

describe('PlaybookListPage', () => {
  it('[REQ-playbook-013.S1] renders shared playbook move cards and resolves a scene need with toast feedback', async () => {
    const user = userEvent.setup();
    const approvedCard = makeDefaultMoveCard({
      moveId: 'move_1',
      versionId: 'mv_1',
      key: 'number-lands',
      name: 'Number Lands',
      versionNumber: 1,
      status: 'approved',
      buildStatus: 'ready',
      evidenceTypes: ['magnitude'],
    });

    const { client, spies } = createMockApiClient({
      playbookListMoves: async () => [approvedCard],
      playbookResolveSceneNeed: async () => ({
        outcome: 'pulled',
        matchedMove: approvedCard,
        matchedVersionId: 'mv_1',
        suggestedVariant: 'default',
        candidates: [approvedCard],
      }),
    });

    renderPlaybookList(client);

    expect(await screen.findByText('Number Lands')).toBeInTheDocument();
    expect(screen.getByText('v1')).toBeInTheDocument();
    expect(screen.getByText(/Approved/i)).toBeInTheDocument();
    expect(screen.getByText('magnitude')).toBeInTheDocument();

    const intentInput = screen.getByLabelText(/Intent/i);
    await user.clear(intentInput);
    await user.type(intentInput, 'Land the quarterly revenue figure on screen');

    const feelInput = screen.getByLabelText(/Feel/i);
    await user.clear(feelInput);
    await user.type(feelInput, 'impact');

    const submitButton = screen.getByRole('button', {
      name: /Resolve Scene Need|Test Scene Need/i,
    });
    await user.click(submitButton);

    await waitFor(() => {
      expect(spies.playbookResolveSceneNeed).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByText(/Pulled/i)).toBeInTheDocument();
  });

  it('[REQ-playbook-013.S1] a refused scene need shows its toast and never escapes as an unhandled rejection', async () => {
    const user = userEvent.setup();
    const escapedRejections: unknown[] = [];
    const recordEscape = (reason: unknown) => {
      escapedRejections.push(reason);
    };
    process.on('unhandledRejection', recordEscape);

    try {
      const { client } = createMockApiClient({
        playbookListMoves: async () => [],
        playbookResolveSceneNeed: async () => {
          throw new Error('BAD_REQUEST: intent must not be empty');
        },
      });

      renderPlaybookList(client);

      await screen.findByText(/No moves yet/i);

      const intentInput = screen.getByLabelText(/Intent/i);
      await user.clear(intentInput);
      await user.type(intentInput, 'Land one defining figure');

      const feelInput = screen.getByLabelText(/Feel/i);
      await user.clear(feelInput);
      await user.type(feelInput, 'impact');

      await user.click(screen.getByRole('button', { name: /Resolve Scene Need/i }));

      expect(
        await screen.findByText(
          'Failed to resolve scene need: BAD_REQUEST: intent must not be empty',
        ),
      ).toBeInTheDocument();
      expect(screen.queryByText(/Pulled:/)).toBeNull();
      expect(screen.queryByText(/Created:/)).toBeNull();
      expect(screen.getByRole('button', { name: /Resolve Scene Need/i })).toBeEnabled();

      // Node reports a rejection as unhandled on a later tick, once the handler stopped awaiting.
      for (let turn = 0; turn < 5; turn += 1) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }

      expect(escapedRejections.map(String)).toEqual([]);
    } finally {
      process.off('unhandledRejection', recordEscape);
    }
  });

  it('[REQ-playbook-013.S2] renders empty state when playbook has no active moves', async () => {
    const { client } = createMockApiClient({
      playbookListMoves: async () => [],
    });

    renderPlaybookList(client);

    expect(await screen.findByText(/No moves yet/i)).toBeInTheDocument();
  });
});
