import type { AgentEvent } from '@aio/agent-events';
import type { SeriesPlanStartInput } from '@aio/agent-events';
import { SeriesPlanStatusSchema, type SeriesPlan } from '@aio/contract';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { ChannelNotFoundError, type Channel } from '../../domain/channel.js';
import { validateOutputPlan } from '../../domain/output-kinds.js';
import { buildStartInput } from '../../domain/series-start-input.js';
import { readProductionSettings } from './drizzle-production-settings.repository.js';
import type {
  PlanRunIntent,
  PlanRunStarted,
  SeriesApproveResult,
  SeriesMetadataPatch,
  SeriesRepository,
  SeriesRetryStarted,
} from '../../domain/ports.js';
import {
  SeriesNotFoundError,
  SeriesPlanConflictError,
  SeriesPlanNotReadyError,
  type Episode,
  type Series,
  type SeriesActivityCounts,
} from '../../domain/series.js';
import { computeLinePosition } from '../../domain/episode.js';
import type { AppDatabase } from './client.js';
import {
  channelsTable,
  customFieldValuesTable,
  episodesTable,
  runEventsTable,
  runsTable,
  seriesTable,
  type ChannelRow,
  type EpisodeRow,
  type NewRunRow,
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

function mapChannelRow(row: ChannelRow): Channel {
  return {
    id: row.id,
    name: row.name,
    niche: row.niche as Channel['niche'],
    description: row.description,
    language: row.language,
    outputPlan: {
      types: row.outputTypes ?? [],
      salvage: row.salvage as Channel['outputPlan']['salvage'],
    },
    fieldDefinitions: row.fieldDefinitions ?? [],
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapEpisodeRow(
  row: EpisodeRow,
  waiting: Array<{ id: string; requestedAt: Date | null }> = [],
): Episode {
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
    requestedAt: row.requestedAt ?? null,
    // The rank among all `waiting` episodes, computed by the same domain helper `episodes.get`
    // uses, so the series card and the episode page always agree (REQ-video-002 M2).
    linePosition: computeLinePosition(waiting, row.id),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

const IDLE_ACTIVITY: SeriesActivityCounts = {
  producing: false,
  waitingCount: 0,
  activeItemsCount: 0,
};

const TERMINAL_RUN_STATUSES = new Set(['completed', 'failed', 'cancelled']);

function extractPayload(event: AgentEvent): Record<string, unknown> {
  const record: Record<string, unknown> = { ...event };
  delete record.runId;
  delete record.seq;
  delete record.type;
  delete record.traceId;
  delete record.ts;
  return record;
}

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

  async updateMetadata(seriesId: string, patch: SeriesMetadataPatch, now: Date): Promise<Series> {
    return this.db.transaction(async (tx) => {
      await this.lockSeries(tx, seriesId);
      const next: Partial<SeriesRow> = { updatedAt: now };
      if (patch.title !== undefined) next.title = patch.title;
      if (patch.topic !== undefined) next.topic = patch.topic;
      if (patch.episodeCount !== undefined) next.episodeCount = patch.episodeCount;

      const updated = await tx
        .update(seriesTable)
        .set(next)
        .where(eq(seriesTable.id, seriesId))
        .returning();
      return mapSeriesRow(updated[0]!);
    });
  }

  async beginPlanRun(seriesId: string, intent: PlanRunIntent, now: Date): Promise<PlanRunStarted> {
    return this.db.transaction(async (tx) => {
      const row = await this.lockSeries(tx, seriesId);

      if (intent.mode === 'initial') {
        if (row.planStatus === 'drafting') {
          throw new SeriesPlanConflictError('Series plan is already drafting');
        }
        if (row.planStatus === 'proposed' || row.planStatus === 'approved') {
          throw new SeriesPlanConflictError('Series already has a plan; use Rework Plan');
        }
      } else if (row.planStatus === 'none') {
        throw new SeriesPlanConflictError('Generate a plan first');
      }

      const channelRows = await tx
        .select()
        .from(channelsTable)
        .where(eq(channelsTable.id, row.channelId))
        .for('share');
      const channelRow = channelRows[0];
      if (!channelRow) {
        throw new ChannelNotFoundError(row.channelId);
      }
      const channel = mapChannelRow(channelRow);
      const validation = validateOutputPlan(channel.outputPlan, channel.fieldDefinitions);
      if (!validation.valid) {
        throw new SeriesPlanNotReadyError(validation.refusal ?? 'Channel output plan is not ready');
      }
      if (!channel.outputPlan.types.some((t) => t.kind === 'series-plan')) {
        throw new SeriesPlanNotReadyError('No Series plan');
      }

      const previousPlan = (row.plan ?? null) as SeriesPlan | null;
      const episodeRows = await tx
        .select()
        .from(episodesTable)
        .where(eq(episodesTable.seriesId, seriesId))
        .orderBy(asc(episodesTable.order));
      const lockedEpisodes = episodeRows
        .map((row) => mapEpisodeRow(row))
        .filter((ep) => ep.status !== 'planned');

      const cancelledEvent = await this.cancelActiveRun(
        tx,
        row.activeRunId,
        'Rework requested by owner',
        now,
      );

      // Build the start input inside the transaction (REQ-series-011 M5, REQ-series-019 M3).
      // Use the shared domain function to ensure both backends construct the start input identically.

      const [seriesFieldValues, channelFieldValues] = await Promise.all([
        tx
          .select()
          .from(customFieldValuesTable)
          .where(
            and(
              eq(customFieldValuesTable.channelId, channel.id),
              eq(customFieldValuesTable.entityLevel, 'series'),
              eq(customFieldValuesTable.entityId, seriesId),
            ),
          ),
        tx
          .select()
          .from(customFieldValuesTable)
          .where(
            and(
              eq(customFieldValuesTable.channelId, channel.id),
              eq(customFieldValuesTable.entityLevel, 'channel'),
              eq(customFieldValuesTable.entityId, channel.id),
            ),
          ),
      ]);

      const seriesFieldValuesMap: Record<string, string | string[]> = {};
      for (const fv of seriesFieldValues) {
        Object.assign(seriesFieldValuesMap, fv.values);
      }
      const channelFieldValuesMap: Record<string, string | string[]> = {};
      for (const fv of channelFieldValues) {
        Object.assign(channelFieldValuesMap, fv.values);
      }

      const lockedEpisodesForInput: Array<{
        id: string;
        order: number;
        title: string;
        question: string;
        status: string;
      }> = lockedEpisodes.map((ep) => ({
        id: ep.id,
        order: ep.order,
        title: ep.title,
        question: ep.question,
        status: ep.status,
      }));

      const settings = await readProductionSettings(tx);
      const startInput = buildStartInput({
        maxRounds: settings.seriesPlanReviewRounds,
        seriesId,
        channelId: channel.id,
        series: {
          title: row.title,
          topic: row.topic,
          episodeCount: row.episodeCount,
          plan: row.plan as SeriesPlan | null,
        },
        channel: {
          id: channel.id,
          name: channel.name,
          niche: channel.niche,
          language: channel.language,
          description: channel.description,
          outputPlan: channel.outputPlan,
          fieldDefinitions: channel.fieldDefinitions,
        },
        seriesFieldValues: seriesFieldValuesMap,
        channelFieldValues: channelFieldValuesMap,
        lockedEpisodes: lockedEpisodesForInput,
        mode: intent.mode,
        ownerNotes: intent.ownerNotes,
      });

      await tx.insert(runsTable).values({
        id: intent.runId,
        kind: 'series_plan',
        seriesId,
        status: 'queued',
        prompt: `series-plan:${seriesId}`,
        createdAt: now,
        updatedAt: now,
      } satisfies NewRunRow);
      const queuedEvent = this.makeEvent(intent.runId, 1, intent.traceId, now, {
        type: 'queued',
      });
      // Store the start input in the queued event payload (REQ-series-011 M5, REQ-series-019 M3).
      const payload = { startInput };
      await tx.insert(runEventsTable).values({
        runId: intent.runId,
        seq: 1,
        type: 'queued',
        payload,
        traceId: intent.traceId,
        ts: now,
      });

      const updated = await tx
        .update(seriesTable)
        .set({
          planStatus: 'drafting',
          activeRunId: intent.runId,
          planThreadId: intent.runId,
          planReviewRun: null,
          failedTask: null,
          failedError: null,
          updatedAt: now,
        })
        .where(eq(seriesTable.id, seriesId))
        .returning();

      return {
        series: mapSeriesRow(updated[0]!),
        channel,
        previousPlan,
        lockedEpisodes,
        queuedEvent,
        cancelledEvent,
        startInput,
      };
    });
  }

  async approve(seriesId: string, now: Date): Promise<SeriesApproveResult> {
    return this.db.transaction(async (tx) => {
      const row = await this.lockSeries(tx, seriesId);
      if (row.planStatus !== 'proposed') {
        throw new SeriesPlanConflictError(
          `Cannot approve series plan while status is "${row.planStatus}"`,
        );
      }
      if (!row.planReviewRun?.passed) {
        throw new SeriesPlanConflictError('Cannot approve series plan before the checklist passes');
      }
      if (!row.activeRunId) {
        throw new SeriesPlanConflictError('No paused run to approve for this series');
      }
      const runRows = await tx
        .select({ status: runsTable.status })
        .from(runsTable)
        .where(eq(runsTable.id, row.activeRunId))
        .for('update');
      if (runRows[0]?.status !== 'awaiting_approval') {
        throw new SeriesPlanConflictError('No paused run to approve for this series');
      }

      const updated = await tx
        .update(seriesTable)
        .set({ planStatus: 'drafting', updatedAt: now })
        .where(eq(seriesTable.id, seriesId))
        .returning();

      return {
        series: mapSeriesRow(updated[0]!),
        runId: row.activeRunId,
        threadId: row.planThreadId ?? row.activeRunId,
      };
    });
  }

  async beginRetry(
    seriesId: string,
    intent: { runId: string; traceId: string },
    now: Date,
  ): Promise<SeriesRetryStarted> {
    return this.db.transaction(async (tx) => {
      const row = await this.lockSeries(tx, seriesId);
      if (row.planStatus !== 'failed') {
        throw new SeriesPlanConflictError(
          `Cannot retry series plan task while status is "${row.planStatus}"`,
        );
      }
      const checklistExhausted =
        row.failedTask === 'series.plan.review' &&
        row.planReviewRun !== null &&
        row.planReviewRun.passed === false;
      if (checklistExhausted) {
        throw new SeriesPlanConflictError(
          'Checklist did not pass after all review rounds; use Rework Plan instead of Retry',
        );
      }
      if (!row.activeRunId || !row.failedTask) {
        throw new SeriesPlanConflictError('No failed task recorded for this series');
      }

      const threadId = row.planThreadId ?? row.activeRunId;
      const failedTask = row.failedTask;
      // The retry run inherits the failed run's start input (REQ-series-011 M5).
      const previousQueued = await tx
        .select({ payload: runEventsTable.payload })
        .from(runEventsTable)
        .where(and(eq(runEventsTable.runId, row.activeRunId), eq(runEventsTable.seq, 1)));
      const startInput = (
        previousQueued[0]?.payload as { startInput?: SeriesPlanStartInput } | undefined
      )?.startInput;

      await tx.insert(runsTable).values({
        id: intent.runId,
        kind: 'series_plan',
        seriesId,
        status: 'queued',
        prompt: `series-plan:${seriesId}`,
        createdAt: now,
        updatedAt: now,
      } satisfies NewRunRow);
      const queuedEvent = this.makeEvent(intent.runId, 1, intent.traceId, now, {
        type: 'queued',
      });
      // Store the start input in the queued event payload (REQ-series-011 M5, REQ-series-019 M3).
      const payload = { startInput };
      await tx.insert(runEventsTable).values({
        runId: intent.runId,
        seq: 1,
        type: 'queued',
        payload,
        traceId: intent.traceId,
        ts: now,
      });

      const updated = await tx
        .update(seriesTable)
        .set({
          planStatus: 'drafting',
          activeRunId: intent.runId,
          failedTask: null,
          failedError: null,
          updatedAt: now,
        })
        .where(eq(seriesTable.id, seriesId))
        .returning();

      return {
        series: mapSeriesRow(updated[0]!),
        failedTask,
        threadId,
        queuedEvent,
        startInput,
      };
    });
  }

  async failQueuedRun(
    seriesId: string,
    runId: string,
    failedTask: string,
    failedError: string,
    now: Date,
  ): Promise<AgentEvent | null> {
    return this.db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(seriesTable)
        .where(eq(seriesTable.id, seriesId))
        .for('update');
      const row = rows[0];
      if (!row || row.activeRunId !== runId || row.planStatus !== 'drafting') {
        return null;
      }
      const event = await this.appendEvent(tx, runId, now, {
        type: 'failed',
        error: failedError,
        failedTask,
      });
      if (!event) return null;
      await tx
        .update(seriesTable)
        .set({ planStatus: 'failed', failedTask, failedError, updatedAt: now })
        .where(eq(seriesTable.id, seriesId));
      return event;
    });
  }

  async revertApprove(seriesId: string, runId: string, now: Date): Promise<void> {
    await this.db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(seriesTable)
        .where(eq(seriesTable.id, seriesId))
        .for('update');
      const row = rows[0];
      if (!row || row.activeRunId !== runId || row.planStatus !== 'drafting') return;
      await tx
        .update(seriesTable)
        .set({ planStatus: 'proposed', updatedAt: now })
        .where(eq(seriesTable.id, seriesId));
    });
  }

  async delete(seriesId: string, now: Date): Promise<{ cancelledEvent: AgentEvent | null }> {
    return this.db.transaction(async (tx) => {
      const row = await this.lockSeries(tx, seriesId);
      const cancelledEvent = await this.cancelActiveRun(tx, row.activeRunId, 'Series deleted', now);

      const episodeRows = await tx
        .select({ id: episodesTable.id })
        .from(episodesTable)
        .where(eq(episodesTable.seriesId, seriesId));
      const episodeIds = episodeRows.map((e) => e.id);

      await tx
        .delete(customFieldValuesTable)
        .where(
          and(
            eq(customFieldValuesTable.channelId, row.channelId),
            eq(customFieldValuesTable.entityLevel, 'series'),
            eq(customFieldValuesTable.entityId, seriesId),
          ),
        );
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

      await tx.delete(seriesTable).where(eq(seriesTable.id, seriesId));
      return { cancelledEvent };
    });
  }

  async listEpisodes(seriesId: string): Promise<Episode[]> {
    const [rows, waitingRows] = await Promise.all([
      this.db
        .select()
        .from(episodesTable)
        .where(eq(episodesTable.seriesId, seriesId))
        .orderBy(asc(episodesTable.order)),
      // The line is database-wide: the same rows `DrizzleEpisodeRepository.getDetail` ranks
      // (REQ-video-002 M2).
      this.db
        .select({ id: episodesTable.id, requestedAt: episodesTable.requestedAt })
        .from(episodesTable)
        .where(eq(episodesTable.status, 'waiting')),
    ]);
    const waiting = waitingRows.map((row) => ({
      id: row.id,
      requestedAt: row.requestedAt ?? null,
    }));

    return rows.map((row) => mapEpisodeRow(row, waiting));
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

    // Channel activity also aggregates the channel's episodes (REQ-video-007 M3): a producing
    // episode makes the channel producing, held episodes count as waiting, and active episodes
    // (waiting | producing | held) join the active item count.
    const episodeRows = await this.db
      .select({ channelId: episodesTable.channelId, status: episodesTable.status })
      .from(episodesTable)
      .where(inArray(episodesTable.channelId, channelIds));

    for (const row of episodeRows) {
      const entry = result.get(row.channelId);
      if (!entry) continue;
      if (row.status === 'producing') {
        entry.producing = true;
        entry.activeItemsCount += 1;
      } else if (row.status === 'held') {
        entry.waitingCount += 1;
        entry.activeItemsCount += 1;
      } else if (row.status === 'waiting') {
        entry.activeItemsCount += 1;
      }
    }

    return result;
  }

  /** Locks the series row and returns it, or throws `SeriesNotFoundError` when it is gone. */
  private async lockSeries(
    tx: Parameters<Parameters<AppDatabase['transaction']>[0]>[0],
    seriesId: string,
  ): Promise<SeriesRow> {
    const rows = await tx
      .select()
      .from(seriesTable)
      .where(eq(seriesTable.id, seriesId))
      .for('update');
    const row = rows[0];
    if (!row) {
      throw new SeriesNotFoundError(seriesId);
    }
    return row;
  }

  /** Cancels a non-terminal run in this transaction, appending its `cancelled` event. */
  private async cancelActiveRun(
    tx: Parameters<Parameters<AppDatabase['transaction']>[0]>[0],
    runId: string | null,
    reason: string,
    now: Date,
  ): Promise<AgentEvent | null> {
    if (!runId) return null;
    const runRows = await tx
      .select({ status: runsTable.status })
      .from(runsTable)
      .where(eq(runsTable.id, runId))
      .for('update');
    const status = runRows[0]?.status;
    if (!status || TERMINAL_RUN_STATUSES.has(status)) return null;
    return this.appendEvent(tx, runId, now, { type: 'cancelled', reason });
  }

  /**
   * Appends one event to a run that is not terminal, under the `runs` row lock
   * (REQ-series-016 M2). Returns null when the run is terminal (0 rows = superseded).
   */
  private async appendEvent(
    tx: Parameters<Parameters<AppDatabase['transaction']>[0]>[0],
    runId: string,
    now: Date,
    partial:
      { type: 'cancelled'; reason: string } | { type: 'failed'; error: string; failedTask: string },
  ): Promise<AgentEvent | null> {
    const runRows = await tx
      .select({ status: runsTable.status })
      .from(runsTable)
      .where(eq(runsTable.id, runId))
      .for('update');
    const status = runRows[0]?.status;
    if (!status || TERMINAL_RUN_STATUSES.has(status)) return null;

    const seqRows = await tx
      .select({ next: sql<number>`coalesce(max(${runEventsTable.seq}), 0)::int + 1` })
      .from(runEventsTable)
      .where(eq(runEventsTable.runId, runId));
    const seq = Number(seqRows[0]?.next ?? 1);

    const traceRows = await tx
      .select({ traceId: runEventsTable.traceId })
      .from(runEventsTable)
      .where(eq(runEventsTable.runId, runId))
      .orderBy(desc(runEventsTable.seq))
      .limit(1);
    const traceId = traceRows[0]?.traceId ?? 'trace';

    const event = this.makeEvent(runId, seq, traceId, now, partial);
    await tx.insert(runEventsTable).values({
      runId,
      seq,
      type: partial.type,
      payload: extractPayload(event),
      traceId,
      ts: now,
    });
    await tx
      .update(runsTable)
      .set({ status: partial.type, updatedAt: now })
      .where(eq(runsTable.id, runId));
    return event;
  }

  private makeEvent(
    runId: string,
    seq: number,
    traceId: string,
    now: Date,
    partial:
      | { type: 'queued' }
      | { type: 'cancelled'; reason: string }
      | { type: 'failed'; error: string; failedTask: string },
  ): AgentEvent {
    return {
      ...partial,
      runId,
      seq,
      traceId,
      ts: now.toISOString(),
    } as AgentEvent;
  }
}
