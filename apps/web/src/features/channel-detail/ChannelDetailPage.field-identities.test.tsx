import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ChannelDetail, FieldDefinition } from '@aio/contract';
import { TID, UI } from '../../shared/ui/test-ids';
import { makeDefaultChannelDetail } from '../../test/mock-api';
import { createFakeChannelServer } from '../../test/fake-channel-server';
import { renderWithProviders } from '../../test/render';
import { ChannelDetailPage } from './ChannelDetailPage';

/**
 * The detail-page form identities: the Channel fields attribute table inside `Edit channel`, the
 * Language input in `Basics`, and the per-output move controls in `Production plan`
 * (REQ-channel-014.S3).
 */

function channelField(key: string, label: string, overrides: Partial<FieldDefinition> = {}) {
  return {
    key,
    label,
    level: 'channel' as const,
    kind: 'text' as const,
    filledBy: 'owner' as const,
    instruction: '',
    givenTo: [],
    removed: false,
    ...overrides,
  };
}

function channelWithFields(overrides: Partial<ChannelDetail> = {}): ChannelDetail {
  return makeDefaultChannelDetail({
    fieldDefinitions: [channelField('tagline', 'Tagline')],
    channelFieldValues: { tagline: 'Follow the money' },
    ...overrides,
  });
}

describe('ChannelDetailPage form identities', () => {
  it('[REQ-channel-014.S3] names the custom-field level tabs and the new-field form', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([channelWithFields()]);
    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });
    await screen.findByText('Anon Analyst');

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

    const rowMenuId = UI.attributeRowMenu('Sign-off');
    await user.click(modal.getByRole(rowMenuId.role, { name: rowMenuId.name }));
    await user.click(
      await screen.findByRole(UI.attributeExpandMenuItem.role, {
        name: UI.attributeExpandMenuItem.name,
      }),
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
    await screen.findByText('Anon Analyst');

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
    await user.type(language, 'Portuguese');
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

  it('[REQ-channel-014.S3] moves an output down and back up within its step', async () => {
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
    await screen.findByText('Anon Analyst');

    const investigationStep = screen.getByTestId(TID.stepTimelineItem('investigation'));
    const actionsMenu = UI.outputActionsMenu('Research');
    const menuTrigger = within(investigationStep).getByRole(actionsMenu.role, {
      name: actionsMenu.name,
    });
    expect(menuTrigger).toBeEnabled();
    await user.click(menuTrigger);
    await user.click(
      await screen.findByRole(UI.moveDownMenuItem.role, { name: UI.moveDownMenuItem.name }),
    );

    await waitFor(() =>
      expect(server.current('ch_1')?.outputPlan.types.map((type) => type.name)).toEqual([
        'Clippings',
        'Research',
      ]),
    );

    await user.click(
      within(screen.getByTestId(TID.stepTimelineItem('investigation'))).getByRole(
        actionsMenu.role,
        { name: actionsMenu.name },
      ),
    );
    await user.click(
      await screen.findByRole(UI.moveUpMenuItem.role, { name: UI.moveUpMenuItem.name }),
    );
    await waitFor(() =>
      expect(server.current('ch_1')?.outputPlan.types.map((type) => type.name)).toEqual([
        'Research',
        'Clippings',
      ]),
    );
  });
});
