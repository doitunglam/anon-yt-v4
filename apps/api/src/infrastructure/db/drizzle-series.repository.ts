import { SeriesPlanStatusSchema } from '@aio/contract';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { SeriesRepository } from '../../domain/ports.js';
import type { Episode, Series, SeriesActivityCounts } from '../../domain/series.js';
import type { AppDatabase } from './client.js';
import {
  customFieldValuesTable,
  episodesTable,
  seriesTable,
  type EpisodeRow,
  type SeriesRow,
} from './schema.js';

function mapSeriesRow(row: SeriesRow): Series {
  return {
    id: row.id,
    channelId: row.channelId,
    title: row.title,
    topic: row.topic,
    episodeCount: row.episodeCount,
    planStatus: SeriesPlanStatusSchema.parse(row.planStatus),
    plan: row.plan ?? null,
    reviewRun: row.planReviewRun ?? null,
    activeRunId: row.activeRunId ?? null,
    failedTask: row.failedTask ?? null,
    failedError: row.failedError ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapEpisodeRow(row: EpisodeRow): Episode {
  return {
    id: row.id,
    seriesId: row.seriesId,
    channelId: row.channelId,
    order: row.order,
    title: row.title,
    question: row.question,
    pitch: row.pitch,
    demand: row.demand,
    surprise: row.surprise,
    cost: row.cost,
    status: row.status,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

const IDLE_ACTIVITY: SeriesActivityCounts = {
  producing: false,
  waitingCount: 0,
  activeItemsCount: 0,
};

export class DrizzleSeriesRepository implements SeriesRepository {
  constructor(private readonly db: AppDatabase) {}

  async create(series: Series): Promise<void> {
    await this.db.insert(seriesTable).values({
      id: series.id,
      channelId: series.channelId,
      title: series.title,
      topic: series.topic,
      episodeCount: series.episodeCount,
      planStatus: series.planStatus,
      plan: series.plan,
      planReviewRun: series.reviewRun,
      activeRunId: series.activeRunId,
      failedTask: series.failedTask,
      failedError: series.failedError,
      createdAt: series.createdAt,
      updatedAt: series.updatedAt,
    });
  }

  async findById(seriesId: string): Promise<Series | null> {
    const rows = await this.db
      .select()
      .from(seriesTable)
      .where(eq(seriesTable.id, seriesId))
      .limit(1);

    const row = rows[0];
    return row ? mapSeriesRow(row) : null;
  }

  async listByChannel(channelId: string): Promise<Series[]> {
    const rows = await this.db
      .select()
      .from(seriesTable)
      .where(eq(seriesTable.channelId, channelId))
      .orderBy(desc(seriesTable.createdAt));

    return rows.map(mapSeriesRow);
  }

  async update(series: Series): Promise<void> {
    await this.db
      .update(seriesTable)
      .set({
        title: series.title,
        topic: series.topic,
        episodeCount: series.episodeCount,
        planStatus: series.planStatus,
        plan: series.plan,
        planReviewRun: series.reviewRun,
        activeRunId: series.activeRunId,
        failedTask: series.failedTask,
        failedError: series.failedError,
        updatedAt: series.updatedAt,
      })
      .where(eq(seriesTable.id, series.id));
  }

  async delete(seriesId: string): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const existing = await tx
        .select({ id: seriesTable.id, channelId: seriesTable.channelId })
        .from(seriesTable)
        .where(eq(seriesTable.id, seriesId))
        .limit(1);

      const row = existing[0];
      if (!row) {
        return false;
      }

      const episodeRows = await tx
        .select({ id: episodesTable.id })
        .from(episodesTable)
        .where(eq(episodesTable.seriesId, seriesId));

      await tx
        .delete(customFieldValuesTable)
        .where(
          and(
            eq(customFieldValuesTable.channelId, row.channelId),
            eq(customFieldValuesTable.entityLevel, 'series'),
            eq(customFieldValuesTable.entityId, seriesId),
          ),
        );

      const episodeIds = episodeRows.map((e) => e.id);
      if (episodeIds.length > 0) {
        await tx
          .delete(customFieldValuesTable)
          .where(
            and(
              eq(customFieldValuesTable.channelId, row.channelId),
              eq(customFieldValuesTable.entityLevel, 'episode'),
              inArray(customFieldValuesTable.entityId, episodeIds),
            ),
          );
      }

      const deleted = await tx
        .delete(seriesTable)
        .where(eq(seriesTable.id, seriesId))
        .returning({ id: seriesTable.id });

      return deleted.length > 0;
    });
  }

  async listEpisodes(seriesId: string): Promise<Episode[]> {
    const rows = await this.db
      .select()
      .from(episodesTable)
      .where(eq(episodesTable.seriesId, seriesId))
      .orderBy(asc(episodesTable.order));

    return rows.map(mapEpisodeRow);
  }

  async countPlannedEpisodesBySeriesIds(seriesIds: string[]): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    if (seriesIds.length === 0) {
      return counts;
    }

    const rows = await this.db
      .select({
        seriesId: episodesTable.seriesId,
        count: sql<number>`count(*)::int`,
      })
      .from(episodesTable)
      .where(and(inArray(episodesTable.seriesId, seriesIds), eq(episodesTable.status, 'planned')))
      .groupBy(episodesTable.seriesId);

    for (const id of seriesIds) {
      counts.set(id, 0);
    }
    for (const row of rows) {
      counts.set(row.seriesId, Number(row.count));
    }

    return counts;
  }

  async getChannelActivity(channelId: string): Promise<SeriesActivityCounts> {
    const map = await this.listChannelActivities([channelId]);
    return map.get(channelId) ?? { ...IDLE_ACTIVITY };
  }

  async listChannelActivities(channelIds: string[]): Promise<Map<string, SeriesActivityCounts>> {
    const result = new Map<string, SeriesActivityCounts>();
    if (channelIds.length === 0) {
      return result;
    }

    const counts = new Map<string, { drafting: number; proposed: number }>();
    for (const id of channelIds) {
      counts.set(id, { drafting: 0, proposed: 0 });
    }

    const rows = await this.db
      .select({
        channelId: seriesTable.channelId,
        planStatus: seriesTable.planStatus,
      })
      .from(seriesTable)
      .where(inArray(seriesTable.channelId, channelIds));

    for (const row of rows) {
      const entry = counts.get(row.channelId);
      if (!entry) continue;
      if (row.planStatus === 'drafting') {
        entry.drafting += 1;
      } else if (row.planStatus === 'proposed') {
        entry.proposed += 1;
      }
    }

    for (const [channelId, entry] of counts.entries()) {
      result.set(channelId, {
        producing: entry.drafting > 0,
        waitingCount: entry.proposed,
        activeItemsCount: entry.drafting + entry.proposed,
      });
    }

    return result;
  }
}
