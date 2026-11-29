import {
  NicheIdSchema,
  SalvageModeSchema,
  type FieldLevel,
  type FieldValuesMap,
} from '@aio/contract';
import { and, desc, eq } from 'drizzle-orm';
import type { Channel } from '../../domain/channel.js';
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
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export class DrizzleChannelRepository implements ChannelRepository {
  constructor(private readonly db: AppDatabase) {}

  async create(channel: Channel): Promise<void> {
    await this.db.insert(channelsTable).values({
      id: channel.id,
      name: channel.name,
      niche: channel.niche,
      description: channel.description,
      language: channel.language,
      salvage: channel.outputPlan.salvage,
      outputTypes: channel.outputPlan.types,
      fieldDefinitions: channel.fieldDefinitions,
      createdAt: channel.createdAt,
      updatedAt: channel.updatedAt,
    });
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

  async update(channel: Channel): Promise<void> {
    await this.db
      .update(channelsTable)
      .set({
        name: channel.name,
        niche: channel.niche,
        description: channel.description,
        language: channel.language,
        salvage: channel.outputPlan.salvage,
        outputTypes: channel.outputPlan.types,
        fieldDefinitions: channel.fieldDefinitions,
        updatedAt: channel.updatedAt,
      })
      .where(eq(channelsTable.id, channel.id));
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
  ): Promise<void> {
    await this.db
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
        set: {
          values,
          updatedAt: now,
        },
      });
  }
}
