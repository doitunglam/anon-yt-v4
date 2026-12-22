import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { UI, type EditorModalProps } from '../../../../shared/ui';
import { makeDefaultChannelDetail } from '../../../../test/mock-api';
import { EditChannelModal } from './EditChannelModal';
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

const CHANNEL = makeDefaultChannelDetail({ description: 'Stored description.' });
const writes = { refreshChannel: never } as never;
const passive = { draft: null, edit: noop, flush: never, discard: noop };
const subject = (opened: boolean) => (
  <EditChannelModal
    channel={CHANNEL}
    opened={opened}
    writePending={false}
    writes={writes}
    passive={passive}
    onClose={noop}
  />
);

describe('EditChannelModal', () => {
  it('[DR3] Edit channel asks for size xl', () => {
    renderWithProviders(subject(true));
    expect(screen.getByRole('region', { name: 'Edit channel' })).toHaveAttribute('data-size', 'xl');
  });

  it('[DR5] Edit channel keeps the discarded draft while it leaves and reopens on the channel', async () => {
    const user = userEvent.setup();
    const view = renderWithProviders(subject(true));
    const input = () => field('Edit channel', UI.channelDetailDescriptionInput);
    await user.type(input(), ' Draft.');
    await discard(user, 'Edit channel');
    view.rerender(subject(false));
    expect(input()).toHaveValue('Stored description. Draft.');
    view.rerender(subject(true));
    expect(input()).toHaveValue('Stored description.');
  });
});
