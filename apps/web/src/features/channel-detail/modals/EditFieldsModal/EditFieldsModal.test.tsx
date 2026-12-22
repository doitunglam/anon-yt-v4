import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { UI, type EditorModalProps } from '../../../../shared/ui';
import { makeDefaultChannelDetail } from '../../../../test/mock-api';
import { EditFieldsModal } from './EditFieldsModal';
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

const TITLE = UI.editSeriesEpisodeFieldsModal.name;
const CHANNEL = makeDefaultChannelDetail({ fieldDefinitions: [] });
const writes = { refreshChannel: never } as never;
const subject = (opened: boolean) => (
  <EditFieldsModal
    channel={CHANNEL}
    writes={writes}
    opened={opened}
    writePending={false}
    onClose={noop}
    onSaveFields={never}
  />
);

describe('EditFieldsModal', () => {
  it('[DR3] Series and episode fields asks for size xl', () => {
    renderWithProviders(subject(true));
    expect(screen.getByRole('region', { name: 'Series and episode fields' })).toHaveAttribute(
      'data-size',
      'xl',
    );
  });

  it('[DR5] Series and episode fields keeps the discarded row while it leaves, not after', async () => {
    const user = userEvent.setup();
    const view = renderWithProviders(subject(true));
    const names = () =>
      editor(TITLE).queryAllByRole(UI.attributeNameInput.role, {
        name: UI.attributeNameInput.name,
      });
    await user.click(editor(TITLE).getByRole('button', { name: UI.attributeAddRowButton.name }));
    await user.type(names()[0]!, 'Typed draft');
    await discard(user, TITLE);
    view.rerender(subject(false));
    expect(names()[0]).toHaveValue('Typed draft');
    view.rerender(subject(true));
    expect(names()).toHaveLength(0);
  });
});
