import type {
  ChannelDetail,
  FieldDefinition,
  FieldDefinitionInput,
  FieldLevel,
  ListPresetsOutput,
  PresetField,
} from '@aio/contract';
import type { AttributeRowDraft, AttributeTableMode } from './attributeTableModel';
import { isAttributeRowDirty, slugPreview } from './attributeTableModel';
import { sameValue } from './fieldValue';
import { nextRowId, formatFieldValue } from './attributeRowSync';
export {
  nextRowId,
  formatFieldValue,
  buildAttributeRows,
  syncAttributeRows,
  changedElsewhereRowIds,
  rebaseAttributeRows,
} from './attributeRowSync';
export { normalized, sameValue } from './fieldValue';

/**
 * The draft/base state of the Edit channel & AttributeTable forms (design.md → Definitions →
 * Draft, base, dirty, clean; REQ-channel-019, REQ-channel-034).
 */

export const METADATA_INPUTS = ['name', 'language', 'description'] as const;
export type MetadataInput = (typeof METADATA_INPUTS)[number];

/** What one overlay save answered (`RULE-mantine-full`). */
export interface WriteAttempt {
  saved: boolean;
  /** Field errors keyed by the form path they belong to, from the rejection's `issues`. */
  fieldErrors: Record<string, string>;
}

interface ValidationIssue {
  path?: unknown;
  message?: unknown;
}

export function fieldErrorsFrom(error: unknown, paths: readonly string[]): Record<string, string> {
  if (!error || typeof error !== 'object') return {};
  const { code, data } = error as { code?: unknown; data?: unknown };
  if (code !== 'BAD_REQUEST' || !data || typeof data !== 'object') return {};
  const issues = (data as { issues?: unknown }).issues;
  if (!Array.isArray(issues)) return {};
  const errors: Record<string, string> = {};
  for (const issue of issues as ValidationIssue[]) {
    const [first] = Array.isArray(issue.path) ? issue.path : [];
    const path = typeof first === 'string' ? first : null;
    if (!path || !paths.includes(path)) continue;
    if (typeof issue.message !== 'string' || issue.message.trim().length === 0) continue;
    errors[path] = issue.message;
  }
  return errors;
}

export const savedAttempt = (): WriteAttempt => ({ saved: true, fieldErrors: {} });

export function rejectedAttempt(error: unknown, paths: readonly string[]): WriteAttempt {
  return { saved: false, fieldErrors: fieldErrorsFrom(error, paths) };
}

export interface EditorInput {
  base: string;
  draft: string;
  lines: boolean;
}

export type EditorInputs = Record<string, EditorInput>;

/** The form key of one channel-level custom field input. */
export const fieldInputKey = (key: string) => `field:${key}`;

export function isDirty(input: EditorInput): boolean {
  return !sameValue(input.draft, input.base, input.lines);
}

/** The server value of every metadata input of the form. */
export function serverMetadataInputs(
  source: ChannelDetail,
): Record<MetadataInput, { value: string; lines: boolean }> {
  return {
    name: { value: source.name, lines: false },
    language: { value: source.language, lines: false },
    description: { value: source.description, lines: false },
  };
}

/** The server value of every input of the form, including active channel fields. */
export function serverInputs(
  source: ChannelDetail,
): Record<string, { value: string; lines: boolean }> {
  const result: Record<string, { value: string; lines: boolean }> = {
    ...serverMetadataInputs(source),
  };
  for (const def of source.fieldDefinitions) {
    if (def.level !== 'channel' || def.removed) continue;
    const raw = source.channelFieldValues[def.key];
    const value = Array.isArray(raw) ? raw.join('\n') : typeof raw === 'string' ? raw : '';
    result[fieldInputKey(def.key)] = { value, lines: def.kind === 'lines' };
  }
  return result;
}

/**
 * Brings metadata inputs up to date with the server: clean inputs follow it, dirty inputs keep
 * their draft (and their base, so `Changed elsewhere` can be shown), and a dirty input whose
 * draft now equals the server value becomes clean. `reset` re-initializes every input.
 */
export function syncInputs(
  prev: EditorInputs,
  source: ChannelDetail,
  reset: boolean,
): EditorInputs {
  const next: EditorInputs = {};
  for (const [key, { value, lines }] of Object.entries(serverMetadataInputs(source))) {
    const old = reset ? undefined : prev[key];
    if (!old) {
      next[key] = { base: value, draft: value, lines };
    } else if (!isDirty(old)) {
      next[key] = {
        base: value,
        draft: sameValue(old.draft, value, lines) ? old.draft : value,
        lines,
      };
    } else if (sameValue(old.draft, value, lines)) {
      next[key] = { base: value, draft: old.draft, lines };
    } else {
      next[key] = { ...old, lines };
    }
  }
  return next;
}

