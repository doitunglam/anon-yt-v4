import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { FieldDefinition, OutputType } from '@aio/contract';
import { TID, UI } from '../../shared/ui/test-ids';
import { createFakeChannelServer } from '../../test/fake-channel-server';
import { createMockApiClient, makeDefaultChannelDetail } from '../../test/mock-api';
import { renderWithProviders } from '../../test/render';
import { ChannelDetailPage } from './ChannelDetailPage';

function channelField(
  key: string,
  label: string,
  overrides: Partial<FieldDefinition> = {},
): FieldDefinition {
  return {
    key,
    label,
    level: 'channel',
    kind: 'text',
    filledBy: 'owner',
    instruction: '',
    givenTo: [],
    removed: false,
    ...overrides,
  };
}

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

/** The `Description & Channel Values` card: the section card with that heading. */
const descriptionCard = () =>
  screen
    .getAllByTestId(TID.sectionCard)
    .find((card) =>
      within(card).queryByRole(UI.descriptionSectionHeading.role, {
        name: UI.descriptionSectionHeading.name,
      }),
    ) as HTMLElement;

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
      await screen.findByRole('heading', { level: 1, name: 'Anon Analyst' });

      const badges = screen.getAllByTestId(TID.entityStatusBadge);
      expect(badges).toHaveLength(1);
      expect(badges[0]).toHaveTextContent(label);
      expect(badges[0]).toHaveAttribute('data-status', status);
    },
  );

  it('[REQ-channel-028.S2] Setup EntityStatusBadge on EntityHeader exposes plan refusal on hover, focus, and click', async () => {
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

    await user.hover(badge);
    expect(await screen.findByTestId(TID.statusRefusalPopover)).toHaveTextContent('No outputs');
    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.queryByTestId(TID.statusRefusalPopover)).not.toBeInTheDocument(),
    );

    badge.focus();
    expect(await screen.findByTestId(TID.statusRefusalPopover)).toHaveTextContent('No outputs');
    await user.keyboard('{Escape}');

    await user.click(badge);
    expect(await screen.findByTestId(TID.statusRefusalPopover)).toHaveTextContent('No outputs');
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
    await screen.findByRole('heading', { level: 1, name: 'Anon Analyst' });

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
    await screen.findByRole('heading', { level: 1, name: 'Anon Analyst' });

    for (const step of ['topic', 'investigation', 'script', 'material', 'assembly']) {
      expect(screen.getByTestId(TID.stepTimelineItem(step))).toBeInTheDocument();
    }
    expect(screen.queryByText(/^\s*1\.\s+Topic/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^\s*2\.\s+Investigation/)).not.toBeInTheDocument();
  });

  it('[REQ-channel-030.S2] reorders outputs via keyboard DnD and row Menu Move up/down with basePlan CAS', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([
      makeDefaultChannelDetail({
        id: 'ch_1',
        outputPlan: { salvage: 'ai', types: assemblyOutputs() },
      }),
    ]);

    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });
    await screen.findByRole('heading', { level: 1, name: 'Anon Analyst' });

    // Row Menu Move up on Thumbnail B
    const menuId = UI.outputActionsMenu('Thumbnail B');
    await user.click(screen.getByRole(menuId.role, { name: menuId.name }));
    await user.click(
      await screen.findByRole(UI.moveUpMenuItem.role, { name: UI.moveUpMenuItem.name }),
    );

    await waitFor(() =>
      expect(server.spies.channelsUpdateOutputPlan).toHaveBeenCalledTimes(1),
    );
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

    await waitFor(() =>
      expect(server.spies.channelsUpdateOutputPlan).toHaveBeenCalledTimes(2),
    );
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
          ],
        },
      }),
    ]);

    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });
    await screen.findByRole('heading', { level: 1, name: 'Anon Analyst' });

    // Script is fixed to 'script' and is the only fixed item before Disclaimer — moving down inside script or to assembly is disallowed
    const scriptMenu = UI.outputActionsMenu('Script');
    await user.click(screen.getByRole(scriptMenu.role, { name: scriptMenu.name }));
    const moveDownScript = await screen.findByRole(UI.moveDownMenuItem.role, {
      name: UI.moveDownMenuItem.name,
    });
    expect(moveDownScript).toBeDisabled();
    await user.keyboard('{Escape}');

    // Disclaimer (document, step: 'any') can move down into material / assembly
    const disclaimerMenu = UI.outputActionsMenu('Disclaimer');
    await user.click(screen.getByRole(disclaimerMenu.role, { name: disclaimerMenu.name }));
    await user.click(
      await screen.findByRole(UI.moveDownMenuItem.role, { name: UI.moveDownMenuItem.name }),
    );
    await waitFor(() =>
      expect(server.spies.channelsUpdateOutputPlan).toHaveBeenCalledTimes(1),
    );
    expect(server.current('ch_1')?.outputPlan.types.find((t) => t.name === 'Disclaimer')?.step).not.toBe(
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
    await screen.findByRole('heading', { level: 1, name: 'Anon Analyst' });

    server.failNext('updateOutputPlan', 'Output plan changed elsewhere', 'CONFLICT');
    const menuId = UI.outputActionsMenu('Thumbnail B');
    await user.click(screen.getByRole(menuId.role, { name: menuId.name }));
    await user.click(
      await screen.findByRole(UI.moveUpMenuItem.role, { name: UI.moveUpMenuItem.name }),
    );

    const toast = await screen.findByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
    await waitFor(() => expect(toast).toHaveTextContent('Output plan changed elsewhere'));

    const assembly = screen.getByTestId(TID.stepTimelineItem('assembly'));
    const names = within(assembly)
      .getAllByTestId(TID.outputItemName)
      .map((el) => el.textContent);
    expect(names).toEqual(['Video', 'Package', 'Thumbnail A', 'Thumbnail B', 'Shorts']);
  });
});

