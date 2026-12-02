import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useForm, type UseFormReturnType } from '@mantine/form';
import type { ChannelDetail, FieldValuePatch } from '@aio/contract';
import { useApi } from '../../shared/api';
import {
  METADATA_INPUTS,
  fieldInputKey,
  isDirty,
  normalized,
  sameValue,
  serverInputs,
  syncInputs,
  type EditorInput,
  type EditorInputs,
  type MetadataInput,
} from './channelDetailForm';
import type { ChannelWrites } from './useChannelWrites';

/** The values the form holds: one draft per input, keyed by the input's form path. */
type Drafts = Record<string, string>;

/** What one input's draft started from: the server value, and whether it compares as `lines`. */
type InputBase = Pick<EditorInput, 'base' | 'lines'>;

export interface DescriptionEditor {
  /**
   * The form's own handlers for one input (`form.getInputProps(path)`): `onChange`, plus the
   * focus/blur pair that marks the field touched. The card binds the shown `value` itself, because
   * an input shows the server value until the form is seeded with a channel snapshot.
   */
  inputProps: (key: string) => {
    onChange: (event: unknown) => void;
    onFocus: () => void;
    onBlur: () => void;
  };
  /** What the input shows: its draft, or the server value before the form is seeded. */
  draftOf: (key: string) => string;
  /** True when a dirty input's server value moved since its base (`Changed elsewhere`). */
  changedElsewhere: (key: string) => boolean;
  /** The form element's submit handler: `<form onSubmit={editor.onSubmit}>`. */
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
  /** Sends only the dirty inputs; nothing is sent when the form is clean. */
  save: () => Promise<void>;
  /** True when any input's draft differs from its base (`REQ-channel-032` M4). */
  isDirty: () => boolean;
  /** Puts every input back to the server's value, dropping every draft (`Discard changes`). */
  reset: () => void;
}

/**
 * The Description & Channel Values editor (REQ-channel-019).
 *
 * The drafts are one `@mantine/form` form (`RULE-mantine-full`): `<form onSubmit={onSubmit}>` is
 * `form.onSubmit`, every input's `onChange` is `form.getInputProps(path).onChange`, and one
 * `form.setValues` re-seeds them from a channel snapshot. It runs in controlled mode on purpose:
 * an input keeps its DOM node (and its focus) while the owner types and when a refetch or a
 * confirmed save re-seeds it, so the plain `<input value>` a test reads is never swapped out from
 * under it.
 *
 * Each input keeps a base (the server value it started from) beside its draft, so a clean input
 * follows every refetch, a dirty one keeps the owner's text, and a dirty input whose server value
 * moved is labelled `Changed elsewhere`. That base and the trimmed comparison are the editor's own
 * rules, which is why the sync and the save go through the pure helpers in `channelDetailForm`.
 * Save sends only the dirty inputs, so it never reverts another tab's change; after a confirmed
 * save the page shows the state the server returned, and a values-only save is followed by a
 * re-read of the channel.
 */
