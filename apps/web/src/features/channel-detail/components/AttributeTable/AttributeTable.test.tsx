import { describe, expect, it } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ChannelDetail, FieldDefinition } from '@aio/contract';
import { TID, UI } from '../../../../shared/ui';
import { createFakeChannelServer } from '../../../../test/fake-channel-server';
import { makeDefaultChannelDetail } from '../../../../test/mock-api';
import { renderWithProviders } from '../../../../test/render';
import { ChannelDetailPage } from '../../page/ChannelDetailPage';

function makeField(
  overrides: Partial<FieldDefinition> & { key: string; label: string },
): FieldDefinition {
  return {
    level: 'channel',
    kind: 'text',
    filledBy: 'owner',
    instruction: '',
    givenTo: [],
    removed: false,
    ...overrides,
  };
}

function makeChannel(overrides: Partial<ChannelDetail> = {}): ChannelDetail {
  return makeDefaultChannelDetail({
    id: 'ch_1',
    name: 'Anon Analyst',
    niche: 'finance',
    description: 'Plain-English breakdowns of public filings.',
    ...overrides,
  });
}

async function openEditChannelModal(user: ReturnType<typeof userEvent.setup>) {
  await user.click(
    await screen.findByRole(UI.editChannelButton.role, { name: UI.editChannelButton.name }),
  );
  return screen.findByRole(UI.editChannelModal.role, { name: UI.editChannelModal.name });
}

async function openEditFieldsModal(user: ReturnType<typeof userEvent.setup>) {
  await user.click(
    await screen.findByRole(UI.editSeriesEpisodeFieldsButton.role, {
      name: UI.editSeriesEpisodeFieldsButton.name,
    }),
  );
  return screen.findByRole(UI.editSeriesEpisodeFieldsModal.role, {
    name: UI.editSeriesEpisodeFieldsModal.name,
  });
}

const toastRegion = () => screen.getByRole(UI.toastRegion.role, { name: UI.toastRegion.name });

