import type {
  ChannelDetail,
  FieldDefinition,
  FieldDefinitionInput,
  FieldLevel,
  ListPresetsOutput,
  PresetField,
} from '@aio/contract';
import type { AttributeRowDraft, AttributeTableMode } from './AttributeTable';
import { isAttributeRowDirty, slugPreview } from './AttributeTable';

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

export function normalized(value: string, lines: boolean): string {
  if (!lines) return value.trim();
  return value
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join('\n');
}

export function sameValue(a: string, b: string, lines: boolean): boolean {
  return normalized(a, lines) === normalized(b, lines);
}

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

let rowSeq = 0;
export function nextRowId(prefix = 'attr'): string {
  return `${prefix}_${++rowSeq}`;
}

export function formatFieldValue(raw: string | string[] | undefined): string {
  if (Array.isArray(raw)) return raw.join('\n');
  return typeof raw === 'string' ? raw : '';
}

function rowFromServerDef(def: FieldDefinition, channel: ChannelDetail): AttributeRowDraft {
  const value =
    def.level === 'channel' ? formatFieldValue(channel.channelFieldValues[def.key]) : '';
  return {
    id: nextRowId(def.key),
    key: def.key,
    orig: {
      key: def.key,
      label: def.label,
      level: def.level,
      kind: def.kind,
      filledBy: def.filledBy,
      instruction: def.instruction,
      givenTo: [...def.givenTo],
      value,
    },
    label: def.label,
    level: def.level,
    kind: def.kind,
    filledBy: def.filledBy,
    instruction: def.instruction,
    givenTo: [...def.givenTo],
    value,
    removed: false,
  };
}

export function buildAttributeRows(
  channel: ChannelDetail,
  levels: readonly FieldLevel[],
): AttributeRowDraft[] {
  return channel.fieldDefinitions
    .filter((def) => levels.includes(def.level) && !def.removed)
    .map((def) => rowFromServerDef(def, channel));
}

function defWasEdited(row: AttributeRowDraft): boolean {
  if (!row.orig) return true;
  if (row.removed) return true;
  return (
    row.label.trim() !== row.orig.label ||
    row.instruction.trim() !== row.orig.instruction ||
    row.kind !== row.orig.kind ||
    row.level !== row.orig.level ||
    row.filledBy !== row.orig.filledBy
  );
}

/**
 * Syncs attribute rows with a channel snapshot (`REQ-channel-019`, `REQ-channel-023`):
 * - clean rows follow server changes (e.g. relabels or new rows added elsewhere);
 * - dirty drafts, soft-removed rows, and brand-new rows survive refetches;
 * - `reset` discards all drafts and rebuilds from `channel`.
 */
