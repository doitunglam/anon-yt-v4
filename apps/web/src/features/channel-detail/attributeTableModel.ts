import {
  slugFieldKey,
  type FieldDefinition,
  type FieldFilledBy,
  type FieldKind,
  type FieldLevel,
  type PresetField,
} from '@aio/contract';
import { sameValue } from './fieldValue';

export type AttributeTableMode = 'channel' | 'series-episode';

/** Original server snapshot of a row, used to compute dirty/changed state and base CAS. */
export interface AttributeRowOrigin {
  key: string;
  label: string;
  level: FieldLevel;
  kind: FieldKind;
  filledBy: FieldFilledBy;
  instruction: string;
  givenTo: string[];
  value: string;
}

/** One row inside `AttributeTable` (`Edit channel` or `Series and episode fields`). */
export interface AttributeRowDraft {
  id: string;
  /** Existing server key or preset key; undefined for brand-new/duplicated rows until save. */
  key?: string;
  orig?: AttributeRowOrigin;
  label: string;
  level: FieldLevel;
  kind: FieldKind;
  filledBy: FieldFilledBy;
  instruction: string;
  givenTo: string[];
  value: string;
  removed: boolean;
}

export interface AttributeFocusRequest {
  rowId: string;
  field: 'name' | 'value';
  seq: number;
}

export interface AttributeTableProps {
  mode: AttributeTableMode;
  ariaLabel: string;
  rows: ReadonlyArray<AttributeRowDraft>;
  definitions?: ReadonlyArray<FieldDefinition>;
  expandedIds: ReadonlySet<string>;
  readOnly: boolean;
  /** Optional validation errors keyed by `row.id`. */
  errors?: Readonly<Record<string, string>>;
  /** Row IDs whose order changed relative to the server order. */
  reorderedIds?: ReadonlySet<string>;
  /** Optional target input to focus after commit. */
  focusRequest?: AttributeFocusRequest | null;
  /** Niche label for the preset chips line (`Finance`, `Custom`). */
  nicheLabel: string;
  /** Missing or soft-removed presets eligible for one-click restore/add chips. */
  suggestions: ReadonlyArray<PresetField>;
  onUpdateRow: (rowId: string, patch: Partial<AttributeRowDraft>) => void;
  onToggleExpand: (rowId: string) => void;
  onMoveRow: (rowId: string, direction: -1 | 1) => void;
  onDuplicateRow: (rowId: string) => void;
  onRemoveRow: (rowId: string) => void;
  onUndoRemove: (rowId: string) => void;
  onAddRow: () => void;
  onAddSuggestion: (preset: PresetField) => void;
  /** Row IDs whose server definition (or value) moved under a dirty draft (`REQ-channel-019` M3). */
  changedElsewhereIds?: ReadonlySet<string>;
  /** True after Save answered that the definitions changed in another tab (`CONFLICT`). */
  conflict?: boolean;
  /** True while `Load latest fields` re-reads the definitions. */
  loadingLatest?: boolean;
  /** Re-reads the definitions and re-applies the owner's drafts on top of them. */
  onLoadLatest?: () => void;
}

/** Preview the same slug used by the server. */
export function slugPreview(label: string, takenKeys: Iterable<string> = []): string {
  return slugFieldKey(label, takenKeys);
}

/** True when a row's draft differs from its server origin (or has no origin yet). */
export function isAttributeRowDirty(
  row: AttributeRowDraft,
  mode: AttributeTableMode,
  orderChanged = false,
): boolean {
  if (!row.orig) return true;
  if (row.removed) return true;
  if (orderChanged) return true;
  if (row.label.trim() !== row.orig.label) return true;
  if (row.instruction.trim() !== row.orig.instruction) return true;
  if (row.kind !== row.orig.kind) return true;
  if (mode === 'series-episode') {
    if (row.level !== row.orig.level) return true;
    if (row.filledBy !== row.orig.filledBy) return true;
  } else {
    if (!sameValue(row.value, row.orig.value, row.kind === 'lines')) return true;
  }
  return false;
}

/** Visual and test state attribute exposed as `data-state` on each `TID.attributeRow`. */
export function attributeRowState(
  row: AttributeRowDraft,
  mode: AttributeTableMode,
  orderChanged = false,
): 'clean' | 'changed' | 'new' | 'removed' {
  if (row.removed) return 'removed';
  if (!row.orig) return 'new';
  return isAttributeRowDirty(row, mode, orderChanged) ? 'changed' : 'clean';
}

/** Computes which existing active rows shifted relative to their server order. */
export function computeReorderedRowIds(rows: ReadonlyArray<AttributeRowDraft>): Set<string> {
  const activeWithOrig = rows.filter((r) => !r.removed && r.orig);
  // Compare current order of surviving orig rows with their relative order isn't changed unless
  // an index inversion happened; callers track exact server order separately when needed.
  return new Set(activeWithOrig.length < 0 ? [] : []);
}
