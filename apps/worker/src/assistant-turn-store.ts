import { AgentEventSchema, type AgentEvent } from '@aio/agent-events';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { appendRunEvent, type AgentEventInput, type RunStatus } from './run/event-store.js';

/**
 * `AssistantTurnStore` — the worker's only write path onto an assistant turn
 * (REQ-ai-support-011 M1, REQ-ai-support-013 M1).
 *
 * Every write is a compare-and-set on `assistant_turns.run_id = $runId` and an expected status
 * (`queued | running`; proposal-action writes also require `proposal.status = 'open'`). When 0
 * rows are updated — the owner cancelled, the turn ended, or a newer turn took the thread — the
 * write throws `SupersededError`: the job stops quietly, writes nothing more, appends no event and
 * resolves without error (M2, N3). A terminal transition writes the turn, the run and its terminal
 * event in ONE transaction (REQ-ai-support-013 M1, N1).
 */

export class SupersededError extends Error {
  constructor(readonly turnId: string) {
    super(`Turn ${turnId} was superseded by an owner action`);
    this.name = 'SupersededError';
  }
}

export class AssistantTurnStore {
  /**
   * `publish` relays a committed event to the open `assistant.stream` (REQ-ai-support-002 M2,
   * REQ-ai-support-013 M1): an event that is only stored in Postgres is never delivered to a
   * subscriber, so the panel would keep the turn `running` and never render its card.
   *
   * It is a **required** dependency, never an optional one with a silent no-op default: a store
   * wired without a publisher would commit every write and drop every event on the floor, and the
   * failure would only show up as a panel stuck on `running`. A caller that only needs the writes
   * (a test harness, a probe) passes an explicit no-op — the choice is visible at the call site.
   *
   * It runs after the commit, so a publish failure never undoes a committed write
   * (REQ-ai-support-012 M2).
   */
  constructor(
    private readonly pool: pg.Pool,
    private readonly publish: (event: AgentEvent) => Promise<void>,
  ) {
    // Enforced at runtime as well as in the type: a JavaScript caller (or a `as unknown as` cast)
    // that omits the publisher would otherwise get a store that commits every write and silently
    // drops every event — exactly the bug this dependency exists to prevent.
    if (typeof publish !== 'function') {
      throw new TypeError(
        'AssistantTurnStore requires a publish(event) function: a store without one commits writes but never delivers its stream events',
      );
    }
  }

  private async transaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const value = await fn(client);
      await client.query('COMMIT');
      return value;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * Relays one already-committed event to the open stream. A publish failure must never undo a
   * committed write, so it is swallowed here; the stream also replays from Postgres, so a
   * subscriber that opens afterwards still receives the event.
   */
  private async publishSafely(event: AgentEvent): Promise<void> {
    try {
      await this.publish(event);
    } catch {
      // Committed in Postgres; the replay path still delivers it.
    }
  }

  /**
   * Claims a delivered turn: `queued` → `running` under the row lock, appending the `running`
   * event in the same transaction. A turn that is already `running` (a redelivery, or another
   * worker's claim) updates 0 rows and throws `SupersededError` (REQ-ai-support-013 M2).
   */
  async markTurnRunning(input: { turnId: string; runId: string; traceId?: string }): Promise<void> {
    const event = await this.transaction(async (client) => {
      // One atomic CAS: no read before the write, so the owner's cancel is never blocked behind
      // a lock this claim already holds (design.md → Definitions → Superseded).
      const updated = await client.query(
        `UPDATE assistant_turns
         SET status = 'running', updated_at = NOW()
         WHERE id = $1 AND run_id = $2 AND status = 'queued'`,
        [input.turnId, input.runId],
      );
      if ((updated.rowCount ?? 0) === 0) throw new SupersededError(input.turnId);

      const appended = await appendRunEvent(
        client,
        {
          type: 'running',
          runId: input.runId,
          traceId: input.traceId || randomUUID(),
        },
        ['queued'],
      );
      if (!appended) throw new SupersededError(input.turnId);
      return appended;
    });
    // After the commit, never inside it: the stream replays from Postgres, so a subscriber that
    // opens between the commit and the publish still sees the event (REQ-ai-support-002 M2).
    await this.publishSafely(event);
  }

