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
  EditorModal: ({ title, size, onClose, children }: EditorModalProps): ReactNode => (
    <section aria-label={title} data-size={size}>
      {/* Stands for the close button, `Escape` and the overlay, which all call `onClose`. */}
      <button type="button" onClick={onClose}>
        Shell close
      </button>
      {children}
    </section>
  ),
}));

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
const added = (opened: boolean, onClose: () => void = noop) => (
  <AddOutputModal
    opened={opened}
    writePending={false}
    outputKinds={[]}
    onClose={onClose}
    onSave={saved}
  />
);
const edited = (opened: boolean, onClose: () => void = noop) => (
  <EditOutputModal
    output={opened ? OUTPUT : null}
    writePending={false}
    onClose={onClose}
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

  it('[DR7] Add output asks before it drops a dirty draft, and reopens clean once discarded', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const view = renderWithProviders(added(true, onClose));
    const press = (name: string) => user.click(editor('Add output').getByRole('button', { name }));
    await user.type(field('Add output', UI.outputNameInput), 'Typed draft');

    await press('Shell close');
    await press(UI.keepEditingButton.name);
    expect(field('Add output', UI.outputNameInput)).toHaveValue('Typed draft');
    await press(UI.cancelModalButton.name);
    await press('Shell close');
    expect(onClose).not.toHaveBeenCalled();

    await press(UI.discardChangesButton.name);
    expect(onClose).toHaveBeenCalledTimes(1);
    view.rerender(added(false, onClose));
    view.rerender(added(true, onClose));
    expect(field('Add output', UI.outputNameInput)).toHaveValue('');
    await press('Shell close');
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('[DR7] Add output reopens clean after a create, so closing it asks nothing', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const view = renderWithProviders(added(true, onClose));
    const press = (name: string) => user.click(editor('Add output').getByRole('button', { name }));
    await user.type(field('Add output', UI.outputNameInput), 'Trailer');
    await press(UI.saveNewOutputButton.name);
    view.rerender(added(false, onClose));
    view.rerender(added(true, onClose));

    await press('Shell close');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('[DR7] Edit output keeps asking when it is dismissed again instead of dropping the draft', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderWithProviders(edited(true, onClose));
    const press = (name: string) => user.click(editor('Edit Script').getByRole('button', { name }));
    await user.type(field('Edit Script', UI.outputBriefInput), ' Draft.');

    await press('Shell close');
    await press('Shell close');
    expect(onClose).not.toHaveBeenCalled();
    expect(
      editor('Edit Script').getByRole('button', { name: UI.discardChangesButton.name }),
    ).toBeInTheDocument();
  });

  it('[DR4] groups Cancel and Save new output inside one action group instead of splitting across the footer', () => {
    renderWithProviders(added(true));
    const dialog = editor('Add output');
    const cancel = dialog.getByRole('button', { name: UI.cancelModalButton.name });
    const save = dialog.getByRole('button', { name: UI.saveNewOutputButton.name });
    const actionParent = cancel.parentElement;

    expect(actionParent).not.toBeNull();
    expect(save.parentElement).toBe(actionParent);
    expect(actionParent?.className).not.toMatch(/footer/);
  });
});