export function useDescriptionEditor(
  channel: ChannelDetail | undefined,
  channelId: string,
  { runWrite, applyUpdatedChannel }: ChannelWrites,
): DescriptionEditor {
  const { client } = useApi();
  const queryClient = useQueryClient();

  const form: UseFormReturnType<Drafts> = useForm<Drafts>({ initialValues: {} });

  /** The base of every draft: the server value the draft started from, with its `lines` rule. */
  const basesRef = useRef<Record<string, InputBase>>({});
  const initializedChannelIdRef = useRef<string | null>(null);

  /** The draft/base pairs the form holds right now, as the pure rules take them. */
  const inputsOf = (): EditorInputs => {
    const values = form.values;
    const inputs: EditorInputs = {};
    for (const [key, base] of Object.entries(basesRef.current)) {
      inputs[key] = { base: base.base, draft: values[key] ?? base.base, lines: base.lines };
    }
    return inputs;
  };

  /** Writes one set of draft/base pairs back into the form and its bases. */
  const applyInputs = (next: EditorInputs) => {
    const bases: Record<string, InputBase> = {};
    const drafts: Drafts = {};
    for (const [key, input] of Object.entries(next)) {
      bases[key] = { base: input.base, lines: input.lines };
      drafts[key] = input.draft;
    }
    basesRef.current = bases;
    // A snapshot replaces the drafts instead of merging into them, so a field another level or
    // another channel owned never survives a re-seed.
    form.setInitialValues(drafts);
    form.reset();
  };

  useEffect(() => {
    if (!channel) return;
    const reset = initializedChannelIdRef.current !== channel.id;
    initializedChannelIdRef.current = channel.id;
    applyInputs(syncInputs(inputsOf(), channel, reset));
    // A channel snapshot is the only input of this sync: it is the one thing that can leave a
    // clean input stale.
  }, [channel]);

  const server = channel ? serverInputs(channel) : {};
  // `form.values` (not `getValues()`) during render: the `useForm` hook re-renders with the form on
  // every change, so the Modal behind it shows the live draft (REQ-channel-019).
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

  async function save(): Promise<void> {
    if (!channel) return;

    const inputs = inputsOf();
    const metadataPatch: Partial<Record<MetadataInput, string>> = {};
    for (const key of METADATA_INPUTS) {
      const input = inputs[key];
      if (input && isDirty(input)) metadataPatch[key] = input.draft.trim();
    }
    const valuesPatch: FieldValuePatch = {};
    for (const def of channel.fieldDefinitions) {
      if (def.level !== 'channel' || def.removed) continue;
      const input = inputs[fieldInputKey(def.key)];
      if (!input || !isDirty(input)) continue;
      const value = normalized(input.draft, input.lines);
      valuesPatch[def.key] = input.lines
        ? value.length > 0
          ? value.split('\n')
          : null
        : value.length > 0
          ? value
          : null;
    }

    const metadataKeys = Object.keys(metadataPatch) as MetadataInput[];
    const valueKeys = Object.keys(valuesPatch);
    if (metadataKeys.length === 0 && valueKeys.length === 0) return;

    /** A confirmed input shows the saved (server-normalized) value and is clean again. */
    const confirm = (saved: ChannelDetail, keys: string[]) => {
      const savedServer = serverInputs(saved);
      const bases = { ...basesRef.current };
      for (const key of keys) {
        const value = savedServer[key];
        if (!value) continue;
        bases[key] = { base: value.value, lines: value.lines };
        form.setFieldValue(key, value.value);
      }
      basesRef.current = bases;
    };

    await runWrite(
      async () => {
        // Always re-read the latest channel state before each sub-request to avoid overwriting
        // parts we didn't write with a stale click-time snapshot (REQ-channel-019 M10, N6, S9).
        const cached = queryClient.getQueryData<ChannelDetail>(['channels', channelId]);
        let current = cached ?? channel;
        if (metadataKeys.length > 0) {
          current = await client.channels.update({ channelId, ...metadataPatch });
          confirm(current, metadataKeys);
          await applyUpdatedChannel(current);
        }
        if (valueKeys.length > 0) {
          const valuesResult = await client.channels.setFieldValues({
            channelId,
            level: 'channel',
            entityId: channelId,
            values: valuesPatch,
          });
          if (metadataKeys.length === 0) {
            // The values response carries no channel snapshot: re-read so the page shows the
            // server state, including parts another tab changed (REQ-channel-019 M11, S10).
            try {
              current = await client.channels.get({ channelId });
            } catch (refreshError) {
              // The write was confirmed; only the refresh failed. Show the confirmed values and
              // report the refresh failure, never a failed save (REQ-channel-019 M12, N8).
              const latest = queryClient.getQueryData<ChannelDetail>(['channels', channelId]);
              current = { ...(latest ?? channel), channelFieldValues: valuesResult.values };
              confirm(current, valueKeys.map(fieldInputKey));
              await applyUpdatedChannel(current);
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
          confirm(current, valueKeys.map(fieldInputKey));
          await applyUpdatedChannel(current);
        }
        return { refreshFailed: false, reason: '' };
      },
      {
        pending: 'Saving…',
        success: (result) =>
          result.refreshFailed ? `Saved, but refresh failed: ${result.reason}` : 'Saved',
        errorPrefix: 'Save failed',
      },
    );
  }

  const onSubmit = form.onSubmit(() => {
    void save();
  });

  /** True when at least one input's draft differs from the base it started from. */
  const hasDirtyDrafts = (): boolean => Object.values(inputsOf()).some(isDirty);

  /** Re-seeds every input from the channel as it stands, dropping every draft. */
  const reset = (): void => {
    if (!channel) return;
    applyInputs(syncInputs({}, channel, true));
  };

  return {
    inputProps: (key) => {
      // The form's own handlers: `onChange` takes the typed value, and focus/blur mark the field
      // touched. The input shows `draftOf` (the server value until a snapshot seeds the form), and
      // a refetch, a channel switch, or a confirmed save re-seed through the same `reset`.
      const props = form.getInputProps(key, { withError: false, withFocus: true });
      return {
        onChange: props.onChange as (event: unknown) => void,
        onFocus: props.onFocus as () => void,
        onBlur: props.onBlur as () => void,
      };
    },
    draftOf,
    changedElsewhere,
    onSubmit,
    save,
    isDirty: hasDirtyDrafts,
    reset,
  };
}
