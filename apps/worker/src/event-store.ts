import {
  AgentEventSchema,
  runEventsChannel,
  type AgentEvent,
} from '@aio/agent-events';
import { Redis } from 'ioredis';
import pg from 'pg';

export type RunStatus =
  | 'queued'
  | 'running'
  | 'awaiting_approval'
  | 'completed'
  | 'failed'
  | 'cancelled';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown
  ? Omit<T, K>
  : never;

export type AgentEventInput = DistributiveOmit<AgentEvent, 'seq' | 'ts'>;

const TERMINAL_RUN_STATUSES = new Set(['completed', 'failed', 'cancelled']);

/**
 * The run is terminal (or gone): it was superseded by an owner action. The job stops quietly — no
 * further node, write or event, and no retry (REQ-series-016 M3, M5).
 */
export class RunSupersededError extends Error {
  constructor(runId: string) {
    super(`Run ${runId} is terminal or missing`);
    this.name = 'RunSupersededError';
  }
}

function statusForEventType(type: AgentEvent['type']): RunStatus {
  switch (type) {
    case 'queued':
      return 'queued';
    case 'awaiting_approval':
      return 'awaiting_approval';
    case 'completed':
      return 'completed';
    case 'failed':
      return 'failed';
    case 'cancelled':
      return 'cancelled';
    case 'running':
    case 'step':
    case 'tool.call':
    case 'tool.result':
    case 'message.delta':
    case 'resumed':
      return 'running';
  }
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

export async function ensureRunTables(pool: pg.Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS runs (
      id TEXT PRIMARY KEY,
      status TEXT NOT NULL,
      prompt TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS run_events (
      run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
      seq INTEGER NOT NULL,
      type TEXT NOT NULL,
      payload JSONB NOT NULL,
      trace_id TEXT NOT NULL,
      ts TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT run_events_run_id_seq_uidx UNIQUE (run_id, seq)
    );
  `);
}

export class RunEventStore {
  private readonly publisher: Redis;

  constructor(
    private readonly pool: pg.Pool,
    redisUrl: string,
  ) {
    this.publisher = new Redis(redisUrl);
  }

  /**
   * Ensures the run row exists. A terminal run is never moved back to `running`: a late job of a
   * cancelled run must not resurrect it (REQ-series-016 M5, N1).
   */
  async ensureRunRow(runId: string, prompt: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO runs (id, status, prompt, created_at, updated_at)
       VALUES ($1, 'running', $2, NOW(), NOW())
       ON CONFLICT (id) DO UPDATE
       SET status = 'running', updated_at = NOW()
       WHERE runs.status NOT IN ('completed', 'failed', 'cancelled')`,
      [runId, prompt],
    );
  }

  async findLatestTraceId(runId: string): Promise<string | null> {
    const result = await this.pool.query<{ trace_id: string }>(
      `SELECT trace_id FROM run_events WHERE run_id = $1 ORDER BY seq DESC LIMIT 1`,
      [runId],
    );
    return result.rows[0]?.trace_id ?? null;
  }

  /**
   * Appends one event under the `runs` row lock, only to a run that is not terminal
   * (REQ-series-016 M2). Throws `RunSupersededError` when the run is terminal or gone.
   */
  async emit(input: AgentEventInput): Promise<AgentEvent> {
    const client = await this.pool.connect();
    let event: AgentEvent;
    try {
      await client.query('BEGIN');

      // Lock the parent run row to guarantee strictly increasing seq per runId
      const locked = await client.query('SELECT status FROM runs WHERE id = $1 FOR UPDATE', [
        input.runId,
      ]);
      const status = (locked.rows[0] as { status: string } | undefined)?.status;
      if (!status || TERMINAL_RUN_STATUSES.has(status)) {
        await client.query('ROLLBACK');
        throw new RunSupersededError(input.runId);
      }

      const seqResult = await client.query<{ next_seq: number }>(
        `SELECT COALESCE(MAX(seq), 0) + 1 AS next_seq FROM run_events WHERE run_id = $1`,
        [input.runId],
      );
      const nextSeq = seqResult.rows[0]?.next_seq ?? 1;
      const now = new Date();

      event = AgentEventSchema.parse({
        ...input,
        seq: nextSeq,
        ts: now.toISOString(),
      });

      const payload = extractPayload(event);
      const nextStatus = statusForEventType(event.type);

      await client.query(
        `INSERT INTO run_events (run_id, seq, type, payload, trace_id, ts)
         VALUES ($1, $2, $3, $4::jsonb, $5, $6)`,
        [
          event.runId,
          event.seq,
          event.type,
          JSON.stringify(payload),
          event.traceId,
          now,
        ],
      );

      await client.query(
        `UPDATE runs SET status = $2, updated_at = $3 WHERE id = $1`,
        [event.runId, nextStatus, now],
      );

      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }

    await this.publisher.publish(
      runEventsChannel(event.runId),
      JSON.stringify(event),
    );

    return event;
  }

  async close(): Promise<void> {
    await this.publisher.quit().catch(() => {});
  }
}
