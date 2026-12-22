import { useState } from 'react';
import { Alert, Button, Group, Stack, Text, TextInput } from '@mantine/core';
import { expect, userEvent, within } from 'storybook/test';
import preview from '../../../../../.storybook/preview';
import { UI } from '../../lib/test-ids';
import { EditorModal, EditorModalFooter } from './EditorModal';

function Example({
  long = false,
  dirty = false,
  error = false,
}: {
  long?: boolean;
  dirty?: boolean;
  error?: boolean;
}) {
  const [opened, setOpened] = useState(true);
  const [confirm, setConfirm] = useState(false);
  const close = () => (dirty ? setConfirm(true) : setOpened(false));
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
                  <Button type="submit">Save changes</Button>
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
    await expect(dialog).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await expect(page.getByRole('button', { name: 'Edit channel' })).toBeVisible();
  },
});
export const Long = meta.story({ render: () => <Example long /> });
export const Dirty = meta.story({ render: () => <Example dirty /> });
export const Error = meta.story({ render: () => <Example error /> });
