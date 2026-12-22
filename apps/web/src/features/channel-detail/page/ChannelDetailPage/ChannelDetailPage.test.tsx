import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ChannelDetail, FieldDefinition, OutputType } from '@aio/contract';
import { TID, UI } from '../../../../shared/ui';
import { createFakeChannelServer } from '../../../../test/fake-channel-server';
import { createMockApiClient, makeDefaultChannelDetail } from '../../../../test/mock-api';
import { renderWithProviders } from '../../../../test/render';
import {
  channelField,
  editChannelButton,
  findEditChannelModal,
  findToastRegion,
  scriptStep,
  stepPauseToggle,
  toastRegion,
} from '../../../../test/channel-fixtures';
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

function channelWithFields(overrides: Partial<ChannelDetail> = {}): ChannelDetail {
  return makeDefaultChannelDetail({
    fieldDefinitions: [channelField('tagline', 'Tagline')],
    channelFieldValues: { tagline: 'Follow the money' },
    ...overrides,
  });
}

async function expandAssembly(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  const step = within(screen.getByTestId(TID.stepTimelineItem('assembly')));
  await user.click(step.getByRole(UI.showMoreButton.role, { name: UI.showMoreButton.name }));
  expect(
    await step.findByRole(UI.showLessButton.role, { name: UI.showLessButton.name }),
  ).toBeInTheDocument();
}

describe('ChannelDetailPage', () => {
  it('[REQ-channel-014.S1] renders layered channel detail cards including Now activity, Outputs & Review Map, Custom Fields, and Description', async () => {
    const { client } = createMockApiClient({
      channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
    });

    renderChannelDetail('ch_1', client);

    expect(await screen.findByRole('button', { name: 'Edit channel' })).toBeInTheDocument();
    expect(screen.getByTestId(TID.entityStatusBadge)).toHaveTextContent('Ready');
    expect(editChannelButton()).toBeInTheDocument();
    const deleteId = UI.deleteEntityButton('channel');
    expect(screen.getByRole(deleteId.role, { name: deleteId.name })).toBeInTheDocument();
    // D12: a single header action is an inline icon, never a one-item ⋯ menu.
    expect(screen.queryByRole('button', { name: 'More channel actions' })).not.toBeInTheDocument();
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
    expect(screen.getAllByRole(UI.stepPauseToggle('Topic').role)).toHaveLength(5);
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
      channelsUpdateOutputPlan: async () => {
        current = afterAuto;
        return afterAuto;
      },
    });

    renderChannelDetail('ch_1', client);

    await screen.findByRole('button', { name: 'Edit channel' });

    expect(stepPauseToggle('script')).toBeChecked();
    await user.click(stepPauseToggle('script'));

    await waitFor(() => {
      expect(spies.channelsUpdateOutputPlan).toHaveBeenCalledWith(
        expect.objectContaining({
          channelId: 'ch_1',
          basePlan: initial.outputPlan,
          types: afterAuto.outputPlan.types,
        }),
        expect.anything(),
      );
    });
    await waitFor(() => {
      expect(stepPauseToggle('script')).not.toBeChecked();
    });
    // D13: no gate band or segmented control survives beside the switch.
    expect(within(scriptStep()).queryByText('Continues to Material automatically')).toBeNull();
    expect(within(scriptStep()).queryByRole('radio', { name: 'Pause for me' })).toBeNull();
    expect(within(scriptStep()).queryByRole('radio', { name: 'Keep going' })).toBeNull();
    const scriptActors = within(scriptStep()).getAllByTestId(TID.actorChip);
    expect(scriptActors.length).toBeGreaterThan(0);
    for (const actor of scriptActors) {
      expect(actor).toHaveAttribute('data-actor', 'agent');
    }
    expect(screen.queryByText('Output plan saved')).not.toBeInTheDocument();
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

    await screen.findByRole('button', { name: 'Edit channel' });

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

    await screen.findByRole('button', { name: 'Edit channel' });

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

describe('ChannelDetailPage read states', () => {
  it('[REQ-channel-014.S1] shows the loading skeleton, then the channel', async () => {
    const { client } = createMockApiClient({ channelsGet: () => new Promise(() => {}) });

    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client });

    expect(await screen.findByText('Loading channel…')).toBeInTheDocument();
    expect(screen.getByTestId(TID.channelDetailLoading)).toBeInTheDocument();
    expect(
      screen.queryByRole(UI.editChannelButton.role, { name: UI.editChannelButton.name }),
    ).not.toBeInTheDocument();
  });

  it('[REQ-channel-014.S1] shows the load error alert with the server reason', async () => {
    const { client } = createMockApiClient({
      channelsGet: () => Promise.reject(new Error('API is unreachable')),
    });

    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client });

    const alert = await screen.findByTestId(TID.channelLoadErrorAlert);
    expect(alert).toHaveTextContent('Failed to load channel: API is unreachable');
    expect(alert).toHaveAttribute('role', 'alert');
    expect(screen.queryByTestId(TID.channelNotFoundAlert)).not.toBeInTheDocument();
  });
});

