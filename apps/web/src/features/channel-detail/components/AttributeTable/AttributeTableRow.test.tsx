import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ChannelDetail, FieldDefinition } from '@aio/contract';
import { UI } from '../../../../shared/ui';
import { createFakeChannelServer } from '../../../../test/fake-channel-server';
import { makeDefaultChannelDetail } from '../../../../test/mock-api';
import { renderWithProviders } from '../../../../test/render';
import { ChannelDetailPage } from '../../page/ChannelDetailPage';

/**
 * How much of the page one keystroke in an attribute-table cell renders.
 *
 * Every row's cells are autosized textareas, and an autosized textarea measures its layout
 * (`getComputedStyle`) on every render. A keystroke that re-renders every row and the page around
 * the modal forces a layout read per cell per keystroke: typing in `Edit channel` took ~60 ms per
 * character in jsdom (19 style reads, every row, the whole page), and the REQ-channel-034.S1 test
 * outgrew its budget under load. One keystroke must render the edited row only, and never the page
 * behind the modal.
 */
const rendered = vi.hoisted(() => ({ rows: [] as string[], pages: 0 }));

vi.mock('../../model/attributeTableModel', async (importOriginal) => {
  const model = await importOriginal<typeof import('../../model/attributeTableModel')>();
  return {
    ...model,
    // Called exactly once per render of a field row: records which row rendered.
    attributeRowState: (...args: Parameters<typeof model.attributeRowState>) => {
      rendered.rows.push(args[0].id);
      return model.attributeRowState(...args);
    },
  };
});

vi.mock('../../model/planDraft', async (importOriginal) => {
  const model = await importOriginal<typeof import('../../model/planDraft')>();
  return {
    ...model,
    // Called exactly once per render of ChannelDetailPage.
    withPlanDraft: (...args: Parameters<typeof model.withPlanDraft>) => {
      rendered.pages += 1;
      return model.withPlanDraft(...args);
    },
  };
});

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

afterEach(() => {
  rendered.rows = [];
  rendered.pages = 0;
});

describe('AttributeTableRow render scope (Edit channel)', () => {
  it('[REQ-channel-034.S1] typing in one row’s Value renders only that row, never the other rows or the page behind the modal', async () => {
    const user = userEvent.setup();
    const server = createFakeChannelServer([
      makeChannel({
        fieldDefinitions: [
          makeField({ key: 'target-audience', label: 'Target audience' }),
          makeField({ key: 'key-notes', label: 'Key notes', kind: 'lines' }),
          makeField({ key: 'house-tone', label: 'House tone' }),
        ],
        channelFieldValues: {
          'target-audience': 'Retail investors',
          'key-notes': ['Line one'],
          'house-tone': 'Calm',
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
    const houseTone = within(modal).getByRole(UI.attributeValueInput('House tone').role, {
      name: UI.attributeValueInput('House tone').name,
    });
    await user.click(houseTone);

    rendered.rows = [];
    rendered.pages = 0;
    await user.type(houseTone, ' and direct');

    expect(houseTone).toHaveValue('Calm and direct');
    // Draft row ids are the field key plus a sequence number (`house-tone_3`).
    expect(rendered.rows.filter((id) => !id.startsWith('house-tone_'))).toEqual([]);
    expect(rendered.rows.length).toBeGreaterThan(0);
    expect(rendered.pages).toBe(0);
  });
});
