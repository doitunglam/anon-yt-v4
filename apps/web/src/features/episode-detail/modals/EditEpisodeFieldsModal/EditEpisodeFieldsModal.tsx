import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { FieldDefinition, FieldValuesOutput } from '@aio/contract';
import { Box, Button, FocusTrap, Group, Stack, Text, Textarea } from '@mantine/core';
import { useForm } from '@mantine/form';
import {
  ActorChip,
  EditorModal,
  EditorModalFooter,
  InfoTip,
  isProseFieldKey,
  TID,
  UI,
} from '../../../../shared/ui';
import { fieldValueText } from '../../model/episodeDetailModel';
import classes from './EditEpisodeFieldsModal.module.css';

type Drafts = Record<string, string>;

/** The value a field patch sends: `lines` fields are one value per line, `text` is one string. */
function patchValue(field: FieldDefinition, draft: string): string | string[] | null {
  if (field.kind === 'lines') {
    const lines = draft
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    return lines.length > 0 ? lines : null;
  }
  return draft.trim().length > 0 ? draft : null;
}

/** The editor's text for a stored value: `lines` one per line, `text` as stored. */
function draftText(field: FieldDefinition, value: FieldValuesOutput['values'][string] | undefined) {
  if (field.kind === 'lines' && Array.isArray(value)) return value.join('\n');
  return fieldValueText(value);
}

function serverDrafts(fields: ReadonlyArray<FieldDefinition>, values: FieldValuesOutput['values']) {
  return Object.fromEntries(
    fields.map((field) => [field.key, draftText(field, values[field.key])]),
  );
}

export interface EditEpisodeFieldsModalProps {
  opened: boolean;
  /** The channel's active `episode`-level field definitions. */
  fields: ReadonlyArray<FieldDefinition>;
  /** The episode's stored values, as the server last reported them. */
  values: FieldValuesOutput['values'];
  /** The field `Not set · Add value` asked to focus, or `null` from `Edit fields`. */
  focusKey: string | null;
  writePending: boolean;
  /**
   * Writes the changed values. Answers `{ saved: true }` once the server accepted them, or the
   * server's reason when it refused them; the page owns the toast (`ToastSlot`).
   */
  onSave: (
    values: Record<string, string | string[] | null>,
  ) => Promise<{ saved: boolean; reason?: string }>;
  onClose: () => void;
  /** The control that opened the dialog; closing focuses it again (`REQ-video-ui-008` M3). */
  returnFocusTo?: HTMLElement | null;
}

/**
 * `Edit fields` (`REQ-video-ui-008` M2–M4, `P4-R5`, multi-section entity editor class).
 *
 * One `EditorModal` holding the episode's active custom fields as an attribute table: name, `(i)`
 * instruction and `Filled by` actor marker beside each value. `Not set · Add value` opens it on that
 * row (the row carries `data-autofocus`). A save writes only what changed and closes the dialog
 * once the server accepts it; a refusal keeps every draft. A live refresh moves untouched rows
 * to the server's value while a row the owner edited keeps the typed text (`P2-R8`). Closing a dirty
 * draft confirms in place (`Discard changes` / `Keep editing`).
 */