describe('ChannelDetailPage form identities', () => {
  it('[REQ-channel-014.S3] names the custom-field level tabs and the new-field form', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([channelWithFields()]);
    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });
    await screen.findByRole('button', { name: 'Edit channel' });

    await user.click(
      screen.getByRole(UI.editChannelButton.role, { name: UI.editChannelButton.name }),
    );
    const modal = within(
      await screen.findByRole(UI.editChannelModal.role, { name: UI.editChannelModal.name }),
    );

    // Channel fields stay owner-filled inside the attribute table (no AI/Agent option, no level tabs)
    expect(modal.queryByRole('tablist')).not.toBeInTheDocument();
    expect(modal.queryByRole('option', { name: /^AI$/i })).not.toBeInTheDocument();

    await user.click(
      modal.getByRole(UI.attributeAddRowButton.role, { name: UI.attributeAddRowButton.name }),
    );
    const rows = modal.getAllByTestId(TID.attributeRow);
    const newRow = rows[rows.length - 1]!;
    await user.type(
      within(newRow).getByRole(UI.attributeNameInput.role, { name: UI.attributeNameInput.name }),
      'Sign-off',
    );
    await user.type(
      modal.getByRole(UI.attributeDescriptionInput('Sign-off').role, {
        name: UI.attributeDescriptionInput('Sign-off').name,
      }),
      'Keep it short.',
    );

    await user.click(
      within(newRow).getByRole(UI.attributeNameInput.role, { name: UI.attributeNameInput.name }),
    );
    const kindSelect = modal.getByRole(UI.attributeKindSelect.role, {
      name: UI.attributeKindSelect.name,
    });
    expect(
      within(kindSelect)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Short text', 'List, one item per line']);

    await user.click(
      modal.getByRole(UI.saveChannelChangesButton.role, {
        name: UI.saveChannelChangesButton.name,
      }),
    );

    await waitFor(() => expect(server.spies.channelsSetFieldDefinitions).toHaveBeenCalledTimes(1));
    expect(server.spies.channelsSetFieldDefinitions.mock.calls[0]?.[0]).toMatchObject({
      channelId: 'ch_1',
      level: 'channel',
      definitions: [
        { key: 'tagline', label: 'Tagline' },
        {
          label: 'Sign-off',
          kind: 'text',
          filledBy: 'owner',
          instruction: 'Keep it short.',
        },
      ],
    });
  });

  it('[REQ-channel-014.S3] saves the Language input of the Description form', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([channelWithFields()]);
    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });
    await screen.findByRole('button', { name: 'Edit channel' });

    await user.click(
      screen.getByRole(UI.editChannelButton.role, { name: UI.editChannelButton.name }),
    );
    const editModal = within(
      await screen.findByRole(UI.editChannelModal.role, { name: UI.editChannelModal.name }),
    );

    const language = editModal.getByRole(UI.channelDetailLanguageInput.role, {
      name: UI.channelDetailLanguageInput.name,
    });
    expect(language).toHaveValue('English');
    await user.clear(language);
    await user.type(language, 'Portu');
    await user.click(await screen.findByRole('option', { name: 'Portuguese' }));
    await user.click(
      editModal.getByRole(UI.saveChannelChangesButton.role, {
        name: UI.saveChannelChangesButton.name,
      }),
    );

    await waitFor(() => expect(server.spies.channelsUpdate).toHaveBeenCalledTimes(1));
    expect(server.spies.channelsUpdate.mock.calls[0]?.[0]).toEqual({
      channelId: 'ch_1',
      language: 'Portuguese',
    });
    await waitFor(() => expect(server.current('ch_1')?.language).toBe('Portuguese'));
  });

  it('[REQ-channel-014.S3] moves an output down and back up within its step by keyboard reorder', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([
      channelWithFields({
        outputPlan: {
          salvage: 'ai',
          types: [
            {
              id: 'out_research',
              name: 'Research',
              kind: 'fact-sheet',
              step: 'investigation',
              brief: '',
              checklist: [],
              partChecklist: [],
              approver: 'owner',
              settings: {},
            },
            {
              id: 'out_clippings',
              name: 'Clippings',
              kind: 'clippings',
              step: 'investigation',
              brief: '',
              checklist: [],
              partChecklist: [],
              approver: 'agent',
              settings: {},
            },
          ],
        },
      }),
    ]);
    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });
    await screen.findByRole('button', { name: 'Edit channel' });

    const investigationStep = screen.getByTestId(TID.stepTimelineItem('investigation'));
    const researchHandle = UI.dragOutputHandle('Research');
    const handle = within(investigationStep).getByRole(researchHandle.role, {
      name: researchHandle.name,
    });
    expect(handle).toBeEnabled();

    // Reorder is drag/keyboard only (D11): Space to lift, ArrowDown to move, Space to drop.
    handle.focus();
    await user.keyboard(' ');
    await user.keyboard('{ArrowDown}');
    await user.keyboard(' ');
    await waitFor(() =>
      expect(server.current('ch_1')?.outputPlan.types.map((type) => type.name)).toEqual([
        'Clippings',
        'Research',
      ]),
    );

    within(screen.getByTestId(TID.stepTimelineItem('investigation')))
      .getByRole(researchHandle.role, { name: researchHandle.name })
      .focus();
    await user.keyboard(' ');
    await user.keyboard('{ArrowUp}');
    await user.keyboard(' ');
    await waitFor(() =>
      expect(server.current('ch_1')?.outputPlan.types.map((type) => type.name)).toEqual([
        'Research',
        'Clippings',
      ]),
    );
  });
});

