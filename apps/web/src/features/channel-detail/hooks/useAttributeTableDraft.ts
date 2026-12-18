import { useCallback, useRef, useState } from 'react';
import type { ChannelDetail, FieldLevel, PresetField } from '@aio/contract';
import type { AttributeFocusRequest, AttributeRowDraft } from '../model/attributeTableModel';
import {
  applyAttributeRowPatch,
  buildAttributeRows,
  duplicateAttributeRow,
  moveAttributeRow,
  nextRowId,
  removeAttributeRow,
  restoreOrAddPresetRow,
  undoRemoveAttributeRow,
} from '../model/channelDetailForm';

/** Draft rows and row actions shared by the two attribute editors. */
export function useAttributeTableDraft(
  channel: ChannelDetail | undefined,
  levels: readonly FieldLevel[],
  options: { newLevel: FieldLevel; collapseOnRemove: boolean },
) {
  const [rows, setRows] = useState<AttributeRowDraft[]>(() =>
    channel ? buildAttributeRows(channel, levels) : [],
  );
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [focusRequest, setFocusRequest] = useState<AttributeFocusRequest | null>(null);
  const focusSeqRef = useRef(0);
  const channelRef = useRef(channel);
  channelRef.current = channel;
  const levelsRef = useRef(levels);
  levelsRef.current = levels;
  const newLevelRef = useRef(options.newLevel);
  newLevelRef.current = options.newLevel;
  const collapseOnRemoveRef = useRef(options.collapseOnRemove);
  collapseOnRemoveRef.current = options.collapseOnRemove;

  const focusRow = useCallback((rowId: string, field: 'name' | 'value') => {
    setFocusRequest({ rowId, field, seq: ++focusSeqRef.current });
  }, []);

  const clearError = useCallback((rowId: string) => {
    setErrors((prev) => {
      if (!prev[rowId]) return prev;
      const next = { ...prev };
      delete next[rowId];
      return next;
    });
  }, []);

  const addRow = useCallback(() => {
    const id = nextRowId('new');
    setRows((prev) => [
      ...prev,
      {
        id,
        label: '',
        level: newLevelRef.current,
        kind: 'text',
        filledBy: 'owner',
        instruction: '',
        givenTo: [],
        value: '',
        removed: false,
      },
    ]);
    focusRow(id, 'name');
  }, [focusRow]);

  const updateRow = useCallback(
    (rowId: string, patch: Partial<AttributeRowDraft>) => {
      setRows((prev) => applyAttributeRowPatch(prev, rowId, patch));
      if (patch.label !== undefined) clearError(rowId);
    },
    [clearError],
  );

  const toggleExpand = useCallback((rowId: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(rowId)) next.delete(rowId);
      else next.add(rowId);
      return next;
    });
  }, []);

  const removeRow = useCallback(
    (rowId: string) => {
      setRows((prev) => removeAttributeRow(prev, rowId));
      if (collapseOnRemoveRef.current) {
        setExpandedIds((prev) => {
          if (!prev.has(rowId)) return prev;
          const next = new Set(prev);
          next.delete(rowId);
          return next;
        });
      } else {
        clearError(rowId);
      }
    },
    [clearError],
  );

  const moveRow = useCallback((rowId: string, direction: -1 | 1) => {
    setRows((prev) => moveAttributeRow(prev, rowId, direction));
  }, []);

  const duplicateRow = useCallback((rowId: string) => {
    setRows((prev) => duplicateAttributeRow(prev, rowId));
  }, []);

  const undoRemoveRow = useCallback((rowId: string) => {
    setRows((prev) => undoRemoveAttributeRow(prev, rowId));
  }, []);

  const restoreOrAddPreset = useCallback((preset: PresetField) => {
    const current = channelRef.current;
    if (current) {
      setRows((prev) => restoreOrAddPresetRow(prev, current, preset, levelsRef.current));
    }
  }, []);

  return {
    rows,
    setRows,
    expandedIds,
    setExpandedIds,
    errors,
    setErrors,
    focusRequest,
    setFocusRequest,
    focusRow,
    addRow,
    updateRow,
    toggleExpand,
    moveRow,
    duplicateRow,
    removeRow,
    undoRemoveRow,
    restoreOrAddPreset,
  };
}
