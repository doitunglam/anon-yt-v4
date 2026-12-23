import { AgentEventSchema, extractEventPayload, type AgentEvent } from '@aio/agent-events';
import { JobKindSchema, JobStatusSchema } from '@aio/contract';
import { and, asc, desc, eq, gt, sql } from 'drizzle-orm';
import type { RunRepository } from '../../domain/ports.js';
import type { Run, RunSubject } from '../../domain/run.js';
import type { AppDatabase } from './client.js';
import {
  channelsTable,
  episodesTable,
  playbookMovesTable,
  runEventsTable,
  runsTable,
  seriesTable,
  type RunEventRow,
  type RunRow,
} from './schema.js';

type JoinedRunRow = { run: RunRow } & RunSubject;

function mapRunRow({ run: row, ...subject }: JoinedRunRow): Run {
  const kind = JobKindSchema.parse(row.kind);
  return {
    id: row.id,
    kind,
    seriesId: row.seriesId ?? null,
    channelId: row.seriesId ? subject.channelId : null,
    // A detached move leaves the run's kind intact and clears only the link (P3-R6).
    moveId: kind === 'playbook-move' ? (row.moveId ?? null) : null,
    // A detached episode leaves the run's kind intact and clears only the link (P4-R7).
    episodeId: kind === 'episode' ? (row.episodeId ?? null) : null,
    status: JobStatusSchema.parse(row.status),
    prompt: row.prompt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    subject,
  };
}

function mapEventRow(row: RunEventRow): AgentEvent {
  return AgentEventSchema.parse({
    ...row.payload,
    runId: row.runId,
    seq: row.seq,
    type: row.type,
    traceId: row.traceId,
    ts: row.ts.toISOString(),
  });
}

export class DrizzleRunRepository implements RunRepository {
  constructor(private readonly db: AppDatabase) {}

  async createRunWithEvent(run: Run, initialEvent: AgentEvent): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.insert(runsTable).values({
        id: run.id,
        kind: run.kind ?? 'job',
        seriesId: run.seriesId ?? null,
        moveId: run.moveId ?? null,
        episodeId: run.episodeId ?? null,
        status: run.status,
        prompt: run.prompt,
        createdAt: run.createdAt,
        updatedAt: run.updatedAt,
      });

      await tx.insert(runEventsTable).values({
        runId: initialEvent.runId,
        seq: initialEvent.seq,
        type: initialEvent.type,
        payload: extractEventPayload(initialEvent),
        traceId: initialEvent.traceId,
        ts: new Date(initialEvent.ts),
      });
    });
  }

  async findById(runId: string): Promise<Run | null> {
    const rows = await this.selectRuns().where(eq(runsTable.id, runId)).limit(1);
    const row = rows[0];
    return row ? mapRunRow(row) : null;
  }

  async listAll(): Promise<Run[]> {
    const rows = await this.selectRuns().orderBy(desc(runsTable.createdAt));
    return rows.map(mapRunRow);
  }

  /** Every run with what it works on, in one query; a deleted subject joins as `null`. */
  private selectRuns() {
    return (
      this.db
        .select({
          run: runsTable,
          seriesId: seriesTable.id,
          channelId: seriesTable.channelId,
          channelName: channelsTable.name,
          seriesTitle: seriesTable.title,
          episodeTitle: episodesTable.title,
          moveName: playbookMovesTable.name,
        })
        .from(runsTable)
        .leftJoin(episodesTable, eq(runsTable.episodeId, episodesTable.id))
        // An episode run names no series itself: it is read through its episode.
        .leftJoin(
          seriesTable,
          eq(seriesTable.id, sql`coalesce(${runsTable.seriesId}, ${episodesTable.seriesId})`),
        )
        .leftJoin(channelsTable, eq(seriesTable.channelId, channelsTable.id))
        .leftJoin(playbookMovesTable, eq(runsTable.moveId, playbookMovesTable.id))
    );
  }

  async listEventsAfter(runId: string, afterSeq?: number): Promise<AgentEvent[]> {
    const whereClause =
      afterSeq === undefined
        ? eq(runEventsTable.runId, runId)
        : and(eq(runEventsTable.runId, runId), gt(runEventsTable.seq, afterSeq));

    const rows = await this.db
      .select()
      .from(runEventsTable)
      .where(whereClause)
      .orderBy(asc(runEventsTable.seq));

    return rows.map(mapEventRow);
  }

  async checkHealth(): Promise<boolean> {
    try {
      await this.db.execute(sql`select 1`);
      return true;
    } catch {
      return false;
    }
  }
}
