import { expect, fireEvent, screen, userEvent, waitFor, within } from 'storybook/test';
import type { FieldDefinition } from '@aio/contract';
import preview from '../../../../../.storybook/preview';
import { TID, UI } from '../../../../shared/ui';
import { createFakeChannelServer } from '../../../../test/fake-channel-server';
import { makeDefaultChannelDetail } from '../../../../test/mock-api';
import { ChannelDetailPage } from '../../page/ChannelDetailPage';

/**
 * UI & Visual layers (docs/testing-guide.md §6) for REQ-channel-034.S1..S3 and REQ-channel-031.S3:
 * shared `AttributeTable` inside `Edit channel` (channel fields) and `Series and episode fields`
 * (`Edit fields`) modals on `ChannelDetailPage`, using only predefined identities from `test-ids.ts`.
 */

function field(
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

const meta = preview.meta({
  title: 'Features/ChannelDetail/AttributeTable',
  component: ChannelDetailPage,
});

export const ChannelFieldsAttributeTable = meta.story({
  name: '[REQ-channel-034.S1] [REQ-channel-031.S3] Channel fields attribute table in Edit channel modal',
  // A modal is open at the end: the visual layer captures the viewport, not the page.
  tags: ['visual-viewport'],
  parameters: {
    apiClient: () =>
      createFakeChannelServer([
        makeDefaultChannelDetail({
          id: 'ch_attr_channel',
          name: 'Anon Analyst',
          fieldDefinitions: [
            field({
              key: 'target-audience',
              label: 'Target audience',
              kind: 'text',
              instruction: 'Who every episode is written for.',
            }),
            field({
              key: 'key-notes',
              label: 'Key notes',
              kind: 'lines',
              instruction: 'One note per line.',
            }),
            field({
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
      ]).client,
  },
  render: () => <ChannelDetailPage channelId="ch_attr_channel" />,
  play: async ({ step }) => {
    const editBtn = await screen.findByRole(UI.editChannelButton.role, {
      name: UI.editChannelButton.name,
    });
    await userEvent.click(editBtn);
    const modal = await screen.findByRole(UI.editChannelModal.role, {
      name: UI.editChannelModal.name,
    });
    const scoped = within(modal);

    await step(
      'shows clean attribute rows, No changes footer, and House tone preset chip',
      async () => {
        await expect(scoped.getByText('No changes')).toBeInTheDocument();
        await expect(
          scoped.getByRole(UI.saveChannelChangesButton.role, {
            name: UI.saveChannelChangesButton.name,
          }),
        ).toBeDisabled();
        await expect(scoped.getAllByTestId(TID.attributeRow)).toHaveLength(2);
        await expect(
          await scoped.findByRole(UI.presetSuggestionChip('House tone').role, {
            name: UI.presetSuggestionChip('House tone').name,
          }),
        ).toBeVisible();
      },
    );

    await step(
      'preset chip restores House tone and Enter on last text row appends a row',
      async () => {
        await userEvent.click(
          scoped.getByRole(UI.presetSuggestionChip('House tone').role, {
            name: UI.presetSuggestionChip('House tone').name,
          }),
        );
        await expect(scoped.getAllByTestId(TID.attributeRow)).toHaveLength(3);

        const houseToneVal = scoped.getByRole(UI.attributeValueInput('House tone').role, {
          name: UI.attributeValueInput('House tone').name,
        });
        fireEvent.change(houseToneVal, { target: { value: 'Dry, analytical.' } });
        fireEvent.keyDown(houseToneVal, { key: 'Enter' });

        await waitFor(() => expect(scoped.getAllByTestId(TID.attributeRow)).toHaveLength(4));
        const appendedRow = scoped.getAllByTestId(TID.attributeRow)[3]!;
        await expect(appendedRow).toHaveAttribute('data-state', 'new');
        const newName = within(appendedRow).getByRole(UI.attributeNameInput.role, {
          name: UI.attributeNameInput.name,
        });
        await waitFor(() => expect(document.activeElement).toBe(newName));

        // Lines row Enter inserts newline without appending a row
        const linesVal = scoped.getByRole(UI.attributeValueInput('Key notes').role, {
          name: UI.attributeValueInput('Key notes').name,
        });
        fireEvent.keyDown(linesVal, { key: 'Enter' });
        fireEvent.change(linesVal, { target: { value: 'Line one\nLine two' } });
        await expect(scoped.getAllByTestId(TID.attributeRow)).toHaveLength(4);
        await expect(linesVal).toHaveValue('Line one\nLine two');
      },
    );

    await step(
      'filling new row and saving settles Channel saved toast in dialog band',
      async () => {
        const appendedRow = scoped.getAllByTestId(TID.attributeRow)[3]!;
        const appendedName = within(appendedRow).getByRole(UI.attributeNameInput.role, {
          name: UI.attributeNameInput.name,
        });
        fireEvent.change(appendedName, { target: { value: 'Sponsor policy' } });
        const sponsorDesc = await scoped.findByRole(
          UI.attributeDescriptionInput('Sponsor policy').role,
          { name: UI.attributeDescriptionInput('Sponsor policy').name },
        );
        fireEvent.change(sponsorDesc, { target: { value: 'Allowed sponsors.' } });
        const sponsorVal = await scoped.findByRole(UI.attributeValueInput('Sponsor policy').role, {
          name: UI.attributeValueInput('Sponsor policy').name,
        });
        fireEvent.change(sponsorVal, { target: { value: 'No leverage apps.' } });
        fireEvent.click(
          scoped.getByRole(UI.saveChannelChangesButton.role, {
            name: UI.saveChannelChangesButton.name,
          }),
        );
        await waitFor(() =>
          expect(
            screen.getByRole(UI.toastRegion.role, { name: UI.toastRegion.name }),
          ).toHaveTextContent('Channel saved'),
        );
        await waitFor(() => expect(scoped.getByText('No changes')).toBeInTheDocument());
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
      },
    );
  },
});

export const AttributeRowMenuAndUndo = meta.story({
  name: '[REQ-channel-034.S2] Attribute row menu Expand, Move, Duplicate, and soft Remove with Undo',
  tags: ['no-visual'],
  parameters: {
    apiClient: () =>
      createFakeChannelServer([
        makeDefaultChannelDetail({
          id: 'ch_attr_menu',
          name: 'Anon Analyst',
          fieldDefinitions: [
            field({
              key: 'target-audience',
              label: 'Target audience',
              instruction: 'Who watches.',
            }),
            field({
              key: 'disclaimer-tagline',
              label: 'Disclaimer tagline',
              instruction: 'End line.',
            }),
          ],
          channelFieldValues: {
            'target-audience': 'Retail investors',
            'disclaimer-tagline': 'Not financial advice.',
          },
        }),
      ]).client,
  },
  render: () => <ChannelDetailPage channelId="ch_attr_menu" />,
  play: async ({ step }) => {
    await userEvent.click(
      await screen.findByRole(UI.editChannelButton.role, { name: UI.editChannelButton.name }),
    );
    const modal = await screen.findByRole(UI.editChannelModal.role, {
      name: UI.editChannelModal.name,
    });
    const scoped = within(modal);

    await step(
      'Expand reveals Kind, mono slug key, and expanded Value; Collapse hides them',
      async () => {
        await expect(scoped.queryByText('target-audience')).toBeNull();
        const menuId = UI.attributeRowMenu('Target audience');
        await userEvent.click(scoped.getByRole(menuId.role, { name: menuId.name }));
        await userEvent.click(
          await screen.findByRole(UI.attributeExpandMenuItem.role, {
            name: UI.attributeExpandMenuItem.name,
          }),
        );

        const firstRow = scoped.getAllByTestId(TID.attributeRow)[0]!;
        await expect(firstRow).toHaveAttribute('data-expanded', 'true');
        await expect(within(firstRow).getByText('target-audience')).toBeVisible();
        await expect(
          within(firstRow).getByRole(UI.attributeKindSelect.role, {
            name: UI.attributeKindSelect.name,
          }),
        ).toBeVisible();
        // Expanded row shows Kind + Key agents see only (no duplicate Value textarea)
        await expect(
          within(firstRow).queryByRole(UI.attributeExpandedValueInput.role, {
            name: UI.attributeExpandedValueInput.name,
          }),
        ).toBeNull();
        await expect(
          within(firstRow).getByRole(UI.attributeValueInput('Target audience').role, {
            name: UI.attributeValueInput('Target audience').name,
          }),
        ).toHaveValue('Retail investors');

        await userEvent.click(scoped.getByRole(menuId.role, { name: menuId.name }));
        await userEvent.click(
          await screen.findByRole(UI.attributeCollapseMenuItem.role, {
            name: UI.attributeCollapseMenuItem.name,
          }),
        );
        await expect(scoped.queryByText('target-audience')).toBeNull();
      },
    );

    await step(
      'Move down, Duplicate, soft Remove, and Undo work inline without premature API writes',
      async () => {
        const audienceMenu = UI.attributeRowMenu('Target audience');
        await userEvent.click(scoped.getByRole(audienceMenu.role, { name: audienceMenu.name }));
        await userEvent.click(
          await screen.findByRole(UI.moveDownMenuItem.role, { name: UI.moveDownMenuItem.name }),
        );

        const disclaimerMenu = UI.attributeRowMenu('Disclaimer tagline');
        await userEvent.click(scoped.getByRole(disclaimerMenu.role, { name: disclaimerMenu.name }));
        await userEvent.click(
          await screen.findByRole(UI.attributeDuplicateMenuItem.role, {
            name: UI.attributeDuplicateMenuItem.name,
          }),
        );
        await expect(scoped.getAllByTestId(TID.attributeRow)).toHaveLength(3);

        await userEvent.click(scoped.getByRole(disclaimerMenu.role, { name: disclaimerMenu.name }));
        await userEvent.click(
          await screen.findByRole(UI.attributeRemoveMenuItem.role, {
            name: UI.attributeRemoveMenuItem.name,
          }),
        );
        const removedRow = scoped.getAllByTestId(TID.attributeRow)[0]!;
        await expect(removedRow).toHaveAttribute('data-state', 'removed');
        await expect(removedRow).toHaveTextContent(
          'Disclaimer tagline will be removed when you save',
        );

        await userEvent.click(
          within(removedRow).getByRole(UI.attributeUndoRemoveButton.role, {
            name: UI.attributeUndoRemoveButton.name,
          }),
        );
        await expect(scoped.getAllByTestId(TID.attributeRow)[0]).not.toHaveAttribute(
          'data-state',
          'removed',
        );
      },
    );
  },
});

export const SeriesEpisodeFieldsModal = meta.story({
  name: '[REQ-channel-034.S3] Series and episode fields card and attribute-table modal',
  // A modal is open at the end: the visual layer captures the viewport, not the page.
  tags: ['visual-viewport'],
  parameters: {
    apiClient: () =>
      createFakeChannelServer([
        makeDefaultChannelDetail({
          id: 'ch_attr_series',
          name: 'Anon Analyst',
          fieldDefinitions: [
            field({
              key: 'core-thesis',
              label: 'Core thesis',
              level: 'series',
              instruction: 'Core argument.',
              removed: true,
            }),
            field({
              key: 'key-tickers',
              label: 'Key tickers',
              level: 'series',
              kind: 'lines',
              instruction: 'Tickers covered.',
            }),
            field({
              key: 'episode-angle',
              label: 'Episode angle',
              level: 'episode',
              filledBy: 'ai',
              instruction: 'Angle of the episode.',
            }),
          ],
        }),
      ]).client,
  },
  render: () => <ChannelDetailPage channelId="ch_attr_series" />,
  play: async ({ step }) => {
    await screen.findByRole(UI.seriesEpisodeFieldsHeading.role, {
      name: UI.seriesEpisodeFieldsHeading.name,
    });
    await userEvent.click(
      screen.getByRole(UI.editSeriesEpisodeFieldsButton.role, {
        name: UI.editSeriesEpisodeFieldsButton.name,
      }),
    );
    const modal = await screen.findByRole(UI.editSeriesEpisodeFieldsModal.role, {
      name: UI.editSeriesEpisodeFieldsModal.name,
    });
    const scoped = within(modal);

    await step(
      'shows Asked when, Filled by, and series/episode preset suggestion chip',
      async () => {
        await expect(
          scoped.getByRole(UI.attributeAskedWhenSelect('Key tickers').role, {
            name: UI.attributeAskedWhenSelect('Key tickers').name,
          }),
        ).toBeVisible();
        await expect(
          scoped.getByRole(UI.attributeFilledBySelect('Key tickers').role, {
            name: UI.attributeFilledBySelect('Key tickers').name,
          }),
        ).toBeVisible();
        const chip = await scoped.findByRole(UI.presetSuggestionChip('Core thesis').role, {
          name: UI.presetSuggestionChip('Core thesis').name,
        });
        await userEvent.click(chip);
        await userEvent.click(
          scoped.getByRole(UI.saveFieldsButton.role, { name: UI.saveFieldsButton.name }),
        );
        await waitFor(() =>
          expect(
            screen.getByRole(UI.toastRegion.role, { name: UI.toastRegion.name }),
          ).toHaveTextContent(
            'Series and episode fields saved. New series and episodes ask for them.',
          ),
        );
      },
    );
  },
});
