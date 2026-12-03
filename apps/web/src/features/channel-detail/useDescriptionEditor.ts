import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm, type UseFormReturnType } from '@mantine/form';
import type {
  ChannelDetail,
  FieldDefinition,
  FieldLevel,
  FieldValuePatch,
  PresetField,
} from '@aio/contract';
import { useApi } from '../../shared/api';
import type { AttributeFocusRequest, AttributeRowDraft } from './AttributeTable';
import {
  METADATA_INPUTS,
  applyAttributeRowPatch,
  buildAttributeRows,
  changedElsewhereRowIds,
  countDirtyAttributeRows,
  definitionsChangedForLevel,
  duplicateAttributeRow,
  findReorderedRowIds,
  formatFieldValue,
  isConflictError,
  isDirty,
  missingSuggestionsForScope,
  moveAttributeRow,
  nextRowId,
  normalized,
  rebaseAttributeRows,
  removeAttributeRow,
  restoreOrAddPresetRow,
  sameValue,
  syncAttributeRows,
  toFieldDefinitionInputs,
  undoRemoveAttributeRow,
  validateAttributeRows,
  type EditorInput,
  type EditorInputs,
  type MetadataInput,
} from './channelDetailForm';
import type { ChannelWrites } from './useChannelWrites';

const CHANNEL_LEVELS: readonly FieldLevel[] = ['channel'];

/** The Basics values the form holds: `name`, `language`, `description`. */
type Drafts = Record<string, string>;

/** What one Basics input's draft started from: the server value, and whether it compares as `lines`. */
type InputBase = Pick<EditorInput, 'base' | 'lines'>;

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

function serverMetadataInputs(
  channel: ChannelDetail,
): Record<string, { value: string; lines: boolean }> {
  return {
    name: { value: channel.name, lines: false },
    language: { value: channel.language, lines: false },
    description: { value: channel.description, lines: false },
  };
}