describe('AttributeTable editor (Edit channel & Series and episode fields)', () => {
  it('[REQ-channel-034.S1] [REQ-channel-031.S3] inline edits channel fields, restores preset via chip, handles Enter-to-add vs lines newline, counts unsaved changes, and saves via CAS', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([
      makeChannel({
        fieldDefinitions: [
          makeField({
            key: 'target-audience',
            label: 'Target audience',
            kind: 'text',
            instruction: 'Who every episode is written for.',
          }),
          makeField({
            key: 'key-notes',
            label: 'Key notes',
            kind: 'lines',
            instruction: 'One note per line.',
          }),
          makeField({
            key: 'house-tone',
            label: 'House tone',
            kind: 'text',
            instruction: 'How the narrator sounds.',
            removed: true,
          }),
        ],
        channelFieldValues: {
          'target-audience': 'Retail investors',
          'key-notes': ['Line one'],
          'house-tone': 'Calm and direct',
        },
      }),
    ]);

    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });
    const modal = await openEditChannelModal(user);
    const scoped = within(modal);

    // Clean state: "No changes" with Save changes disabled, no Filled by AI/Agent option, no legacy button
    expect(scoped.getByText('No changes')).toBeInTheDocument();
    expect(
      scoped.getByRole(UI.saveChannelChangesButton.role, {
        name: UI.saveChannelChangesButton.name,
      }),
    ).toBeDisabled();
    expect(scoped.queryByRole('option', { name: /^AI$/i })).not.toBeInTheDocument();
    expect(scoped.queryByRole('option', { name: /^Agent$/i })).not.toBeInTheDocument();
    expect(scoped.queryByRole('button', { name: 'Add preset fields' })).not.toBeInTheDocument();

    // Active rows are clean and collapsed
    const initialRows = scoped.getAllByTestId(TID.attributeRow);
    expect(initialRows).toHaveLength(2);
    expect(initialRows[0]).toHaveAttribute('data-state', 'clean');
    expect(initialRows[0]).toHaveAttribute('data-expanded', 'false');

    // Preset chips offer missing/removed presets only (Target audience is active -> never offered)
    expect(
      scoped.queryByRole(UI.presetSuggestionChip('Target audience').role, {
        name: UI.presetSuggestionChip('Target audience').name,
      }),
    ).not.toBeInTheDocument();
    const houseToneChip = await scoped.findByRole(UI.presetSuggestionChip('House tone').role, {
      name: UI.presetSuggestionChip('House tone').name,
    });
    await user.click(houseToneChip);

    // House tone restored without duplicating active keys; chip disappears from suggestions
    expect(
      scoped.queryByRole(UI.presetSuggestionChip('House tone').role, {
        name: UI.presetSuggestionChip('House tone').name,
      }),
    ).not.toBeInTheDocument();
    expect(scoped.getAllByTestId(TID.attributeRow)).toHaveLength(3);
    expect(scoped.getByText('1 unsaved change')).toBeInTheDocument();

    // Edit restored row's Value and press Enter on this last non-lines row -> appends new blank row & focuses Name
    const houseToneValue = scoped.getByRole(UI.attributeValueInput('House tone').role, {
      name: UI.attributeValueInput('House tone').name,
    });
    await user.clear(houseToneValue);
    await user.type(houseToneValue, 'Dry, analytical.{Enter}');

    await waitFor(() => expect(scoped.getAllByTestId(TID.attributeRow)).toHaveLength(4));
    const rowsAfterEnter = scoped.getAllByTestId(TID.attributeRow);
    const appendedRow = rowsAfterEnter[3]!;
    expect(appendedRow).toHaveAttribute('data-state', 'new');
    const newNameInput = within(appendedRow).getByRole(UI.attributeNameInput.role, {
      name: UI.attributeNameInput.name,
    });
    expect(document.activeElement).toBe(newNameInput);

    // Fill the new row's Name, Description, and Value
    await user.type(newNameInput, 'Sponsor policy');
    await user.type(
      scoped.getByRole(UI.attributeDescriptionInput('Sponsor policy').role, {
        name: UI.attributeDescriptionInput('Sponsor policy').name,
      }),
      'Which sponsors are allowed.',
    );
    await user.type(
      scoped.getByRole(UI.attributeValueInput('Sponsor policy').role, {
        name: UI.attributeValueInput('Sponsor policy').name,
      }),
      'No crypto exchanges.',
    );

    // Pressing Enter inside a `lines` row inserts a newline and MUST NOT append a row (N2)
    const linesValue = scoped.getByRole(UI.attributeValueInput('Key notes').role, {
      name: UI.attributeValueInput('Key notes').name,
    });
    await user.type(linesValue, '{Enter}Line two');
    expect(scoped.getAllByTestId(TID.attributeRow)).toHaveLength(4);
    expect(linesValue).toHaveValue('Line one\nLine two');
    expect(scoped.getAllByTestId(TID.attributeRow)[1]).toHaveAttribute('data-state', 'changed');

    // Footer shows plural unsaved change count and Save changes is enabled
    expect(scoped.getByText(/\d+ unsaved changes/)).toBeInTheDocument();
    const saveBtn = scoped.getByRole(UI.saveChannelChangesButton.role, {
      name: UI.saveChannelChangesButton.name,
    });
    expect(saveBtn).toBeEnabled();
    await user.click(saveBtn);

    await waitFor(() => expect(toastRegion()).toHaveTextContent('Channel saved'));
    expect(toastRegion().textContent?.trim()).not.toBe('Saved');

    // Server calls used baseDefinitions CAS and filledBy: 'owner' for every channel field
    expect(server.spies.channelsSetFieldDefinitions).toHaveBeenCalledTimes(1);
    const defCall = server.spies.channelsSetFieldDefinitions.mock.calls[0]?.[0];
    expect(defCall).toMatchObject({
      channelId: 'ch_1',
      level: 'channel',
      baseDefinitions: expect.any(Array),
    });
    expect(defCall?.definitions.every((d: { filledBy: string }) => d.filledBy === 'owner')).toBe(
      true,
    );
    expect(defCall?.definitions.map((d: { key?: string; label: string }) => d.label)).toEqual([
      'Target audience',
      'Key notes',
      'House tone',
      'Sponsor policy',
    ]);
    expect(server.spies.channelsSetFieldValues).toHaveBeenCalledTimes(1);
    expect(server.values('ch_1')).toMatchObject({
      'target-audience': 'Retail investors',
      'key-notes': ['Line one', 'Line two'],
      'house-tone': 'Dry, analytical.',
      'sponsor-policy': 'No crypto exchanges.',
    });

    // Modal stays open in clean state ("No changes", Save disabled)
    await waitFor(() => expect(scoped.getByText('No changes')).toBeInTheDocument());
    expect(saveBtn).toBeDisabled();
  });

  it('[REQ-channel-034.S1] [REQ-channel-035.S1] supports 0-row empty table, 1-row disabled move bounds, + Add field, and column InfoTip popovers', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([
      makeChannel({
        fieldDefinitions: [],
        channelFieldValues: {},
      }),
    ]);

    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });
    const modal = await openEditChannelModal(user);
    const scoped = within(modal);

    // 0 rows: no attribute rows yet, + Add field and all 3 finance channel preset chips shown
    expect(scoped.queryAllByTestId(TID.attributeRow)).toHaveLength(0);
    expect(
      scoped.getByRole(UI.attributeAddRowButton.role, { name: UI.attributeAddRowButton.name }),
    ).toBeVisible();
    for (const label of ['Target audience', 'Disclaimer tagline', 'House tone']) {
      const chip = UI.presetSuggestionChip(label);
      expect(await scoped.findByRole(chip.role, { name: chip.name })).toBeVisible();
    }

    // Column header (i) InfoTips open Popover with exact consequence copy and close on Escape
    const aboutDesc = scoped.getByRole('button', { name: 'About Description' });
    await user.click(aboutDesc);
    const descPopover = await screen.findByTestId(TID.infoTipPopover);
    expect(descPopover).toHaveTextContent(
      'What this field means. Agents read it, so write it for them.',
    );
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId(TID.infoTipPopover)).not.toBeInTheDocument());

    const aboutValue = scoped.getByRole('button', { name: 'About Value' });
    await user.click(aboutValue);
    const valuePopover = await screen.findByTestId(TID.infoTipPopover);
    expect(valuePopover).toHaveTextContent("This channel's answer. Used in every episode.");
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId(TID.infoTipPopover)).not.toBeInTheDocument());

    // Click + Add field -> 1 new row where both Move up and Move down are disabled
    await user.click(
      scoped.getByRole(UI.attributeAddRowButton.role, { name: UI.attributeAddRowButton.name }),
    );
    expect(scoped.getAllByTestId(TID.attributeRow)).toHaveLength(1);
    const nameInput = scoped.getByRole(UI.attributeNameInput.role, {
      name: UI.attributeNameInput.name,
    });
    expect(document.activeElement).toBe(nameInput);

    // Removing a brand-new blank row drops it immediately without a soft-removed tombstone
    const blankRowMenu = scoped.getByRole('button', { name: /^Actions for / });
    await user.click(blankRowMenu);
    expect(
      await screen.findByRole(UI.moveUpMenuItem.role, { name: UI.moveUpMenuItem.name }),
    ).toBeDisabled();
    expect(
      screen.getByRole(UI.moveDownMenuItem.role, { name: UI.moveDownMenuItem.name }),
    ).toBeDisabled();
    await user.click(
      screen.getByRole(UI.attributeRemoveMenuItem.role, {
        name: UI.attributeRemoveMenuItem.name,
      }),
    );
    expect(scoped.queryAllByTestId(TID.attributeRow)).toHaveLength(0);
    expect(scoped.queryByText(/will be removed when you save/i)).not.toBeInTheDocument();
  });

  it('[REQ-channel-034.S2] row menu supports Expand/Collapse (kind, mono key, long value), Move up/down, Duplicate, and soft Remove with Undo', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([
      makeChannel({
        fieldDefinitions: [
          makeField({
            key: 'target-audience',
            label: 'Target audience',
            kind: 'text',
            instruction: 'Who watches.',
          }),
          makeField({
            key: 'disclaimer-tagline',
            label: 'Disclaimer tagline',
            kind: 'text',
            instruction: 'Spoken at end.',
          }),
        ],
        channelFieldValues: {
          'target-audience': 'Retail investors',
          'disclaimer-tagline': 'Not financial advice.',
        },
      }),
    ]);

    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });
    const modal = await openEditChannelModal(user);
    const scoped = within(modal);

    // N1: Raw slug key MUST NOT appear in the collapsed row
    expect(scoped.queryByText('target-audience')).not.toBeInTheDocument();

    // Open row menu for first row: Move up disabled, Move down enabled, Expand reveals Kind + mono key + Value
    const audienceMenuId = UI.attributeRowMenu('Target audience');
    await user.click(scoped.getByRole(audienceMenuId.role, { name: audienceMenuId.name }));
    expect(
      await screen.findByRole(UI.moveUpMenuItem.role, { name: UI.moveUpMenuItem.name }),
    ).toBeDisabled();
    expect(
      screen.getByRole(UI.moveDownMenuItem.role, { name: UI.moveDownMenuItem.name }),
    ).toBeEnabled();
    await user.click(
      screen.getByRole(UI.attributeExpandMenuItem.role, {
        name: UI.attributeExpandMenuItem.name,
      }),
    );

    const expandedRow = scoped.getAllByTestId(TID.attributeRow)[0]!;
    expect(expandedRow).toHaveAttribute('data-expanded', 'true');
    const kindSelect = within(expandedRow).getByRole(UI.attributeKindSelect.role, {
      name: UI.attributeKindSelect.name,
    });
    expect(
      within(kindSelect)
        .getAllByRole('option')
        .map((opt) => opt.textContent),
    ).toEqual(['Short text', 'List, one item per line']);
    expect(within(expandedRow).getByText('target-audience')).toBeInTheDocument();
    // Expanded row shows Kind + Key agents see only (no duplicate Value input)
    expect(
      within(expandedRow).queryByRole(UI.attributeExpandedValueInput.role, {
        name: UI.attributeExpandedValueInput.name,
      }),
    ).not.toBeInTheDocument();
    expect(
      within(expandedRow).getByRole(UI.attributeValueInput('Target audience').role, {
        name: UI.attributeValueInput('Target audience').name,
      }),
    ).toHaveValue('Retail investors');

    // Collapse hides Kind, slug key, and expanded Value
    await user.click(scoped.getByRole(audienceMenuId.role, { name: audienceMenuId.name }));
    await user.click(
      await screen.findByRole(UI.attributeCollapseMenuItem.role, {
        name: UI.attributeCollapseMenuItem.name,
      }),
    );
    expect(scoped.getAllByTestId(TID.attributeRow)[0]).toHaveAttribute('data-expanded', 'false');
    expect(scoped.queryByText('target-audience')).not.toBeInTheDocument();

    // Move down swaps Target audience below Disclaimer tagline
    await user.click(scoped.getByRole(audienceMenuId.role, { name: audienceMenuId.name }));
    await user.click(
      await screen.findByRole(UI.moveDownMenuItem.role, { name: UI.moveDownMenuItem.name }),
    );
    const namesAfterMove = scoped
      .getAllByRole(UI.attributeNameInput.role, { name: UI.attributeNameInput.name })
      .map((el) => (el as HTMLInputElement).value);
    expect(namesAfterMove).toEqual(['Disclaimer tagline', 'Target audience']);

    // Duplicate Disclaimer tagline inserts "Disclaimer tagline copy" immediately below it
    const disclaimerMenuId = UI.attributeRowMenu('Disclaimer tagline');
    await user.click(scoped.getByRole(disclaimerMenuId.role, { name: disclaimerMenuId.name }));
    await user.click(
      await screen.findByRole(UI.attributeDuplicateMenuItem.role, {
        name: UI.attributeDuplicateMenuItem.name,
      }),
    );
    const namesAfterDup = scoped
      .getAllByRole(UI.attributeNameInput.role, { name: UI.attributeNameInput.name })
      .map((el) => (el as HTMLInputElement).value);
    expect(namesAfterDup).toEqual([
      'Disclaimer tagline',
      'Disclaimer tagline copy',
      'Target audience',
    ]);
    expect(scoped.getAllByTestId(TID.attributeRow)[1]).toHaveAttribute('data-state', 'new');

    // Soft-remove Disclaimer tagline collapses row with Undo and sends NO API call yet
    await user.click(scoped.getByRole(disclaimerMenuId.role, { name: disclaimerMenuId.name }));
    await user.click(
      await screen.findByRole(UI.attributeRemoveMenuItem.role, {
        name: UI.attributeRemoveMenuItem.name,
      }),
    );
    const removedRow = scoped.getAllByTestId(TID.attributeRow)[0]!;
    expect(removedRow).toHaveAttribute('data-state', 'removed');
    expect(removedRow).toHaveTextContent('Disclaimer tagline will be removed when you save');
    expect(server.spies.channelsSetFieldDefinitions).not.toHaveBeenCalled();

    // Clicking Undo restores Disclaimer tagline with its prior value intact
    await user.click(
      within(removedRow).getByRole(UI.attributeUndoRemoveButton.role, {
        name: UI.attributeUndoRemoveButton.name,
      }),
    );
    expect(scoped.getAllByTestId(TID.attributeRow)[0]).not.toHaveAttribute('data-state', 'removed');
    expect(
      scoped.getByRole(UI.attributeValueInput('Disclaimer tagline').role, {
        name: UI.attributeValueInput('Disclaimer tagline').name,
      }),
    ).toHaveValue('Not financial advice.');
  });

  it('[REQ-channel-034.S3] [REQ-channel-027.S5] [REQ-channel-031.S3] renders Asked for each series and episode card with Collapse and Edit fields attribute-table modal', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([
      makeChannel({
        fieldDefinitions: [
          makeField({
            key: 'core-thesis',
            label: 'Core thesis',
            level: 'series',
            kind: 'text',
            filledBy: 'owner',
            instruction: 'Main argument of the series.',
            removed: true,
          }),
          makeField({
            key: 'key-tickers',
            label: 'Key tickers',
            level: 'series',
            kind: 'lines',
            filledBy: 'owner',
            instruction: 'Stock tickers covered.',
          }),
          makeField({
            key: 'episode-angle',
            label: 'Episode angle',
            level: 'episode',
            kind: 'text',
            filledBy: 'ai',
            instruction: 'What makes this episode sharp.',
          }),
          makeField({
            key: 'primary-sources',
            label: 'Primary sources',
            level: 'episode',
            kind: 'lines',
            filledBy: 'owner',
            instruction: 'Filings and transcripts.',
          }),
          makeField({
            key: 'key-numbers',
            label: 'Key numbers',
            level: 'episode',
            kind: 'lines',
            filledBy: 'ai',
            instruction: 'Figures verified in investigation.',
          }),
          makeField({
            key: 'opening-hook',
            label: 'Opening hook',
            level: 'episode',
            kind: 'text',
            filledBy: 'owner',
            instruction: 'First 15 seconds.',
          }),
        ],
      }),
    ]);

    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });

    // Card heading + (i) InfoTip + Collapse (> 3 active rows -> Show 2 more / Show less)
    const heading = await screen.findByRole(UI.seriesEpisodeFieldsHeading.role, {
      name: UI.seriesEpisodeFieldsHeading.name,
    });
    const card = screen.getAllByTestId(TID.sectionCard).find((el) => el.contains(heading))!;
    expect(card).toBeDefined();
    expect(screen.queryByRole('heading', { name: 'Custom fields' })).not.toBeInTheDocument();

    const infoBtn = within(card).getByRole(UI.seriesEpisodeFieldsInfoButton.role, {
      name: UI.seriesEpisodeFieldsInfoButton.name,
    });
    await user.click(infoBtn);
    expect(
      await screen.findByRole(UI.seriesEpisodeFieldsExplanationDrawer.role, {
        name: UI.seriesEpisodeFieldsExplanationDrawer.name,
      }),
    ).toHaveTextContent(
      'Fields filled when a series or an episode is created. Channel fields live at the top of this page.',
    );
    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(
        screen.queryByRole(UI.seriesEpisodeFieldsExplanationDrawer.role, {
          name: UI.seriesEpisodeFieldsExplanationDrawer.name,
        }),
      ).not.toBeInTheDocument(),
    );

    const showMore = UI.showMoreButton;
    expect(
      within(card).queryByRole(UI.showMoreFieldsButton(2).role, {
        name: UI.showMoreFieldsButton(2).name,
      }),
    ).not.toBeInTheDocument();
    await user.click(within(card).getByRole(showMore.role, { name: showMore.name }));
    expect(
      within(card).getByRole(UI.showLessButton.role, { name: UI.showLessButton.name }),
    ).toBeVisible();
    expect(within(card).getByText('Opening hook')).toBeVisible();

    // Open Edit fields modal -> Series and episode attribute table with Asked when + Filled by + preset chip
    const modal = await openEditFieldsModal(user);
    const scoped = within(modal);

    expect(scoped.queryByRole('tablist')).not.toBeInTheDocument();
    expect(scoped.getByText('No changes')).toBeInTheDocument();
    expect(
      scoped.getByRole(UI.saveFieldsButton.role, { name: UI.saveFieldsButton.name }),
    ).toBeDisabled();

    const askedWhen = scoped.getByRole(UI.attributeAskedWhenSelect('Key tickers').role, {
      name: UI.attributeAskedWhenSelect('Key tickers').name,
    });
    expect(
      within(askedWhen)
        .getAllByRole('option')
        .map((opt) => opt.textContent),
    ).toEqual(['Series', 'Episode']);

    const filledBy = scoped.getByRole(UI.attributeFilledBySelect('Key tickers').role, {
      name: UI.attributeFilledBySelect('Key tickers').name,
    });
    await user.click(filledBy);
    const filledByListbox = await screen.findByRole('listbox');
    const filledByOptions = within(filledByListbox).getAllByRole('option');
    expect(filledByOptions[0]).toHaveAccessibleName('You');
    expect(filledByOptions[1]).toHaveAccessibleName('Agent');
    expect(within(filledByOptions[0]!).getByTestId(TID.actorUserIcon)).toBeVisible();
    expect(within(filledByOptions[1]!).getByTestId(TID.actorRobotIcon)).toBeVisible();
    await user.keyboard('{Escape}');

    // Restore missing preset "Core thesis" via suggestion chip and save
    const coreThesisChip = await scoped.findByRole(UI.presetSuggestionChip('Core thesis').role, {
      name: UI.presetSuggestionChip('Core thesis').name,
    });
    await user.click(coreThesisChip);
    await user.click(
      scoped.getByRole(UI.attributeFilledBySelect('Core thesis').role, {
        name: UI.attributeFilledBySelect('Core thesis').name,
      }),
    );
    const coreThesisListbox = await screen.findByRole('listbox');
    await user.click(within(coreThesisListbox).getByRole('option', { name: 'Agent' }));
    await user.click(
      scoped.getByRole(UI.saveFieldsButton.role, { name: UI.saveFieldsButton.name }),
    );

    await waitFor(() => expect(toastRegion()).toHaveTextContent('Fields saved'));
    expect(server.spies.channelsSetFieldDefinitions).toHaveBeenCalled();
    expect(
      server.spies.channelsSetFieldDefinitions.mock.calls.some(
        ([call]) =>
          call.channelId === 'ch_1' &&
          call.level === 'series' &&
          Array.isArray(call.baseDefinitions) &&
          call.definitions.some(
            (d: { key?: string; label: string; filledBy: string }) =>
              d.key === 'core-thesis' && d.label === 'Core thesis' && d.filledBy === 'ai',
          ),
      ),
    ).toBe(true);
  });

  it('[REQ-channel-033.S2] profile header InfoTip shows field description and Add value opens Edit channel focused on that row Value', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([
      makeChannel({
        fieldDefinitions: [
          makeField({
            key: 'sponsor-policy',
            label: 'Sponsor policy',
            instruction: 'Which sponsors the channel accepts.',
          }),
          makeField({
            key: 'house-tone',
            label: 'House tone',
            instruction: '',
          }),
        ],
        channelFieldValues: {
          'house-tone': 'Calm and direct.',
        },
      }),
    ]);

    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });

    const profileItems = await screen.findAllByTestId(TID.profileFieldItem);
    expect(profileItems).toHaveLength(2);

    // (i) on field with instruction shows instruction; Escape returns focus
    const sponsorInfoId = UI.profileFieldInfoButton('Sponsor policy');
    const sponsorInfoBtn = screen.getByRole(sponsorInfoId.role, { name: sponsorInfoId.name });
    await user.click(sponsorInfoBtn);
    expect(await screen.findByTestId(TID.infoTipPopover)).toHaveTextContent(
      'Which sponsors the channel accepts.',
    );
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId(TID.infoTipPopover)).not.toBeInTheDocument());
    expect(document.activeElement).toBe(sponsorInfoBtn);

    // (i) on field with empty instruction shows "No description yet."
    const toneInfoId = UI.profileFieldInfoButton('House tone');
    await user.click(screen.getByRole(toneInfoId.role, { name: toneInfoId.name }));
    expect(await screen.findByTestId(TID.infoTipPopover)).toHaveTextContent('No description yet.');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId(TID.infoTipPopover)).not.toBeInTheDocument());

    // Clicking Add value on unset Sponsor policy opens Edit channel with focus on Value of Sponsor policy
    const addValueId = UI.addFieldValueButton('Sponsor policy');
    await user.click(screen.getByRole(addValueId.role, { name: addValueId.name }));

    const modal = await screen.findByRole(UI.editChannelModal.role, {
      name: UI.editChannelModal.name,
    });
    const sponsorValueId = UI.attributeValueInput('Sponsor policy');
    const sponsorValueInput = within(modal).getByRole(sponsorValueId.role, {
      name: sponsorValueId.name,
    });
    await waitFor(() => expect(document.activeElement).toBe(sponsorValueInput));
  });

  it('[REQ-channel-032.S2] closing a dirty attribute-table modal confirms in place and resets clean state on reopen', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([
      makeChannel({
        fieldDefinitions: [
          makeField({
            key: 'target-audience',
            label: 'Target audience',
            instruction: 'Who watches.',
          }),
        ],
        channelFieldValues: { 'target-audience': 'Retail investors' },
      }),
    ]);

    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });
    const modal = await openEditChannelModal(user);
    const scoped = within(modal);

    // Dirty the attribute table by adding a blank row and editing an existing value
    await user.click(
      scoped.getByRole(UI.attributeAddRowButton.role, { name: UI.attributeAddRowButton.name }),
    );
    expect(scoped.getAllByTestId(TID.attributeRow)).toHaveLength(2);

    // Cancel prompts in place with Discard changes / Keep editing
    await user.click(
      scoped.getByRole(UI.cancelModalButton.role, { name: UI.cancelModalButton.name }),
    );
    expect(
      scoped.getByRole(UI.discardChangesButton.role, { name: UI.discardChangesButton.name }),
    ).toBeVisible();
    await user.click(
      scoped.getByRole(UI.keepEditingButton.role, { name: UI.keepEditingButton.name }),
    );
    expect(scoped.getAllByTestId(TID.attributeRow)).toHaveLength(2);

    // Discard changes closes modal; reopening resets to clean server state with "No changes"
    await user.click(
      scoped.getByRole(UI.cancelModalButton.role, { name: UI.cancelModalButton.name }),
    );
    await user.click(
      scoped.getByRole(UI.discardChangesButton.role, { name: UI.discardChangesButton.name }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole(UI.editChannelModal.role, { name: UI.editChannelModal.name }),
      ).not.toBeInTheDocument(),
    );

    const reopened = await openEditChannelModal(user);
    expect(within(reopened).getAllByTestId(TID.attributeRow)).toHaveLength(1);
    expect(within(reopened).getByText('No changes')).toBeInTheDocument();
  });
});
