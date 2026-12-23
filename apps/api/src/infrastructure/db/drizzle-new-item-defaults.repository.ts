import {
  NEW_ITEM_DEFAULTS,
  type NewItemDefaults,
  type UpdateNewItemDefaultsInput,
} from '@aio/contract';
import { eq } from 'drizzle-orm';
import type { NewItemDefaultsRepository } from '../../domain/ports.js';
import type { AppDatabase } from './client.js';
import { newItemDefaultsTable } from './schema.js';

export class DrizzleNewItemDefaultsRepository implements NewItemDefaultsRepository {
  constructor(private readonly db: AppDatabase) {}

  async get(): Promise<NewItemDefaults> {
    const [row] = await this.db
      .select()
      .from(newItemDefaultsTable)
      .where(eq(newItemDefaultsTable.id, 'default'));
    if (!row) return { ...NEW_ITEM_DEFAULTS };
    return { language: row.language, episodesPerSeries: row.episodesPerSeries };
  }

  async update(input: UpdateNewItemDefaultsInput, now: Date): Promise<NewItemDefaults> {
    const [row] = await this.db
      .insert(newItemDefaultsTable)
      .values({ id: 'default', ...input, updatedAt: now })
      .onConflictDoUpdate({ target: newItemDefaultsTable.id, set: { ...input, updatedAt: now } })
      .returning();
    return { language: row!.language, episodesPerSeries: row!.episodesPerSeries };
  }
}
