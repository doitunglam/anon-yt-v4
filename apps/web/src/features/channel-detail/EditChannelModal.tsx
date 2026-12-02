import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Badge,
  Button,
  FocusTrap,
  Group,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
} from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import type { ChannelDetail } from '@aio/contract';
import { EditorModal, EditorModalFooter } from '../../shared/ui/EditorModal';
import { TID, UI } from '../../shared/ui/test-ids';
import { AttributeTable } from './AttributeTable';
import { keepFocusedInView } from './channelDetailForm';
import { plural } from './channelDetailLabels';
import { TOUCH, TOUCH_INPUT } from './touch';
import type { DescriptionEditor } from './useDescriptionEditor';
import classes from './AttributeTable.module.css';
import detailClasses from './channelDetail.module.css';

export interface EditChannelModalProps {
  channel: ChannelDetail;
  opened: boolean;
  writePending: boolean;
  editor: DescriptionEditor;
  /** Optional channel field key to focus inside `Channel fields` when opening via `Add value`. */
  focusFieldKey?: string | null;
  onFocusFieldHandled?: () => void;
  /** Closes the Modal for real: no draft is left to discard. */
  onClose: () => void;
}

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
  opened,
  writePending,
  editor,
  focusFieldKey = null,
  onFocusFieldHandled,
  onClose,
}: EditChannelModalProps): ReactNode {
  const isMobile = useMediaQuery('(max-width: 47.99em)');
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

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    await editor.save();
  };

  const discardAndClose = () => {
    editor.reset();
    setConfirmDiscard(false);
    onClose();
  };

  const keepEditing = () => setConfirmDiscard(false);

  const changedElsewhereBadge = (key: string) =>
    editor.changedElsewhere(key) ? (
      <Badge
        variant="light"
        color="yellow"
        radius="sm"
        tt="none"
        data-testid={TID.changedElsewhereBadge}
      >
        Changed elsewhere
      </Badge>
    ) : null;

  return (
    <EditorModal
      opened={opened}
      onClose={requestClose}
      title={UI.editChannelModal.name}
      closeLabel="Close edit channel"
      fullScreen={isMobile}
    >
      <form
        className={detailClasses.modalForm}
        onSubmit={handleSubmit}
        onFocusCapture={(event) => keepFocusedInView(event.target)}
      >
        <Stack gap="lg">
          {!focusFieldKey ? <FocusTrap.InitialFocus /> : null}

          <Stack gap="sm">
            <Title order={3} size="h5">
              Basics
            </Title>
            <SimpleGrid cols={{ base: 1, sm: 2 }}>
              <Stack gap={4} data-testid={TID.formFieldWrapper}>
                <TextInput
                  label={UI.channelDetailNameInput.name}
                  value={editor.draftOf('name')}
                  readOnly={writePending}
                  {...editor.inputProps('name')}
                  required
                  {...TOUCH}
                  {...TOUCH_INPUT}
                />
                {changedElsewhereBadge('name')}
              </Stack>
              <Stack gap={4} data-testid={TID.formFieldWrapper}>
                <TextInput
                  label={UI.channelDetailLanguageInput.name}
                  value={editor.draftOf('language')}
                  readOnly={writePending}
                  {...editor.inputProps('language')}
                  required
                  {...TOUCH}
                  {...TOUCH_INPUT}
                />
                {changedElsewhereBadge('language')}
              </Stack>
            </SimpleGrid>

            <Stack gap={4} data-testid={TID.formFieldWrapper}>
              <Textarea
                label={UI.channelDetailDescriptionInput.name}
                value={editor.draftOf('description')}
                readOnly={writePending}
                {...editor.inputProps('description')}
                rows={3}
                {...TOUCH}
                {...TOUCH_INPUT}
              />
              {changedElsewhereBadge('description')}
            </Stack>
          </Stack>

          <Stack gap="sm">
            <Title order={3} size="h5">
              Channel fields
            </Title>
            <AttributeTable
              mode="channel"
              ariaLabel="Channel fields"
              rows={editor.rows}
              reorderedIds={editor.reorderedIds}
              expandedIds={editor.expandedIds}
              errors={editor.rowErrors}
              suggestions={editor.suggestions}
              nicheLabel={editor.nicheLabel}
              readOnly={writePending}
              focusRequest={editor.focusRequest}
              onUpdateRow={editor.updateRow}
              onToggleExpand={editor.toggleExpand}
              onMoveRow={editor.moveRow}
              onDuplicateRow={editor.duplicateRow}
              onRemoveRow={editor.removeRow}
              onUndoRemove={editor.undoRemoveRow}
              onAddRow={editor.addRow}
              onAddSuggestion={editor.restoreOrAddPreset}
              changedElsewhereIds={editor.changedElsewhereIds}
              conflict={editor.conflict}
              loadingLatest={editor.loadingLatest}
              onLoadLatest={() => void editor.loadLatest()}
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
                  <Text component="span" aria-hidden="true" className={classes.dirtyDot} />
                  <Text size="sm" c="dimmed" className={classes.tabularNums}>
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
                  disabled={writePending || editor.dirtyCount === 0}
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
