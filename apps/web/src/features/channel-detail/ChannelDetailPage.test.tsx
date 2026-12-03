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

const scriptStep = () => screen.getByTestId(TID.stepTimelineItem('script'));
const stepGateRadio = (step: string, option: 'Pause for me' | 'Keep going') => {
  const id = UI.stepGateRadio(option);
  return within(screen.getByTestId(TID.stepTimelineItem(step))).getByRole(id.role, {
    name: id.name,
  });
};
const editChannelButton = () =>
  screen.getByRole(UI.editChannelButton.role, { name: UI.editChannelButton.name });
const findEditChannelModal = () =>
  screen.findByRole(UI.editChannelModal.role, { name: UI.editChannelModal.name });
const findToastRegion = () => screen.findByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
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
    expect(
      screen.getByRole(UI.moreChannelActionsButton.role, {
        name: UI.moreChannelActionsButton.name,
      }),
    ).toBeInTheDocument();
    expect(screen.queryByTestId(TID.activityZone)).not.toBeInTheDocument();
    expect(screen.queryByText('Nothing in production')).not.toBeInTheDocument();
    expect(
      screen.getByRole(UI.outputPlanSectionHeading.role, {
        name: UI.outputPlanSectionHeading.name,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole(UI.seriesEpisodeFieldsHeading.role, {
        name: UI.seriesEpisodeFieldsHeading.name,
      }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Custom fields' })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Description & channel values' }),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId(TID.stepTimelineItem('topic'))).toBeInTheDocument();
    expect(screen.getAllByTestId(TID.gateBand)).toHaveLength(5);
    expect(screen.getByText('Series plan')).toBeInTheDocument();
    expect(within(scriptStep()).getByRole('heading', { name: 'Script' })).toBeInTheDocument();
    expect(
      within(scriptStep())
        .getAllByTestId(TID.outputItemName)
        .map((el) => el.textContent),
    ).toContain('Script');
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

    expect(stepGateRadio('script', 'Pause for me')).toBeChecked();
    await user.click(stepGateRadio('script', 'Keep going'));

    await waitFor(() => {
      expect(spies.channelsSetStepReview).toHaveBeenCalledWith({
        channelId: 'ch_1',
        step: 'script',
        mode: 'auto',
      });
    });
    await waitFor(() => {
      expect(stepGateRadio('script', 'Keep going')).toBeChecked();
    });
    expect(within(scriptStep()).getByTestId(TID.gateBand)).toHaveTextContent(
      'Continues to Material automatically',
    );
    expect(within(scriptStep()).getByTestId(TID.gateBand)).toHaveAttribute('data-gate', 'flow');
    const scriptActors = within(scriptStep()).getAllByTestId(TID.actorChip);
    expect(scriptActors.length).toBeGreaterThan(0);
    for (const actor of scriptActors) {
      expect(actor).toHaveAttribute('data-actor', 'agent');
    }
    expect(await findToastRegion()).toHaveTextContent('Episodes no longer wait after Script');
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
              key: d.key ?? 'disclaimer',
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

    // Open Edit channel Modal: Channel fields table must not offer AI as filledBy (N1).
    await user.click(editChannelButton());
    const editModal = await findEditChannelModal();
    expect(within(editModal).queryByRole('option', { name: /^AI$/i })).not.toBeInTheDocument();
    expect(within(editModal).queryByRole('option', { name: /^Agent$/i })).not.toBeInTheDocument();

    await user.click(
      within(editModal).getByRole(UI.attributeAddRowButton.role, {
        name: UI.attributeAddRowButton.name,
      }),
    );
    const nameInputs = within(editModal).getAllByRole(UI.attributeNameInput.role, {
      name: UI.attributeNameInput.name,
    });
    const newNameInput = nameInputs[nameInputs.length - 1]!;
    await user.type(newNameInput, 'Disclaimer');

    const valueId = UI.attributeValueInput('Disclaimer');
    const valueInput = await within(editModal).findByRole(valueId.role, { name: valueId.name });
    await user.type(valueInput, 'Not financial advice.');

    await user.click(
      within(editModal).getByRole(UI.saveChannelChangesButton.role, {
        name: UI.saveChannelChangesButton.name,
      }),
    );

    await waitFor(() => {
      expect(spies.channelsSetFieldDefinitions).toHaveBeenCalledTimes(1);
    });
    expect(
      (
        spies.channelsSetFieldDefinitions.mock.calls[0]?.[0] as {
          definitions: Array<{ label: string; filledBy: string }>;
        }
      ).definitions,
    ).toEqual(
      expect.arrayContaining([expect.objectContaining({ label: 'Disclaimer', filledBy: 'owner' })]),
    );

    await waitFor(() => {
      expect(spies.channelsSetFieldValues).toHaveBeenCalledTimes(1);
    });

    await waitFor(() => {
      const profileItems = screen.getAllByTestId(TID.profileFieldItem);
      expect(
        profileItems.some(
          (item) =>
            item.textContent?.includes('Disclaimer') &&
            item.textContent?.includes('Not financial advice.'),
        ),
      ).toBe(true);
    });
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
      within(editModal).getByRole(UI.saveChannelChangesButton.role, {
        name: UI.saveChannelChangesButton.name,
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
