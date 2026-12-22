import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { UI, type EditorModalProps } from '../../../../shared/ui';
import { ReworkPlanModal } from './ReworkPlanModal';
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

const subject = (opened: boolean) => (
  <ReworkPlanModal
    opened={opened}
    writePending={false}
    onStartRework={never}
    onClose={noop}
    onStarted={noop}
  />
);

describe('ReworkPlanModal', () => {
  it('[DR3] Rework plan asks for size md', () => {
    renderWithProviders(subject(true));
    expect(screen.getByRole('region', { name: 'Rework plan' })).toHaveAttribute('data-size', 'md');
  });

  it('[DR5] Rework plan keeps what it showed while it leaves and starts clean when reopened', async () => {
    const user = userEvent.setup();
    const view = renderWithProviders(subject(true));
    await user.type(field('Rework plan', UI.reworkNotesInput), 'Typed draft');
    await discard(user, 'Rework plan');
    view.rerender(subject(false));
    expect(field('Rework plan', UI.reworkNotesInput)).toHaveValue('Typed draft');
    view.rerender(subject(true));
    expect(field('Rework plan', UI.reworkNotesInput)).toHaveValue('');
  });
});