/**
 * Returns row IDs whose active order within their level changed compared to `serverDefs`.
 */
export function findReorderedRowIds(
  rows: ReadonlyArray<AttributeRowDraft>,
  serverDefs: ReadonlyArray<FieldDefinition>,
  levels: readonly FieldLevel[],
): Set<string> {
  const reordered = new Set<string>();
  for (const level of levels) {
    const activeOrigRows = rows.filter((r) => !r.removed && r.orig && r.level === level);
    const presentKeys = new Set(activeOrigRows.map((r) => r.orig!.key));
    const serverKeys = serverDefs
      .filter((d) => d.level === level && !d.removed && presentKeys.has(d.key))
      .map((d) => d.key);
    activeOrigRows.forEach((row, index) => {
      if (serverKeys[index] !== row.orig!.key) {
        reordered.add(row.id);
      }
    });
  }
  return reordered;
}

export function countDirtyAttributeRows(
  rows: ReadonlyArray<AttributeRowDraft>,
  mode: AttributeTableMode,
  reorderedIds: ReadonlySet<string>,
): number {
  return rows.filter((row) => isAttributeRowDirty(row, mode, reorderedIds.has(row.id))).length;
}

export function validateAttributeRows(
  rows: ReadonlyArray<AttributeRowDraft>,
): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const row of rows) {
    if (row.removed) continue;
    const trimmed = row.label.trim();
    if (trimmed.length === 0) {
      errors[row.id] = 'Field name is required';
    } else if (trimmed.length > 120) {
      errors[row.id] = 'Field name is too long';
    }
  }
  return errors;
}

export function toFieldDefinitionInputs(
  rows: ReadonlyArray<AttributeRowDraft>,
  level: FieldLevel,
  validOutputIds: ReadonlySet<string>,
): FieldDefinitionInput[] {
  return rows
    .filter((row) => !row.removed && row.level === level)
    .map((row) => ({
      ...(row.key ? { key: row.key } : {}),
      label: row.label.trim(),
      kind: row.kind,
      filledBy: level === 'channel' ? 'owner' : row.filledBy,
      instruction: row.instruction.trim(),
      givenTo: row.givenTo.filter((id) => validOutputIds.has(id)),
    }));
}

export function definitionsChangedForLevel(
  rows: ReadonlyArray<AttributeRowDraft>,
  serverDefs: ReadonlyArray<FieldDefinition>,
  level: FieldLevel,
): boolean {
  const activeServer = serverDefs.filter((d) => d.level === level && !d.removed);
  const activeDraft = rows.filter((r) => !r.removed && r.level === level);
  if (activeDraft.length !== activeServer.length) return true;
  for (let i = 0; i < activeDraft.length; i += 1) {
    const d = activeDraft[i]!;
    const s = activeServer[i]!;
    if (!d.orig || d.key !== s.key) return true;
    if (d.label.trim() !== s.label) return true;
    if (d.kind !== s.kind) return true;
    if (d.instruction.trim() !== s.instruction) return true;
    if ((level === 'channel' ? 'owner' : d.filledBy) !== s.filledBy) return true;
  }
  return false;
}

/** Missing or soft-removed preset fields eligible for one-click suggestion chips (`REQ-channel-031`). */
export function missingSuggestionsForScope(
  rows: ReadonlyArray<AttributeRowDraft>,
  channel: ChannelDetail,
  presets: ListPresetsOutput | undefined,
  scopeLevels: readonly FieldLevel[],
): PresetField[] {
  const nichePresets = presets?.presets.find((p) => p.id === channel.niche)?.fields ?? [];
  const activeKeysInDraft = new Set(
    rows
      .filter((r) => !r.removed)
      .flatMap((r) => {
        const keys = [r.key, r.orig?.key].filter(Boolean) as string[];
        if (keys.length > 0) return keys;
        const trimmed = r.label.trim();
        return trimmed.length > 0 ? [slugPreview(trimmed)] : [];
      }),
  );
  const keysOnOtherLevels = new Set(
    channel.fieldDefinitions.filter((d) => !scopeLevels.includes(d.level)).map((d) => d.key),
  );

  const removedLabelByKey = new Map<string, string>();
  for (const def of channel.fieldDefinitions) {
    if (scopeLevels.includes(def.level) && def.removed) {
      removedLabelByKey.set(def.key, def.label);
    }
  }
  for (const row of rows) {
    if (row.removed && row.orig?.key) {
      removedLabelByKey.set(row.orig.key, row.label);
    }
  }

  return nichePresets
    .filter(
      (field) =>
        scopeLevels.includes(field.level) &&
        !activeKeysInDraft.has(field.key) &&
        !keysOnOtherLevels.has(field.key),
    )
    .map((field) => {
      const label = removedLabelByKey.get(field.key);
      return label ? { ...field, label } : field;
    });
}

