import { isDeepStrictEqual } from 'node:util';
import {
  slugFieldKey,
  type FieldDefinition,
  type FieldDefinitionInput,
  type FieldLevel,
  type FieldValue,
  type FieldValuePatch,
  type FieldValuesMap,
} from '@aio/contract';
import {
  FieldOwnerOnlyError,
  InvalidFieldDefinitionError,
  InvalidFieldValueError,
  type Channel,
} from './channel.js';

export { slugFieldKey } from '@aio/contract';

/** Normalizes a field definition for stable CAS comparison (`givenTo` is compared as a set). */
export function normalizeFieldDef(def: FieldDefinition): FieldDefinition {
  return {
    key: def.key,
    label: def.label,
    level: def.level,
    kind: def.kind,
    filledBy: def.filledBy,
    instruction: def.instruction,
    givenTo: [...new Set(def.givenTo)].sort(),
    removed: def.removed,
  };
}

/**
 * Compare-and-set _Level equality_ (design.md → Definitions): the definitions of `level` match
 * `base` in order, with `givenTo` compared as a set.
 */
export function fieldDefinitionsLevelEquals(
  storedAll: readonly FieldDefinition[],
  level: FieldLevel,
  base: readonly FieldDefinition[],
): boolean {
  const stored = storedAll.filter((d) => d.level === level);
  if (stored.length !== base.length) {
    return false;
  }
  for (let i = 0; i < stored.length; i += 1) {
    if (!isDeepStrictEqual(normalizeFieldDef(stored[i]!), normalizeFieldDef(base[i]!))) {
      return false;
    }
  }
  return true;
}

export function pruneStaleGivenTo(
  definitions: readonly FieldDefinition[],
  validOutputTypeIds: ReadonlySet<string>,
): FieldDefinition[] {
  return definitions.map((def) => {
    const givenTo = def.givenTo.filter((id) => validOutputTypeIds.has(id));
    // A field given only to outputs that are now gone must not widen to "given to all"
    // (givenTo: []): it is soft-removed instead, keeping its values (REQ-channel-020 N1).
    const lostAllTargets = def.givenTo.length > 0 && givenTo.length === 0;
    return { ...def, givenTo, removed: def.removed || lostAllTargets };
  });
}

export function mergeFieldDefinitions(
  existingAll: readonly FieldDefinition[],
  level: FieldLevel,
  incoming: readonly FieldDefinitionInput[],
  validOutputTypeIds: ReadonlySet<string>,
): FieldDefinition[] {
  const otherLevels = existingAll.filter((d) => d.level !== level);
  const existingForLevel = new Map(
    existingAll.filter((d) => d.level === level).map((d) => [d.key, d]),
  );

  const listedKeys = new Set<string>();
  for (const def of incoming) {
    if (def.key) {
      if (listedKeys.has(def.key)) {
        throw new InvalidFieldDefinitionError(`Field ${def.key} listed twice`);
      }
      listedKeys.add(def.key);
    }
  }

  for (const def of incoming) {
    if (level === 'channel' && def.filledBy === 'ai') {
      throw new InvalidFieldDefinitionError('Channel fields are filled by you');
    }
    const existingDef = def.key ? existingForLevel.get(def.key) : undefined;
    for (const outputTypeId of def.givenTo) {
      if (!validOutputTypeIds.has(outputTypeId) && !existingDef?.givenTo.includes(outputTypeId)) {
        throw new InvalidFieldDefinitionError(`No output ${outputTypeId}`);
      }
    }
  }

  const takenKeys = new Set(existingAll.map((d) => d.key));
  const incomingKeys = new Set<string>();
  const nextForLevel: FieldDefinition[] = [];

  for (const def of incoming) {
    let key: string;
    if (def.key && existingForLevel.has(def.key)) {
      key = def.key;
    } else if (def.key && !takenKeys.has(def.key)) {
      key = def.key;
      takenKeys.add(key);
    } else {
      key = slugFieldKey(def.label, takenKeys);
      takenKeys.add(key);
    }

    incomingKeys.add(key);
    nextForLevel.push({
      key,
      label: def.label.trim(),
      level,
      kind: def.kind,
      filledBy: def.filledBy,
      instruction: def.instruction,
      givenTo: def.givenTo.filter((id) => validOutputTypeIds.has(id)),
      removed: false,
    });
  }

  for (const existing of existingForLevel.values()) {
    if (!incomingKeys.has(existing.key)) {
      nextForLevel.push({
        ...existing,
        givenTo: existing.givenTo.filter((id) => validOutputTypeIds.has(id)),
        removed: true,
      });
    }
  }

  return [...otherLevels, ...nextForLevel];
}