function assemblyOutputs(): OutputType[] {
  return [
    {
      id: 'out_video',
      name: 'Video',
      kind: 'video',
      step: 'assembly',
      brief: '',
      checklist: [],
      partChecklist: [],
      approver: 'owner',
      settings: {},
    },
    {
      id: 'out_package',
      name: 'Package',
      kind: 'package',
      step: 'assembly',
      brief: '',
      checklist: [],
      partChecklist: [],
      approver: 'agent',
      settings: {},
    },
    {
      id: 'out_thumb_a',
      name: 'Thumbnail A',
      kind: 'thumbnail',
      step: 'assembly',
      brief: '',
      checklist: [],
      partChecklist: [],
      approver: 'agent',
      settings: {},
    },
    {
      id: 'out_thumb_b',
      name: 'Thumbnail B',
      kind: 'thumbnail',
      step: 'assembly',
      brief: '',
      checklist: [],
      partChecklist: [],
      approver: 'agent',
      settings: {},
    },
    {
      id: 'out_shorts',
      name: 'Shorts',
      kind: 'shorts',
      step: 'assembly',
      brief: '',
      checklist: [],
      partChecklist: [],
      approver: 'agent',
      settings: {},
    },
  ];
}

describe('REQ-channel-028 EntityHeader and EntityStatusBadge on ChannelDetailPage', () => {
  it.each([
    {
      label: 'Needs you',
      status: 'needs-you',
      activity: { producing: true, waitingCount: 2, activeItemsCount: 3 },
      planValid: true,
      planRefusal: null,
    },
    {
      label: 'Producing',
      status: 'producing',
      activity: { producing: true, waitingCount: 0, activeItemsCount: 1 },
      planValid: true,
      planRefusal: null,
    },
    {
      label: 'Ready',
      status: 'ready',
      activity: { producing: false, waitingCount: 0, activeItemsCount: 0 },
      planValid: true,
      planRefusal: null,
    },
    {
      label: 'Setup',
      status: 'setup',
      activity: { producing: false, waitingCount: 0, activeItemsCount: 0 },
      planValid: false,
      planRefusal: 'No outputs',
    },
  ])(
    '[REQ-channel-028.S1] renders single EntityStatusBadge "$label" on EntityHeader',
    async ({ label, status, activity, planValid, planRefusal }) => {
      const { client } = createMockApiClient({
        channelsGet: async () =>
          makeDefaultChannelDetail({
            id: 'ch_1',
            activity,
            planValidation: { valid: planValid, refusal: planRefusal, problems: [] },
          }),
      });

      renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client });
      await screen.findByRole('button', { name: 'Edit channel' });

      const badges = screen.getAllByTestId(TID.entityStatusBadge);
      expect(badges).toHaveLength(1);
      expect(badges[0]).toHaveTextContent(label);
      expect(badges[0]).toHaveAttribute('data-status', status);

      const headerMeta = screen.getByTestId(TID.channelHeaderMeta);
      const categories = within(headerMeta).getAllByTestId(TID.categoryText);
      expect(categories.some((el) => /Finance niche/i.test(el.textContent ?? ''))).toBe(true);
    },
  );

  it('[REQ-channel-028.S2] Setup EntityStatusBadge on EntityHeader opens plan refusal only via info trigger', async () => {
    const user = userEvent.setup();
    const { client } = createMockApiClient({
      channelsGet: async () =>
        makeDefaultChannelDetail({
          id: 'ch_1',
          niche: 'custom',
          outputPlan: { salvage: 'ai', types: [] },
          planValidation: { valid: false, refusal: 'No outputs', problems: [] },
        }),
    });

    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client });
    const badge = await screen.findByTestId(TID.entityStatusBadge);
    expect(badge).toHaveTextContent('Setup');

    badge.focus();
    expect(screen.queryByTestId(TID.statusRefusalPopover)).not.toBeInTheDocument();
    const info = screen.getByRole(UI.statusRefusalInfoButton.role, {
      name: UI.statusRefusalInfoButton.name,
    });
    await user.click(info);
    expect(await screen.findByTestId(TID.statusRefusalPopover)).toHaveTextContent('No outputs');
    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.queryByTestId(TID.statusRefusalPopover)).not.toBeInTheDocument(),
    );
  });
});

