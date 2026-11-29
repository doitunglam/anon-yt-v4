import {
  NicheIdSchema,
  SalvageModeSchema,
  type FieldLevel,
  type FieldValuesMap,
} from '@aio/contract';
import { and, desc, eq, sql, type SQL } from 'drizzle-orm';
import {
  ChannelChangedError,
  ChannelNotFoundError,
  CreateRequestTakenError,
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
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

const FOREIGN_KEY_VIOLATION = '23503';

function isForeignKeyViolation(error: unknown): boolean {
  for (let e: unknown = error; e && typeof e === 'object'; e = (e as { cause?: unknown }).cause) {
    if ((e as { code?: unknown }).code === FOREIGN_KEY_VIOLATION) return true;
  }
  return false;
}

const jsonb = (value: unknown): SQL => sql`${JSON.stringify(value)}::jsonb`;

/** The stored channel's content still equals `expected` (compare-and-set condition). */
function channelUnchanged(expected: Channel): SQL | undefined {
  return and(
    eq(channelsTable.id, expected.id),
    eq(channelsTable.name, expected.name),
    eq(channelsTable.niche, expected.niche),
    eq(channelsTable.description, expected.description),
    eq(channelsTable.language, expected.language),
    eq(channelsTable.salvage, expected.outputPlan.salvage),
    sql`${channelsTable.outputTypes} = ${jsonb(expected.outputPlan.types)}`,
    sql`${channelsTable.fieldDefinitions} = ${jsonb(expected.fieldDefinitions)}`,
  );
}

export class DrizzleChannelRepository implements ChannelRepository {
  constructor(private readonly db: AppDatabase) {}

  async create(channel: Channel): Promise<void> {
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

  async update(next: Channel, expected: Channel): Promise<void> {
    const updated = await this.db
      .update(channelsTable)
      .set({
        name: next.name,
        niche: next.niche,
        description: next.description,
        language: next.language,
        salvage: next.outputPlan.salvage,
        outputTypes: next.outputPlan.types,
        fieldDefinitions: next.fieldDefinitions,
        updatedAt: next.updatedAt,
      })
      .where(channelUnchanged(expected))
      .returning({ id: channelsTable.id });

    if (updated.length === 0) {
      throw new ChannelChangedError(expected.id);
    }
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
    expected: FieldValuesMap,
  ): Promise<void> {
    let written: Array<{ id: string }>;
    try {
      written = await this.db
        .insert(customFieldValuesTable)
        .values({
          id: recordId,
          channelId,
          entityLevel: level,
          entityId,
          values,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [
            customFieldValuesTable.channelId,
            customFieldValuesTable.entityLevel,
            customFieldValuesTable.entityId,
          ],
          set: { values, updatedAt: now },
          setWhere: sql`${customFieldValuesTable.values} = ${jsonb(expected)}`,
        })
        .returning({ id: customFieldValuesTable.id });
    } catch (error) {
      // The channel was deleted after it was read: the FK check fails (REQ-channel-017 N3).
      if (isForeignKeyViolation(error)) throw new ChannelNotFoundError(channelId);
      throw error;
    }

    if (written.length === 0) {
      throw new ChannelChangedError(channelId);
    }
  }
}
