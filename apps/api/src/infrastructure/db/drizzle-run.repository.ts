import { AgentEventSchema, type AgentEvent } from '@aio/agent-events';
import { JobStatusSchema } from '@aio/contract';
import { and, asc, desc, eq, gt, sql } from 'drizzle-orm';
import type { RunRepository } from '../../domain/ports.js';
import type { Run } from '../../domain/run.js';
import type { AppDatabase } from './client.js';
import { runEventsTable, runsTable, type RunEventRow, type RunRow } from './schema.js';

function mapRunRow(row: RunRow): Run {
  return {
    id: row.id,
    status: JobStatusSchema.parse(row.status),
    prompt: row.prompt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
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

function extractPayload(event: AgentEvent): Record<string, unknown> {
  const record: Record<string, unknown> = { ...event };
  delete record.runId;
  delete record.seq;
  delete record.type;
  delete record.traceId;
  delete record.ts;
  return record;
}

export class DrizzleRunRepository implements RunRepository {
  constructor(private readonly db: AppDatabase) {}

  async createRunWithEvent(run: Run, initialEvent: AgentEvent): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.insert(runsTable).values({
        id: run.id,
        status: run.status,
        prompt: run.prompt,
        createdAt: run.createdAt,
        updatedAt: run.updatedAt,
      });

      await tx.insert(runEventsTable).values({
        runId: initialEvent.runId,
        seq: initialEvent.seq,
        type: initialEvent.type,
        payload: extractPayload(initialEvent),
        traceId: initialEvent.traceId,
        ts: new Date(initialEvent.ts),
      });
    });
  }

  async findById(runId: string): Promise<Run | null> {
    const rows = await this.db
      .select()
      .from(runsTable)
      .where(eq(runsTable.id, runId))
      .limit(1);

    const row = rows[0];
    return row ? mapRunRow(row) : null;
  }

  async listAll(): Promise<Run[]> {
    const rows = await this.db
      .select()
      .from(runsTable)
      .orderBy(desc(runsTable.createdAt));

    return rows.map(mapRunRow);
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

  async getQueuedEventPayload(runId: string): Promise<Record<string, unknown> | null> {
    const rows = await this.db
      .select({ payload: runEventsTable.payload })
      .from(runEventsTable)
      .where(and(eq(runEventsTable.runId, runId), eq(runEventsTable.seq, 1)))
      .limit(1);
    return rows[0]?.payload ?? null;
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