describe('REQ-channel-029 conditional activity zone', () => {
  it('[REQ-channel-029.S1] omits activity zone and "Nothing in production" when channel is idle', async () => {
    const { client } = createMockApiClient({
      channelsGet: async () =>
        makeDefaultChannelDetail({
          id: 'ch_1',
          activity: { producing: false, waitingCount: 0, activeItemsCount: 0 },
        }),
    });

    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client });
    await screen.findByRole('button', { name: 'Edit channel' });

    expect(screen.queryByTestId(TID.activityZone)).not.toBeInTheDocument();
    expect(screen.queryByText('Nothing in production')).not.toBeInTheDocument();
  });
});

describe('REQ-channel-030 Timeline and drag-and-drop output reordering', () => {
  it('[REQ-channel-030.S1] renders five steps inside Mantine Timeline without numbered prefixes', async () => {
    const { client } = createMockApiClient({
      channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
    });

    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client });
    await screen.findByRole('button', { name: 'Edit channel' });

    for (const step of ['topic', 'investigation', 'script', 'material', 'assembly']) {
      expect(screen.getByTestId(TID.stepTimelineItem(step))).toBeInTheDocument();
    }
    expect(screen.queryByText(/^\s*1\.\s+Topic/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^\s*2\.\s+Investigation/)).not.toBeInTheDocument();
  });

  it('[REQ-channel-030.S2] reorders outputs via keyboard DnD with basePlan CAS and no row Menu move items', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([
      makeDefaultChannelDetail({
        id: 'ch_1',
        outputPlan: { salvage: 'ai', types: assemblyOutputs() },
      }),
    ]);

    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });
    await screen.findByRole('button', { name: 'Edit channel' });

    // Thumbnail B is the 4th row: expand Assembly first (REQ-channel-030 M7). Reorder is drag
    // and keyboard only (D11), so the move is Space/ArrowUp/Space on its grip, never a menu item.
    await expandAssembly(user);
    // D12/D11: the row carries no `Actions for …` menu trigger and no move control at rest.
    const thumbBRow = within(screen.getByTestId(TID.stepTimelineItem('assembly')))
      .getAllByTestId(TID.outputItem)
      .find((row) => within(row).getByTestId(TID.outputItemName).textContent === 'Thumbnail B')!;
    expect(within(thumbBRow).queryByRole('button', { name: /^Actions for / })).toBeNull();
    expect(within(thumbBRow).queryByRole('button', { name: /^Move .* (up|down)$/ })).toBeNull();
    const thumbBHandle = UI.dragOutputHandle('Thumbnail B');
    screen.getByRole(thumbBHandle.role, { name: thumbBHandle.name }).focus();
    await user.keyboard(' ');
    await user.keyboard('{ArrowUp}');
    await user.keyboard(' ');

    await waitFor(() => expect(server.spies.channelsUpdateOutputPlan).toHaveBeenCalledTimes(1));
    expect(server.current('ch_1')?.outputPlan.types.map((t) => t.name)).toEqual([
      'Video',
      'Package',
      'Thumbnail B',
      'Thumbnail A',
      'Shorts',
    ]);
    expect(
      (server.spies.channelsUpdateOutputPlan.mock.calls[0]?.[0] as { basePlan?: unknown }).basePlan,
    ).toBeDefined();

    // Keyboard DnD on Thumbnail A handle: Space, ArrowUp, Space
    const handleId = UI.dragOutputHandle('Thumbnail A');
    const handle = screen.getByRole(handleId.role, { name: handleId.name });
    handle.focus();
    await user.keyboard(' ');
    await user.keyboard('{ArrowUp}');
    await user.keyboard(' ');

    await waitFor(() => expect(server.spies.channelsUpdateOutputPlan).toHaveBeenCalledTimes(2));
    expect(server.current('ch_1')?.outputPlan.types.map((t) => t.name)).toEqual([
      'Video',
      'Package',
      'Thumbnail A',
      'Thumbnail B',
      'Shorts',
    ]);
  });

  it('[REQ-channel-030.S3] fixed-step kind stays in its step while document output can move across steps', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([
      makeDefaultChannelDetail({
        id: 'ch_1',
        outputPlan: {
          salvage: 'ai',
          types: [
            {
              id: 'out_disclaimer',
              name: 'Disclaimer',
              kind: 'document',
              step: 'script',
              brief: '',
              checklist: [],
              partChecklist: [],
              approver: 'agent',
              settings: {},
            },
            {
              id: 'out_script',
              name: 'Script',
              kind: 'script',
              step: 'script',
              brief: '',
              checklist: [],
              partChecklist: [],
              approver: 'owner',
              settings: {},
            },
          ],
        },
      }),
    ]);

    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });
    await screen.findByRole('button', { name: 'Edit channel' });

    // Script is fixed to `script` and sits last, so keyboard ArrowDown at the step boundary is
    // refused with the announcement and nothing is saved. D11: the row carries no `Move down`
    // control at all, so the refusal can only come from the grip.
    const scriptRow = within(screen.getByTestId(TID.stepTimelineItem('script')))
      .getAllByTestId(TID.outputItem)
      .find((row) => within(row).getByTestId(TID.outputItemName).textContent === 'Script')!;
    expect(within(scriptRow).queryByRole('button', { name: /^Move .* (up|down)$/ })).toBeNull();
    expect(within(scriptRow).queryByRole('button', { name: /^Actions for / })).toBeNull();
    const scriptHandle = UI.dragOutputHandle('Script');
    screen.getByRole(scriptHandle.role, { name: scriptHandle.name }).focus();
    await user.keyboard(' ');
    await user.keyboard('{ArrowDown}');
    expect(screen.getByText('Script cannot move down further.')).toBeInTheDocument();
    await user.keyboard(' '); // drop unchanged
    expect(server.spies.channelsUpdateOutputPlan).not.toHaveBeenCalled();
    expect(
      server
        .current('ch_1')
        ?.outputPlan.types.filter((t) => t.step === 'script')
        .map((t) => t.name),
    ).toEqual(['Disclaimer', 'Script']);

    // Disclaimer (document, step: 'any') may cross its step boundary: one ArrowDown swaps it
    // below Script inside `script`, the next takes it into `material`.
    const disclaimerHandle = UI.dragOutputHandle('Disclaimer');
    screen.getByRole(disclaimerHandle.role, { name: disclaimerHandle.name }).focus();
    await user.keyboard(' ');
    await user.keyboard('{ArrowDown}');
    await user.keyboard('{ArrowDown}');
    await user.keyboard(' ');
    await waitFor(() => expect(server.spies.channelsUpdateOutputPlan).toHaveBeenCalledTimes(1));
    expect(
      server.current('ch_1')?.outputPlan.types.find((t) => t.name === 'Disclaimer')?.step,
    ).toBe('material');
    expect(server.current('ch_1')?.outputPlan.types.find((t) => t.name === 'Script')?.step).toBe(
      'script',
    );
  });

  it('[REQ-channel-030.S4] failed or conflicted reorder rolls back to server order and shows error toast', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([
      makeDefaultChannelDetail({
        id: 'ch_1',
        outputPlan: { salvage: 'ai', types: assemblyOutputs() },
      }),
    ]);

    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });
    await screen.findByRole('button', { name: 'Edit channel' });

    await expandAssembly(user);
    server.failNext('updateOutputPlan', 'Output plan changed elsewhere', 'CONFLICT');
    const thumbBHandle = UI.dragOutputHandle('Thumbnail B');
    screen.getByRole(thumbBHandle.role, { name: thumbBHandle.name }).focus();
    await user.keyboard(' ');
    await user.keyboard('{ArrowUp}');
    await user.keyboard(' ');

    const toast = await screen.findByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
    await waitFor(() => expect(toast).toHaveTextContent('Output plan changed elsewhere'));

    const assembly = screen.getByTestId(TID.stepTimelineItem('assembly'));
    const names = within(assembly)
      .getAllByTestId(TID.outputItemName)
      .map((el) => el.textContent);
    expect(names).toEqual(['Video', 'Package', 'Thumbnail A', 'Thumbnail B', 'Shorts']);
  });
});

