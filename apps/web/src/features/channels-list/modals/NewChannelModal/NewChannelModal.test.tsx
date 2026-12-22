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

const subject = (opened: boolean) => (
  <NewChannelModal
    opened={opened}
    onClose={noop}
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
});