function syncMetadataInputs(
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

function confirmSavedRows(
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

function confirmDefinitionChangesInRows(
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

/**
 * The unified `Edit channel` editor (`REQ-channel-019`, `REQ-channel-032`, `REQ-channel-033`,
 * `RULE-attribute-table`).
 *
 * Manages both `Basics` (`name`, `language`, `description` via `@mantine/form`) and inline
 * `Channel fields` rows via `AttributeTable`. Preserves `REQ-channel-019` guarantees: dirty
 * inputs and attribute rows survive background refetches, clean ones follow the server, `Changed
 * elsewhere` appears on Basics inputs whose server value moved under a dirty draft, save sends
 * only dirty parts, and `reset()` discards all unsaved drafts back to the current server state.
 */
export function useDescriptionEditor(
  channel: ChannelDetail | undefined,
  channelId: string,
  { runWrite, applyUpdatedChannel }: ChannelWrites,
): DescriptionEditor {
  const { client } = useApi();
  const queryClient = useQueryClient();

  const presetsQuery = useQuery({
    queryKey: ['channels', 'presets'],
    queryFn: () => client.channels.listPresets(),
  });

  const form: UseFormReturnType<Drafts> = useForm<Drafts>({ initialValues: {} });
  const basesRef = useRef<Record<string, InputBase>>({});
  const initializedChannelIdRef = useRef<string | null>(null);

  const [rows, setRows] = useState<AttributeRowDraft[]>(() =>
    channel ? buildAttributeRows(channel, CHANNEL_LEVELS) : [],
  );
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [focusRequest, setFocusRequest] = useState<AttributeFocusRequest | null>(null);
  const focusSeqRef = useRef(0);
  const [conflict, setConflict] = useState(false);
  const [loadingLatest, setLoadingLatest] = useState(false);
  const syncedChannelDefsRef = useRef<FieldDefinition[]>(
    channel ? channel.fieldDefinitions.filter((d) => d.level === 'channel') : [],
  );

  const inputsOf = (): EditorInputs => {
    const values = form.values;
    const inputs: EditorInputs = {};
    for (const [key, base] of Object.entries(basesRef.current)) {
      inputs[key] = { base: base.base, draft: values[key] ?? base.base, lines: base.lines };
    }
    return inputs;
  };

  const applyInputs = (next: EditorInputs) => {
    const bases: Record<string, InputBase> = {};
    const drafts: Drafts = {};
    for (const [key, input] of Object.entries(next)) {
      bases[key] = { base: input.base, lines: input.lines };
      drafts[key] = input.draft;
    }
    basesRef.current = bases;
    form.setInitialValues(drafts);
    form.reset();
  };

  useEffect(() => {
    if (!channel) return;
    const shouldReset = initializedChannelIdRef.current !== channel.id;
    initializedChannelIdRef.current = channel.id;
    syncedChannelDefsRef.current = channel.fieldDefinitions.filter((d) => d.level === 'channel');
    applyInputs(syncMetadataInputs(inputsOf(), channel, shouldReset));
    setRows((prev) => syncAttributeRows(prev, channel, CHANNEL_LEVELS, shouldReset));
    if (shouldReset) {
      setExpandedIds(new Set());
      setRowErrors({});
      setFocusRequest(null);
      setConflict(false);
    }
  }, [channel]);

  const server = channel ? serverMetadataInputs(channel) : {};
  const draftOf = (key: string) => form.values[key] ?? server[key]?.value ?? '';

  const changedElsewhere = (key: string): boolean => {
    const base = basesRef.current[key];
    const current = server[key];
    return Boolean(
      base &&
      current &&
      isDirty({ base: base.base, draft: draftOf(key), lines: base.lines }) &&
      !sameValue(current.value, base.base, base.lines),
    );
  };

  const serverDefs = channel?.fieldDefinitions ?? [];
  const reorderedIds = useMemo(
    () => findReorderedRowIds(rows, serverDefs, CHANNEL_LEVELS),
    [rows, serverDefs],
  );
  const metadataDirtyCount = METADATA_INPUTS.filter((key) => {
    const base = basesRef.current[key];
    return base ? isDirty({ base: base.base, draft: draftOf(key), lines: base.lines }) : false;
  }).length;
  const attributeDirtyCount = useMemo(
    () => countDirtyAttributeRows(rows, 'channel', reorderedIds),
    [rows, reorderedIds],
  );
  const dirtyCount = metadataDirtyCount + attributeDirtyCount;

  const suggestions = useMemo(
    () =>
      channel ? missingSuggestionsForScope(rows, channel, presetsQuery.data, CHANNEL_LEVELS) : [],
    [rows, channel, presetsQuery.data],
  );

  const nicheLabel = channel?.niche === 'finance' ? 'Finance' : 'Custom';

  const changedElsewhereIds = useMemo(
    () => (channel ? changedElsewhereRowIds(rows, channel, 'channel') : new Set<string>()),
    [rows, channel],
  );

  const loadLatest = async (): Promise<void> => {
    setLoadingLatest(true);
    try {
      const latest = await client.channels.get({ channelId });
      queryClient.setQueryData(['channels', channelId], latest);
      syncedChannelDefsRef.current = latest.fieldDefinitions.filter((d) => d.level === 'channel');
      setRows((prev) => rebaseAttributeRows(prev, latest, CHANNEL_LEVELS));
      setConflict(false);
    } catch {
      // The Alert stays: the owner can try again.
    } finally {
      setLoadingLatest(false);
    }
  };

  const clearRowError = (rowId: string) => {
    setRowErrors((prev) => {
      if (!prev[rowId]) return prev;
      const next = { ...prev };
      delete next[rowId];
      return next;
    });
  };

  const focusRow = (rowId: string, target: 'name' | 'value') => {
    focusSeqRef.current += 1;
    setFocusRequest({ rowId, field: target, seq: focusSeqRef.current });
  };

  const focusFieldValue = (fieldKey: string) => {
    const match = rows.find(
      (row) => !row.removed && (row.key === fieldKey || row.orig?.key === fieldKey),
    );
    if (match) {
      focusRow(match.id, 'value');
    }
  };

  const addRow = () => {
    const id = nextRowId('new');
    setRows((prev) => [
      ...prev,
      {
        id,
        label: '',
        level: 'channel',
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
    if (patch.label !== undefined) {
      clearRowError(rowId);
    }
  };

  const toggleExpand = (rowId: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(rowId)) next.delete(rowId);
      else next.add(rowId);
      return next;
    });
  };

  const moveRow = (rowId: string, direction: -1 | 1) => {
    setRows((prev) => moveAttributeRow(prev, rowId, direction));
  };

  const duplicateRow = (rowId: string) => {
    setRows((prev) => duplicateAttributeRow(prev, rowId));
  };

  const removeRow = (rowId: string) => {
    setRows((prev) => removeAttributeRow(prev, rowId));
    clearRowError(rowId);
  };

  const undoRemoveRow = (rowId: string) => {
    setRows((prev) => undoRemoveAttributeRow(prev, rowId));
  };

  const restoreOrAddPreset = (preset: PresetField) => {
    if (!channel) return;
    setRows((prev) => restoreOrAddPresetRow(prev, channel, preset, CHANNEL_LEVELS));
  };

  async function save(): Promise<boolean> {
    if (!channel) return false;

    const validationErrors = validateAttributeRows(rows);
    if (Object.keys(validationErrors).length > 0) {
      setRowErrors(validationErrors);
      return false;
    }

    const inputs = inputsOf();
    const metadataPatch: Partial<Record<MetadataInput, string>> = {};
    for (const key of METADATA_INPUTS) {
      const input = inputs[key];
      if (input && isDirty(input)) metadataPatch[key] = input.draft.trim();
    }
    const metadataKeys = Object.keys(metadataPatch) as MetadataInput[];

    const defsChanged = definitionsChangedForLevel(rows, channel.fieldDefinitions, 'channel');

    const hasPendingValue = rows.some(
      (row) =>
        !row.removed &&
        row.level === 'channel' &&
        (row.orig
          ? !sameValue(row.value, row.orig.value, row.kind === 'lines')
          : normalized(row.value, row.kind === 'lines').length > 0),
    );

    if (metadataKeys.length === 0 && !defsChanged && !hasPendingValue) return false;

    const confirmMetadata = (saved: ChannelDetail, keys: string[]) => {
      const savedServer = serverMetadataInputs(saved);
      const bases = { ...basesRef.current };
      for (const key of keys) {
        const value = savedServer[key];
        if (!value) continue;
        bases[key] = { base: value.value, lines: value.lines };
        form.setFieldValue(key, value.value);
      }
      basesRef.current = bases;
    };

    let conflicted = false;
    const result = await runWrite(
      async () => {
        const cached = queryClient.getQueryData<ChannelDetail>(['channels', channelId]);
        let current = cached ?? channel;
        let resolvedDefs: Array<{ rowId: string; key: string; kind: 'text' | 'lines' }> = [];

        if (metadataKeys.length > 0) {
          current = await client.channels.update({ channelId, ...metadataPatch });
          confirmMetadata(current, metadataKeys);
          await applyUpdatedChannel(current);
        }

        if (defsChanged) {
          const validOutputIds = new Set(current.outputPlan.types.map((t) => t.id));
          const activeDrafts = rows.filter((r) => !r.removed && r.level === 'channel');
          const updatedDefsChannel = await client.channels.setFieldDefinitions({
            channelId,
            level: 'channel',
            definitions: toFieldDefinitionInputs(rows, 'channel', validOutputIds),
            baseDefinitions: syncedChannelDefsRef.current,
          });
          const activeSavedDefs = updatedDefsChannel.fieldDefinitions.filter(
            (d) => d.level === 'channel' && !d.removed,
          );
          resolvedDefs = activeDrafts.flatMap((row, idx) => {
            const savedDef = activeSavedDefs[idx];
            return savedDef ? [{ rowId: row.id, key: savedDef.key, kind: savedDef.kind }] : [];
          });
          current = updatedDefsChannel;
          syncedChannelDefsRef.current = current.fieldDefinitions.filter(
            (d) => d.level === 'channel',
          );
          await applyUpdatedChannel(current);
          setRows((prev) => confirmDefinitionChangesInRows(prev, current, resolvedDefs));
        }

        const valuesPatch: FieldValuePatch = {};
        const resolvedMap = new Map(resolvedDefs.map((entry) => [entry.rowId, entry]));
        for (const row of rows) {
          if (row.removed || row.level !== 'channel') continue;
          const resolved = resolvedMap.get(row.id);
          const targetKey = resolved?.key ?? row.orig?.key ?? row.key;
          const targetKind = resolved?.kind ?? row.kind;
          if (!targetKey) continue;

          const valueChanged = row.orig
            ? !sameValue(row.value, row.orig.value, row.kind === 'lines')
            : normalized(row.value, targetKind === 'lines').length > 0;
          if (!valueChanged) continue;

          const norm = normalized(row.value, targetKind === 'lines');
          valuesPatch[targetKey] =
            targetKind === 'lines'
              ? norm.length > 0
                ? norm.split('\n')
                : null
              : norm.length > 0
                ? norm
                : null;
        }

        const valueKeys = Object.keys(valuesPatch);
        if (valueKeys.length > 0) {
          const valuesResult = await client.channels.setFieldValues({
            channelId,
            level: 'channel',
            entityId: channelId,
            values: valuesPatch,
          });
          if (metadataKeys.length === 0 && !defsChanged) {
            try {
              current = await client.channels.get({ channelId });
            } catch (refreshError) {
              const latest = queryClient.getQueryData<ChannelDetail>(['channels', channelId]);
              current = { ...(latest ?? channel), channelFieldValues: valuesResult.values };
              await applyUpdatedChannel(current);
              setRows((prev) => confirmSavedRows(prev, current, resolvedDefs));
              void queryClient.invalidateQueries({
                queryKey: ['channels', channelId],
                exact: true,
              });
              return {
                refreshFailed: true,
                reason:
                  refreshError instanceof Error && refreshError.message.trim().length > 0
                    ? refreshError.message
                    : 'Unexpected error',
              };
            }
          } else {
            const latest = queryClient.getQueryData<ChannelDetail>(['channels', channelId]);
            current = { ...(latest ?? current), channelFieldValues: valuesResult.values };
          }
          await applyUpdatedChannel(current);
        }

        setRows((prev) => confirmSavedRows(prev, current, resolvedDefs));
        return { refreshFailed: false, reason: '' };
      },
      {
        pending: 'Saving…',
        success: (outcome) =>
          outcome.refreshFailed ? `Saved, but refresh failed: ${outcome.reason}` : 'Channel saved',
        errorPrefix: 'Save failed',
      },
      // A channel-fields `CONFLICT` is answered in the modal (`Load latest fields`), not a toast.
      {
        quietError: (error) => {
          conflicted = isConflictError(error);
          return conflicted;
        },
      },
    );

    setConflict(conflicted);
    return Boolean(result);
  }

  const onSubmit = form.onSubmit(() => {
    void save();
  });

  const reset = (): void => {
    if (!channel) return;
    syncedChannelDefsRef.current = channel.fieldDefinitions.filter((d) => d.level === 'channel');
    applyInputs(syncMetadataInputs({}, channel, true));
    setRows(buildAttributeRows(channel, CHANNEL_LEVELS));
    setExpandedIds(new Set());
    setRowErrors({});
    setFocusRequest(null);
    setConflict(false);
  };

  return {
    inputProps: (key) => {
      const props = form.getInputProps(key, { withError: false, withFocus: true });
      return {
        onChange: props.onChange as (event: unknown) => void,
        onFocus: props.onFocus as () => void,
        onBlur: props.onBlur as () => void,
      };
    },
    draftOf,
    changedElsewhere,
    rows,
    reorderedIds,
    expandedIds,
    rowErrors,
    suggestions,
    nicheLabel,
    dirtyCount,
    focusRequest,
    changedElsewhereIds,
    conflict,
    loadingLatest,
    loadLatest,
    focusFieldValue,
    addRow,
    updateRow,
    toggleExpand,
    moveRow,
    duplicateRow,
    removeRow,
    undoRemoveRow,
    restoreOrAddPreset,
    onSubmit,
    save,
    isDirty: () => dirtyCount > 0,
    reset,
  };
}
