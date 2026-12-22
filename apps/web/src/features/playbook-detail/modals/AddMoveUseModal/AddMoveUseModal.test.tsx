import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { UI, type EditorModalProps } from '../../../../shared/ui';
import { AddMoveUseModal } from './AddMoveUseModal';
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

const VARIANTS = ['16:9'];
const subject = (opened: boolean) => (
  <AddMoveUseModal
    opened={opened}
    variants={VARIANTS}
    writePending={false}
    onCreate={never}
    onClose={noop}
  />
);

describe('AddMoveUseModal', () => {
  it('[DR3] Add move use asks for size md', () => {
    renderWithProviders(subject(true));
    expect(screen.getByRole('region', { name: 'Add move use' })).toHaveAttribute('data-size', 'md');
  });

  it('[DR5] Add move use keeps what it showed while it leaves and starts clean when reopened', async () => {
    const user = userEvent.setup();
    const view = renderWithProviders(subject(true));
    await user.type(field('Add move use', UI.moveUseCutRefInput), 'Typed draft');
    await discard(user, 'Add move use');
    view.rerender(subject(false));
    expect(field('Add move use', UI.moveUseCutRefInput)).toHaveValue('Typed draft');
    view.rerender(subject(true));
    expect(field('Add move use', UI.moveUseCutRefInput)).toHaveValue('');
  });
});
