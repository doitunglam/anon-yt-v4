import type { UpdateProductionSettingsInput } from '@aio/contract';
import { eq } from 'drizzle-orm';
import { EpisodeValidationError, type ProductionSettings } from '../../domain/episode.js';
import type { ProductionSettingsRepository } from '../../domain/ports.js';
import {
  DEFAULT_PRODUCTION_SETTINGS,
  mergeProductionSettings,
} from '../../domain/production-settings.js';
import type { AppDatabase } from './client.js';
import { productionSettingsTable, type ProductionSettingsRow } from './schema.js';

type Tx = Parameters<Parameters<AppDatabase['transaction']>[0]>[0];

function toSettings(row: ProductionSettingsRow | undefined): ProductionSettings {
  if (!row) return { ...DEFAULT_PRODUCTION_SETTINGS };
  return {
    episodesInProduction: row.episodesInProduction,
    seriesPlanReviewRounds: row.seriesPlanReviewRounds,
    playbookMoveReviewRounds: row.playbookMoveReviewRounds,
    episodeReviewRounds: row.episodeReviewRounds,
  };
}

/** The settings as seen by `db`, so a run-creating transaction reads them inside itself. */
export async function readProductionSettings(db: AppDatabase | Tx): Promise<ProductionSettings> {
  const rows = await db
    .select()
    .from(productionSettingsTable)
    .where(eq(productionSettingsTable.id, 'default'));
  return toSettings(rows[0]);
}

export class DrizzleProductionSettingsRepository implements ProductionSettingsRepository {
  constructor(private readonly db: AppDatabase) {}

  getSettings(): Promise<ProductionSettings> {
    return readProductionSettings(this.db);
  }

  async updateSettings(
    input: UpdateProductionSettingsInput,
    now: Date,
  ): Promise<ProductionSettings> {
    return this.db.transaction(async (tx) => {
      // The row must exist before it can be locked, so two writers never merge from defaults.
      await tx
        .insert(productionSettingsTable)
        .values({ id: 'default', updatedAt: now })
        .onConflictDoNothing();
      const rows = await tx
        .select()
        .from(productionSettingsTable)
        .where(eq(productionSettingsTable.id, 'default'))
        .for('update');
      const next = mergeProductionSettings(toSettings(rows[0]), input, EpisodeValidationError);
      await tx
        .update(productionSettingsTable)
        .set({ ...next, updatedAt: now })
        .where(eq(productionSettingsTable.id, 'default'));
      return next;
    });
  }
}
