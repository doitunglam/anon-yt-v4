import type {
  FieldDefinition,
  FieldLevel,
  FieldValuePatch,
  FieldValuesMap,
  OutputPlan,
  StepId,
} from '@aio/contract';
import { ChannelsService } from '../application/channels.service.js';
import {
  ChannelNotFoundError,
  FieldDefinitionsChangedError,
  OutputPlanChangedError,
  type Channel,
} from '../domain/channel.js';
import { pruneStaleGivenTo } from '../domain/custom-fields.js';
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
 * - `update` writes only the metadata fields that differ between `next` and `expected`;
 * - a write on a missing channel throws `ChannelNotFoundError`; cascade on delete.
 * Races are tested against Postgres (see pg-test-db.ts).
 */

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
    /** Metadata only: writes the fields where `next` differs from `expected`, nothing else. */
    async update(next: Channel, expected: Channel): Promise<void> {
      const ch = locked(next.id);
      let changed = false;
      if (next.name !== expected.name) {
        ch.name = next.name;
        changed = true;
      }
      if (next.description !== expected.description) {
        ch.description = next.description;
        changed = true;
      }
      if (next.language !== expected.language) {
        ch.language = next.language;
        changed = true;
      }
      if (changed) ch.updatedAt = new Date(next.updatedAt);
    },
    async updateOutputPlan(
      channelId: string,
      nextPlan: OutputPlan,
      basePlan: OutputPlan | undefined,
      now: Date,
    ): Promise<void> {
      const ch = locked(channelId);
      if (!basePlan) {
        throw new Error('basePlan is required: there is no unconditional plan replace');
      }
      if (!planEquals(ch.outputPlan, basePlan)) throw new OutputPlanChangedError(channelId);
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
      nextDefinitions: FieldDefinition[],
      baseDefinitions: FieldDefinition[] | undefined,
      now: Date,
    ): Promise<void> {
      const ch = locked(channelId);
      if (!baseDefinitions) {
        throw new Error('baseDefinitions is required: there is no unconditional definitions write');
      }
      if (nextDefinitions.some((d) => d.level !== level)) {
        throw new Error(`A definitions write replaces one level only (${level})`);
      }
      if (!levelEquals(ch.fieldDefinitions, level, baseDefinitions)) {
        throw new FieldDefinitionsChangedError(channelId);
      }
      ch.fieldDefinitions = [
        ...ch.fieldDefinitions.filter((d) => d.level !== level),
        ...structuredClone(nextDefinitions),
      ];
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
      locked(channelId);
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
