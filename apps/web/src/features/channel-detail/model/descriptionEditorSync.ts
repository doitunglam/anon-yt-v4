import type { ChannelDetail } from '@aio/contract';
import type { AttributeRowDraft } from './attributeTableModel';
import {
  METADATA_INPUTS,
  formatFieldValue,
  isDirty,
  sameValue,
  serverMetadataInputs,
  type EditorInputs,
} from './channelDetailForm';

export function syncMetadataInputs(
  prev: EditorInputs,
  channel: ChannelDetail,
  reset: boolean,
): EditorInputs {
  const server = serverMetadataInputs(channel);
  const next: EditorInputs = {};
  for (const key of METADATA_INPUTS) {
    const { value, lines } = server[key]!;
    const old = reset ? undefined : prev[key];
    next[key] =
      old && isDirty(old) && !sameValue(old.draft, value, lines)
        ? { base: old.base, draft: old.draft, lines }
        : { base: value, draft: value, lines };
  }
  return next;
}

export function confirmSavedRows(
  prevRows: ReadonlyArray<AttributeRowDraft>,
  savedChannel: ChannelDetail,
  resolvedDefs: ReadonlyArray<{ rowId: string; key: string }>,
): AttributeRowDraft[] {
  const savedByKey = new Map(
    savedChannel.fieldDefinitions
      .filter((d) => d.level === 'channel' && !d.removed)
      .map((d) => [d.key, d]),
  );
  const keyByRowId = new Map(resolvedDefs.map((entry) => [entry.rowId, entry.key]));

  return prevRows
    .filter((row) => !row.removed && row.level === 'channel')
    .flatMap((row) => {
      const targetKey = keyByRowId.get(row.id) ?? row.orig?.key ?? row.key;
      const savedDef = targetKey ? savedByKey.get(targetKey) : undefined;
      if (!savedDef) return [];
      const savedValue = formatFieldValue(savedChannel.channelFieldValues[savedDef.key]);
      return [
        {
          id: row.id,
          key: savedDef.key,
          orig: {
            key: savedDef.key,
            label: savedDef.label,
            level: savedDef.level,
            kind: savedDef.kind,
            filledBy: savedDef.filledBy,
            instruction: savedDef.instruction,
            givenTo: [...savedDef.givenTo],
            value: savedValue,
          },
          label: savedDef.label,
          level: savedDef.level,
          kind: savedDef.kind,
          filledBy: savedDef.filledBy,
          instruction: savedDef.instruction,
          givenTo: [...savedDef.givenTo],
          value: savedValue,
          removed: false,
        },
      ];
    });
}

export function confirmDefinitionChangesInRows(
  prevRows: ReadonlyArray<AttributeRowDraft>,
  savedChannel: ChannelDetail,
  resolvedDefs: ReadonlyArray<{ rowId: string; key: string }>,
): AttributeRowDraft[] {
  const savedByKey = new Map(
    savedChannel.fieldDefinitions
      .filter((d) => d.level === 'channel' && !d.removed)
      .map((d) => [d.key, d]),
  );
  const keyByRowId = new Map(resolvedDefs.map((entry) => [entry.rowId, entry.key]));

  return prevRows
    .filter((row) => !row.removed && row.level === 'channel')
    .flatMap((row) => {
      const targetKey = keyByRowId.get(row.id) ?? row.orig?.key ?? row.key;
      const savedDef = targetKey ? savedByKey.get(targetKey) : undefined;
      if (!savedDef) return [];
      const baseVal = row.orig?.value ?? '';
      return [
        {
          ...row,
          key: savedDef.key,
          orig: {
            key: savedDef.key,
            label: savedDef.label,
            level: savedDef.level,
            kind: savedDef.kind,
            filledBy: savedDef.filledBy,
            instruction: savedDef.instruction,
            givenTo: [...savedDef.givenTo],
            value: baseVal,
          },
          label: savedDef.label,
          level: savedDef.level,
          kind: savedDef.kind,
          filledBy: savedDef.filledBy,
          instruction: savedDef.instruction,
          givenTo: [...savedDef.givenTo],
        },
      ];
    });
}
