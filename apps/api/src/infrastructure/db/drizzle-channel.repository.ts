import {
  NicheIdSchema,
  SalvageModeSchema,
  type CreateChannelInput,
  type FieldDefinition,
  type FieldDefinitionInput,
  type FieldLevel,
  type FieldValuePatch,
  type FieldValuesMap,
  type OutputPlan,
  type OutputType,
  type StepId,
} from '@aio/contract';
import { and, desc, eq } from 'drizzle-orm';
import {
  ChannelNotFoundError,
  CreateRequestTakenError,
  OutputPlanChangedError,
  FieldDefinitionsChangedError,
  type Channel,
} from '../../domain/channel.js';
import { mergeFieldDefinitions, mergeFieldValues, pruneStaleGivenTo } from '../../domain/custom-fields.js';
import type {
  ChannelMetadataPatch,
  ChannelRepository,
  OutputPlanIntent,
} from '../../domain/ports.js';
import type { AppDatabase } from './client.js';
import { channelsTable, customFieldValuesTable, type ChannelRow } from './schema.js';

function mapChannelRow(row: ChannelRow): Channel {
  return {
    id: row.id,
    name: row.name,
    niche: NicheIdSchema.parse(row.niche),
    description: row.description,
    language: row.language,
    outputPlan: {
      types: row.outputTypes ?? [],
      salvage: SalvageModeSchema.parse(row.salvage),
    },
    fieldDefinitions: row.fieldDefinitions ?? [],
    ...(row.createRequestId ? { createRequestId: row.createRequestId } : {}),
    ...(row.createPayload ? { createPayload: row.createPayload as CreateChannelInput } : {}),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * Deep equality where object key order carries no meaning and arrays keep their order
 * (design.md → Definitions → _Plan equality_).
 */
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

/** Checks if the output plan equals the given base plan. */
function outputPlanEquals(row: ChannelRow, base: OutputPlan): boolean {
  if (row.salvage !== base.salvage) return false;
  const storedTypes = (row.outputTypes ?? []) as Array<{
    id: string;
    name: string;
    kind: string;
    step: string;
    brief: string;
    checklist: string[];
    partChecklist: string[];
    approver: string;
    settings: Record<string, unknown>;
  }>;
  if (storedTypes.length !== base.types.length) return false;
  for (let i = 0; i < storedTypes.length; i += 1) {
    const a = storedTypes[i]!;
    const b = base.types[i]!;
    if (
      a.id !== b.id ||
      a.name !== b.name ||
      a.kind !== b.kind ||
      a.step !== b.step ||
      a.brief !== b.brief ||
      !deepEqual(a.checklist, b.checklist) ||
      !deepEqual(a.partChecklist, b.partChecklist) ||
      a.approver !== b.approver ||
      !deepEqual(a.settings ?? {}, b.settings ?? {})
    ) {
      return false;
    }
  }
  return true;
}

/** Normalizes a field definition for stable comparison (sorts givenTo, orders keys). */
function normalizeFieldDef(def: {
  key: string;
  label: string;
  level: string;
  kind: string;
  filledBy: string;
  instruction: string;
  givenTo: string[];
  removed: boolean;
}): {
  key: string;
  label: string;
  level: string;
  kind: string;
  filledBy: string;
  instruction: string;
  givenTo: string[];
  removed: boolean;
} {
  return {
    ...def,
    givenTo: [...def.givenTo].sort(),
  };
}

/** Checks if the field definitions of a level equal the given base definitions. */
function fieldDefinitionsLevelEquals(
  row: ChannelRow,
  level: FieldLevel,
  base: FieldDefinition[],
): boolean {
  const storedAll = (row.fieldDefinitions ?? []) as Array<{
    key: string;
    label: string;
    level: string;
    kind: string;
    filledBy: string;
    instruction: string;
    givenTo: string[];
    removed: boolean;
  }>;
  const stored = storedAll.filter((d) => d.level === level);
  if (stored.length !== base.length) return false;
  for (let i = 0; i < stored.length; i += 1) {
    const a = normalizeFieldDef(stored[i]!);
    const b = normalizeFieldDef(base[i]!);
    if (
      a.key !== b.key ||
      a.label !== b.label ||
      a.level !== b.level ||
      a.kind !== b.kind ||
      a.filledBy !== b.filledBy ||
      a.instruction !== b.instruction ||
      JSON.stringify(a.givenTo) !== JSON.stringify(b.givenTo) ||
      a.removed !== b.removed
    ) {
      return false;
    }
  }
  return true;
}

export class DrizzleChannelRepository implements ChannelRepository {
  constructor(private readonly db: AppDatabase) {}

  async create(channel: Channel): Promise<void> {
    const createPayload: CreateChannelInput | undefined = channel.createRequestId
      ? {
          name: channel.name,
          niche: channel.niche,
          description: channel.description,
          language: channel.language,
        }
      : undefined;

    const row = {
      id: channel.id,
      name: channel.name,
      niche: channel.niche,
      description: channel.description,
      language: channel.language,
      salvage: channel.outputPlan.salvage,
      outputTypes: channel.outputPlan.types,
      fieldDefinitions: channel.fieldDefinitions,
      createRequestId: channel.createRequestId ?? null,
      // jsonb object, never a JSON string (REQ-channel-021 M7).
      createPayload: createPayload ?? null,
      createdAt: channel.createdAt,
      updatedAt: channel.updatedAt,
    };
    const requestId = channel.createRequestId;
    if (!requestId) {
      await this.db.insert(channelsTable).values(row);
      return;
    }

    // ON CONFLICT DO NOTHING: a concurrent duplicate never surfaces a unique violation.
    // If the key's channel is deleted between the insert and the read, insert again.
    for (;;) {
      const inserted = await this.db
        .insert(channelsTable)
        .values(row)
        .onConflictDoNothing({ target: channelsTable.createRequestId })
        .returning({ id: channelsTable.id });
      if (inserted.length > 0) return;

      const existing = await this.db
        .select()
        .from(channelsTable)
        .where(eq(channelsTable.createRequestId, requestId))
        .limit(1);
      if (existing[0]) {
        throw new CreateRequestTakenError(requestId, mapChannelRow(existing[0]));
      }
    }
  }

  async findById(channelId: string): Promise<Channel | null> {
    const rows = await this.db
      .select()
      .from(channelsTable)
      .where(eq(channelsTable.id, channelId))
      .limit(1);

    const row = rows[0];
    return row ? mapChannelRow(row) : null;
  }

  async listAll(): Promise<Channel[]> {
    const rows = await this.db.select().from(channelsTable).orderBy(desc(channelsTable.createdAt));

    return rows.map(mapChannelRow);
  }

  /**
   * Metadata only, under the row lock: writes every field the patch names, also one equal to the
   * stored value, so the write that commits last decides it (REQ-channel-025 M2).
   */
  async update(patch: ChannelMetadataPatch): Promise<void> {
    await this.db.transaction(async (tx) => {
      const rows = await tx
        .select({ id: channelsTable.id })
        .from(channelsTable)
        .where(eq(channelsTable.id, patch.id))
        .for('update')
        .limit(1);
      if (!rows[0]) {
        throw new ChannelNotFoundError(patch.id);
      }

      const updates: {
        updatedAt: Date;
        name?: string;
        description?: string;
        language?: string;
      } = { updatedAt: patch.updatedAt };
      if (patch.name !== undefined) updates.name = patch.name;
      if (patch.description !== undefined) updates.description = patch.description;
      if (patch.language !== undefined) updates.language = patch.language;

      await tx.update(channelsTable).set(updates).where(eq(channelsTable.id, patch.id));
    });
  }

  /** Updates the output plan with compare-and-set on basePlan (REQ-channel-022). */
  async updateOutputPlan(
    channelId: string,
    plan: OutputPlanIntent,
    basePlan: OutputPlan,
    now: Date,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(channelsTable)
        .where(eq(channelsTable.id, channelId))
        .for('update')
        .limit(1);
      const row = rows[0];
      if (!row) {
        throw new ChannelNotFoundError(channelId);
      }
      if (!outputPlanEquals(row, basePlan)) {
        throw new OutputPlanChangedError(channelId);
      }

      // The plan write and the givenTo pruning are one step, computed from the locked state
      // (REQ-channel-020 M4, concurrency rule 3); there is no separate definitions write.
      // An omitted salvage is taken from the locked row (REQ-channel-025 M5).
      const prunedDefinitions = pruneStaleGivenTo(
        (row.fieldDefinitions ?? []) as FieldDefinition[],
        new Set(plan.types.map((t) => t.id)),
      );

      await tx
        .update(channelsTable)
        .set({
          salvage: plan.salvage ?? SalvageModeSchema.parse(row.salvage),
          outputTypes: plan.types as OutputType[],
          fieldDefinitions: prunedDefinitions,
          updatedAt: now,
        })
        .where(eq(channelsTable.id, channelId));
    });
  }

  /** Atomically toggles a step's review mode inside the row lock (REQ-channel-016.S7). */
  async setStepReview(
    channelId: string,
    step: StepId,
    mode: 'owner' | 'auto',
    now: Date,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(channelsTable)
        .where(eq(channelsTable.id, channelId))
        .for('update')
        .limit(1);
      const row = rows[0];
      if (!row) {
        throw new ChannelNotFoundError(channelId);
      }

      const storedTypes = (row.outputTypes ?? []) as Array<{
        id: string;
        name: string;
        kind: string;
        step: string;
        brief: string;
        checklist: string[];
        partChecklist: string[];
        approver: string;
        settings: Record<string, unknown>;
      }>;

      const nextApprover = mode === 'owner' ? 'owner' : 'agent';
      const mergedTypes = storedTypes.map((t) =>
        t.step === step ? { ...t, approver: nextApprover } : t,
      );

      await tx
        .update(channelsTable)
        .set({
          outputTypes: mergedTypes as OutputType[],
          updatedAt: now,
        })
        .where(eq(channelsTable.id, channelId));
    });
  }

  /**
   * Compare-and-set on `baseDefinitions`, then validates, prunes and slugs the request's
   * definitions against the locked plan and definitions, all in one locked transaction
   * (REQ-channel-023, REQ-channel-025 M3).
   */
  async updateFieldDefinitions(
    channelId: string,
    level: FieldLevel,
    definitions: FieldDefinitionInput[],
    baseDefinitions: FieldDefinition[],
    now: Date,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(channelsTable)
        .where(eq(channelsTable.id, channelId))
        .for('update')
        .limit(1);
      const row = rows[0];
      if (!row) {
        throw new ChannelNotFoundError(channelId);
      }
      if (!fieldDefinitionsLevelEquals(row, level, baseDefinitions)) {
        throw new FieldDefinitionsChangedError(channelId);
      }

      // An entry that carries `removed: true` is not in the active list: it counts as omitted
      // (design.md → Repository port). New keys are slugged against every locked key, and
      // `givenTo` is validated and pruned against the locked plan.
      const active = definitions
        .filter((d) => (d as { removed?: boolean }).removed !== true)
        .map((d) => ({ ...d }));
      const validOutputTypeIds = new Set(
        ((row.outputTypes ?? []) as OutputType[]).map((t) => t.id),
      );
      const merged = mergeFieldDefinitions(
        (row.fieldDefinitions ?? []) as FieldDefinition[],
        level,
        active,
        validOutputTypeIds,
      );

      await tx
        .update(channelsTable)
        .set({
          fieldDefinitions: merged,
          updatedAt: now,
        })
        .where(eq(channelsTable.id, channelId));
    });
  }

  async delete(channelId: string): Promise<boolean> {
    const deleted = await this.db
      .delete(channelsTable)
      .where(eq(channelsTable.id, channelId))
      .returning({ id: channelsTable.id });

    return deleted.length > 0;
  }

  async getFieldValues(
    channelId: string,
    level: FieldLevel,
    entityId: string,
  ): Promise<FieldValuesMap> {
    const rows = await this.db
      .select({ values: customFieldValuesTable.values })
      .from(customFieldValuesTable)
      .where(
        and(
          eq(customFieldValuesTable.channelId, channelId),
          eq(customFieldValuesTable.entityLevel, level),
          eq(customFieldValuesTable.entityId, entityId),
        ),
      )
      .limit(1);

    return rows[0]?.values ?? {};
  }

  async setFieldValues(
    channelId: string,
    level: FieldLevel,
    entityId: string,
    patch: FieldValuePatch,
    now: Date,
    recordId: string,
  ): Promise<FieldValuesMap> {
    let result: FieldValuesMap = {};
    await this.db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(channelsTable)
        .where(eq(channelsTable.id, channelId))
        .for('update')
        .limit(1);
      const row = rows[0];
      if (!row) {
        throw new ChannelNotFoundError(channelId);
      }

      // Keys and kinds are checked against the locked active definitions; any error rejects the
      // whole patch before anything is written (REQ-channel-025 M4).
      mergeFieldValues((row.fieldDefinitions ?? []) as FieldDefinition[], level, {}, patch);

      // Read current values inside the lock, then merge with the patch
      const currentRows = await tx
        .select({ values: customFieldValuesTable.values })
        .from(customFieldValuesTable)
        .where(
          and(
            eq(customFieldValuesTable.channelId, channelId),
            eq(customFieldValuesTable.entityLevel, level),
            eq(customFieldValuesTable.entityId, entityId),
          ),
        )
        .limit(1);

      // Only the patch keys are written; `null` deletes a key (design.md → Definitions → _Value patch_).
      const storedValues: FieldValuesMap = { ...(currentRows[0]?.values ?? {}) };
      for (const [key, value] of Object.entries(patch)) {
        if (value === null) delete storedValues[key];
        else storedValues[key] = value;
      }
      result = storedValues;

      await tx
        .insert(customFieldValuesTable)
        .values({
          id: recordId,
          channelId,
          entityLevel: level,
          entityId,
          values: storedValues,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [
            customFieldValuesTable.channelId,
            customFieldValuesTable.entityLevel,
            customFieldValuesTable.entityId,
          ],
          set: { values: storedValues, updatedAt: now },
        });
    });
    return result;
  }
}