  /** Appends one assistant message under the turn's CAS claim. */
  async appendMessage(input: {
    threadId: string;
    turnId: string;
    runId: string;
    content: string;
    understoodRequest: Record<string, unknown>;
  }): Promise<void> {
    await this.transaction(async (client) => {
      const running = await client.query(
        `SELECT 1 FROM assistant_turns WHERE id = $1 AND run_id = $2 AND status = 'running'`,
        [input.turnId, input.runId],
      );
      if ((running.rowCount ?? 0) === 0) throw new SupersededError(input.turnId);
      await client.query(
        `INSERT INTO assistant_messages (id, thread_id, turn_id, role, content, understood_request, created_at)
         VALUES ($1, $2, $3, 'assistant', $4, $5::jsonb, NOW())`,
        [randomUUID(), input.threadId, input.turnId, input.content, JSON.stringify(input.understoodRequest)],
      );
    });
  }

  /**
   * Records one held proposal action from the worker. Requires the turn to be running on this run
   * AND the proposal to still be `open`; otherwise 0 rows and `SupersededError`
   * (REQ-ai-support-011 M1, REQ-ai-support-011.S3).
   */
  async recordProposalAction(input: {
    runId: string;
    proposalId: string;
    actionId: string;
    label: string;
    kind: 'quick-write' | 'workflow';
    itemKind?: string;
    itemId?: string;
    itemTitle?: string;
    actionInput?: Record<string, unknown>;
    baseSnapshot?: Record<string, unknown> | null;
    diff?: unknown[];
  }): Promise<void> {
    await this.transaction(async (client) => {
      const turnRes = await client.query(
        `SELECT id FROM assistant_turns WHERE run_id = $1 AND status = 'running'`,
        [input.runId],
      );
      if ((turnRes.rowCount ?? 0) === 0) throw new SupersededError(input.runId);

      const proposalRes = await client.query(
        `SELECT id FROM assistant_proposals WHERE id = $1 AND status = 'open' FOR UPDATE`,
        [input.proposalId],
      );
      if ((proposalRes.rowCount ?? 0) === 0) {
        throw new SupersededError(input.proposalId);
      }

      const orderRes = await client.query<{ next_order: number }>(
        `SELECT COALESCE(MAX("order"), 0)::int + 1 AS next_order
         FROM assistant_proposal_actions WHERE proposal_id = $1`,
        [input.proposalId],
      );
      const nextOrder = orderRes.rows[0]?.next_order ?? 1;

      await client.query(
        `INSERT INTO assistant_proposal_actions
           (id, proposal_id, "order", action_id, label, kind, item_kind, item_id, item_title, input, base_snapshot, diff, status, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb, $12::jsonb, 'held', NOW(), NOW())`,
        [
          randomUUID(),
          input.proposalId,
          nextOrder,
          input.actionId,
          input.label,
          input.kind,
          input.itemKind ?? 'channel',
          input.itemId ?? input.proposalId,
          input.itemTitle ?? input.label,
          JSON.stringify(input.actionInput ?? {}),
          input.baseSnapshot ? JSON.stringify(input.baseSnapshot) : null,
          JSON.stringify(input.diff ?? []),
        ],
      );
      await client.query(
        `UPDATE assistant_proposals SET updated_at = NOW() WHERE id = $1`,
        [input.proposalId],
      );
    });
  }

  /**
   * Terminal success: turn, run and the `completed` event commit together. Requires the turn to be
   * running on this run; otherwise `SupersededError` (REQ-ai-support-013 M1).
   */
  async markTurnCompleted(input: {
    turnId: string;
    runId: string;
    replyText: string;
    understoodRequest: Record<string, unknown>;
    traceId?: string;
  }): Promise<{ event: AgentEvent }> {
    const outcome = await this.transaction(async (client) => {
      const updated = await client.query(
        `UPDATE assistant_turns
         SET status = 'completed', reply_text = $3, understood_request = $4::jsonb, updated_at = NOW()
         WHERE id = $1 AND run_id = $2 AND status = 'running'`,
        [input.turnId, input.runId, input.replyText, JSON.stringify(input.understoodRequest)],
      );
      if ((updated.rowCount ?? 0) === 0) throw new SupersededError(input.turnId);

      const event = await appendRunEvent(
        client,
        {
          type: 'completed',
          runId: input.runId,
          traceId: input.traceId || randomUUID(),
          output: 'Assistant turn completed',
        },
        ['queued', 'running'],
      );
      if (!event) throw new SupersededError(input.turnId);
      return { event };
    });
    await this.publishSafely(outcome.event);
    return outcome;
  }

