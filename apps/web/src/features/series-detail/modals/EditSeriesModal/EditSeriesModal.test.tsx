import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { UI, type EditorModalProps } from '../../../../shared/ui';
import { makeDefaultSeriesDetail } from '../../../../test/mock-api';
import { EditSeriesModal } from './EditSeriesModal';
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

const SERIES = makeDefaultSeriesDetail({ title: 'Debt Deep Dive' });
const subject = (opened: boolean) => (
  <EditSeriesModal
    opened={opened}
    series={SERIES}
    writePending={false}
    onSave={never}
    onClose={noop}
  />
);

describe('EditSeriesModal', () => {
  it('[DR3] Edit series asks for size xl', () => {
    renderWithProviders(subject(true));
    expect(screen.getByRole('region', { name: 'Edit series' })).toHaveAttribute('data-size', 'xl');
  });

  it('[DR5] Edit series keeps the discarded draft while it leaves and reopens on the series', async () => {
    const user = userEvent.setup();
    const view = renderWithProviders(subject(true));
    await user.type(field('Edit series', UI.seriesTitleInput), ' draft');
    await discard(user, 'Edit series');
    view.rerender(subject(false));
    expect(field('Edit series', UI.seriesTitleInput)).toHaveValue('Debt Deep Dive draft');
    view.rerender(subject(true));
    expect(field('Edit series', UI.seriesTitleInput)).toHaveValue('Debt Deep Dive');
  });
});