export function EditEpisodeFieldsModal({
  opened,
  fields,
  values,
  focusKey,
  writePending,
  onSave,
  onClose,
  returnFocusTo = null,
}: EditEpisodeFieldsModalProps): ReactNode {
  const form = useForm<{ drafts: Drafts }>({
    mode: 'controlled',
    initialValues: { drafts: serverDrafts(fields, values) },
  });
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  /**
   * The stored values the drafts are compared with: the server's last report, or the rows the server
   * just accepted, whichever came last. A clean row is one equal to its baseline.
   */
  const [baseline, setBaseline] = useState<Drafts>(() => serverDrafts(fields, values));
  const baselineRef = useRef(baseline);
  baselineRef.current = baseline;
  const server = baseline;

  // P2-R8: a refresh lands on every untouched row; a row the owner changed keeps the typed text.
  const formRef = useRef(form);
  formRef.current = form;
  const serverKey = JSON.stringify(serverDrafts(fields, values));
  useEffect(() => {
    const previous = baselineRef.current;
    const next: Drafts = JSON.parse(serverKey) as Drafts;
    const current = formRef.current.getValues().drafts;
    const merged: Drafts = {};
    for (const key of Object.keys(next)) {
      const draft = current[key];
      const untouched = draft === undefined || draft === (previous[key] ?? '');
      merged[key] = untouched ? (next[key] ?? '') : draft;
    }
    setBaseline(next);
    formRef.current.setValues({ drafts: merged });
  }, [serverKey]);

  // A closed dialog starts clean: reopening it never shows the last draft.
  useEffect(() => {
    if (opened) return;
    setConfirmDiscard(false);
    formRef.current.setValues({ drafts: baselineRef.current });
  }, [opened]);

  const drafts = form.values.drafts;
  const changed = fields.filter((field) => (drafts[field.key] ?? '') !== (server[field.key] ?? ''));
  const clean = changed.length === 0;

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
    setConfirmDiscard(false);
    form.setValues({ drafts: server });
    closeToOpener();
  }

  async function save(): Promise<void> {
    if (clean || writePending) return;
    const patch = Object.fromEntries(
      changed.map((field) => [field.key, patchValue(field, drafts[field.key] ?? '')]),
    );
    const sent = Object.fromEntries(changed.map((field) => [field.key, drafts[field.key] ?? '']));
    // A refusal keeps every draft; its persistent error toast is in the dialog's `ToastSlot`.
    const attempt = await onSave(patch);
    if (!attempt.saved) return;
    // The accepted rows are the new baseline, so a reopening shows them even before the re-read.
    setBaseline((current) => ({ ...current, ...sent }));
    setConfirmDiscard(false);
    closeToOpener();
  }

  return (
    <EditorModal
      opened={opened}
      onClose={requestClose}
      title={UI.editEpisodeFieldsModal.name}
      closeLabel="Close edit fields"
      size="xl"
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <Stack gap="lg">
          {!focusKey ? <FocusTrap.InitialFocus /> : null}
          {fields.length === 0 ? (
            <Text size="sm" c="dimmed">
              No episode fields
            </Text>
          ) : (
            <Stack gap={0} className={classes.fields}>
              {fields.map((field) => {
                const dirty = (drafts[field.key] ?? '') !== (server[field.key] ?? '');
                return (
                  <Box
                    key={field.key}
                    className={classes.row}
                    data-testid={TID.episodeFieldRow}
                    data-dirty={dirty ? 'true' : undefined}
                  >
                    <Group gap="xs" wrap="nowrap" align="center" className={classes.nameCell}>
                      <Text component="span" size="sm" fw={600} truncate>
                        {field.label}
                      </Text>
                      <InfoTip
                        subject={field.label}
                        description={field.instruction.trim() || 'No description yet.'}
                      />
                      <ActorChip actor={field.filledBy === 'ai' ? 'agent' : 'you'} />
                    </Group>
                    <Box className={classes.valueCell}>
                      <Textarea
                        aria-label={UI.attributeValueInput(field.label).name}
                        data-autofocus={focusKey === field.key ? true : undefined}
                        placeholder="Not set"
                        autosize
                        minRows={1}
                        readOnly={writePending}
                        spellCheck={isProseFieldKey(field.key) ? undefined : false}
                        classNames={{
                          input: `${classes.input}${dirty ? ` ${classes.dirty}` : ''}`,
                        }}
                        {...form.getInputProps(`drafts.${field.key}`)}
                      />
                    </Box>
                  </Box>
                );
              })}
            </Stack>
          )}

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
            <EditorModalFooter key="save-cancel">
              <Text size="sm" c="dimmed">
                {clean ? 'No changes' : 'Changes not saved'}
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
                  {UI.saveFieldsButton.name}
                </Button>
              </Group>
            </EditorModalFooter>
          )}
        </Stack>
      </form>
    </EditorModal>
  );
}
