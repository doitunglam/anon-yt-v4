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
      'filling new row and saving closes the dialog with Channel saved on the page',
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
        await waitFor(() =>
          expect(
            screen.queryByRole(UI.editChannelModal.role, { name: UI.editChannelModal.name }),
          ).toBeNull(),
        );
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
      },
    );
  },
});

export const AttributeRowMenuAndUndo = meta.story({
  name: '[REQ-channel-034.S2] Attribute row editing, Duplicate, and soft Remove with Undo',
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

    await step('Focus reveals the kind and key, with inline row actions', async () => {
      const firstRow = scoped.getAllByTestId(TID.attributeRow)[0]!;
      await expect(scoped.queryByText('target-audience')).toBeNull();
      await userEvent.click(
        within(firstRow).getByRole(UI.attributeNameInput.role, {
          name: UI.attributeNameInput.name,
        }),
      );
      await expect(firstRow).toHaveAttribute('data-expanded', 'true');
      await expect(within(firstRow).getByText('target-audience')).toBeVisible();
      await expect(
        within(firstRow).getByRole(UI.attributeKindSelect.role, {
          name: UI.attributeKindSelect.name,
        }),
      ).toBeVisible();
      await expect(within(firstRow).queryByRole('menuitem')).toBeNull();
      const duplicate = UI.attributeDuplicateButton('Disclaimer tagline');
      await userEvent.click(scoped.getByRole(duplicate.role, { name: duplicate.name }));
      await expect(scoped.getAllByTestId(TID.attributeRow)).toHaveLength(3);
      const remove = UI.attributeRemoveButton('Disclaimer tagline');
      await userEvent.click(scoped.getByRole(remove.role, { name: remove.name }));
      const removedRow = scoped.getAllByTestId(TID.attributeRow)[1]!;
      await expect(removedRow).toHaveAttribute('data-state', 'removed');
      await userEvent.click(
        within(removedRow).getByRole(UI.attributeUndoRemoveButton.role, {
          name: UI.attributeUndoRemoveButton.name,
        }),
      );
      await expect(scoped.getAllByTestId(TID.attributeRow)[1]).not.toHaveAttribute(
        'data-state',
        'removed',
      );
    });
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
          ).toHaveTextContent('Fields saved'),
        );
      },
    );
  },
});

const longField = field({
  key: 'editor-notes',
  label: 'Editorial notes with a deliberately long name to demonstrate overflow in a narrow column',
  kind: 'lines',
  instruction:
    'A long description that explains how to check every claim across multiple sources and preserve the context in the final output.',
});
const longChannel = makeDefaultChannelDetail({
  id: 'ch_attr_long',
  fieldDefinitions: [longField],
  channelFieldValues: {
    'editor-notes': [
      'First line with a detailed example and its source.',
      'Second line explains the evidence and the context needed by the editor.',
    ],
  },
});

export const AttributeEditMode = meta.story({
  name: '[REQ-channel-034.S5] Attribute row edit mode with long multiline content',
  tags: ['visual-viewport'],
  parameters: { apiClient: () => createFakeChannelServer([longChannel]).client },
  render: () => <ChannelDetailPage channelId="ch_attr_long" />,
  play: async () => {
    await userEvent.click(
      await screen.findByRole(UI.editChannelButton.role, { name: UI.editChannelButton.name }),
    );
    const modal = await screen.findByRole(UI.editChannelModal.role, {
      name: UI.editChannelModal.name,
    });
    const row = within(modal).getByTestId(TID.attributeRow);
    await userEvent.click(
      within(row).getByRole(UI.attributeNameInput.role, { name: UI.attributeNameInput.name }),
    );
    await expect(row).toHaveAttribute('data-expanded', 'true');
    await expect(within(row).getByText('editor-notes')).toBeVisible();
  },
});

export const AttributeOverflow = meta.story({
  name: '[REQ-channel-034.S5] Attribute row overflow at rest',
  tags: ['visual-viewport'],
  parameters: { apiClient: () => createFakeChannelServer([longChannel]).client },
  render: () => <ChannelDetailPage channelId="ch_attr_long" />,
  play: async () => {
    await userEvent.click(
      await screen.findByRole(UI.editChannelButton.role, { name: UI.editChannelButton.name }),
    );
    const modal = await screen.findByRole(UI.editChannelModal.role, {
      name: UI.editChannelModal.name,
    });
    const row = within(modal).getByTestId(TID.attributeRow);
    await expect(row).toHaveAttribute('data-expanded', 'false');
    await expect(
      within(row).getByRole(UI.attributeNameInput.role, { name: UI.attributeNameInput.name }),
    ).toHaveValue(longField.label);
  },
});

export const ChecksEditor = meta.story({
  name: '[REQ-channel-030.S5] Edit brief and checks rows',
  tags: ['visual-viewport'],
  parameters: {
    apiClient: () => {
      const channel = makeDefaultChannelDetail({ id: 'ch_attr_checks' });
      channel.outputPlan.types = channel.outputPlan.types.map((item) =>
        item.name === 'Series plan'
          ? {
              ...item,
              brief: 'Plan the series.',
              checklist: ['Cite primary sources', 'Check every number'],
            }
          : item,
      );
      return createFakeChannelServer([channel]).client;
    },
  },
  render: () => <ChannelDetailPage channelId="ch_attr_checks" />,
  play: async () => {
    const edit = UI.editOutputBriefButton('Series plan');
    await userEvent.click(await screen.findByRole(edit.role, { name: edit.name }));
    const modal = await screen.findByRole(UI.editOutputModal('Series plan').role, {
      name: UI.editOutputModal('Series plan').name,
    });
    await expect(within(modal).getAllByTestId(TID.checkRow)).toHaveLength(2);
    await expect(
      within(modal).getByRole(UI.removeCheckButton(1).role, { name: UI.removeCheckButton(1).name }),
    ).toBeVisible();
  },
});
