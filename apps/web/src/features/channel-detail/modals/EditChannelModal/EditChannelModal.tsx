import { memo, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Badge,
  Button,
  FocusTrap,
  Group,
  Loader,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
} from '@mantine/core';
import type { ChannelDetail } from '@aio/contract';
import { EditorModal, EditorModalFooter } from '../../../../shared/ui';
import { TID, UI } from '../../../../shared/ui';
import { AttributeTable } from '../../components/AttributeTable';
import { keepFocusedInView } from '../../model/channelDetailForm';
import { plural } from '../../model/channelDetailLabels';
import { TOUCH, TOUCH_INPUT } from '../../model/touch';
import type { ChannelWrites } from '../../hooks/useChannelWrites';
import { useDescriptionEditor } from '../../hooks/useDescriptionEditor';
import type { PassivePlanCommit } from '../../hooks/usePassivePlanCommit';
import { EDITOR_FORM } from '../editorForm';

export interface EditChannelModalProps {
  channel: ChannelDetail;
  opened: boolean;
  writePending: boolean;
  writes: ChannelWrites;
  passive: PassivePlanCommit;
  /** Optional channel field key to focus inside `Channel fields` when opening via `Add value`. */
  focusFieldKey?: string | null;
  onFocusFieldHandled?: () => void;
  /** Closes the Modal for real: no draft is left to discard. */
  onClose: () => void;
}

interface BasicsInputHandlers {
  onChange: (event: unknown) => void;
  onFocus: () => void;
  onBlur: () => void;
}

interface EditChannelBasicsProps {
  name: string;
  language: string;
  description: string;
  nameChangedElsewhere: boolean;
  languageChangedElsewhere: boolean;
  descriptionChangedElsewhere: boolean;
  writePending: boolean;
  getInputHandlers: (key: 'name' | 'language' | 'description') => BasicsInputHandlers;
}

function ChangedElsewhereBadge(): ReactNode {
  return (
    <Badge
      variant="light"
      color="yellow"
      radius="sm"
      tt="none"
      data-testid={TID.changedElsewhereBadge}
    >
      Changed elsewhere
    </Badge>
  );
}

const EditChannelBasics = memo(function EditChannelBasics({
  name,
  language,
  description,
  nameChangedElsewhere,
  languageChangedElsewhere,
  descriptionChangedElsewhere,
  writePending,
  getInputHandlers,
}: EditChannelBasicsProps): ReactNode {
  const nameHandlers = getInputHandlers('name');
  const languageHandlers = getInputHandlers('language');
  const descriptionHandlers = getInputHandlers('description');

  return (
    <Stack gap="sm">
      <Title order={3} size="h5">
        Basics
      </Title>
      <SimpleGrid cols={{ base: 1, sm: 2 }}>
        <Stack gap="xs" data-testid={TID.formFieldWrapper}>
          <TextInput
            label={UI.channelDetailNameInput.name}
            value={name}
            readOnly={writePending}
            onChange={nameHandlers.onChange}
            onFocus={nameHandlers.onFocus}
            onBlur={nameHandlers.onBlur}
            required
            {...TOUCH}
            {...TOUCH_INPUT}
          />
          {nameChangedElsewhere ? <ChangedElsewhereBadge /> : null}
        </Stack>
        <Stack gap="xs" data-testid={TID.formFieldWrapper}>
          <TextInput
            label={UI.channelDetailLanguageInput.name}
            value={language}
            readOnly={writePending}
            onChange={languageHandlers.onChange}
            onFocus={languageHandlers.onFocus}
            onBlur={languageHandlers.onBlur}
            required
            spellCheck={false}
            {...TOUCH}
            {...TOUCH_INPUT}
          />
          {languageChangedElsewhere ? <ChangedElsewhereBadge /> : null}
        </Stack>
      </SimpleGrid>

      <Stack gap="xs" data-testid={TID.formFieldWrapper}>
        <Textarea
          label={UI.channelDetailDescriptionInput.name}
          value={description}
          readOnly={writePending}
          onChange={descriptionHandlers.onChange}
          onFocus={descriptionHandlers.onFocus}
          onBlur={descriptionHandlers.onBlur}
          autosize
          minRows={3}
          {...TOUCH}
          {...TOUCH_INPUT}
        />
        {descriptionChangedElsewhere ? <ChangedElsewhereBadge /> : null}
      </Stack>
    </Stack>
  );
});

/**
 * The unified editor for a channel's `Basics` and `Channel fields` (`RULE-edit-in-modal`,
 * `RULE-attribute-table`, REQ-channel-032, REQ-channel-033, REQ-channel-019).
 *
 * Basics (`Channel name`, `Language`, `Description`) and inline `Channel fields` (`AttributeTable`
 * in `'channel'` mode) share one `<form>` and one save bar showing `No changes` / `N unsaved
 * changes`. A confirmed save settles `Channel saved`, keeps the modal open clean on the state the
 * server returned, and updates the profile header behind it. Closing with dirty drafts swaps the
 * footer in place to `Discard changes` / `Keep editing`.
 */
