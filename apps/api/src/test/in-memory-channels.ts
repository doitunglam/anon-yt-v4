import type {
  FieldDefinition,
  FieldDefinitionInput,
  FieldLevel,
  FieldValuePatch,
  FieldValuesMap,
  OutputPlan,
  OutputType,
  SalvageMode,
  StepId,
} from '@aio/contract';
import { ChannelsService } from '../application/channels.service.js';
import {
  ChannelNotFoundError,
  FieldDefinitionsChangedError,
  OutputPlanChangedError,
  type Channel,
} from '../domain/channel.js';
import {
  mergeFieldDefinitions,
  mergeFieldValues,
  pruneStaleGivenTo,
} from '../domain/custom-fields.js';
import type { ChannelRepository, Clock, EntityIdGenerator } from '../domain/ports.js';

/**
 * In-memory ChannelRepository with the same semantics as the Drizzle one (REQ-channel-024,
 * design.md → Repository port). Every write method is implemented, none is optional, and
 * there is no fallback path:
 * - each write is one atomic step (no `await` between its read and its write), which is what
 *   the row lock gives the Drizzle repository;
 * - `updateOutputPlan` is compare-and-set on the required `basePlan` (_Plan equality_),
 *   replaces the plan exactly and prunes `givenTo` of the definitions as they are at that
 *   moment, in the same step (REQ-channel-020 M4);
 * - `updateFieldDefinitions` is compare-and-set on the required `baseDefinitions`
 *   (_Level equality_, `givenTo` compared as a set) and replaces exactly that level;
 * - `setFieldValues` merges only the keys of the patch into the stored map, `null` deletes,
 *   and returns the stored map after the write;
 * - `update` writes every metadata field its patch names, also one equal to the stored value;
 * - a write on a missing channel throws `ChannelNotFoundError`; cascade on delete.
 * Round 4 (REQ-channel-025, design.md → Concurrency rule 5): every write method takes only the
 * caller's _intent_ and reads, validates and derives from the stored ("locked") channel in the
 * same step: an omitted salvage comes from the stored plan; `givenTo` is validated and pruned
 * against the stored plan and new keys are slugged against every stored key
 * (`mergeFieldDefinitions`); value patches are validated against the stored active definitions
 * (`mergeFieldValues`).
 * Races are tested against Postgres (see pg-test-db.ts).
 */

/** The metadata patch of `update` (design.md → Repository port). */
export interface ChannelMetadataPatch {
  id: string;
  name?: string;
  description?: string;
  language?: string;
  updatedAt: Date;
}

/** The plan intent of `updateOutputPlan`: `salvage` absent means "keep the stored one". */
export interface OutputPlanIntent {
  types: OutputType[];
  salvage?: SalvageMode;
}

/** Deep equality; object keys compared as a set (key order carries no meaning), arrays in order. */
function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, i) => deepEqual(item, b[i]));
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a as object);
    const kb = Object.keys(b as object);
    if (ka.length !== kb.length) return false;
    return ka.every(
      (k) =>
        Object.prototype.hasOwnProperty.call(b, k) &&
        deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]),
    );
  }
  return false;
}

/** _Plan equality_ (design.md → Definitions). */
export function planEquals(stored: OutputPlan, base: OutputPlan): boolean {
  if (stored.salvage !== base.salvage || stored.types.length !== base.types.length) return false;
  return stored.types.every((s, i) => {
    const b = base.types[i]!;
    return (
      s.id === b.id &&
      s.name === b.name &&
      s.kind === b.kind &&
      s.step === b.step &&
      s.brief === b.brief &&
      deepEqual(s.checklist, b.checklist) &&
      deepEqual(s.partChecklist, b.partChecklist) &&
      s.approver === b.approver &&
      deepEqual(s.settings ?? {}, b.settings ?? {})
    );
  });
}

const sameSet = (a: readonly string[], b: readonly string[]) => {
  const sa = new Set(a);
  const sb = new Set(b);
  return sa.size === sb.size && [...sa].every((x) => sb.has(x));
};

/** _Level equality_ (design.md → Definitions): `givenTo` is a set. */
export function levelEquals(
  storedAll: readonly FieldDefinition[],
  level: FieldLevel,
  base: readonly FieldDefinition[],
): boolean {
  const stored = storedAll.filter((d) => d.level === level);
  const baseLevel = base.filter((d) => d.level === level);
  if (stored.length !== base.length || baseLevel.length !== base.length) return false;
  return stored.every((s, i) => {
    const b = base[i]!;
    return (
      s.key === b.key &&
      s.label === b.label &&
      s.level === b.level &&
      s.kind === b.kind &&
      s.filledBy === b.filledBy &&
      s.instruction === b.instruction &&
      sameSet(s.givenTo, b.givenTo) &&
      s.removed === b.removed
    );
  });
}

