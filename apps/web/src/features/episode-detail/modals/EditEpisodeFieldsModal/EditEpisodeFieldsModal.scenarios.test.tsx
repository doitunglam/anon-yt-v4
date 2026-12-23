import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { UI, type EditorModalProps } from '../../../../shared/ui';
import { episodeField } from '../../../../test/video-fixtures';
import { EditEpisodeFieldsModal } from './EditEpisodeFieldsModal';
import { renderWithProviders } from '../../../../test/render';

// The shell is replaced by a probe that keeps its content, as a drawer does while it leaves.
vi.mock('../../../../shared/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../shared/ui')>()),
  EditorModal: ({ title, size, children }: EditorModalProps): ReactNode => (
    <section aria-label={title} data-size={size}>
      {children}
    </section>
  ),
}));

const never = () => new Promise<never>(() => {});
const noop = () => {};

const editor = (title: string) => within(screen.getByRole('region', { name: title }));
const field = (title: string, id: { role: string; name: string }) =>
  editor(title).getByRole(id.role, { name: id.name });

async function discard(user: ReturnType<typeof userEvent.setup>, title: string) {
  await user.click(editor(title).getByRole('button', { name: UI.cancelModalButton.name }));
  await user.click(editor(title).getByRole('button', { name: UI.discardChangesButton.name }));
}

const TITLE = UI.editEpisodeFieldsModal.name;
const FIELDS = [episodeField('key_tickers', 'Key Tickers')];
const VALUES = { key_tickers: 'AAPL' };
const subject = (opened: boolean) => (
  <EditEpisodeFieldsModal
    opened={opened}
    fields={FIELDS}
    values={VALUES}
    focusKey={null}
    writePending={false}
    onSave={never}
    onClose={noop}
  />
);

describe('EditEpisodeFieldsModal.scenarios', () => {
  it('[DR3] Edit fields asks for size xl', () => {
    renderWithProviders(subject(true));
    expect(screen.getByRole('region', { name: 'Edit fields' })).toHaveAttribute('data-size', 'xl');
  });

  it('[DR5] Edit episode fields keeps the discarded draft while it leaves, not after', async () => {
    const user = userEvent.setup();
    const view = renderWithProviders(subject(true));
    const input = () => field(TITLE, UI.attributeValueInput('Key Tickers'));
    await user.type(input(), ' NVDA');
    await discard(user, TITLE);
    view.rerender(subject(false));
    expect(input()).toHaveValue('AAPL NVDA');
    view.rerender(subject(true));
    expect(input()).toHaveValue('AAPL');
  });
});
