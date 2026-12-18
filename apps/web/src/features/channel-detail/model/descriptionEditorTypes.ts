import type { PresetField } from '@aio/contract';
import type { AttributeFocusRequest, AttributeRowDraft } from './attributeTableModel';

export interface DescriptionEditor {
  inputProps: (key: string) => {
    onChange: (event: unknown) => void;
    onFocus: () => void;
    onBlur: () => void;
  };
  draftOf: (key: string) => string;
  changedElsewhere: (key: string) => boolean;
  /** AttributeTable state & handlers for `Channel fields` (`REQ-channel-033`, `032`). */
  rows: AttributeRowDraft[];
  reorderedIds: ReadonlySet<string>;
  expandedIds: ReadonlySet<string>;
  rowErrors: Record<string, string>;
  suggestions: PresetField[];
  nicheLabel: string;
  dirtyCount: number;
  focusRequest: AttributeFocusRequest | null;
  /** Rows whose server definition or value moved under a dirty draft (`Changed elsewhere`). */
  changedElsewhereIds: ReadonlySet<string>;
  /** True after Save answered that the channel fields changed in another tab (`CONFLICT`). */
  conflict: boolean;
  loadingLatest: boolean;
  /** `Load latest fields`: re-reads the channel and re-applies the drafts on top of it. */
  loadLatest: () => Promise<void>;
  focusFieldValue: (fieldKey: string) => void;
  addRow: () => void;
  updateRow: (rowId: string, patch: Partial<AttributeRowDraft>) => void;
  toggleExpand: (rowId: string) => void;
  moveRow: (rowId: string, direction: -1 | 1) => void;
  duplicateRow: (rowId: string) => void;
  removeRow: (rowId: string) => void;
  undoRemoveRow: (rowId: string) => void;
  restoreOrAddPreset: (preset: PresetField) => void;
  /** The form element's submit handler: `<form onSubmit={editor.onSubmit}>`. */
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
  /** Sends only the dirty Basics / definition / value changes; nothing when clean. */
  save: () => Promise<boolean>;
  /** True when any Basics input or Channel fields row differs from its server base. */
  isDirty: () => boolean;
  /** Discards every Basics and Channel fields draft back to the current server snapshot. */
  reset: () => void;
}
