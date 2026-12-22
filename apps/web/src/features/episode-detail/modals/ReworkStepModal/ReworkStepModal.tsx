import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, Group, Stack, Text, Textarea } from '@mantine/core';
import { useForm } from '@mantine/form';
import { EditorModal, EditorModalFooter, UI } from '../../../../shared/ui';

export interface ReworkStepModalProps {
  opened: boolean;
  /** The step being reworked, as its label (`Script`); shown under the notes. */
  stepLabel: string | null;
  writePending: boolean;
  /**
   * Sends the notes. Answers `{ saved: true }` once the server accepted the rework, or `false` when
   * it refused it; the page owns the toast and the re-read.
   */
  onStartRework: (notes: string) => Promise<{ saved: boolean }>;
  onClose: () => void;
  /** The control that opened the dialog; a close without a started rework focuses it again. */
  returnFocusTo?: HTMLElement | null;
  /** Runs once the server accepted the rework, so the page can hand focus to the resulting work. */
  onStarted: () => void;
}

/**
 * `Rework step` (`REQ-video-ui-008` M1, M3, `P4-R4`, trigger / creation class).
 *
 * Notes are required, so blank notes never send a request. On success the dialog closes, the page
 * toasts `Rework started` and focus moves to the activity zone (so this close does not return focus
 * to the trigger); a refusal keeps the notes in place. Closing a dirty draft confirms in place
 * (`Discard changes` / `Keep editing`) and a plain close returns focus to `Rework {Step}`.
 */
export function ReworkStepModal({
  opened,
  stepLabel,
  writePending,
  onStartRework,
  onClose,
  onStarted,
  returnFocusTo = null,
}: ReworkStepModalProps): ReactNode {
  const form = useForm({
    mode: 'controlled',
    initialValues: { notes: '' },
    validate: { notes: (value) => (value.trim().length === 0 ? 'Notes are required' : null) },
  });
  const formRef = useRef(form);
  formRef.current = form;
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [started, setStarted] = useState(false);

  // The page drops the step as it closes the drawer; the leaving drawer keeps naming it.
  const lastStepLabel = useRef(stepLabel);
  if (stepLabel) lastStepLabel.current = stepLabel;
  const shownStepLabel = lastStepLabel.current;

  // Each opening starts clean; nothing resets while the drawer is still leaving with its content.
  useEffect(() => {
    if (!opened) return;
    setStarted(false);
    formRef.current.reset();
    setConfirmDiscard(false);
  }, [opened]);

  const clean = form.values.notes.trim().length === 0;

  /** Closes and hands focus back to the opener at once, before the dialog's own deferred return. */
  function closeToOpener(): void {
    onClose();
    if (returnFocusTo?.isConnected) returnFocusTo.focus({ preventScroll: true });
  }

  function requestClose(): void {
    if (writePending) return;
    if (!clean) {
      setConfirmDiscard(true);
      return;
    }
    closeToOpener();
  }

  function discardAndClose(): void {
    closeToOpener();
  }

  async function submit(notes: string): Promise<void> {
    if (writePending) return;
    const attempt = await onStartRework(notes.trim());
    if (!attempt.saved) return;
    setStarted(true);
    onStarted();
    onClose();
  }

  return (
    <EditorModal
      opened={opened}
      onClose={requestClose}
      title={UI.reworkStepModal.name}
      closeLabel="Close rework step"
      size="md"
      returnFocus={!started}
    >
      <form onSubmit={form.onSubmit(({ notes }) => void submit(notes))}>
        <Stack gap="lg">
          <Textarea
            label={UI.reworkNotesInput.name}
            description={shownStepLabel ? `What should change in ${shownStepLabel}?` : undefined}
            required
            autosize
            minRows={3}
            readOnly={writePending}
            mih={{ base: 44, sm: 'auto' }}
            {...form.getInputProps('notes')}
          />

          {confirmDiscard ? (
            <EditorModalFooter key="confirm-discard">
              <Text size="sm" fw={600}>
                Discard unsaved changes?
              </Text>
              <Group gap="sm" wrap="wrap">
                <Button
                  type="button"
                  variant="default"
                  onClick={() => setConfirmDiscard(false)}
                  mih={{ base: 44, sm: 'auto' }}
                >
                  {UI.keepEditingButton.name}
                </Button>
                <Button
                  type="button"
                  variant="filled"
                  color="red"
                  onClick={discardAndClose}
                  mih={{ base: 44, sm: 'auto' }}
                >
                  {UI.discardChangesButton.name}
                </Button>
              </Group>
            </EditorModalFooter>
          ) : (
            <EditorModalFooter key="start-cancel">
              <Text size="sm" c="dimmed">
                {clean ? 'Notes are required' : 'Ready to rework'}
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
                  disabled={clean || writePending}
                  mih={{ base: 44, sm: 'auto' }}
                >
                  {UI.startEpisodeReworkButton.name}
                </Button>
              </Group>
            </EditorModalFooter>
          )}
        </Stack>
      </form>
    </EditorModal>
  );
}
