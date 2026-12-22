import type { ReactNode } from 'react';
import { useEffect } from 'react';
import { Button, Group, Stack, Text, Textarea } from '@mantine/core';
import { useForm } from '@mantine/form';
import { useDisclosure } from '@mantine/hooks';
import { MOVE_NOTES_MAX_CHARS } from '@aio/contract';
import { EditorModal, EditorModalFooter, UI } from '../../../../shared/ui';

export interface ReviseMoveModalProps {
  opened: boolean;
  /** True while any write from the page is in flight: inputs are read-only, nothing submits. */
  writePending: boolean;
  /** True while any version of the move is building: a revision cannot start (`N3`). */
  blocked: boolean;
  /**
   * Sends one `playbook.reviseMove`. Answers `true` once the server accepted the notes; a refusal
   * keeps the dialog open with the notes, its reason shown in the dialog's `ToastSlot`.
   */
  onStartRevision: (notes: string) => Promise<boolean>;
  /** A close the dialog itself answered: clean, discarded, or after a started revision. */
  onClose: () => void;
}

interface ReviseValues {
  notes: string;
}

/**
 * `Revise move` (`REQ-playbook-ui-007.M1`, `M3`, `M4`; `P2-R5` trigger dialog).
 *
 * One required `Revision notes` field. A blank draft fails validation before any request; while
 * the request is pending the field is read-only and the dialog cannot close. On success the dialog
 * closes and the page selects the new version; a refusal keeps every typed character with the
 * server's reason in a toast. Closing a dirty draft confirms in place (`Discard
 * changes` / `Keep editing`).
 */
export function ReviseMoveModal({
  opened,
  writePending,
  blocked,
  onStartRevision,
  onClose,
}: ReviseMoveModalProps): ReactNode {
  const [confirmDiscard, discard] = useDisclosure(false);
  const form = useForm<ReviseValues>({
    mode: 'controlled',
    initialValues: { notes: '' },
    validate: {
      notes: (value) => {
        const notes = value.trim();
        if (notes.length === 0) return 'Revision notes are required';
        if (notes.length > MOVE_NOTES_MAX_CHARS) {
          return `Revision notes must be at most ${MOVE_NOTES_MAX_CHARS} characters`;
        }
        return null;
      },
    },
  });

  // Reset on the next opening, never while the drawer is still leaving with this content.
  useEffect(() => {
    if (!opened) return;
    form.reset();
    discard.close();
  }, [opened]);

  function requestClose(): void {
    if (writePending) return;
    if (form.values.notes.trim().length > 0) {
      discard.open();
      return;
    }
    onClose();
  }

  async function handleSubmit(values: ReviseValues): Promise<void> {
    if (writePending || blocked) return;
    const started = await onStartRevision(values.notes.trim());
    if (started) onClose();
  }

  return (
    <EditorModal
      opened={opened}
      onClose={requestClose}
      title={UI.reviseMoveModal.name}
      closeLabel="Close revision dialog"
      size="md"
    >
      <form onSubmit={form.onSubmit((values) => void handleSubmit(values))}>
        <Stack gap="lg">
          <Textarea
            label={UI.reviseNotesInput.name}
            placeholder="What should change in the next version?"
            withAsterisk
            autosize
            minRows={3}
            maxLength={MOVE_NOTES_MAX_CHARS}
            readOnly={writePending}
            data-autofocus
            {...form.getInputProps('notes')}
          />

          {confirmDiscard ? (
            <EditorModalFooter key="confirm-discard">
              <Text size="sm" fw={600}>
                Discard this draft?
              </Text>
              <Group gap="sm" wrap="wrap">
                <Button
                  type="button"
                  variant="default"
                  onClick={discard.close}
                  mih={{ base: 44, sm: 'auto' }}
                >
                  {UI.keepEditingButton.name}
                </Button>
                <Button
                  type="button"
                  variant="filled"
                  color="red"
                  onClick={onClose}
                  mih={{ base: 44, sm: 'auto' }}
                >
                  {UI.discardChangesButton.name}
                </Button>
              </Group>
            </EditorModalFooter>
          ) : (
            <EditorModalFooter key="submit">
              <Text size="sm" c="dimmed">
                {blocked ? 'A version is building' : 'Starts a new proposed version'}
              </Text>
              <Group gap="sm" wrap="wrap">
                <Button
                  type="button"
                  variant="default"
                  onClick={requestClose}
                  disabled={writePending}
                  mih={{ base: 44, sm: 'auto' }}
                >
                  {UI.cancelModalButton.name}
                </Button>
                <Button
                  type="submit"
                  variant="filled"
                  loading={writePending}
                  disabled={blocked}
                  mih={{ base: 44, sm: 'auto' }}
                >
                  {UI.startRevisionButton.name}
                </Button>
              </Group>
            </EditorModalFooter>
          )}
        </Stack>
      </form>
    </EditorModal>
  );
}
