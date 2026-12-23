import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import type { ChannelDetail, FieldDefinition, FieldLevel, FieldValuePatch } from '@aio/contract';
import { useApi } from '../../../shared/api';
import {
  METADATA_INPUTS,
  buildAttributeRows,
  changedElsewhereRowIds,
  countDirtyAttributeRows,
  definitionsChangedForLevel,
  findReorderedRowIds,
  isConflictError,
  isDirty,
  missingSuggestionsForScope,
  normalized,
  rebaseAttributeRows,
  sameValue,
  serverMetadataInputs,
  syncAttributeRows,
  toFieldDefinitionInputs,
  validateAttributeRows,
  type MetadataInput,
} from '../model/channelDetailForm';
import { useDescriptionMetadata } from './useDescriptionMetadata';
import { useAttributeTableDraft } from './useAttributeTableDraft';
import {
  syncMetadataInputs,
  confirmSavedRows,
  confirmDefinitionChangesInRows,
} from '../model/descriptionEditorSync';
import type { DescriptionEditor } from '../model/descriptionEditorTypes';
export type { DescriptionEditor } from '../model/descriptionEditorTypes';
import type { ChannelWrites } from './useChannelWrites';
import type { PassivePlanCommit } from './usePassivePlanCommit';

const CHANNEL_LEVELS: readonly FieldLevel[] = ['channel'];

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
  {
    runWrite,
    applyUpdatedChannel,
    getCachedChannel,
    refreshChannel,
    invalidateChannel,
  }: ChannelWrites,
  passive: PassivePlanCommit,
): DescriptionEditor {
  const { orpc } = useApi();
  const update = useMutation(orpc.channels.update.mutationOptions());
  const setDefinitions = useMutation(orpc.channels.setFieldDefinitions.mutationOptions());
  const setValues = useMutation(orpc.channels.setFieldValues.mutationOptions());
  const presetsQuery = useQuery(orpc.channels.listPresets.queryOptions());

  const { form, basesRef, initializedChannelIdRef, inputsOf, applyInputs } =
    useDescriptionMetadata();

  const {
    rows,
    setRows,
    expandedIds,
    setExpandedIds,
    errors: rowErrors,
    setErrors: setRowErrors,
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
  } = useAttributeTableDraft(channel, CHANNEL_LEVELS, {
    newLevel: 'channel',
    collapseOnRemove: false,
  });
  const [conflict, setConflict] = useState(false);
  const [loadingLatest, setLoadingLatest] = useState(false);
  const syncedChannelDefsRef = useRef<FieldDefinition[]>(
    channel ? channel.fieldDefinitions.filter((d) => d.level === 'channel') : [],
  );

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

  const server: Record<string, { value: string; lines: boolean }> = channel
    ? serverMetadataInputs(channel)
    : {};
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

  const refreshChannelRef = useRef(refreshChannel);
  refreshChannelRef.current = refreshChannel;

  const loadLatest = useCallback(async (): Promise<void> => {
    setLoadingLatest(true);
    try {
      const latest = await refreshChannelRef.current();
      syncedChannelDefsRef.current = latest.fieldDefinitions.filter((d) => d.level === 'channel');
      setRows((prev) => rebaseAttributeRows(prev, latest, CHANNEL_LEVELS));
      setConflict(false);
    } catch {
      // The Alert stays: the owner can try again.
    } finally {
      setLoadingLatest(false);
    }
  }, [setRows]);

  const focusFieldValue = (fieldKey: string) => {
    const match = rows.find(
      (row) => !row.removed && (row.key === fieldKey || row.orig?.key === fieldKey),
    );
    if (match) {
      focusRow(match.id, 'value');
    }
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
      const savedServer: Record<string, { value: string; lines: boolean }> =
        serverMetadataInputs(saved);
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
        const cached = getCachedChannel();
        let current = cached ?? channel;
        let resolvedDefs: Array<{ rowId: string; key: string; kind: 'text' | 'lines' }> = [];

        if (metadataKeys.length > 0) {
          current = await update.mutateAsync({ channelId, ...metadataPatch });
          confirmMetadata(current, metadataKeys);
          await applyUpdatedChannel(current);
        }

        if (defsChanged) {
          const validOutputIds = new Set(current.outputPlan.types.map((t) => t.id));
          const activeDrafts = rows.filter((r) => !r.removed && r.level === 'channel');
          const updatedDefsChannel = await setDefinitions.mutateAsync({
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
          const valuesResult = await setValues.mutateAsync({
            channelId,
            level: 'channel',
            entityId: channelId,
            values: valuesPatch,
          });
          if (metadataKeys.length === 0 && !defsChanged) {
            try {
              current = await refreshChannel();
            } catch (refreshError) {
              const latest = getCachedChannel();
              current = { ...(latest ?? channel), channelFieldValues: valuesResult.values };
              await applyUpdatedChannel(current);
              setRows((prev) => confirmSavedRows(prev, current, resolvedDefs));
              void invalidateChannel();
              return {
                refreshFailed: true,
                reason:
                  refreshError instanceof Error && refreshError.message.trim().length > 0
                    ? refreshError.message
                    : 'Unexpected error',
              };
            }
          } else {
            const latest = getCachedChannel();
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
        errorPrefix: 'Could not save channel',
      },
      // A channel-fields `CONFLICT` is answered in the drawer (`Load latest fields`), not a toast.
      {
        prepare: passive.flush,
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
