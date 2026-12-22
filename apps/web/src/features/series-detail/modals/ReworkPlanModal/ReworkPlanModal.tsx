import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, Group, Stack, Text, Textarea } from '@mantine/core';
import { SERIES_TOPIC_MAX_CHARS } from '@aio/contract';
import { EditorModal, EditorModalFooter, UI, toastReason } from '../../../../shared/ui';

export interface ReworkPlanModalProps {
  opened: boolean;
  writePending: boolean;
  /**
   * Sends the notes. Answers `{ saved: true }` once the server accepted them, or the server's
   * reason when it refused them (`REQ-series-ui-006.S2`).
   */
  onStartRework: (notes: string) => Promise<{ saved: boolean; reason?: string }>;
  onClose: () => void;
  /** Runs once the server accepted the rework, so the page can toast in its own region. */
  onStarted: () => void;
}

/**
 * `Rework plan` (`REQ-series-ui-006.S2`, P2-R5 trigger dialog).
 *
 * Notes are required — an empty draft cannot start a rework — and the dialog guards close while the
 * request is pending. On success it closes, the page shows `Rework started` and focus moves to the
 * resulting work; a refusal keeps the notes in place with the server's reason, and closing a dirty
 * draft confirms in place (`Discard changes` / `Keep editing`).
 */
export function ReworkPlanModal({
  opened,
  writePending,
  onStartRework,
  onClose,
  onStarted,
}: ReworkPlanModalProps): ReactNode {
  const [notes, setNotes] = useState('');
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A started rework hands focus to the new work (`onStarted`), so this close must not return it.
  const [started, setStarted] = useState(false);
  const notesRef = useRef<HTMLTextAreaElement | null>(null);

  // A closed dialog starts clean, so reopening it never shows the last draft.
  useEffect(() => {
    if (opened) {
      setStarted(false);
      return;
    }
    setNotes('');
    setConfirmDiscard(false);
    setError(null);
  }, [opened]);

  const clean = notes.trim().length === 0;

  function requestClose(): void {
    if (writePending) return;
    if (!clean) {
      setConfirmDiscard(true);
      return;
    }
    setConfirmDiscard(false);
    setError(null);
    onClose();
  }

  function discardAndClose(): void {
    setNotes('');
    setConfirmDiscard(false);
    setError(null);
    onClose();
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (clean || writePending) return;
    setError(null);
    const attempt = await onStartRework(notes);
    if (!attempt.saved) {
      setError(attempt.reason ?? 'Unexpected error');
      return;
    }
    setStarted(true);
    onStarted();
    onClose();
  }

  return (
    <EditorModal
      opened={opened}
      onClose={requestClose}
      title={UI.reworkPlanModal.name}
      closeLabel="Close rework plan"
      size="md"
      returnFocus={!started}
    >
      <form onSubmit={(event) => void handleSubmit(event)}>
        <Stack gap="lg">
          <Textarea
            ref={notesRef}
            label={UI.reworkNotesInput.name}
            description="What should change in the next draft?"
            value={notes}
            readOnly={writePending}
            required
            autosize
            minRows={3}
            maxLength={SERIES_TOPIC_MAX_CHARS}
            onChange={(event) => setNotes(event.currentTarget.value)}
            mih={{ base: 44, sm: 'auto' }}
          />

          {error ? (
            <Text size="sm" c="red" role="alert">
              {error}
            </Text>
          ) : null}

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
                  disabled={writePending || clean}
                  mih={{ base: 44, sm: 'auto' }}
                >
                  {UI.startReworkButton.name}
                </Button>
              </Group>
            </EditorModalFooter>
          )}
        </Stack>
      </form>
    </EditorModal>
  );
}

/** Reads a write's refusal reason the way a toast would; kept local so no hidden copy is invented. */
export function reworkRefusal(error: unknown): string {
  return toastReason(error);
}
