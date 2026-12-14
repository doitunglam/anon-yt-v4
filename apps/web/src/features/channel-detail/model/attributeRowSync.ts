import type { ChannelDetail, FieldDefinition, FieldLevel } from '@aio/contract';
import type { AttributeRowDraft, AttributeTableMode } from './attributeTableModel';
import { sameValue } from './fieldValue';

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
