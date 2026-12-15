import { useState } from 'react';
import { Button, Group, Stack, Text, Textarea } from '@mantine/core';
import { useForm } from '@mantine/form';
import { EditorModal, EditorModalFooter } from '../../../../shared/ui';

export function ReworkStepModal({
  opened,
  onClose,
  onSubmit,
  pending,
}: {
  opened: boolean;
  onClose: () => void;
  onSubmit: (notes: string) => void;
  pending: boolean;
}) {
  const form = useForm({ mode: 'controlled', initialValues: { notes: '' } });
  const [confirm, setConfirm] = useState(false);
  function close() {
    if (form.isDirty()) setConfirm(true);
    else {
      form.reset();
      onClose();
    }
  }
  function discard() {
    setConfirm(false);
    form.reset();
    onClose();
  }
  return (
    <EditorModal opened={opened} onClose={close} title="Rework step" closeLabel="Close rework step">
      <form
        onSubmit={form.onSubmit(({ notes }) => {
          if (notes.trim()) onSubmit(notes.trim());
        })}
      >
        <Stack>
          <Textarea label="Rework notes" {...form.getInputProps('notes')} />
          {confirm && (
            <>
              <Text>Discard changes?</Text>
              <Group>
                <Button variant="default" onClick={() => setConfirm(false)}>
                  Keep editing
                </Button>
                <Button onClick={discard}>Discard changes</Button>
              </Group>
            </>
          )}
          <EditorModalFooter>
            <Button variant="default" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={!form.values.notes.trim() || pending}>
              Start rework
            </Button>
          </EditorModalFooter>
        </Stack>
      </form>
    </EditorModal>
  );
}
