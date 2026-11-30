import { describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiProvider } from '../../shared/api';
import { ToastProvider } from '../../shared/ui/ToastProvider';
import { createMockApiClient, makeDefaultChannelDetail } from '../../test/mock-api';
import { ChannelDetailPage } from './ChannelDetailPage';

function renderChannelDetail(
  channelId: string,
  client: ReturnType<typeof createMockApiClient>['client'],
  onDeleted?: () => void,
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <ApiProvider client={client}>
        <ToastProvider>
          <ChannelDetailPage channelId={channelId} onDeleted={onDeleted} />
        </ToastProvider>
      </ApiProvider>
    </QueryClientProvider>,
  );
}

describe('ChannelDetailPage', () => {
  it('[REQ-channel-014.S1] renders layered channel detail cards including Now activity, Outputs & Review Map, Custom Fields, and Description', async () => {
    const { client } = createMockApiClient({
      channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
    });

    renderChannelDetail('ch_1', client);

    expect(await screen.findByText('Anon Analyst')).toBeInTheDocument();
    expect(screen.getByText('Nothing in production')).toBeInTheDocument();
    expect(screen.getByText('Series plan')).toBeInTheDocument();
    expect(screen.getByText('Script')).toBeInTheDocument();
    expect(screen.getByText('Plain-English breakdowns of public filings.')).toBeInTheDocument();
  });

  it('[REQ-channel-014.S2] toggles a step review mode on the channel detail page', async () => {
    const user = userEvent.setup();
    const initial = makeDefaultChannelDetail({ id: 'ch_1' });
    const afterAuto = makeDefaultChannelDetail({
      id: 'ch_1',
      outputPlan: {
        ...initial.outputPlan,
        types: initial.outputPlan.types.map((t) =>
          t.step === 'script' ? { ...t, approver: 'agent' as const } : t,
        ),
      },
      reviewMap: {
        ...initial.reviewMap,
        steps: initial.reviewMap.steps.map((s) =>
          s.step === 'script' ? { ...s, mode: 'auto' as const, ownerApprovedCount: 0 } : s,
        ),
      },
    });

    let current = initial;
    const { client, spies } = createMockApiClient({
      channelsGet: async () => current,
      channelsSetStepReview: async () => {
        current = afterAuto;
        return afterAuto;
      },
    });

    renderChannelDetail('ch_1', client);

    await screen.findByText('Anon Analyst');

    const scriptToggle = screen.getByRole('button', { name: /Toggle script review/i });
    await user.click(scriptToggle);

    await waitFor(() => {
      expect(spies.channelsSetStepReview).toHaveBeenCalledWith({
        channelId: 'ch_1',
        step: 'script',
        mode: 'auto',
      });
    });
  });

  it('[REQ-channel-014.S3] defines a channel custom field without offering AI filledBy and saves its channel value', async () => {
    const user = userEvent.setup();
    let current = makeDefaultChannelDetail({ id: 'ch_1' });

    const { client, spies } = createMockApiClient({
      channelsGet: async () => current,
      channelsSetFieldDefinitions: async (input) => {
        current = {
          ...current,
          fieldDefinitions: [
            ...current.fieldDefinitions.filter((d) => d.level !== input.level),
            ...input.definitions.map((d) => ({
              key: d.key ?? 'disclaimer-tagline',
              label: d.label,
              level: input.level,
              kind: d.kind,
              filledBy: d.filledBy,
              instruction: d.instruction,
              givenTo: d.givenTo,
              removed: false,
            })),
          ],
        };
        return current;
      },
      channelsSetFieldValues: async (input) => {
        const nextValues: Record<string, string | string[]> = { ...current.channelFieldValues };
        for (const [k, v] of Object.entries(input.values)) {
          if (v === null) {
            delete nextValues[k];
          } else {
            nextValues[k] = v;
          }
        }
        current = { ...current, channelFieldValues: nextValues };
        return {
          channelId: input.channelId,
          level: input.level,
          entityId: input.entityId,
          values: nextValues,
        };
      },
    });

    renderChannelDetail('ch_1', client);

    await screen.findByText('Anon Analyst');

    // Channel tab should not offer AI as filledBy
    const channelTab = screen.getByRole('tab', { name: /^Channel$/i });
    await user.click(channelTab);
    expect(screen.queryByRole('option', { name: /^AI$/i })).not.toBeInTheDocument();

    await user.type(screen.getByLabelText(/Field label/i), 'Disclaimer Tagline');
    await user.click(screen.getByRole('button', { name: /Save fields/i }));

    await waitFor(() => {
      expect(spies.channelsSetFieldDefinitions).toHaveBeenCalledTimes(1);
    });

    const valueInput = await screen.findByLabelText(/Disclaimer Tagline/i);
    await user.type(valueInput, 'Not financial advice.');
    await user.click(screen.getByRole('button', { name: /Save description/i }));

    await waitFor(() => {
      expect(spies.channelsSetFieldValues).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByText(/Not financial advice\./)).toBeInTheDocument();
  });

  it('[REQ-channel-015.S2] displays pending toast then error toast when saving an invalid channel description fails', async () => {
    const user = userEvent.setup();
    let rejectUpdate!: (err: Error) => void;

    const { client } = createMockApiClient({
      channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
      channelsUpdate: () =>
        new Promise((_resolve, reject) => {
          rejectUpdate = reject;
        }),
    });

    renderChannelDetail('ch_1', client);

    await screen.findByText('Anon Analyst');

    const descInput = screen.getByLabelText(/Channel description/i);
    await user.clear(descInput);
    await user.type(descInput, 'One. Two. Three. Four.');
    await user.click(screen.getByRole('button', { name: /Save description/i }));

    expect(await screen.findByRole('status')).toHaveTextContent(/Saving/i);

    rejectUpdate(new Error('Description must be lean (at most 3 sentences and 500 characters)'));

    await waitFor(() => {
      const toast = screen.getByRole('status');
      expect(toast).toHaveTextContent(/Save failed/i);
      expect(toast).toHaveTextContent(/3 sentences/i);
    });
  });
});