export function applyAttributeRowPatch(
  rows: ReadonlyArray<AttributeRowDraft>,
  rowId: string,
  patch: Partial<AttributeRowDraft>,
): AttributeRowDraft[] {
  return rows.map((row) => (row.id === rowId ? { ...row, ...patch } : row));
}

export function moveAttributeRow(
  rows: ReadonlyArray<AttributeRowDraft>,
  rowId: string,
  direction: -1 | 1,
): AttributeRowDraft[] {
  const activeIndices = rows.map((r, idx) => (!r.removed ? idx : -1)).filter((idx) => idx >= 0);
  const pos = activeIndices.findIndex((idx) => rows[idx]?.id === rowId);
  const targetPos = pos + direction;
  if (pos < 0 || targetPos < 0 || targetPos >= activeIndices.length) return [...rows];
  const fromIdx = activeIndices[pos]!;
  const toIdx = activeIndices[targetPos]!;
  const next = [...rows];
  const moved = next[fromIdx]!;
  next[fromIdx] = next[toIdx]!;
  next[toIdx] = moved;
  return next;
}

export function duplicateAttributeRow(
  rows: ReadonlyArray<AttributeRowDraft>,
  rowId: string,
): AttributeRowDraft[] {
  const idx = rows.findIndex((r) => r.id === rowId);
  if (idx < 0) return [...rows];
  const src = rows[idx]!;
  const copy: AttributeRowDraft = {
    ...src,
    id: nextRowId('dup'),
    key: undefined,
    orig: undefined,
    label: src.label.trim() ? `${src.label.trim()} copy` : '',
    givenTo: [...src.givenTo],
    removed: false,
  };
  const next = [...rows];
  next.splice(idx + 1, 0, copy);
  return next;
}

export function removeAttributeRow(
  rows: ReadonlyArray<AttributeRowDraft>,
  rowId: string,
): AttributeRowDraft[] {
  const target = rows.find((r) => r.id === rowId);
  if (!target) return [...rows];
  const isBlankNew =
    !target.orig && !target.label.trim() && !target.instruction.trim() && !target.value.trim();
  if (isBlankNew) {
    return rows.filter((r) => r.id !== rowId);
  }
  return rows.map((r) => (r.id === rowId ? { ...r, removed: true } : r));
}

export function undoRemoveAttributeRow(
  rows: ReadonlyArray<AttributeRowDraft>,
  rowId: string,
): AttributeRowDraft[] {
  return rows.map((r) => (r.id === rowId ? { ...r, removed: false } : r));
}

/** Ensures a newly focused control inside a scrollable drawer clears sticky headers and edges. */
export function keepFocusedInView(target: EventTarget | null): void {
  if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) return;
  if (target.closest('[data-editor-footer]')) return;
  target.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
}

export function restoreOrAddPresetRow(
  rows: ReadonlyArray<AttributeRowDraft>,
  channel: ChannelDetail,
  preset: PresetField,
  scopeLevels: readonly FieldLevel[],
): AttributeRowDraft[] {
  const existingRemoved = rows.find((r) => r.orig?.key === preset.key && r.removed);
  if (existingRemoved) {
    return undoRemoveAttributeRow(rows, existingRemoved.id);
  }
  const storedRemoved = channel.fieldDefinitions.find(
    (d) => d.key === preset.key && d.removed && scopeLevels.includes(d.level),
  );
  const source = storedRemoved ?? preset;
  const value =
    source.level === 'channel' ? formatFieldValue(channel.channelFieldValues[source.key]) : '';
  return [
    ...rows,
    {
      id: nextRowId(source.key),
      key: source.key,
      label: source.label,
      level: source.level,
      kind: source.kind,
      filledBy: source.filledBy,
      instruction: source.instruction,
      givenTo: [...source.givenTo],
      value,
      removed: false,
    },
  ];
}

/** True when a `CONFLICT` answer came from a definitions compare-and-set (`REQ-channel-023`). */
export function isConflictError(error: unknown): boolean {
  return Boolean(
    error && typeof error === 'object' && (error as { code?: unknown }).code === 'CONFLICT',
  );
}
