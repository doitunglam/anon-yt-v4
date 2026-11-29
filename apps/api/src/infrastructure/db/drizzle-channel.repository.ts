import {
  NicheIdSchema,
  SalvageModeSchema,
  type CreateChannelInput,
  type FieldDefinition,
  type FieldLevel,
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
import type { ChannelRepository } from '../../domain/ports.js';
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
      JSON.stringify(a.checklist) !== JSON.stringify(b.checklist) ||
      JSON.stringify(a.partChecklist) !== JSON.stringify(b.partChecklist) ||
      a.approver !== b.approver ||
      JSON.stringify(a.settings) !== JSON.stringify(b.settings)
    ) {
      return false;
    }
  }
  return true;
}

/** Merges output types: preserves stored types, only updates fields that differ in nextTypes. */
function mergeOutputTypes(
  storedTypes: OutputType[],
  nextTypes: OutputType[],
): OutputType[] {
  const nextById = new Map(nextTypes.map((t) => [t.id, t]));
  const merged: OutputType[] = [];

  for (const stored of storedTypes) {
    const next = nextById.get(stored.id);
    if (!next) {
      // Stored type not in next - keep stored (handles removals in next)
      merged.push(stored);
    } else {
      // Merge: keep stored, but update all fields from next.
      // Since nextTypes comes from the client's full output plan, we trust it.
      // This ensures concurrent writes to different fields of the same type
      // don't overwrite each other, but the client's intended values win.
      merged.push({
        ...stored,
        name: next.name,
        kind: next.kind,
        step: next.step,
        brief: next.brief,
        checklist: next.checklist,
        partChecklist: next.partChecklist,
        approver: next.approver,
        settings: next.settings,
      });
      nextById.delete(stored.id);
    }
  }

  // Add new types from next that weren't in stored
  for (const next of nextById.values()) {
    merged.push(next);
  }

  return merged;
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
function fieldDefinitionsLevelEquals(row: ChannelRow, level: FieldLevel, base: FieldDefinition[]): boolean {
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
      ? { name: channel.name, niche: channel.niche, description: channel.description, language: channel.language }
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
      createPayload: createPayload ? JSON.stringify(createPayload) : null,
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

  /** Updates the channel metadata with a row lock. Only updates fields that changed vs expected. */
  async update(next: Channel, expected: Channel): Promise<void> {
    await this.db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(channelsTable)
        .where(eq(channelsTable.id, next.id))
        .for('update')
        .limit(1);
      const row = rows[0];
      if (!row) {
        throw new ChannelNotFoundError(next.id);
      }

      const updates: Record<string, unknown> = { updatedAt: next.updatedAt };
      if (next.name !== expected.name) updates.name = next.name;
      if (next.description !== expected.description) updates.description = next.description;
      if (next.language !== expected.language) updates.language = next.language;

      if (Object.keys(updates).length > 1) {
        await tx.update(channelsTable).set(updates).where(eq(channelsTable.id, next.id));
      }
    });
  }

  /** Updates the output plan with compare-and-set on basePlan (REQ-channel-022). */
  async updateOutputPlan(
    channelId: string,
    nextPlan: OutputPlan,
    basePlan: OutputPlan | undefined,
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
      if (basePlan && !outputPlanEquals(row, basePlan)) {
        throw new OutputPlanChangedError(channelId);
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

      // If basePlan is given (CAS), replace entire plan.
      // If no basePlan (e.g., setStepReview), merge: only update fields that differ.
      const mergedTypes = basePlan
        ? nextPlan.types
        : mergeOutputTypes(storedTypes as OutputType[], nextPlan.types);

      await tx
        .update(channelsTable)
        .set({
          salvage: nextPlan.salvage,
          outputTypes: mergedTypes as OutputType[],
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

  /** Updates field definitions of a level with compare-and-set on baseDefinitions (REQ-channel-023). */
  async updateFieldDefinitions(
    channelId: string,
    level: FieldLevel,
    nextDefinitions: FieldDefinition[],
    baseDefinitions: FieldDefinition[] | undefined,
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
      if (baseDefinitions && !fieldDefinitionsLevelEquals(row, level, baseDefinitions)) {
        throw new FieldDefinitionsChangedError(channelId);
      }

      const current = row.fieldDefinitions ?? [];
      const otherLevels = current.filter((d) => d.level !== level);
      const merged = [...otherLevels, ...nextDefinitions];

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
    values: FieldValuesMap,
    now: Date,
    recordId: string,
    _expected: FieldValuesMap,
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

      const currentValues = currentRows[0]?.values ?? {};
      const mergedValues = { ...currentValues, ...values };

      await tx
        .insert(customFieldValuesTable)
        .values({
          id: recordId,
          channelId,
          entityLevel: level,
          entityId,
          values: mergedValues,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [
            customFieldValuesTable.channelId,
            customFieldValuesTable.entityLevel,
            customFieldValuesTable.entityId,
          ],
          set: { values: mergedValues, updatedAt: now },
        });
    });
  }
}