describe('REQ-channel-031 custom-field preset suggestion chips in EditChannelModal', () => {
  it('[REQ-channel-031.S3] Add preset fields adds missing and restores removed preset fields without duplicates', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([
      makeDefaultChannelDetail({
        id: 'ch_1',
        niche: 'finance',
        fieldDefinitions: [
          channelField('target-audience', 'Target Audience'),
          channelField('house-tone', 'House Tone', { removed: true }),
        ],
      }),
    ]);

    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });
    await screen.findByRole('button', { name: 'Edit channel' });

    await user.click(
      screen.getByRole(UI.editChannelButton.role, { name: UI.editChannelButton.name }),
    );
    const modal = await screen.findByRole(UI.editChannelModal.role, {
      name: UI.editChannelModal.name,
    });

    const houseToneChip = UI.presetSuggestionChip('House Tone');
    const disclaimerChip = UI.presetSuggestionChip('Disclaimer Tagline');
    await user.click(
      within(modal).getByRole(houseToneChip.role, { name: new RegExp(houseToneChip.name, 'i') }),
    );
    await user.click(
      within(modal).getByRole(disclaimerChip.role, { name: new RegExp(disclaimerChip.name, 'i') }),
    );

    await user.click(
      within(modal).getByRole(UI.saveChannelChangesButton.role, {
        name: UI.saveChannelChangesButton.name,
      }),
    );

    await waitFor(() => expect(server.spies.channelsSetFieldDefinitions).toHaveBeenCalled());
    const call = server.spies.channelsSetFieldDefinitions.mock.calls[0]?.[0] as {
      baseDefinitions?: FieldDefinition[];
    };
    expect(call.baseDefinitions).toBeDefined();

    const activeChannelKeys =
      server
        .current('ch_1')
        ?.fieldDefinitions.filter((d) => d.level === 'channel' && !d.removed)
        .map((d) => d.key) ?? [];
    expect(activeChannelKeys.filter((k) => k === 'target-audience')).toHaveLength(1);
    expect(activeChannelKeys).toContain('house-tone');
    expect(activeChannelKeys).toContain('disclaimer-tagline');
  });
});