describe('REQ-channel-031 custom-field presets in CustomFieldsModal', () => {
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
    await screen.findByRole('heading', { level: 1, name: 'Anon Analyst' });

    await user.click(
      screen.getByRole(UI.editCustomFieldsButton.role, { name: UI.editCustomFieldsButton.name }),
    );
    const modal = await screen.findByRole(UI.customFieldsModal.role, {
      name: UI.customFieldsModal.name,
    });

    await user.click(
      within(modal).getByRole(UI.addPresetFieldsButton.role, {
        name: UI.addPresetFieldsButton.name,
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

describe('REQ-channel-032 Edit channel Modal and read-only Description card', () => {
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
    await screen.findByRole('heading', { level: 1, name: 'Anon Analyst' });

    expect(
      screen.queryByRole(UI.channelDetailDescriptionInput.role, {
        name: UI.channelDetailDescriptionInput.name,
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole(UI.saveDescriptionButton.role, { name: UI.saveDescriptionButton.name }),
    ).not.toBeInTheDocument();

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
    const taglineId = UI.channelCustomFieldInput('Tagline');
    expect(within(modal).getByRole(taglineId.role, { name: taglineId.name })).toHaveValue(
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
    await screen.findByRole('heading', { level: 1, name: 'Anon Analyst' });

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
    await screen.findByRole('heading', { level: 1, name: 'Anon Analyst' });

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
      within(modal).getByRole(UI.saveDescriptionButton.role, {
        name: UI.saveDescriptionButton.name,
      }),
    );

    await waitFor(() =>
      expect(screen.getByRole(UI.toastRegion.role, { name: UI.toastRegion.name })).toHaveTextContent(
        'Saved',
      ),
    );
    await waitFor(() =>
      expect(within(descriptionCard()).getByText('Updated lean description.')).toBeInTheDocument(),
    );
  });
});
