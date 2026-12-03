import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, FocusTrap, Group, Stack, Text } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import type { ChannelDetail, FieldLevel, PresetField } from '@aio/contract';
import { useApi } from '../../shared/api';
import { EditorModal, EditorModalFooter } from '../../shared/ui/EditorModal';
import { UI } from '../../shared/ui/test-ids';
import {
  AttributeTable,
  type AttributeFocusRequest,
  type AttributeRowDraft,
} from './AttributeTable';
import {
  applyAttributeRowPatch,
  buildAttributeRows,
  changedElsewhereRowIds,
  countDirtyAttributeRows,
  definitionsChangedForLevel,
  duplicateAttributeRow,
  findReorderedRowIds,
  keepFocusedInView,
  missingSuggestionsForScope,
  moveAttributeRow,
  nextRowId,
  rebaseAttributeRows,
  removeAttributeRow,
  restoreOrAddPresetRow,
  syncAttributeRows,
  toFieldDefinitionInputs,
  undoRemoveAttributeRow,
  validateAttributeRows,
  type WriteAttempt,
} from './channelDetailForm';
import { plural } from './channelDetailLabels';
import { TOUCH } from './touch';
import type { PresetFieldSave } from './usePresetFields';
import classes from './AttributeTable.module.css';
import detailClasses from './channelDetail.module.css';

const SERIES_EPISODE_LEVELS: readonly FieldLevel[] = ['series', 'episode'];

export type FieldsSaveAttempt = WriteAttempt & {
  channel?: ChannelDetail;
  /** The definitions changed in another tab since this modal's base (`CONFLICT`). */
  conflict?: boolean;
};

export interface EditFieldsModalProps {
  channel: ChannelDetail;
  opened: boolean;
  writePending: boolean;
  onClose: () => void;
  onSaveFields: (plans: PresetFieldSave[]) => Promise<FieldsSaveAttempt>;
}

/**
 * Attribute-table modal for series and episode custom fields (`REQ-channel-034.S3`,
 * `RULE-attribute-table`, `RULE-edit-in-modal`).
 */