describe('REQ-channel-032 Edit channel Modal and read-only profile header', () => {
  it('[REQ-channel-032.S1] renders Description & Channel Values read-only and Edit channel opens Modal', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([
      makeDefaultChannelDetail({
        id: 'ch_1',
        fieldDefinitions: [channelField('tagline', 'Tagline')],
        channelFieldValues: { tagline: 'Follow the money' },
      }),
    ]);

    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });
    await screen.findByRole('button', { name: 'Edit channel' });

    expect(
      screen.queryByRole(UI.channelDetailDescriptionInput.role, {
        name: UI.channelDetailDescriptionInput.name,
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole(UI.saveChannelChangesButton.role, {
        name: UI.saveChannelChangesButton.name,
      }),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId(TID.profileFieldItem)).toHaveTextContent('Follow the money');

    await user.click(
      screen.getByRole(UI.editChannelButton.role, { name: UI.editChannelButton.name }),
    );
    const modal = await screen.findByRole(UI.editChannelModal.role, {
      name: UI.editChannelModal.name,
    });
    expect(
      within(modal).getByRole(UI.channelDetailNameInput.role, {
        name: UI.channelDetailNameInput.name,
      }),
    ).toHaveValue('Anon Analyst');
    expect(
      within(modal).getByRole(UI.channelDetailLanguageInput.role, {
        name: UI.channelDetailLanguageInput.name,
      }),
    ).toHaveValue('English');
    expect(
      within(modal).getByRole(UI.channelDetailDescriptionInput.role, {
        name: UI.channelDetailDescriptionInput.name,
      }),
    ).toHaveValue('Plain-English breakdowns of public filings.');
    const taglineValueId = UI.attributeValueInput('Tagline');
    expect(within(modal).getByRole(taglineValueId.role, { name: taglineValueId.name })).toHaveValue(
      'Follow the money',
    );
  });

  it('[REQ-channel-032.S2] closing Edit channel Modal with dirty draft confirms in place', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([
      makeDefaultChannelDetail({
        id: 'ch_1',
        description: 'Original server description.',
      }),
    ]);

    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });
    await screen.findByRole('button', { name: 'Edit channel' });

    await user.click(
      screen.getByRole(UI.editChannelButton.role, { name: UI.editChannelButton.name }),
    );
    const modal = await screen.findByRole(UI.editChannelModal.role, {
      name: UI.editChannelModal.name,
    });
    const descInput = within(modal).getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
    });
    await user.clear(descInput);
    await user.type(descInput, 'Unsaved edit.');

    await user.keyboard('{Escape}');
    const keepEditing = await within(modal).findByRole(UI.keepEditingButton.role, {
      name: UI.keepEditingButton.name,
    });
    expect(
      within(modal).getByRole(UI.discardChangesButton.role, {
        name: UI.discardChangesButton.name,
      }),
    ).toBeInTheDocument();

    await user.click(keepEditing);
    expect(
      screen.getByRole(UI.editChannelModal.role, { name: UI.editChannelModal.name }),
    ).toBeInTheDocument();
    expect(descInput).toHaveValue('Unsaved edit.');

    await user.keyboard('{Escape}');
    await user.click(
      await within(modal).findByRole(UI.discardChangesButton.role, {
        name: UI.discardChangesButton.name,
      }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole(UI.editChannelModal.role, { name: UI.editChannelModal.name }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByText('Original server description.')).toBeInTheDocument();
  });

  it('[REQ-channel-032.S3] saving in Edit channel Modal updates read-only summary card', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([
      makeDefaultChannelDetail({
        id: 'ch_1',
        description: 'Original server description.',
      }),
    ]);

    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });
    await screen.findByRole('button', { name: 'Edit channel' });

    await user.click(
      screen.getByRole(UI.editChannelButton.role, { name: UI.editChannelButton.name }),
    );
    const modal = await screen.findByRole(UI.editChannelModal.role, {
      name: UI.editChannelModal.name,
    });
    const descInput = within(modal).getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
    });
    await user.clear(descInput);
    await user.type(descInput, 'Updated lean description.');
    await user.click(
      within(modal).getByRole(UI.saveChannelChangesButton.role, {
        name: UI.saveChannelChangesButton.name,
      }),
    );

    await waitFor(() =>
      expect(
        screen.getByRole(UI.toastRegion.role, { name: UI.toastRegion.name }),
      ).toHaveTextContent('Channel saved'),
    );
    expect(
      screen.getByRole(UI.editChannelModal.role, { name: UI.editChannelModal.name }),
    ).toBeInTheDocument();
    expect(within(modal).getByText('No changes')).toBeInTheDocument();
    const profileHeader = screen
      .getAllByRole('banner', { hidden: true })
      .find((el) => within(el).queryByTestId(TID.channelHeaderMeta) !== null);
    expect(profileHeader).toBeDefined();
    await waitFor(() =>
      expect(within(profileHeader!).getByText('Updated lean description.')).toBeInTheDocument(),
    );
  });

  it('[REQ-channel-032.S2] a dirty-draft confirm raised during an in-flight save closes the Modal once the save lands clean', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([
      makeDefaultChannelDetail({ id: 'ch_1', description: 'Original server description.' }),
    ]);

    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });
    await user.click(
      await screen.findByRole(UI.editChannelButton.role, { name: UI.editChannelButton.name }),
    );
    const modal = await screen.findByRole(UI.editChannelModal.role, {
      name: UI.editChannelModal.name,
    });
    const descInput = within(modal).getByRole(UI.channelDetailDescriptionInput.role, {
      name: UI.channelDetailDescriptionInput.name,
    });
    await user.clear(descInput);
    await user.type(descInput, 'Saved while the owner was leaving.');

    // Hold the write at the server so `Escape` can land while it is still in flight.
    const hold = server.hold('update');
    await user.click(
      within(modal).getByRole(UI.saveChannelChangesButton.role, {
        name: UI.saveChannelChangesButton.name,
      }),
    );
    await hold.arrived;

    // The save is pending and the draft is still dirty, so closing asks the owner to confirm.
    expect(within(modal).getByText(/1 unsaved change/)).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(
      within(modal).getByRole(UI.keepEditingButton.role, { name: UI.keepEditingButton.name }),
    ).toBeInTheDocument();

    // The save lands and the draft is clean: the stale prompt must not survive with nothing to
    // discard, and the Modal the owner already asked to close closes on its own.
    hold.release();
    await waitFor(() =>
      expect(
        screen.queryByRole(UI.editChannelModal.role, { name: UI.editChannelModal.name }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.queryByText(/Discard 0 unsaved changes\?/)).not.toBeInTheDocument();
  });
});

