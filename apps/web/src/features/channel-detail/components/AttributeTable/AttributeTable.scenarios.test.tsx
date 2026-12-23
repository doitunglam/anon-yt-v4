import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ChannelDetail, FieldDefinition } from '@aio/contract';
import { TID, UI } from '../../../../shared/ui';
import { createFakeChannelServer } from '../../../../test/fake-channel-server';
import { makeDefaultChannelDetail } from '../../../../test/mock-api';
import { renderWithProviders } from '../../../../test/render';
import { ChannelDetailPage } from '../../page/ChannelDetailPage';
import * as attributeTableModel from '../../model/attributeTableModel';
import * as planDraftModel from '../../model/planDraft';
import { AttributeTable, type AttributeRowDraft } from './AttributeTable';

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

describe('AttributeTable inside-press and edit-mode containment (RULE-inside-press-keeps-open)', () => {
  it('keeps an editing channel row open when pressing Key agents see, labels, or cell padding, and enters edit mode when pressing a read-only part of a resting row', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([
      makeChannel({
        fieldDefinitions: [
          makeField({
            key: 'target-audience',
            label: 'Target audience',
            instruction: 'Who every episode is written for.',
          }),
          makeField({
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
    ]);

    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });
    await user.click(
      await screen.findByRole(UI.editChannelButton.role, { name: UI.editChannelButton.name }),
    );
    const modal = await screen.findByRole(UI.editChannelModal.role, {
      name: UI.editChannelModal.name,
    });
    const scoped = within(modal);

    const rows = scoped.getAllByTestId(TID.attributeRow);
    const firstRow = rows[0]!;
    const secondRow = rows[1]!;

    // Enter edit mode on row 0 via Name input.
    await user.click(
      within(firstRow).getByRole(UI.attributeNameInput.role, { name: UI.attributeNameInput.name }),
    );
    expect(firstRow).toHaveAttribute('data-expanded', 'true');

    // Pressing non-focusable content inside the editing row must keep it in edit mode.
    await user.click(within(firstRow).getByText('target-audience'));
    expect(firstRow).toHaveAttribute('data-expanded', 'true');

    await user.click(within(firstRow).getByText('Key agents see'));
    expect(firstRow).toHaveAttribute('data-expanded', 'true');

    await user.click(within(firstRow).getByText('Description'));
    expect(firstRow).toHaveAttribute('data-expanded', 'true');

    // Pressing a read-only part of a resting row (its cell wrapper, not an action button) enters edit mode for that row.
    const secondRowCells = within(secondRow).getAllByRole('cell');
    const secondRowActionCell = secondRowCells[secondRowCells.length - 1]!;
    await user.click(secondRowActionCell);
    expect(secondRow).toHaveAttribute('data-expanded', 'true');
    expect(firstRow).toHaveAttribute('data-expanded', 'false');

    // Pressing non-focusable content outside the table (section heading) returns the row to rest.
    await user.click(scoped.getByRole('heading', { name: 'Channel fields' }));
    expect(secondRow).toHaveAttribute('data-expanded', 'false');
  });

  it('keeps editing row open when pressing a Changed elsewhere badge inside it, and enters edit mode when pressing Changed elsewhere on a resting row', async () => {
    const user = userEvent.setup();
    const rows: AttributeRowDraft[] = [
      {
        id: 'row_1',
        key: 'target-audience',
        label: 'Target audience',
        level: 'channel',
        kind: 'text',
        filledBy: 'owner',
        instruction: 'Who watches.',
        givenTo: [],
        value: 'Retail',
        removed: false,
        orig: {
          key: 'target-audience',
          label: 'Target audience',
          level: 'channel',
          kind: 'text',
          filledBy: 'owner',
          instruction: 'Who watches.',
          givenTo: [],
          value: 'Retail',
        },
      },
      {
        id: 'row_2',
        key: 'house-tone',
        label: 'House tone',
        level: 'channel',
        kind: 'text',
        filledBy: 'owner',
        instruction: 'Voice.',
        givenTo: [],
        value: 'Direct',
        removed: false,
        orig: {
          key: 'house-tone',
          label: 'House tone',
          level: 'channel',
          kind: 'text',
          filledBy: 'owner',
          instruction: 'Voice.',
          givenTo: [],
          value: 'Direct',
        },
      },
    ];

    renderWithProviders(
      <div>
        <button type="button">Outside control</button>
        <AttributeTable
          mode="channel"
          ariaLabel="Channel fields"
          rows={rows}
          definitions={[]}
          readOnly={false}
          suggestions={[]}
          nicheLabel="Finance"
          onUpdateRow={vi.fn()}
          onMoveRow={vi.fn()}
          onDuplicateRow={vi.fn()}
          onRemoveRow={vi.fn()}
          onUndoRemove={vi.fn()}
          onAddRow={vi.fn()}
          onAddSuggestion={vi.fn()}
          changedElsewhereIds={new Set(['row_1', 'row_2'])}
        />
      </div>,
    );

    const tableRows = screen.getAllByTestId(TID.attributeRow);
    const first = tableRows[0]!;
    const second = tableRows[1]!;

    // Enter edit mode on row 1 by clicking its read-only Changed elsewhere badge while at rest.
    await user.click(within(first).getByTestId(TID.changedElsewhereBadge));
    expect(first).toHaveAttribute('data-expanded', 'true');

    // Clicking the Changed elsewhere badge again while row 1 is editing keeps it open.
    await user.click(within(first).getByTestId(TID.changedElsewhereBadge));
    expect(first).toHaveAttribute('data-expanded', 'true');

    // Clicking the Changed elsewhere badge on resting row 2 enters edit mode for row 2.
    await user.click(within(second).getByTestId(TID.changedElsewhereBadge));
    expect(second).toHaveAttribute('data-expanded', 'true');
    expect(first).toHaveAttribute('data-expanded', 'false');

    // Escape closes edit mode.
    await user.keyboard('{Escape}');
    expect(second).toHaveAttribute('data-expanded', 'false');

    // Re-enter edit mode, then click outside control -> closes edit mode.
    await user.click(within(first).getByTestId(TID.changedElsewhereBadge));
    expect(first).toHaveAttribute('data-expanded', 'true');
    await user.click(screen.getByRole('button', { name: 'Outside control' }));
    expect(first).toHaveAttribute('data-expanded', 'false');
  });

  it('keeps an editing series-episode row open on Key agents see press and portaled Filled by selection, and collapses on outside press', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([
      makeChannel({
        fieldDefinitions: [
          makeField({
            key: 'core-thesis',
            label: 'Core thesis',
            level: 'series',
            filledBy: 'owner',
            instruction: 'Main argument.',
          }),
        ],
      }),
    ]);

    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });
    await user.click(
      await screen.findByRole(UI.editSeriesEpisodeFieldsButton.role, {
        name: UI.editSeriesEpisodeFieldsButton.name,
      }),
    );
    const modal = await screen.findByRole(UI.editSeriesEpisodeFieldsModal.role, {
      name: UI.editSeriesEpisodeFieldsModal.name,
    });
    const scoped = within(modal);
    const row = scoped.getAllByTestId(TID.attributeRow)[0]!;

    await user.click(
      within(row).getByRole(UI.attributeNameInput.role, { name: UI.attributeNameInput.name }),
    );
    expect(row).toHaveAttribute('data-expanded', 'true');

    await user.click(within(row).getByText('core-thesis'));
    expect(row).toHaveAttribute('data-expanded', 'true');

    // Portaled Filled by Select option click keeps the row open.
    await user.click(
      within(row).getByRole(UI.attributeFilledBySelect('Core thesis').role, {
        name: UI.attributeFilledBySelect('Core thesis').name,
      }),
    );
    const listbox = await screen.findByRole('listbox');
    await user.click(within(listbox).getByRole('option', { name: 'Agent' }));
    await waitFor(() => expect(row).toHaveAttribute('data-expanded', 'true'));

    // Outside click collapses the editing row.
    await user.click(scoped.getByRole('heading', { name: UI.editSeriesEpisodeFieldsModal.name }));
    expect(row).toHaveAttribute('data-expanded', 'false');
  });

  it('keeps editing row open when Escape closes an open Select popup, then collapses on the next Escape while keeping focus inside the row', async () => {
    const user = userEvent.setup();
    const rows: AttributeRowDraft[] = [
      {
        id: 'row_1',
        key: 'core-thesis',
        label: 'Core thesis',
        level: 'series',
        kind: 'text',
        filledBy: 'owner',
        instruction: 'Main argument.',
        givenTo: [],
        value: '',
        removed: false,
        orig: {
          key: 'core-thesis',
          label: 'Core thesis',
          level: 'series',
          kind: 'text',
          filledBy: 'owner',
          instruction: 'Main argument.',
          givenTo: [],
          value: '',
        },
      },
    ];

    renderWithProviders(
      <AttributeTable
        mode="series-episode"
        ariaLabel="Series and episode fields"
        rows={rows}
        definitions={[]}
        readOnly={false}
        suggestions={[]}
        nicheLabel="Finance"
        onUpdateRow={vi.fn()}
        onMoveRow={vi.fn()}
        onDuplicateRow={vi.fn()}
        onRemoveRow={vi.fn()}
        onUndoRemove={vi.fn()}
        onAddRow={vi.fn()}
        onAddSuggestion={vi.fn()}
      />,
    );

    const row = screen.getByTestId(TID.attributeRow);
    const filledBy = within(row).getByRole(UI.attributeFilledBySelect('Core thesis').role, {
      name: UI.attributeFilledBySelect('Core thesis').name,
    });

    await user.click(filledBy);
    expect(row).toHaveAttribute('data-expanded', 'true');
    expect(await screen.findByRole('listbox')).toBeVisible();
    expect(filledBy).toHaveAttribute('aria-expanded', 'true');

    // First Escape closes the Select popup; the editing row remains open.
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
    expect(filledBy).toHaveAttribute('aria-expanded', 'false');
    expect(row).toHaveAttribute('data-expanded', 'true');

    // Second Escape collapses the row to rest, keeping focus inside that row (not body).
    await user.keyboard('{Escape}');
    expect(row).toHaveAttribute('data-expanded', 'false');
    expect(document.activeElement).not.toBe(document.body);
    expect(row.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(filledBy);
  });

  it('restores focus to the resting row Name cell when Escape collapses a row while Kind (expanded-only) is focused', async () => {
    const user = userEvent.setup();
    const rows: AttributeRowDraft[] = [
      {
        id: 'row_1',
        key: 'core-thesis',
        label: 'Core thesis',
        level: 'series',
        kind: 'text',
        filledBy: 'owner',
        instruction: 'Main argument.',
        givenTo: [],
        value: '',
        removed: false,
        orig: {
          key: 'core-thesis',
          label: 'Core thesis',
          level: 'series',
          kind: 'text',
          filledBy: 'owner',
          instruction: 'Main argument.',
          givenTo: [],
          value: '',
        },
      },
    ];

    renderWithProviders(
      <AttributeTable
        mode="series-episode"
        ariaLabel="Series and episode fields"
        rows={rows}
        definitions={[]}
        readOnly={false}
        suggestions={[]}
        nicheLabel="Finance"
        onUpdateRow={vi.fn()}
        onMoveRow={vi.fn()}
        onDuplicateRow={vi.fn()}
        onRemoveRow={vi.fn()}
        onUndoRemove={vi.fn()}
        onAddRow={vi.fn()}
        onAddSuggestion={vi.fn()}
      />,
    );

    const row = screen.getByTestId(TID.attributeRow);
    const nameInput = within(row).getByRole(UI.attributeNameInput.role, {
      name: UI.attributeNameInput.name,
    });
    await user.click(nameInput);
    expect(row).toHaveAttribute('data-expanded', 'true');

    const kindSelect = within(row).getByRole(UI.attributeKindSelect.role, {
      name: UI.attributeKindSelect.name,
    });
    kindSelect.focus();
    expect(document.activeElement).toBe(kindSelect);

    await user.keyboard('{Escape}');
    expect(row).toHaveAttribute('data-expanded', 'false');
    expect(document.activeElement).not.toBe(document.body);
    expect(row.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(nameInput);
  });

  it('bounds renders per keystroke to the edited row only without re-rendering ChannelDetailPage', async () => {
    const user = userEvent.setup();
    const fields = Array.from({ length: 5 }, (_, idx) =>
      makeField({
        key: `field-${idx + 1}`,
        label: `Field ${idx + 1}`,
        instruction: '',
      }),
    );
    const server = createFakeChannelServer([
      makeChannel({
        fieldDefinitions: fields,
        channelFieldValues: { 'field-1': 'Initial' },
      }),
    ]);

    renderWithProviders(<ChannelDetailPage channelId="ch_1" />, { client: server.client });
    await user.click(
      await screen.findByRole(UI.editChannelButton.role, { name: UI.editChannelButton.name }),
    );
    const modal = await screen.findByRole(UI.editChannelModal.role, {
      name: UI.editChannelModal.name,
    });
    const scoped = within(modal);

    const descInput = scoped.getByRole(UI.attributeDescriptionInput('Field 1').role, {
      name: UI.attributeDescriptionInput('Field 1').name,
    });
    await user.click(descInput);
    expect(scoped.getAllByTestId(TID.attributeRow)[0]).toHaveAttribute('data-expanded', 'true');

    const pageRenderSpy = vi.spyOn(planDraftModel, 'withPlanDraft');
    const rowRenderSpy = vi.spyOn(attributeTableModel, 'attributeRowState');
    try {
      await user.type(descInput, '0123456789');
      expect(descInput).toHaveValue('0123456789');
      expect(pageRenderSpy).toHaveBeenCalledTimes(0);
      expect(rowRenderSpy).toHaveBeenCalledTimes(10);
    } finally {
      pageRenderSpy.mockRestore();
      rowRenderSpy.mockRestore();
    }
  });

  it('re-measures all autosized textarea cells in a row when entering edit mode', async () => {
    const user = userEvent.setup();
    const row: AttributeRowDraft = {
      id: 'row-1',
      key: 'reference-handbook-url',
      label: 'Reference Handbook URL',
      level: 'channel',
      kind: 'text',
      filledBy: 'owner',
      instruction: 'Handbook link for editors',
      givenTo: [],
      value: 'https://example.com/handbook',
      removed: false,
    };

    renderWithProviders(
      <AttributeTable
        mode="channel"
        ariaLabel="Channel fields"
        rows={[row]}
        definitions={[]}
        readOnly={false}
        suggestions={[]}
        nicheLabel="Finance"
        onUpdateRow={vi.fn()}
        onMoveRow={vi.fn()}
        onDuplicateRow={vi.fn()}
        onRemoveRow={vi.fn()}
        onUndoRemove={vi.fn()}
        onAddRow={vi.fn()}
        onAddSuggestion={vi.fn()}
      />,
    );

    const attrRow = screen.getByTestId(TID.attributeRow);
    const nameInput = within(attrRow).getByRole(UI.attributeNameInput.role, {
      name: UI.attributeNameInput.name,
    });
    const descInput = within(attrRow).getByRole(
      UI.attributeDescriptionInput('Reference Handbook URL').role,
      { name: UI.attributeDescriptionInput('Reference Handbook URL').name },
    );
    const valueInput = within(attrRow).getByRole(
      UI.attributeValueInput('Reference Handbook URL').role,
      { name: UI.attributeValueInput('Reference Handbook URL').name },
    );

    const measuredElements = new Set<Element>();
    const origGetComputedStyle = window.getComputedStyle.bind(window);
    const styleSpy = vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
      if (el instanceof HTMLTextAreaElement) measuredElements.add(el);
      return origGetComputedStyle(el, pseudo);
    });

    try {
      await user.click(nameInput);
      expect(attrRow).toHaveAttribute('data-expanded', 'true');
      expect(measuredElements.has(nameInput)).toBe(true);
      expect(measuredElements.has(descInput)).toBe(true);
      expect(measuredElements.has(valueInput)).toBe(true);
    } finally {
      styleSpy.mockRestore();
    }
  });
});