  /** Terminal failure: turn, run and the `failed` event commit together (REQ-ai-support-013 M1). */
  async markTurnFailed(input: {
    turnId: string;
    runId: string;
    error: string;
    traceId?: string;
  }): Promise<{ event: AgentEvent }> {
    const outcome = await this.transaction(async (client) => {
      const updated = await client.query(
        `UPDATE assistant_turns
         SET status = 'failed', failed_error = $3, updated_at = NOW()
         WHERE id = $1 AND run_id = $2 AND status IN ('queued', 'running')`,
        [input.turnId, input.runId, input.error],
      );
      if ((updated.rowCount ?? 0) === 0) throw new SupersededError(input.turnId);

      const event = await appendRunEvent(
        client,
        {
          type: 'failed',
          runId: input.runId,
          traceId: input.traceId || randomUUID(),
          error: input.error,
        },
        ['queued', 'running'],
      );
      if (!event) throw new SupersededError(input.turnId);
      return { event };
    });
    await this.publishSafely(outcome.event);
    return outcome;
  }

  /**
   * Closes the turn of a stalled or claim-failed job (REQ-ai-support-013 M3, M4). CAS on a
   * `queued` or `running` turn: an already-terminal turn is a no-op that publishes nothing.
   */
  async failAbandonedTurn(input: {
    turnId: string;
    runId: string;
    reason: string;
  }): Promise<{ failedEvent: AgentEvent | null }> {
    const outcome = await this.transaction(async (client) => {
      const updated = await client.query(
        `UPDATE assistant_turns
         SET status = 'failed', failed_error = $3, updated_at = NOW()
         WHERE id = $1 AND run_id = $2 AND status IN ('queued', 'running')`,
        [input.turnId, input.runId, input.reason],
      );
      if ((updated.rowCount ?? 0) === 0) return { failedEvent: null };

      const event = await appendRunEvent(
        client,
        {
          type: 'failed',
          runId: input.runId,
          traceId: randomUUID(),
          error: input.reason,
        },
        ['queued', 'running'],
      );
      return { failedEvent: event };
    });
    if (outcome.failedEvent) await this.publishSafely(outcome.failedEvent);
    return outcome;
  }

  /**
   * Appends one turn event (`tool.call`, `tool.result`, `message.delta`) to the run and publishes it
   * to the open stream, under the run's own lock so no event is ever written after a terminal one
   * (REQ-ai-support-002 M2, REQ-ai-support-013 N2).
   *
   * Returns the stored event, or `null` when the run is already terminal (the owner cancelled, or a
   * redelivery lost the race) — in which case nothing is appended and nothing is published.
   */
  async emitTurnEvent(input: AgentEventInput): Promise<AgentEvent | null> {
    const event = await this.transaction((client) => appendRunEvent(client, input));
    if (event) await this.publishSafely(event);
    return event;
  }

  /** Reads the turn so a redelivered job can short-circuit before any model work. */
  async findTurn(turnId: string): Promise<{ status: string; runId: string } | null> {
    const res = await this.pool.query(
      `SELECT status, run_id FROM assistant_turns WHERE id = $1`,
      [turnId],
    );
    const row = res.rows[0] as { status: string; run_id: string } | undefined;
    return row ? { status: row.status, runId: row.run_id } : null;
  }

  /** Records a PII-free `call_manifests` row after a turn (REQ-ai-support-010 M3). */
  async recordCallManifest(input: {
    runId: string;
    role: string;
    contractVersion: string;
    blocks: string[];
    systemChars: number;
    userChars: number;
    stepsUsed: number;
  }): Promise<void> {
    await this.pool.query(
      `INSERT INTO call_manifests
         (id, run_id, role, contract_version, blocks, system_chars, user_chars, steps_used, created_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, NOW())`,
      [
        randomUUID(),
        input.runId,
        input.role,
        input.contractVersion,
        JSON.stringify(input.blocks),
        input.systemChars,
        input.userChars,
        input.stepsUsed,
      ],
    );
  }
}

export type AssistantRunStatus = RunStatus;
export { AgentEventSchema };