export function syncAttributeRows(
  prevRows: ReadonlyArray<AttributeRowDraft>,
  channel: ChannelDetail,
  levels: readonly FieldLevel[],
  reset: boolean,
): AttributeRowDraft[] {
  if (reset) {
    return buildAttributeRows(channel, levels);
  }

  const serverDefs = channel.fieldDefinitions.filter(
    (def) => levels.includes(def.level) && !def.removed,
  );
  const serverByKey = new Map(serverDefs.map((def) => [def.key, def]));
  const matchedServerKeys = new Set<string>();
  const nextRows: AttributeRowDraft[] = [];

  for (const prev of prevRows) {
    if (!prev.orig) {
      // User-added / duplicated / preset-added row not yet confirmed on server: keep unless removed.
      if (!prev.removed) {
        nextRows.push(prev);
      }
      continue;
    }

    const serverDef = serverByKey.get(prev.orig.key);
    if (!serverDef) {
      // Removed or deleted elsewhere: keep only if the user edited it locally (and didn't remove it).
      if (!prev.removed && defWasEdited(prev)) {
        nextRows.push({ ...prev, orig: undefined });
      }
      continue;
    }

    matchedServerKeys.add(serverDef.key);
    const serverVal =
      serverDef.level === 'channel'
        ? formatFieldValue(channel.channelFieldValues[serverDef.key])
        : '';

    const defEdited = defWasEdited(prev);
    const valueDirty =
      serverDef.level === 'channel' &&
      !sameValue(prev.value, prev.orig.value, prev.orig.kind === 'lines');
    const valueMatchesServer =
      serverDef.level === 'channel' && sameValue(prev.value, serverVal, serverDef.kind === 'lines');

    const nextOrigin = {
      key: serverDef.key,
      label: serverDef.label,
      level: serverDef.level,
      kind: serverDef.kind,
      filledBy: serverDef.filledBy,
      instruction: serverDef.instruction,
      givenTo: [...serverDef.givenTo],
      value: valueDirty && !valueMatchesServer ? prev.orig.value : serverVal,
    };

    nextRows.push({
      ...prev,
      key: serverDef.key,
      orig: defEdited ? prev.orig : nextOrigin,
      label: defEdited ? prev.label : serverDef.label,
      level: defEdited ? prev.level : serverDef.level,
      kind: defEdited ? prev.kind : serverDef.kind,
      filledBy: defEdited ? prev.filledBy : serverDef.filledBy,
      instruction: defEdited ? prev.instruction : serverDef.instruction,
      givenTo: defEdited ? prev.givenTo : [...serverDef.givenTo],
      value: valueDirty && !valueMatchesServer ? prev.value : serverVal,
    });
  }

  // Append any new active fields added elsewhere that weren't in `prevRows`.
  const addedElsewhere = serverDefs
    .filter((def) => !matchedServerKeys.has(def.key))
    .map((def) => rowFromServerDef(def, channel));

  if (addedElsewhere.length === 0) return nextRows;

  // Insert added server fields before trailing unsaved new rows so user's new draft stays at the end.
  const firstNewIdx = nextRows.findIndex((r) => !r.orig);
  if (firstNewIdx === -1) return [...nextRows, ...addedElsewhere];
  return [...nextRows.slice(0, firstNewIdx), ...addedElsewhere, ...nextRows.slice(firstNewIdx)];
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

/** Ensures a newly focused control inside a scrollable modal clears sticky headers and edges. */
export function keepFocusedInView(target: EventTarget | null): void {
  if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) return;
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

function serverOrigin(def: FieldDefinition, channel: ChannelDetail) {
  return {
    key: def.key,
    label: def.label,
    level: def.level,
    kind: def.kind,
    filledBy: def.filledBy,
    instruction: def.instruction,
    givenTo: [...def.givenTo],
    value: def.level === 'channel' ? formatFieldValue(channel.channelFieldValues[def.key]) : '',
  };
}

/**
 * Row IDs whose dirty draft sits on a server definition (or channel value) that moved since the
 * draft's base: the attribute-table form of `REQ-channel-019` M3's `Changed elsewhere`.
 */
export function changedElsewhereRowIds(
  rows: ReadonlyArray<AttributeRowDraft>,
  channel: ChannelDetail,
  mode: AttributeTableMode,
): Set<string> {
  const serverByKey = new Map(
    channel.fieldDefinitions.filter((d) => !d.removed).map((d) => [d.key, d]),
  );
  const ids = new Set<string>();
  for (const row of rows) {
    if (row.removed || !row.orig) continue;
    const def = serverByKey.get(row.orig.key);
    if (!def) continue;
    const server = serverOrigin(def, channel);
    const defMoved =
      server.label !== row.orig.label ||
      server.instruction !== row.orig.instruction ||
      server.kind !== row.orig.kind ||
      server.level !== row.orig.level ||
      server.filledBy !== row.orig.filledBy;
    const valueMoved =
      mode === 'channel' &&
      !sameValue(row.value, row.orig.value, row.orig.kind === 'lines') &&
      !sameValue(server.value, row.orig.value, row.orig.kind === 'lines');
    if ((defMoved && defWasEdited(row)) || valueMoved) ids.add(row.id);
  }
  return ids;
}

/**
 * `Load latest fields` after a definitions `CONFLICT` (`REQ-channel-023`): every row is rebased
 * on the latest server definitions. A row keeps each property the owner changed (name,
 * description, kind, level, filled by, value) and takes the server's for the rest; a removal the
 * owner marked stays marked; a field that no longer exists on the server is dropped; rows the
 * owner added are re-applied at the end; fields added elsewhere join before them.
 */
export function rebaseAttributeRows(
  prevRows: ReadonlyArray<AttributeRowDraft>,
  channel: ChannelDetail,
  levels: readonly FieldLevel[],
): AttributeRowDraft[] {
  const serverDefs = channel.fieldDefinitions.filter(
    (def) => levels.includes(def.level) && !def.removed,
  );
  const serverByKey = new Map(serverDefs.map((def) => [def.key, def]));
  const seen = new Set<string>();
  const kept: AttributeRowDraft[] = [];
  const added: AttributeRowDraft[] = [];

  for (const prev of prevRows) {
    if (!prev.orig) {
      if (!prev.removed) added.push(prev);
      continue;
    }
    const def = serverByKey.get(prev.orig.key);
    if (!def) continue;
    seen.add(def.key);
    const origin = serverOrigin(def, channel);
    const lines = prev.orig.kind === 'lines';
    const pick = <K extends 'label' | 'instruction'>(prop: K): string =>
      prev[prop].trim() !== prev.orig![prop] ? prev[prop] : origin[prop];
    kept.push({
      ...prev,
      key: def.key,
      orig: origin,
      label: pick('label'),
      instruction: pick('instruction'),
      kind: prev.kind !== prev.orig.kind ? prev.kind : origin.kind,
      level: prev.level !== prev.orig.level ? prev.level : origin.level,
      filledBy: prev.filledBy !== prev.orig.filledBy ? prev.filledBy : origin.filledBy,
      givenTo: [...origin.givenTo],
      value: sameValue(prev.value, prev.orig.value, lines) ? origin.value : prev.value,
    });
  }

  const addedElsewhere = serverDefs
    .filter((def) => !seen.has(def.key))
    .map((def) => rowFromServerDef(def, channel));
  return [...kept, ...addedElsewhere, ...added];
}
