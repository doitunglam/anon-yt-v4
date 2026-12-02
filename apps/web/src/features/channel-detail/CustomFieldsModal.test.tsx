import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { UI } from '../../shared/ui/test-ids';
import { createMockApiClient, makeDefaultChannelDetail } from '../../test/mock-api';
import { renderWithProviders } from '../../test/render';
import { CustomFieldsModal } from './CustomFieldsModal';

describe('CustomFieldsModal tab switching and removed section heading', () => {
  it('clears validation errors from the tab you left when switching level tabs', async () => {
    const user = userEvent.setup();
    const channel = makeDefaultChannelDetail({ id: 'ch_1' });
    const { client } = createMockApiClient();

    renderWithProviders(
      <CustomFieldsModal
        channel={channel}
        opened
        writePending={false}
        onClose={vi.fn()}
        onSaveDefinitions={vi.fn(async () => ({ saved: true, fieldErrors: {} }))}
        onAddPresetFields={vi.fn(async () => ({ saved: true, fieldErrors: {} }))}
      />,
      { client },
    );

    // Submit empty Field label on Channel tab -> inline validation error appears.
    await user.click(
      screen.getByRole(UI.saveFieldsButton.role, { name: UI.saveFieldsButton.name }),
    );
    expect(await screen.findByText('Field label is required')).toBeInTheDocument();

    // Switching to Series tab must clear the validation error from the Channel tab.
    await user.click(
      screen.getByRole(UI.customFieldLevelTab('Series').role, {
        name: UI.customFieldLevelTab('Series').name,
      }),
    );
    expect(screen.queryByText('Field label is required')).not.toBeInTheDocument();

    // Trigger again on Series tab and switch to Episode tab -> error clears again.
    await user.click(
      screen.getByRole(UI.saveFieldsButton.role, { name: UI.saveFieldsButton.name }),
    );
    expect(await screen.findByText('Field label is required')).toBeInTheDocument();

    await user.click(
      screen.getByRole(UI.customFieldLevelTab('Episode').role, {
        name: UI.customFieldLevelTab('Episode').name,
      }),
    );
    expect(screen.queryByText('Field label is required')).not.toBeInTheDocument();
  });

  it('uses exact "Removed fields" heading without explainer copy when soft-removed fields exist', () => {
    const channel = makeDefaultChannelDetail({
      id: 'ch_1',
      fieldDefinitions: [
        {
          level: 'channel',
          key: 'old-note',
          label: 'Old note',
          kind: 'text',
          filledBy: 'owner',
          instruction: '',
          givenTo: [],
          removed: true,
        },
      ],
    });
    const { client } = createMockApiClient();

    renderWithProviders(
      <CustomFieldsModal
        channel={channel}
        opened
        writePending={false}
        onClose={vi.fn()}
        onSaveDefinitions={vi.fn(async () => ({ saved: true, fieldErrors: {} }))}
        onAddPresetFields={vi.fn(async () => ({ saved: true, fieldErrors: {} }))}
      />,
      { client },
    );

    expect(screen.getByRole('heading', { name: 'Removed fields', level: 3 })).toBeInTheDocument();
    expect(screen.queryByText(/values preserved/i)).not.toBeInTheDocument();
  });
});