export function EditFieldsModal({
  channel,
  opened,
  writePending,
  onClose,
  onSaveFields,
}: EditFieldsModalProps): ReactNode {
  const isMobile = useMediaQuery('(max-width: 47.99em)');
  const { client } = useApi();
  const queryClient = useQueryClient();
  const presetsQuery = useQuery({
    queryKey: ['channels', 'presets'],
    queryFn: () => client.channels.listPresets(),
  });

  const [rows, setRows] = useState<AttributeRowDraft[]>(() =>
    buildAttributeRows(channel, SERIES_EPISODE_LEVELS),
  );
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [focusRequest, setFocusRequest] = useState<AttributeFocusRequest | null>(null);
  const [conflict, setConflict] = useState(false);
  const [loadingLatest, setLoadingLatest] = useState(false);
  const focusSeqRef = useRef(0);
  const channelIdRef = useRef(channel.id);

  useEffect(() => {
    const channelChanged = channelIdRef.current !== channel.id;
    channelIdRef.current = channel.id;
    setRows((prev) => syncAttributeRows(prev, channel, SERIES_EPISODE_LEVELS, channelChanged));
    if (channelChanged) {
      setExpandedIds(new Set());
      setErrors({});
      setConfirmDiscard(false);
      setConflict(false);
    }
  }, [channel]);

  const changedElsewhereIds = useMemo(
    () => changedElsewhereRowIds(rows, channel, 'series-episode'),
    [rows, channel],
  );

  const reorderedIds = useMemo(
    () => findReorderedRowIds(rows, channel.fieldDefinitions, SERIES_EPISODE_LEVELS),
    [rows, channel.fieldDefinitions],
  );
  const dirtyCount = useMemo(
    () => countDirtyAttributeRows(rows, 'series-episode', reorderedIds),
    [rows, reorderedIds],
  );

  const suggestions = useMemo(
    () => missingSuggestionsForScope(rows, channel, presetsQuery.data, SERIES_EPISODE_LEVELS),
    [rows, channel, presetsQuery.data],
  );

  const nicheLabel = channel.niche === 'finance' ? 'Finance' : 'Custom';

  const resetDrafts = () => {
    setRows(buildAttributeRows(channel, SERIES_EPISODE_LEVELS));
    setExpandedIds(new Set());
    setErrors({});
    setConfirmDiscard(false);
    setConflict(false);
  };

  /** `Load latest fields`: re-read the channel, then re-apply the owner's drafts on top of it. */
  const loadLatest = async () => {
    setLoadingLatest(true);
    try {
      const latest = await client.channels.get({ channelId: channel.id });
      queryClient.setQueryData(['channels', channel.id], latest);
      setRows((prev) => rebaseAttributeRows(prev, latest, SERIES_EPISODE_LEVELS));
      setConflict(false);
    } catch {
      // The Alert stays: the owner can try again.
    } finally {
      setLoadingLatest(false);
    }
  };

  const requestClose = () => {
    if (dirtyCount > 0) {
      setConfirmDiscard(true);
      return;
    }
    setConfirmDiscard(false);
    onClose();
  };

  const discardAndClose = () => {
    resetDrafts();
    onClose();
  };

  const handleUpdateRow = (rowId: string, patch: Partial<AttributeRowDraft>) => {
    setRows((prev) => applyAttributeRowPatch(prev, rowId, patch));
    if (patch.label !== undefined) {
      setErrors((prev) => {
        if (!prev[rowId]) return prev;
        const next = { ...prev };
        delete next[rowId];
        return next;
      });
    }
  };

  const handleToggleExpand = (rowId: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(rowId)) next.delete(rowId);
      else next.add(rowId);
      return next;
    });
  };

  const handleMoveRow = (rowId: string, direction: -1 | 1) => {
    setRows((prev) => moveAttributeRow(prev, rowId, direction));
  };

  const handleDuplicateRow = (rowId: string) => {
    setRows((prev) => duplicateAttributeRow(prev, rowId));
  };

  const handleRemoveRow = (rowId: string) => {
    setRows((prev) => removeAttributeRow(prev, rowId));
    setExpandedIds((prev) => {
      if (!prev.has(rowId)) return prev;
      const next = new Set(prev);
      next.delete(rowId);
      return next;
    });
  };

  const handleUndoRemove = (rowId: string) => {
    setRows((prev) => undoRemoveAttributeRow(prev, rowId));
  };

  const handleAddRow = () => {
    const id = nextRowId('new');
    setRows((prev) => [
      ...prev,
      {
        id,
        label: '',
        level: 'series',
        kind: 'text',
        filledBy: 'owner',
        instruction: '',
        givenTo: [],
        value: '',
        removed: false,
      },
    ]);
    setFocusRequest({ rowId: id, field: 'name', seq: ++focusSeqRef.current });
  };

  const handleAddSuggestion = (preset: PresetField) => {
    setRows((prev) => restoreOrAddPresetRow(prev, channel, preset, SERIES_EPISODE_LEVELS));
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const validationErrors = validateAttributeRows(rows);
    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors);
      const firstId = Object.keys(validationErrors)[0]!;
      setFocusRequest({ rowId: firstId, field: 'name', seq: ++focusSeqRef.current });
      return;
    }

    const validOutputIds = new Set(channel.outputPlan.types.map((t) => t.id));
    const plans: PresetFieldSave[] = [];
    for (const level of SERIES_EPISODE_LEVELS) {
      if (definitionsChangedForLevel(rows, channel.fieldDefinitions, level)) {
        plans.push({
          level,
          definitions: toFieldDefinitionInputs(rows, level, validOutputIds),
        });
      }
    }
    if (plans.length === 0) return;

    const attempt = await onSaveFields(plans);
    if (attempt.saved && attempt.channel) {
      setRows(buildAttributeRows(attempt.channel, SERIES_EPISODE_LEVELS));
      setErrors({});
      setConflict(false);
      return;
    }
    if (attempt.conflict) {
      setConflict(true);
      return;
    }
    if (!attempt.saved && Object.keys(attempt.fieldErrors).length > 0) {
      const firstError = Object.values(attempt.fieldErrors)[0];
      const firstActive = rows.find((r) => !r.removed);
      if (firstError && firstActive) {
        setErrors({ [firstActive.id]: firstError });
      }
    }
  };

  return (
    <EditorModal
      opened={opened}
      onClose={requestClose}
      title={UI.editSeriesEpisodeFieldsModal.name}
      closeLabel="Close series and episode fields"
      fullScreen={isMobile}
    >
      <form
        className={detailClasses.modalForm}
        onSubmit={handleSubmit}
        onFocusCapture={(event) => keepFocusedInView(event.target)}
      >
        <Stack gap="lg">
          <FocusTrap.InitialFocus />

          <AttributeTable
            mode="series-episode"
            ariaLabel={UI.editSeriesEpisodeFieldsModal.name}
            rows={rows}
            expandedIds={expandedIds}
            readOnly={writePending}
            errors={errors}
            reorderedIds={reorderedIds}
            focusRequest={focusRequest}
            nicheLabel={nicheLabel}
            suggestions={suggestions}
            onUpdateRow={handleUpdateRow}
            onToggleExpand={handleToggleExpand}
            onMoveRow={handleMoveRow}
            onDuplicateRow={handleDuplicateRow}
            onRemoveRow={handleRemoveRow}
            onUndoRemove={handleUndoRemove}
            onAddRow={handleAddRow}
            onAddSuggestion={handleAddSuggestion}
            changedElsewhereIds={changedElsewhereIds}
            conflict={conflict}
            loadingLatest={loadingLatest}
            onLoadLatest={() => void loadLatest()}
          />

          {confirmDiscard ? (
            <EditorModalFooter key="confirm-discard">
              <Text size="sm" fw={600}>
                {`Discard ${plural(dirtyCount, 'unsaved change')}?`}
              </Text>
              <Group gap="sm" wrap="wrap">
                <Button
                  type="button"
                  variant="default"
                  onClick={() => setConfirmDiscard(false)}
                  {...TOUCH}
                >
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
              {dirtyCount > 0 ? (
                <Group gap="xs" align="center" wrap="nowrap">
                  <Text component="span" aria-hidden="true" className={classes.dirtyDot} />
                  <Text size="sm" c="dimmed" className={classes.tabularNums}>
                    {plural(dirtyCount, 'unsaved change')}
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
                  {UI.cancelModalButton.name}
                </Button>
                <Button
                  type="submit"
                  variant="filled"
                  disabled={writePending || dirtyCount === 0}
                  {...TOUCH}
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