describe('REQ-channel-033 profile header with channel fields and overflow delete menu', () => {
  it('[REQ-channel-033.S1] renders avatar, dot status, CategoryText meta, description, and all channel fields without legacy cards', async () => {
    const { client } = createMockApiClient({
      channelsGet: async () =>
        makeDefaultChannelDetail({
          id: 'ch_1',
          name: 'Anon Analyst',
          description: 'Plain-English breakdowns.',
          fieldDefinitions: [
            channelField('target-audience', 'Target audience', {
              instruction: 'Who every episode is written for.',
            }),
            channelField('disclaimer-tagline', 'Disclaimer tagline'),
            channelField('house-tone', 'House tone'),
            channelField('sponsor-policy', 'Sponsor policy'),
          ],
          channelFieldValues: {
            'target-audience': 'Retail investors, 25-40.',
            'disclaimer-tagline': 'Not financial advice.',
            'house-tone': 'Calm, analytical.',
          },
        }),
    });

    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client });
    await screen.findByRole('button', { name: 'Edit channel' });

    expect(screen.queryByRole('heading', { name: 'Anon Analyst' })).not.toBeInTheDocument();
    expect(screen.getByText('AA')).toBeInTheDocument();
    expect(screen.getByTestId(TID.entityStatusBadge)).toHaveTextContent('Ready');

    const headerMeta = screen.getByTestId(TID.channelHeaderMeta);
    const categories = within(headerMeta).getAllByTestId(TID.categoryText);
    const categoryTexts = categories.map((el) => (el.textContent ?? '').trim());
    expect(categoryTexts.some((t) => /Finance niche/i.test(t))).toBe(true);
    expect(categoryTexts.some((t) => /English/i.test(t))).toBe(true);

    expect(screen.getByText('Plain-English breakdowns.')).toBeInTheDocument();

    // All 4 channel-level fields render directly in profile header (never collapsed).
    const profileFields = screen.getAllByTestId(TID.profileFieldItem);
    expect(profileFields).toHaveLength(4);
    expect(profileFields[0]).toHaveTextContent('Target audience');
    expect(profileFields[0]).toHaveTextContent('Retail investors, 25-40.');
    expect(profileFields[3]).toHaveTextContent('Sponsor policy');
    expect(profileFields[3]).toHaveTextContent('Not set');

    // Legacy cards must not exist.
    expect(
      screen.queryByRole('heading', { name: 'Description & channel values' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Custom fields' })).not.toBeInTheDocument();
  });

  it('[REQ-channel-033.S2] InfoTip shows field instruction and Add value opens Edit channel focused on that row Value input', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([
      makeDefaultChannelDetail({
        id: 'ch_1',
        fieldDefinitions: [
          channelField('sponsor-policy', 'Sponsor policy', {
            instruction: 'Which sponsors the channel accepts.',
          }),
          channelField('editorial-note', 'Editorial note', {
            instruction: '',
          }),
        ],
        channelFieldValues: {},
      }),
    ]);

    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });
    await screen.findByRole('button', { name: 'Edit channel' });

    const sponsorInfo = UI.profileFieldInfoButton('Sponsor policy');
    await user.click(screen.getByRole(sponsorInfo.role, { name: sponsorInfo.name }));
    expect(await screen.findByTestId(TID.infoTipPopover)).toHaveTextContent(
      'Which sponsors the channel accepts.',
    );
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId(TID.infoTipPopover)).not.toBeInTheDocument());

    const emptyInfo = UI.profileFieldInfoButton('Editorial note');
    await user.click(screen.getByRole(emptyInfo.role, { name: emptyInfo.name }));
    expect(await screen.findByTestId(TID.infoTipPopover)).toHaveTextContent('No description yet.');
    await user.keyboard('{Escape}');

    const addValue = UI.addFieldValueButton('Sponsor policy');
    await user.click(screen.getByRole(addValue.role, { name: addValue.name }));
    const modal = await screen.findByRole(UI.editChannelModal.role, {
      name: UI.editChannelModal.name,
    });
    const valueInputId = UI.attributeValueInput('Sponsor policy');
    const valueInput = within(modal).getByRole(valueInputId.role, { name: valueInputId.name });
    await waitFor(() => expect(valueInput).toHaveFocus());
  });

  it('[REQ-channel-033.S3] shows Delete channel as one inline trash icon that confirms in place without a modal or menu', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([makeDefaultChannelDetail({ id: 'ch_1' })]);

    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });
    await screen.findByRole('button', { name: 'Edit channel' });

    expect(
      screen.getByRole(UI.editChannelButton.role, { name: UI.editChannelButton.name }),
    ).toBeVisible();
    const deleteId = UI.deleteEntityButton('channel');
    const deleteBtn = screen.getByRole(deleteId.role, { name: deleteId.name });
    expect(deleteBtn).toBeVisible();
    // D12: one header action is an inline icon — never hidden behind a one-item `⋯` menu.
    expect(screen.queryByRole('button', { name: 'More channel actions' })).not.toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: deleteId.name })).not.toBeInTheDocument();
    expect(
      screen.queryByRole(UI.confirmDeleteButton.role, { name: UI.confirmDeleteButton.name }),
    ).not.toBeInTheDocument();

    await user.click(deleteBtn);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(
      screen.getByRole(UI.confirmDeleteButton.role, { name: UI.confirmDeleteButton.name }),
    ).toBeVisible();
    expect(
      screen.getByRole(UI.cancelDeleteButton.role, { name: UI.cancelDeleteButton.name }),
    ).toBeVisible();
  });
});

