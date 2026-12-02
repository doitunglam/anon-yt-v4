import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TID, UI } from '../../shared/ui/test-ids';
import { createMockApiClient, makeDefaultChannelDetail } from '../../test/mock-api';
import { renderWithProviders } from '../../test/render';
import { ChannelDetailPage } from './ChannelDetailPage';

function renderChannelDetail(
  channelId: string,
  client: ReturnType<typeof createMockApiClient>['client'],
  onDeleted?: () => void,
) {
  return renderWithProviders(<ChannelDetailPage channelId={channelId} onDeleted={onDeleted} />, {
    client,
  });
}

const scriptToggle = () => {
  const id = UI.toggleStepReviewButtonMatch('script');
  return screen.getByRole(id.role, { name: id.name });
};
const editCustomFieldsButton = () =>
  screen.getByRole(UI.editCustomFieldsButton.role, { name: UI.editCustomFieldsButton.name });
const findCustomFieldsModal = () =>
  screen.findByRole(UI.customFieldsModal.role, { name: UI.customFieldsModal.name });
const editChannelButton = () =>
  screen.getByRole(UI.editChannelButton.role, { name: UI.editChannelButton.name });
const findEditChannelModal = () =>
  screen.findByRole(UI.editChannelModal.role, { name: UI.editChannelModal.name });
const findToastRegion = () =>
  screen.findByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
const toastRegion = () => screen.getByRole(UI.toastRegion.role, { name: UI.toastRegion.name });

describe('ChannelDetailPage', () => {
  it('[REQ-channel-014.S1] renders layered channel detail cards including Now activity, Outputs & Review Map, Custom Fields, and Description', async () => {
    const { client } = createMockApiClient({
      channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
    });

    renderChannelDetail('ch_1', client);

    expect(await screen.findByText('Anon Analyst')).toBeInTheDocument();
    expect(screen.getByTestId(TID.entityStatusBadge)).toHaveTextContent('Ready');
    expect(editChannelButton()).toBeInTheDocument();
    expect(screen.queryByTestId(TID.activityZone)).not.toBeInTheDocument();
    expect(screen.queryByText('Nothing in production')).not.toBeInTheDocument();
    expect(screen.getByTestId(TID.stepTimelineItem('topic'))).toBeInTheDocument();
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

    const scriptButton = scriptToggle();
    await user.click(scriptButton);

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

    // Open Custom Fields Modal; Channel tab should not offer AI as filledBy
    await user.click(editCustomFieldsButton());
    const modal = await findCustomFieldsModal();
    const channelTabId = UI.customFieldLevelTab('Channel');
    const channelTab = within(modal).getByRole(channelTabId.role, { name: channelTabId.name });
    await user.click(channelTab);
    expect(within(modal).queryByRole('option', { name: /^AI$/i })).not.toBeInTheDocument();

    await user.type(
      within(modal).getByRole(UI.fieldLabelInput.role, { name: UI.fieldLabelInput.name }),
      'Disclaimer Tagline',
    );
    await user.click(
      within(modal).getByRole(UI.saveFieldsButton.role, { name: UI.saveFieldsButton.name }),
    );

    await waitFor(() => {
      expect(spies.channelsSetFieldDefinitions).toHaveBeenCalledTimes(1);
    });

    await user.keyboard('{Escape}');

    await user.click(editChannelButton());
    const editModal = await findEditChannelModal();
    const valueInputId = UI.channelCustomFieldInput('Disclaimer Tagline');
    const valueInput = await within(editModal).findByRole(valueInputId.role, {
      name: valueInputId.name,
    });
    await user.type(valueInput, 'Not financial advice.');
    await user.click(
      within(editModal).getByRole(UI.saveDescriptionButton.role, {
        name: UI.saveDescriptionButton.name,
      }),
    );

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

    await user.click(editChannelButton());
    const editModal = await findEditChannelModal();
    const descInput = within(editModal).getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
    });
    await user.clear(descInput);
    await user.type(descInput, 'One. Two. Three. Four.');
    await user.click(
      within(editModal).getByRole(UI.saveDescriptionButton.role, {
        name: UI.saveDescriptionButton.name,
      }),
    );

    expect(await findToastRegion()).toHaveTextContent(/Saving/i);

    rejectUpdate(new Error('Description must be lean (at most 3 sentences and 500 characters)'));

    await waitFor(() => {
      const toast = toastRegion();
      expect(toast).toHaveTextContent(/Save failed/i);
      expect(toast).toHaveTextContent(/3 sentences/i);
    });
  });
});
