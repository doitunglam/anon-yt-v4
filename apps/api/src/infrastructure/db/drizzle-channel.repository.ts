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
  type StepId,
} from '@aio/contract';
import { and, desc, eq } from 'drizzle-orm';
import {
  applyStepReview,
  ChannelNotFoundError,
  CreateRequestTakenError,
  FieldDefinitionsChangedError,
  OutputPlanChangedError,
  outputPlanEquals,
  type Channel,
} from '../../domain/channel.js';
import {
  fieldDefinitionsLevelEquals,
  mergeFieldDefinitions,
  mergeFieldValues,
  pruneStaleGivenTo,
} from '../../domain/custom-fields.js';
import type {
  ChannelMetadataPatch,
  ChannelRepository,
  OutputPlanIntent,
} from '../../domain/ports.js';
import { SeriesNotFoundError } from '../../domain/series.js';
import type { AppDatabase } from './client.js';
import {
  channelsTable,
  customFieldValuesTable,
  episodesTable,
  seriesTable,
  type ChannelRow,
} from './schema.js';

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
      const storedSalvage = SalvageModeSchema.parse(row.salvage);
      const storedPlan: OutputPlan = {
        salvage: storedSalvage,
        types: row.outputTypes ?? [],
      };
      if (!outputPlanEquals(storedPlan, basePlan)) {
        throw new OutputPlanChangedError(channelId);
      }

      // The plan write and the givenTo pruning are one step, computed from the locked state
      // (REQ-channel-020 M4, concurrency rule 3); there is no separate definitions write.
      // An omitted salvage is taken from the locked row (REQ-channel-025 M5).
      const prunedDefinitions = pruneStaleGivenTo(
        row.fieldDefinitions ?? [],
        new Set(plan.types.map((t) => t.id)),
      );

      await tx
        .update(channelsTable)
        .set({
          salvage: plan.salvage ?? storedSalvage,
          outputTypes: plan.types,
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

      const mergedTypes = applyStepReview(row.outputTypes ?? [], step, mode);

      await tx
        .update(channelsTable)
        .set({
          outputTypes: mergedTypes,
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
      const storedDefinitions = row.fieldDefinitions ?? [];
      if (!fieldDefinitionsLevelEquals(storedDefinitions, level, baseDefinitions)) {
        throw new FieldDefinitionsChangedError(channelId);
      }

      // An entry that carries `removed: true` is not in the active list: it counts as omitted
      // (design.md → Repository port). New keys are slugged against every locked key, and
      // `givenTo` is validated and pruned against the locked plan.
      const active = definitions
        .filter((d) => (d as { removed?: boolean }).removed !== true)
        .map((d) => ({ ...d }));
      const validOutputTypeIds = new Set((row.outputTypes ?? []).map((t) => t.id));
      const merged = mergeFieldDefinitions(storedDefinitions, level, active, validOutputTypeIds);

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
    options?: { actor: 'owner' | 'agent' },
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

      // Lock order: channels -> series -> episodes -> runs. Verify target existence and channel
      // ownership under lock so a save racing or following a series delete is refused
      // (REQ-series-001 M4/N3, P2-R10).
      if (level === 'channel' && entityId !== channelId) {
        throw new ChannelNotFoundError(entityId);
      }
      if (level === 'series') {
        const seriesRows = await tx
          .select({ id: seriesTable.id })
          .from(seriesTable)
          .where(and(eq(seriesTable.id, entityId), eq(seriesTable.channelId, channelId)))
          .for('update')
          .limit(1);
        if (!seriesRows[0]) {
          throw new SeriesNotFoundError(entityId);
        }
      }
      if (level === 'episode') {
        const epLookup = await tx
          .select({ id: episodesTable.id, seriesId: episodesTable.seriesId })
          .from(episodesTable)
          .where(and(eq(episodesTable.id, entityId), eq(episodesTable.channelId, channelId)))
          .limit(1);
        const target = epLookup[0];
        if (!target) {
          throw new SeriesNotFoundError(entityId);
        }
        const seriesRows = await tx
          .select({ id: seriesTable.id })
          .from(seriesTable)
          .where(and(eq(seriesTable.id, target.seriesId), eq(seriesTable.channelId, channelId)))
          .for('update')
          .limit(1);
        if (!seriesRows[0]) {
          throw new SeriesNotFoundError(entityId);
        }
        const episodeRows = await tx
          .select({ id: episodesTable.id })
          .from(episodesTable)
          .where(
            and(
              eq(episodesTable.id, entityId),
              eq(episodesTable.seriesId, target.seriesId),
              eq(episodesTable.channelId, channelId),
            ),
          )
          .for('update')
          .limit(1);
        if (!episodeRows[0]) {
          throw new SeriesNotFoundError(entityId);
        }
      }

      // Read current values inside the lock, then validate and merge the patch via the domain rule
      // (REQ-channel-025 M4; design.md → Definitions → _Value patch_). Any error rejects the whole
      // patch before anything is written.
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

      const storedValues = mergeFieldValues(
        row.fieldDefinitions ?? [],
        level,
        currentRows[0]?.values ?? {},
        patch,
        options,
      );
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
