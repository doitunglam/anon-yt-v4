import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ChannelDetail,
  FieldDefinitionInput,
  FieldLevel,
  ListPresetsOutput,
  PresetField,
} from '@aio/contract';
import { useApi } from '../../shared/api';

/** The niche's preset definitions that `Add preset fields` would add or restore, per level. */
export type PresetFieldsByLevel = Record<FieldLevel, FieldDefinitionInput[]>;

/**
 * One level's definitions as the `Add preset fields` save sends them: the level's active
 * definitions plus the missing preset ones (`REQ-channel-031` M3). The whole action is one write
 * path call, so several levels still answer with one pending→success/error toast.
 */
export interface PresetFieldSave {
  level: FieldLevel;
  definitions: FieldDefinitionInput[];
}

/** Nothing to add on any level: the channel already shows every preset definition. */
const NO_ADDITIONS: PresetFieldsByLevel = { channel: [], series: [], episode: [] };

/** The query the presets endpoint is cached under; the detail page reads it too. */
const PRESETS_QUERY_KEY = ['channels', 'presets'] as const;

export interface PresetFieldAdditions {
  /** The definitions `Add preset fields` adds, per level, in the preset's own order. */
  byLevel: PresetFieldsByLevel;
  /** True only once the niche's presets are known and at least one definition is missing. */
  any: boolean;
  /** True once the niche's presets are known, so `known && !any` means "nothing is missing". */
  known: boolean;
  /** The same additions, awaited by the action so a click before the read settles still works. */
  load: () => Promise<PresetFieldsByLevel>;
}

/** A preset definition as the definitions payload sends it, scoped to the outputs in the plan. */
function presetInput(field: PresetField, validOutputIds: Set<string>): FieldDefinitionInput {
  return {
    key: field.key,
    label: field.label,
    kind: field.kind,
    filledBy: field.filledBy,
    instruction: field.instruction,
    givenTo: field.givenTo.filter((id) => validOutputIds.has(id)),
  };
}

/**
 * The preset definitions the channel is missing (`REQ-channel-031` M3, N1).
 *
 * A preset field whose `key` is already active is left out, so a save never lists one key twice and
 * never duplicates a definition. A preset field whose `key` is stored but soft-removed is restored
 * from the definition the channel kept: the owner's label, kind, instruction and output scoping
 * come back with the values they preserved, and the preset's key is never re-slugged into a second
 * definition. Only a key the channel has not stored at all is added from the preset itself.
 */
export function missingPresetFields(
  channel: ChannelDetail,
  presetFields: readonly PresetField[],
): PresetFieldsByLevel {
  const validOutputIds = new Set(channel.outputPlan.types.map((type) => type.id));
  const result: PresetFieldsByLevel = { channel: [], series: [], episode: [] };

  for (const field of presetFields) {
    // Keys are unique across a channel's levels (`REQ-channel-009` M1), so a key the channel
    // already stores anywhere is never re-added: an active one needs nothing, and one stored at
    // another level would be slugged into a second key rather than duplicated (`N1`).
    const stored = channel.fieldDefinitions.find((definition) => definition.key === field.key);
    if (stored) {
      if (!stored.removed || stored.level !== field.level) continue;
      result[field.level].push({
        key: stored.key,
        label: stored.label,
        kind: stored.kind,
        filledBy: stored.filledBy,
        instruction: stored.instruction,
        givenTo: stored.givenTo.filter((id) => validOutputIds.has(id)),
      });
      continue;
    }
    result[field.level].push(presetInput(field, validOutputIds));
  }

  return result;
}

/** The niche's preset fields from one presets answer, or `null` when it names no such niche. */
function presetFieldsOf(
  presets: ListPresetsOutput | undefined,
  channel: ChannelDetail,
): readonly PresetField[] | null {
  return presets?.presets.find((entry) => entry.id === channel.niche)?.fields ?? null;
}

/**
 * The niche's custom-field preset, compared with what the channel shows (`REQ-channel-031`).
 *
 * The presets endpoint is the page's own read (`['channels', 'presets']`), so this hook shares one
 * request with the detail page instead of fetching the same metadata twice. The modal's content
 * mounts when it opens, so `load` reads the presets on demand: a click that arrives before the
 * query settles still adds the right definitions, while `Add preset fields` disables itself only
 * once the presets are known and nothing is missing.
 */
export function usePresetFields(channel: ChannelDetail): PresetFieldAdditions {
  const { client } = useApi();
  const queryClient = useQueryClient();
  const presetsQuery = useQuery({
    queryKey: PRESETS_QUERY_KEY,
    queryFn: () => client.channels.listPresets(),
  });

  const presetFields = presetFieldsOf(presetsQuery.data, channel);
  const byLevel = presetFields ? missingPresetFields(channel, presetFields) : NO_ADDITIONS;

  const load = useCallback(async (): Promise<PresetFieldsByLevel> => {
    const presets = await queryClient.ensureQueryData<ListPresetsOutput>({
      queryKey: PRESETS_QUERY_KEY,
      queryFn: () => client.channels.listPresets(),
    });
    const fields = presetFieldsOf(presets, channel);
    return fields ? missingPresetFields(channel, fields) : NO_ADDITIONS;
  }, [channel, client, queryClient]);

  return {
    byLevel,
    any:
      presetFields !== null &&
      byLevel.channel.length + byLevel.series.length + byLevel.episode.length > 0,
    known: presetsQuery.isSuccess,
    load,
  };
}
