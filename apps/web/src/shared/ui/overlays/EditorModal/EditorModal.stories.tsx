import { useState } from 'react';
import { Alert, Button, Group, Stack, Text, TextInput } from '@mantine/core';
import { expect, fireEvent, userEvent, waitFor, within } from 'storybook/test';
import preview from '../../../../../.storybook/preview';
import { TID, UI } from '../../lib/test-ids';
import { useToastContext } from '../../feedback/ToastProvider';
import { EditorModal, EditorModalFooter } from './EditorModal';

function Example({
  long = false,
  dirty = false,
  error = false,
  initiallyOpen = true,
  saving = false,
}: {
  long?: boolean;
  dirty?: boolean;
  error?: boolean;
  initiallyOpen?: boolean;
  saving?: boolean;
}) {
  const [opened, setOpened] = useState(initiallyOpen);
  const { addToast } = useToastContext();
  const [confirm, setConfirm] = useState(false);
  const close = () => {
    if (saving) return;
    if (dirty) setConfirm(true);
    else setOpened(false);
  };
  return (
    <>
      <Button onClick={() => setOpened(true)}>Edit channel</Button>
      <EditorModal
        opened={opened}
        onClose={close}
        title={UI.editChannelModal.name}
        closeLabel="Close editor"
      >
        <form onSubmit={(event) => event.preventDefault()}>
          <Stack>
            {Array.from({ length: long ? 20 : 1 }, (_, index) => (
              <TextInput
                key={index}
                label={index === 0 ? UI.channelNameInput.name : `Field ${index}`}
              />
            ))}
            {error && <Alert color="red">Could not save</Alert>}
            <EditorModalFooter>
              {confirm ? (
                <>
                  <Text>Discard unsaved changes?</Text>
                  <Button onClick={() => setOpened(false)}>Discard changes</Button>
                  <Button onClick={() => setConfirm(false)}>Keep editing</Button>
                </>
              ) : (
                <Group>
                  <Button onClick={close}>Cancel</Button>
                  <Button type="submit" onClick={() => addToast('error', 'Could not save')}>
                    Save changes
                  </Button>
                </Group>
              )}
            </EditorModalFooter>
          </Stack>
        </form>
      </EditorModal>
    </>
  );
}

const meta = preview.meta({ title: 'Shared/Overlays/EditorModal', component: EditorModal });
export const Short = meta.story({
  render: () => <Example />,
  play: async () => {
    const page = within(document.body);
    const dialog = await page.findByRole(UI.editChannelModal.role, {
      name: UI.editChannelModal.name,
    });
    expect(page.getAllByTestId(TID.drawerOverlay)).toHaveLength(1);
    await expect(dialog).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await expect(page.getByRole('button', { name: 'Edit channel' })).toBeVisible();
  },
});
export const ShortPreview = meta.story({ render: () => <Example /> });
export const Long = meta.story({
  render: () => <Example long />,
  play: async () => {
    const page = within(document.body);
    const footer = page.getByRole('button', { name: 'Save changes' }).getBoundingClientRect();
    expect(footer.bottom).toBeLessThanOrEqual(window.innerHeight);
    expect(footer.top).toBeGreaterThanOrEqual(0);
  },
});
export const Dirty = meta.story({
  render: () => <Example dirty />,
  play: async () => {
    const page = within(document.body);
    const backdrop = document.elementFromPoint(1, 1);
    if (!backdrop) throw new globalThis.Error('Missing backdrop');
    fireEvent.click(backdrop);
    await expect(
      page.getByRole(UI.discardChangesButton.role, { name: UI.discardChangesButton.name }),
    ).toBeVisible();
    await userEvent.click(page.getByRole('button', { name: 'Keep editing' }));
    expect(
      page.queryByRole(UI.discardChangesButton.role, { name: UI.discardChangesButton.name }),
    ).toBeNull();
  },
});
export const Saving = meta.story({
  render: () => <Example saving />,
  play: async () => {
    const page = within(document.body);
    const backdrop = document.elementFromPoint(1, 1);
    if (!backdrop) throw new globalThis.Error('Missing backdrop');
    fireEvent.click(backdrop);
    await expect(
      page.getByRole(UI.editChannelModal.role, { name: UI.editChannelModal.name }),
    ).toBeVisible();
  },
});
export const Error = meta.story({ render: () => <Example error /> });

function ToastHandoffExample() {
  const [opened, setOpened] = useState(false);
  const { addToast } = useToastContext();
  return (
    <>
      <Group>
        <Button onClick={() => addToast('error', 'Could not save')}>Save changes</Button>
        <Button onClick={() => setOpened(true)}>Edit channel</Button>
      </Group>
      <EditorModal
        opened={opened}
        onClose={() => setOpened(false)}
        title={UI.editChannelModal.name}
        closeLabel="Close editor"
      >
        <TextInput label={UI.channelNameInput.name} />
      </EditorModal>
    </>
  );
}

export const ToastDuringEntrance = meta.story({
  name: '[DR9] Toast stays in place during entrance',
  render: () => <ToastHandoffExample />,
  play: async () => {
    const page = within(document.body);
    await userEvent.click(page.getByRole('button', { name: 'Save changes' }));
    const before = page.getByTestId(TID.toastItem).getBoundingClientRect();
    fireEvent.click(page.getByRole('button', { name: 'Edit channel' }));
    await page.findByRole(UI.editChannelModal.role, { name: UI.editChannelModal.name });
    const during = page.getByTestId(TID.toastItem).getBoundingClientRect();
    expect(Math.abs(during.x - before.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(during.y - before.y)).toBeLessThanOrEqual(1);
  },
});

export const Openable = meta.story({ render: () => <Example initiallyOpen={false} /> });

export const Entrance = meta.story({
  name: '[DR6] Focus and reopen during entrance',
  render: () => <Example initiallyOpen={false} />,
  play: async () => {
    const page = within(document.body);
    const opener = page.getByRole('button', { name: 'Edit channel' });
    fireEvent.click(opener);
    const dialog = await page.findByRole(UI.editChannelModal.role, {
      name: UI.editChannelModal.name,
    });
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    await userEvent.tab();
    expect(dialog.contains(document.activeElement)).toBe(true);
    await userEvent.keyboard('{Escape}');
    fireEvent.click(opener);
    await waitFor(() =>
      expect(
        page.getAllByRole(UI.editChannelModal.role, { name: UI.editChannelModal.name }),
      ).toHaveLength(1),
    );
    expect(page.getAllByTestId(TID.drawerOverlay)).toHaveLength(1);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(page.queryByTestId(TID.drawerOverlay)).toBeNull());
  },
});