export function createInMemoryChannels() {
  const channels = new Map<string, Channel>();
  const fieldValues = new Map<string, FieldValuesMap>();
  const fvKey = (channelId: string, level: FieldLevel, entityId: string) =>
    `${channelId}:${level}:${entityId}`;

  /** The stored channel itself (the "locked row"); throws when it is gone. */
  const locked = (channelId: string): Channel => {
    const ch = channels.get(channelId);
    if (!ch) throw new ChannelNotFoundError(channelId);
    return ch;
  };

  const repository = {
    async create(channel: Channel): Promise<void> {
      channels.set(channel.id, structuredClone(channel));
    },
    async findById(channelId: string): Promise<Channel | null> {
      const ch = channels.get(channelId);
      return ch ? structuredClone(ch) : null;
    },
    async listAll(): Promise<Channel[]> {
      return Array.from(channels.values()).map((ch) => structuredClone(ch));
    },
    /** Metadata only: writes every field the patch names (REQ-channel-025 M2), nothing else. */
    async update(patch: ChannelMetadataPatch): Promise<void> {
      const ch = locked(patch.id);
      if (patch.name !== undefined) ch.name = patch.name;
      if (patch.description !== undefined) ch.description = patch.description;
      if (patch.language !== undefined) ch.language = patch.language;
      ch.updatedAt = new Date(patch.updatedAt);
    },
    async updateOutputPlan(
      channelId: string,
      plan: OutputPlanIntent,
      basePlan: OutputPlan | undefined,
      now: Date,
    ): Promise<void> {
      const ch = locked(channelId);
      if (!basePlan) {
        throw new Error('basePlan is required: there is no unconditional plan replace');
      }
      if (!planEquals(ch.outputPlan, basePlan)) throw new OutputPlanChangedError(channelId);
      // An omitted salvage is taken from the stored ("locked") plan (REQ-channel-025 M5).
      const nextPlan: OutputPlan = {
        types: plan.types,
        salvage: plan.salvage ?? ch.outputPlan.salvage,
      };
      ch.outputPlan = structuredClone(nextPlan);
      // Pruning in the same step, from the definitions as they are now (REQ-channel-020 M4).
      ch.fieldDefinitions = pruneStaleGivenTo(
        ch.fieldDefinitions,
        new Set(nextPlan.types.map((t) => t.id)),
      );
      ch.updatedAt = new Date(now);
    },
    async setStepReview(
      channelId: string,
      step: StepId,
      mode: 'owner' | 'auto',
      now: Date,
    ): Promise<void> {
      const ch = locked(channelId);
      const approver = mode === 'owner' ? 'owner' : 'agent';
      ch.outputPlan.types = ch.outputPlan.types.map((t) =>
        t.step === step ? { ...t, approver } : t,
      );
      ch.updatedAt = new Date(now);
    },
    async updateFieldDefinitions(
      channelId: string,
      level: FieldLevel,
      definitions: readonly (FieldDefinitionInput & { level?: FieldLevel; removed?: boolean })[],
      baseDefinitions: FieldDefinition[] | undefined,
      now: Date,
    ): Promise<void> {
      const ch = locked(channelId);
      if (!baseDefinitions) {
        throw new Error('baseDefinitions is required: there is no unconditional definitions write');
      }
      if (definitions.some((d) => d.level !== undefined && d.level !== level)) {
        throw new Error(`A definitions write replaces one level only (${level})`);
      }
      if (!levelEquals(ch.fieldDefinitions, level, baseDefinitions)) {
        throw new FieldDefinitionsChangedError(channelId);
      }
      // Validated, pruned and slugged against the stored ("locked") plan and definitions
      // (REQ-channel-025 M3). An entry marked removed is not in the active list: it counts as
      // omitted (design.md → Repository port).
      const active: FieldDefinitionInput[] = definitions
        .filter((d) => d.removed !== true)
        .map((d) => ({
          ...(d.key !== undefined ? { key: d.key } : {}),
          label: d.label,
          kind: d.kind,
          filledBy: d.filledBy,
          instruction: d.instruction,
          givenTo: [...d.givenTo],
        }));
      ch.fieldDefinitions = structuredClone(
        mergeFieldDefinitions(
          ch.fieldDefinitions,
          level,
          active,
          new Set(ch.outputPlan.types.map((t) => t.id)),
        ),
      );
      ch.updatedAt = new Date(now);
    },
    async delete(channelId: string): Promise<boolean> {
      const existed = channels.delete(channelId);
      for (const key of Array.from(fieldValues.keys())) {
        if (key.startsWith(`${channelId}:`)) fieldValues.delete(key);
      }
      return existed;
    },
    async getFieldValues(
      channelId: string,
      level: FieldLevel,
      entityId: string,
    ): Promise<FieldValuesMap> {
      return structuredClone(fieldValues.get(fvKey(channelId, level, entityId)) ?? {});
    },
    /** Merges only the patch keys into the stored map; `null` deletes; returns the stored map. */
    async setFieldValues(
      channelId: string,
      level: FieldLevel,
      entityId: string,
      patch: FieldValuePatch,
      _now: Date,
      _recordId: string,
    ): Promise<FieldValuesMap> {
      const ch = locked(channelId);
      // Keys and kinds are checked against the stored ("locked") active definitions; any error
      // rejects the whole patch (REQ-channel-025 M4).
      mergeFieldValues(ch.fieldDefinitions, level, {}, patch);
      const key = fvKey(channelId, level, entityId);
      const stored: FieldValuesMap = { ...(fieldValues.get(key) ?? {}) };
      for (const [k, v] of Object.entries(patch)) {
        if (v === null) delete stored[k];
        else stored[k] = structuredClone(v);
      }
      fieldValues.set(key, stored);
      return structuredClone(stored);
    },
  };
  const channelRepository: ChannelRepository = {
    ...repository,
    // The required port returns the stored map after the write (design.md → Repository port).
    // The cast only bridges the return type until ports.ts declares it; parameters are checked.
    setFieldValues: repository.setFieldValues as unknown as ChannelRepository['setFieldValues'],
  };

  let idSeq = 0;
  const idGenerator: EntityIdGenerator = { nextId: () => `id_${++idSeq}` };
  let currentTime = new Date('2026-11-29T10:00:00.000Z');
  const clock: Clock = { now: () => new Date(currentTime) };
  const advanceTime = (ms: number) => {
    currentTime = new Date(currentTime.getTime() + ms);
  };

  const service = new ChannelsService({ channelRepository, idGenerator, clock });
  return { service, channels, fieldValues, channelRepository, advanceTime };
}
