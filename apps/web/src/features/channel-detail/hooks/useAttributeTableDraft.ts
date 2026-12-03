import { useRef, useState } from 'react';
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

  const focusRow = (rowId: string, field: 'name' | 'value') => {
    setFocusRequest({ rowId, field, seq: ++focusSeqRef.current });
  };
  const clearError = (rowId: string) => {
    setErrors((prev) => {
      if (!prev[rowId]) return prev;
      const next = { ...prev };
      delete next[rowId];
      return next;
    });
  };
  const addRow = () => {
    const id = nextRowId('new');
    setRows((prev) => [
      ...prev,
      {
        id,
        label: '',
        level: options.newLevel,
        kind: 'text',
        filledBy: 'owner',
        instruction: '',
        givenTo: [],
        value: '',
        removed: false,
      },
    ]);
    focusRow(id, 'name');
  };
  const updateRow = (rowId: string, patch: Partial<AttributeRowDraft>) => {
    setRows((prev) => applyAttributeRowPatch(prev, rowId, patch));
    if (patch.label !== undefined) clearError(rowId);
  };
  const toggleExpand = (rowId: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(rowId)) next.delete(rowId);
      else next.add(rowId);
      return next;
    });
  };
  const removeRow = (rowId: string) => {
    setRows((prev) => removeAttributeRow(prev, rowId));
    if (options.collapseOnRemove) {
      setExpandedIds((prev) => {
        if (!prev.has(rowId)) return prev;
        const next = new Set(prev);
        next.delete(rowId);
        return next;
      });
    } else {
      clearError(rowId);
    }
  };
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
    moveRow: (rowId: string, direction: -1 | 1) =>
      setRows((prev) => moveAttributeRow(prev, rowId, direction)),
    duplicateRow: (rowId: string) => setRows((prev) => duplicateAttributeRow(prev, rowId)),
    removeRow,
    undoRemoveRow: (rowId: string) => setRows((prev) => undoRemoveAttributeRow(prev, rowId)),
    restoreOrAddPreset: (preset: PresetField) => {
      if (channel) setRows((prev) => restoreOrAddPresetRow(prev, channel, preset, levels));
    },
  };
}