export function EditChannelModal({
  channel,
  opened,
  writePending,
  writes,
  passive,
  focusFieldKey = null,
  onFocusFieldHandled,
  onClose,
}: EditChannelModalProps): ReactNode {
  const editor = useDescriptionEditor(channel, channel.id, writes, passive);
  const inputPropsRef = useRef(editor.inputProps);
  inputPropsRef.current = editor.inputProps;
  const getInputHandlers = useCallback(
    (key: 'name' | 'language' | 'description'): BasicsInputHandlers => ({
      onChange: (event) => inputPropsRef.current(key).onChange(event),
      onFocus: () => inputPropsRef.current(key).onFocus(),
      onBlur: () => inputPropsRef.current(key).onBlur(),
    }),
    [],
  );

  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const lastFocusedKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!opened || !focusFieldKey) {
      lastFocusedKeyRef.current = null;
      return;
    }
    if (lastFocusedKeyRef.current === focusFieldKey) return;
    lastFocusedKeyRef.current = focusFieldKey;
    editor.focusFieldValue(focusFieldKey);
    onFocusFieldHandled?.();
  }, [opened, focusFieldKey, editor, onFocusFieldHandled]);

  const requestClose = () => {
    if (editor.isDirty()) {
      setConfirmDiscard(true);
      return;
    }
    setConfirmDiscard(false);
    onClose();
  };

  /**
   * A dirty-draft confirm raised *while a save was in flight* must not outlive that save.
   *
   * `Escape` (or the close control) during a pending save meets a still-dirty draft, so
   * `requestClose` swaps the footer to `Discard changes` / `Keep editing`. The save then settles and
   * the draft becomes clean, but the panel stayed up showing `Discard 0 unsaved changes?` and the
   * modal could not be closed at all, because neither footer button means anything on a clean draft.
   * Closing on a clean draft is exactly what the owner asked for, so the panel is dismissed and the
   * modal closes the moment the draft settles clean while the panel is open.
   */
  useEffect(() => {
    if (!confirmDiscard || editor.isDirty()) return;
    setConfirmDiscard(false);
    onClose();
  }, [confirmDiscard, editor, onClose]);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (writePending) return;
    await editor.save();
  };

  const discardAndClose = () => {
    editor.reset();
    setConfirmDiscard(false);
    onClose();
  };

  const keepEditing = () => setConfirmDiscard(false);

  return (
    <EditorModal
      opened={opened}
      onClose={requestClose}
      title={UI.editChannelModal.name}
      closeLabel="Close edit channel"
    >
      <form
        className={EDITOR_FORM.form}
        onSubmit={handleSubmit}
        onFocusCapture={(event) => keepFocusedInView(event.target)}
      >
        <Stack gap="lg">
          {!focusFieldKey ? <FocusTrap.InitialFocus /> : null}

          <EditChannelBasics
            name={editor.draftOf('name')}
            language={editor.draftOf('language')}
            description={editor.draftOf('description')}
            nameChangedElsewhere={editor.changedElsewhere('name')}
            languageChangedElsewhere={editor.changedElsewhere('language')}
            descriptionChangedElsewhere={editor.changedElsewhere('description')}
            writePending={writePending}
            getInputHandlers={getInputHandlers}
          />

          <Stack gap="sm">
            <Title order={3} size="h5">
              Channel fields
            </Title>
            <AttributeTable
              mode="channel"
              ariaLabel="Channel fields"
              rows={editor.rows}
              definitions={channel.fieldDefinitions}
              reorderedIds={editor.reorderedIds}
              errors={editor.rowErrors}
              suggestions={editor.suggestions}
              nicheLabel={editor.nicheLabel}
              readOnly={writePending}
              focusRequest={editor.focusRequest}
              onUpdateRow={editor.updateRow}
              onMoveRow={editor.moveRow}
              onDuplicateRow={editor.duplicateRow}
              onRemoveRow={editor.removeRow}
              onUndoRemove={editor.undoRemoveRow}
              onAddRow={editor.addRow}
              onAddSuggestion={editor.restoreOrAddPreset}
              changedElsewhereIds={editor.changedElsewhereIds}
              conflict={editor.conflict}
              loadingLatest={editor.loadingLatest}
              onLoadLatest={editor.loadLatest}
            />
          </Stack>

          {confirmDiscard ? (
            <EditorModalFooter key="confirm-discard">
              <Text size="sm" fw={600}>
                {`Discard ${plural(editor.dirtyCount, 'unsaved change')}?`}
              </Text>
              <Group gap="sm" wrap="wrap">
                <Button type="button" variant="default" onClick={keepEditing} {...TOUCH}>
                  {UI.keepEditingButton.name}
                </Button>
                <Button
                  type="button"
                  variant="filled"
                  color="red"
                  onClick={discardAndClose}
                  {...TOUCH}
                >
                  {UI.discardChangesButton.name}
                </Button>
              </Group>
            </EditorModalFooter>
          ) : (
            <EditorModalFooter key="save-cancel">
              {editor.dirtyCount > 0 ? (
                <Group gap="xs" align="center" wrap="nowrap">
                  <Text component="span" aria-hidden="true" className={EDITOR_FORM.dirtyDot} />
                  <Text size="sm" c="dimmed" className={EDITOR_FORM.tabularNums}>
                    {plural(editor.dirtyCount, 'unsaved change')}
                  </Text>
                </Group>
              ) : (
                <Text size="sm" c="dimmed">
                  No changes
                </Text>
              )}

              <Group gap="sm" wrap="wrap">
                <Button
                  type="button"
                  variant="default"
                  onClick={requestClose}
                  disabled={writePending}
                  {...TOUCH}
                >
                  {UI.cancelDeleteButton.name}
                </Button>
                <Button
                  type="submit"
                  variant="filled"
                  disabled={!writePending && editor.dirtyCount === 0}
                  leftSection={writePending ? <Loader size="xs" color="currentColor" /> : undefined}
                  aria-busy={writePending}
                  aria-disabled={writePending}
                  {...TOUCH}
                >
                  {UI.saveChannelChangesButton.name}
                </Button>
              </Group>
            </EditorModalFooter>
          )}
        </Stack>
      </form>
    </EditorModal>
  );
}
