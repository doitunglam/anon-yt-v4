import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { UI, type EditorModalProps } from '../../../../shared/ui';
import { NewSeriesModal } from './NewSeriesModal';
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
const TITLE_INPUT = { role: 'textbox', name: 'Series title' };

const editor = (title: string) => within(screen.getByRole('region', { name: title }));
const field = (title: string, id: { role: string; name: string }) =>
  editor(title).getByRole(id.role, { name: id.name });

async function discard(user: ReturnType<typeof userEvent.setup>, title: string) {
  await user.click(editor(title).getByRole('button', { name: UI.cancelModalButton.name }));
  await user.click(editor(title).getByRole('button', { name: UI.discardChangesButton.name }));
}

const subject = (opened: boolean) => (
  <NewSeriesModal
    opened={opened}
    channelId="ch_1"
    onClose={noop}
    createSeries={never}
    onCreated={noop}
  />
);

describe('NewSeriesModal', () => {
  it('[DR3] New series asks for size md', () => {
    renderWithProviders(subject(true));
    expect(screen.getByRole('region', { name: 'New series' })).toHaveAttribute('data-size', 'md');
  });

  it('[DR5] New series keeps what it showed while it leaves and starts clean when reopened', async () => {
    const user = userEvent.setup();
    const view = renderWithProviders(subject(true));
    await user.type(field('New series', TITLE_INPUT), 'Typed draft');
    await discard(user, 'New series');
    view.rerender(subject(false));
    expect(field('New series', TITLE_INPUT)).toHaveValue('Typed draft');
    view.rerender(subject(true));
    expect(field('New series', TITLE_INPUT)).toHaveValue('');
  });

  it('starts with the default episode count, also one that arrives later, and keeps a typed one', async () => {
    const user = userEvent.setup();
    const modal = (count?: number) => (
      <NewSeriesModal
        opened
        channelId="ch_1"
        onClose={noop}
        createSeries={never}
        onCreated={noop}
        defaultEpisodeCount={count}
      />
    );
    const view = renderWithProviders(modal());
    const input = () => field('New series', { role: 'textbox', name: 'Episode count' });
    expect(input()).toHaveValue('5');

    view.rerender(modal(8));
    expect(input()).toHaveValue('8');

    await user.clear(input());
    await user.type(input(), '3');
    view.rerender(modal(12));
    expect(input()).toHaveValue('3');
  });
});
