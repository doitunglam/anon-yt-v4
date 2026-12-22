import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { UI, type EditorModalProps } from '../../../../shared/ui';
import { makeDefaultChannelDetail } from '../../../../test/mock-api';
import { AddOutputModal, EditOutputModal } from './AddOutputModal';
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

const OUTPUT = {
  ...makeDefaultChannelDetail().outputPlan.types[0]!,
  name: 'Script',
  brief: 'Stored.',
};
const saved = async () => ({ saved: true, fieldErrors: {} });
const added = (opened: boolean) => (
  <AddOutputModal
    opened={opened}
    writePending={false}
    outputKinds={[]}
    onClose={noop}
    onSave={saved}
  />
);
const edited = (opened: boolean) => (
  <EditOutputModal
    output={opened ? OUTPUT : null}
    writePending={false}
    onClose={noop}
    onSave={saved}
  />
);

describe('AddOutputModal', () => {
  it('[DR3] Add output asks for size md', () => {
    renderWithProviders(added(true));
    expect(screen.getByRole('region', { name: 'Add output' })).toHaveAttribute('data-size', 'md');
  });

  it('[DR3] Edit output asks for size md', () => {
    renderWithProviders(edited(true));
    expect(screen.getByRole('region', { name: 'Edit Script' })).toHaveAttribute('data-size', 'md');
  });

  it('[DR5] Add output keeps the created name while it leaves and reopens empty', async () => {
    const user = userEvent.setup();
    const view = renderWithProviders(added(true));
    await user.type(field('Add output', UI.outputNameInput), 'Trailer');
    await user.click(
      editor('Add output').getByRole('button', { name: UI.saveNewOutputButton.name }),
    );
    view.rerender(added(false));
    expect(field('Add output', UI.outputNameInput)).toHaveValue('Trailer');
    view.rerender(added(true));
    expect(field('Add output', UI.outputNameInput)).toHaveValue('');
  });

  it('[DR5] Edit output keeps its title and draft while it leaves and reopens on the output', async () => {
    const user = userEvent.setup();
    const view = renderWithProviders(edited(true));
    await user.type(field('Edit Script', UI.outputBriefInput), ' Draft.');
    await discard(user, 'Edit Script');
    view.rerender(edited(false));
    expect(field('Edit Script', UI.outputBriefInput)).toHaveValue('Stored. Draft.');
    view.rerender(edited(true));
    expect(field('Edit Script', UI.outputBriefInput)).toHaveValue('Stored.');
  });
});
