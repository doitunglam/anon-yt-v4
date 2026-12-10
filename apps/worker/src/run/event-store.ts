import {
  AgentEventSchema,
  extractEventPayload,
  runEventsChannel,
  type AgentEvent,
  type JobStatus,
} from '@aio/agent-events';
import { Redis } from 'ioredis';
import pg from 'pg';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

export type AgentEventInput = DistributiveOmit<AgentEvent, 'seq' | 'ts'>;

function statusForEventType(type: AgentEvent['type']): JobStatus {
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

export class RunEventStore {
  private readonly publisher: Redis;

  constructor(
    private readonly pool: pg.Pool,
    redisUrl: string,
  ) {
    this.publisher = new Redis(redisUrl);
  }

  async ensureRunRow(runId: string, prompt: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO runs (id, status, prompt, created_at, updated_at)
       VALUES ($1, 'running', $2, NOW(), NOW())
       ON CONFLICT (id) DO UPDATE
       SET status = 'running', updated_at = NOW()`,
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

  async emit(input: AgentEventInput): Promise<AgentEvent> {
    const client = await this.pool.connect();
    let event: AgentEvent;
    try {
      await client.query('BEGIN');

      // Lock the parent run row to guarantee strictly increasing seq per runId
      await client.query('SELECT id FROM runs WHERE id = $1 FOR UPDATE', [input.runId]);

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

      const payload = extractEventPayload(event);
      const nextStatus = statusForEventType(event.type);

      await client.query(
        `INSERT INTO run_events (run_id, seq, type, payload, trace_id, ts)
         VALUES ($1, $2, $3, $4::jsonb, $5, $6)`,
        [event.runId, event.seq, event.type, JSON.stringify(payload), event.traceId, now],
      );

      await client.query(`UPDATE runs SET status = $2, updated_at = $3 WHERE id = $1`, [
        event.runId,
        nextStatus,
        now,
      ]);

      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }

    await this.publisher.publish(runEventsChannel(event.runId), JSON.stringify(event));

    return event;
  }

  async close(): Promise<void> {
    await this.publisher.quit().catch(() => {});
  }
}
