import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { UI, type EditorModalProps } from '../../../../shared/ui';
import { NewChannelModal } from './NewChannelModal';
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

const never = () => new Promise<never>(() => {});
const noop = () => {};

const editor = (title: string) => within(screen.getByRole('region', { name: title }));
const field = (title: string, id: { role: string; name: string }) =>
  editor(title).getByRole(id.role, { name: id.name });

const subject = (opened: boolean, onClose: () => void = noop) => (
  <NewChannelModal
    opened={opened}
    onClose={onClose}
    createChannel={never}
    onCreated={never}
    onFailed={never}
  />
);

describe('NewChannelModal', () => {
  it('[DR3] New channel asks for size xl', () => {
    renderWithProviders(subject(true));
    expect(screen.getByRole('region', { name: 'New channel' })).toHaveAttribute('data-size', 'xl');
  });

  it('[DR5] New channel keeps what it showed while it leaves and starts clean when reopened', async () => {
    const user = userEvent.setup();
    const view = renderWithProviders(subject(true));
    await user.type(field('New channel', UI.channelNameInput), 'Typed draft');
    await user.click(
      editor('New channel').getByRole('button', { name: UI.cancelModalButton.name }),
    );
    view.rerender(subject(false));
    expect(field('New channel', UI.channelNameInput)).toHaveValue('Typed draft');
    view.rerender(subject(true));
    expect(field('New channel', UI.channelNameInput)).toHaveValue('');
  });

  it('[DR7] New channel asks before it drops a dirty draft, and reopens clean once discarded', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const view = renderWithProviders(subject(true, onClose));
    const press = (name: string) => user.click(editor('New channel').getByRole('button', { name }));
    await user.type(field('New channel', UI.channelNameInput), 'Typed draft');

    await press('Shell close');
    await press(UI.keepEditingButton.name);
    expect(field('New channel', UI.channelNameInput)).toHaveValue('Typed draft');
    await press(UI.cancelModalButton.name);
    await press('Shell close');
    expect(onClose).not.toHaveBeenCalled();

    await press(UI.discardChangesButton.name);
    expect(onClose).toHaveBeenCalledTimes(1);
    view.rerender(subject(false, onClose));
    view.rerender(subject(true, onClose));
    expect(field('New channel', UI.channelNameInput)).toHaveValue('');
    await press('Shell close');
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('[DR4] groups Cancel and Create channel inside one action group instead of splitting across the footer', () => {
    renderWithProviders(subject(true));
    const dialog = editor('New channel');
    const cancel = dialog.getByRole('button', { name: UI.cancelModalButton.name });
    const create = dialog.getByRole('button', { name: UI.createChannelButton.name });
    const actionParent = cancel.parentElement;

    expect(actionParent).not.toBeNull();
    expect(create.parentElement).toBe(actionParent);
    expect(actionParent?.className).not.toMatch(/footer/);
  });

  it('starts with the default language, also one that arrives later, without making a draft', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const modal = (language?: string) => (
      <NewChannelModal
        opened
        onClose={onClose}
        createChannel={never}
        onCreated={never}
        onFailed={never}
        defaultLanguage={language}
      />
    );
    const view = renderWithProviders(modal());
    const input = () => field('New channel', UI.channelLanguageInput);
    expect(input()).toHaveValue('English');

    view.rerender(modal('French'));
    expect(input()).toHaveValue('French');
    await user.click(editor('New channel').getByRole('button', { name: 'Shell close' }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});