export function assertFieldWriteAllowed(
  definitions: readonly FieldDefinition[],
  level: FieldLevel,
  patch: FieldValuePatch,
  actor: 'owner' | 'agent',
): void {
  if (actor === 'owner') return;
  const ownerKeys = new Set(
    definitions
      .filter((d) => d.level === level && !d.removed && d.filledBy === 'owner')
      .map((d) => d.key),
  );
  const keys = Object.keys(patch).filter((key) => ownerKeys.has(key));
  if (keys.length > 0) throw new FieldOwnerOnlyError(keys);
}

export function mergeFieldValues(
  definitions: readonly FieldDefinition[],
  level: FieldLevel,
  existingValues: FieldValuesMap,
  patch: FieldValuePatch,
  options?: { actor: 'owner' | 'agent' },
): FieldValuesMap {
  assertFieldWriteAllowed(definitions, level, patch, options?.actor ?? 'owner');
  const activeDefs = new Map(
    definitions.filter((d) => d.level === level && !d.removed).map((d) => [d.key, d]),
  );

  const next: FieldValuesMap = { ...existingValues };

  for (const [key, value] of Object.entries(patch)) {
    const def = activeDefs.get(key);
    if (!def) {
      throw new InvalidFieldValueError(`No field ${key}`);
    }

    if (value === null) {
      delete next[key];
      continue;
    }

    if (def.kind === 'text') {
      if (typeof value !== 'string') {
        throw new InvalidFieldValueError(`${def.label} takes text`);
      }
      next[key] = value;
    } else {
      if (!Array.isArray(value) || !value.every((entry) => typeof entry === 'string')) {
        throw new InvalidFieldValueError(`${def.label} takes lines`);
      }
      next[key] = [...value];
    }
  }

  return next;
}

export function formatChannelBrief(
  channel: Pick<Channel, 'name' | 'niche' | 'language' | 'description'>,
): Record<string, string> {
  const brief: Record<string, string> = {};
  const entries: Array<[string, string]> = [
    ['name', channel.name],
    ['niche', channel.niche],
    ['language', channel.language],
    ['description', channel.description],
  ];

  for (const [key, val] of entries) {
    const trimmed = val.trim();
    if (trimmed.length > 0) {
      brief[key] = trimmed;
    }
  }

  return brief;
}

export function projectGivenCustomFields(
  definitions: readonly FieldDefinition[],
  level: FieldLevel,
  values: FieldValuesMap,
  outputTypeIds: readonly string[],
): Record<string, FieldValue> | undefined {
  const targetIds = new Set(outputTypeIds);
  const projected: Record<string, FieldValue> = {};

  for (const def of definitions) {
    if (def.level !== level || def.removed) {
      continue;
    }
    if (def.givenTo.length > 0 && !def.givenTo.some((id) => targetIds.has(id))) {
      continue;
    }

    const value = values[def.key];
    if (value === undefined) {
      continue;
    }
    if (typeof value === 'string' && value.trim().length === 0) {
      continue;
    }
    if (Array.isArray(value) && value.filter((line) => line.trim().length > 0).length === 0) {
      continue;
    }

    projected[def.label] = Array.isArray(value) ? [...value] : value;
  }

  return Object.keys(projected).length > 0 ? projected : undefined;
}

export function projectScopedCustomFields(
  definitions: readonly FieldDefinition[],
  seriesValues: FieldValuesMap,
  channelValues: FieldValuesMap,
  outputTypeId: string,
): Record<string, string> {
  const projected: Record<string, string> = {};

  for (const def of definitions) {
    if (def.removed) continue;
    if (!def.givenTo.includes(outputTypeId)) continue;

    const source =
      def.level === 'series' ? seriesValues : def.level === 'channel' ? channelValues : undefined;
    if (!source) continue;

    const raw = source[def.key];
    if (raw === undefined) continue;

    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (trimmed.length > 0) {
        projected[def.key] = trimmed;
      }
    } else if (Array.isArray(raw)) {
      const nonEmpty = raw.map((line) => line.trim()).filter((line) => line.length > 0);
      if (nonEmpty.length > 0) {
        projected[def.key] = nonEmpty.join('\n');
      }
    }
  }

  return projected;
}