describe('REQ-channel-036 distinct token forms on ChannelDetailPage', () => {
  it('[REQ-channel-036.S1] renders CategoryText, actor icons, one review switch per step, InfoTip, and the Production plan legend in the drawer', async () => {
    const user = userEvent.setup();
    const { client } = createMockApiClient({
      channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
    });

    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client });
    await screen.findByRole('button', { name: 'Edit channel' });

    expect(screen.getAllByTestId(TID.categoryText).length).toBeGreaterThanOrEqual(1);

    const actorChips = screen.getAllByTestId(TID.actorChip);
    expect(actorChips.some((el) => el.getAttribute('data-actor') === 'you')).toBe(true);
    expect(actorChips.some((el) => el.getAttribute('data-actor') === 'agent')).toBe(true);

    // 5 review switches, one per step; the legend stays in the drawer (D13).
    for (const label of ['Topic', 'Investigation', 'Script', 'Material', 'Assembly']) {
      const toggle = UI.stepPauseToggle(label);
      expect(screen.getAllByRole(toggle.role, { name: toggle.name })).toHaveLength(1);
    }

    await user.click(
      screen.getByRole(UI.productionPlanInfoButton.role, {
        name: UI.productionPlanInfoButton.name,
      }),
    );
    const drawer = await screen.findByRole(UI.productionPlanExplanationDrawer.role, {
      name: 'How the production plan works',
    });
    expect(drawer).toHaveTextContent(/steps run top to bottom/i);
    expect(drawer).toHaveTextContent(/who checks each output/i);
    expect(drawer).toHaveTextContent(/pause between steps/i);
    expect(drawer).toHaveTextContent(/output fails its checks/i);
    await user.keyboard('{Escape}');
    await user.click(actorChips[0]!);
    expect(screen.queryByTestId(TID.infoTipPopover)).not.toBeInTheDocument();
    expect(
      screen.queryByRole(UI.productionPlanExplanationDrawer.role, {
        name: 'How the production plan works',
      }),
    ).not.toBeInTheDocument();
  });
});
