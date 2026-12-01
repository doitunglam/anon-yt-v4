import { AgentEventSchema, type AgentEvent } from '@aio/agent-events';
import type {
  ActionDiffRow,
  AssistantItemKind,
  AssistantMode,
  AssistantTurnStatus,
  ProposalActionKind,
  ProposalActionStatus,
  ProposalStatus,
} from '@aio/contract';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import {
  ACTIVE_TURN_STATUSES,
  type AssistantMessageRecord,
  type AssistantRepository,
  type AssistantThreadDetail,
  type AssistantTurnRecord,
  type BeginTurnInput,
  deriveUnderstoodRequest,
  type OpenProposalSummary,
  type ProposalActionOutcome,
  type ProposalActionRecord,
  type ProposalRecord,
  type RecordHeldProposalActionInput,
  type RecordYoloProposalActionInput,
  type WorkContextEntry,
  type WorkContextRecord,
  type WorkContextRepository,
  AssistantConflictError,
  AssistantNotFoundError,
} from '../../domain/assistant.js';
import { randomUUID } from 'node:crypto';
import type { AppDatabase } from './client.js';
import type { OpenProposalCounter } from '../../application/channels.service.js';
import {
  assistantMessagesTable,
  assistantProposalActionsTable,
  assistantProposalsTable,
  assistantThreadsTable,
  assistantTurnsTable,
  runEventsTable,
  runsTable,
  workContextsTable,
  type WorkContextRow,
} from './schema.js';

type Db = AppDatabase;
type Tx = Db;

const TERMINAL_EVENT_STATUS: Record<string, string> = {
  completed: 'completed',
  failed: 'failed',
  cancelled: 'cancelled',
  queued: 'queued',
  running: 'running',
  awaiting_approval: 'awaiting_approval',
};

function payloadOf(event: AgentEvent): Record<string, unknown> {
  const record: Record<string, unknown> = { ...event };
  delete record.runId;
  delete record.seq;
  delete record.type;
  delete record.traceId;
  delete record.ts;
  return record;
}

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : value;
}

/**
 * Appends one event inside the caller's transaction under the `runs` row lock, only while the run
 * is in an expected status. Returns `null` when it wrote nothing (the run is terminal or gone).
 */
async function appendEvent(
  tx: Tx,
  input: {
    runId: string;
    traceId: string;
    type: AgentEvent['type'];
    payload?: Record<string, unknown>;
  },
  expectedStatuses: string[],
): Promise<AgentEvent | null> {
  const locked = await tx.execute(
    sql`SELECT status FROM runs WHERE id = ${input.runId} FOR UPDATE`,
  );
  const row = locked.rows[0] as { status: string } | undefined;
  if (!row) return null;
  if (!expectedStatuses.includes(row.status)) return null;

  const seqRes = await tx.execute(
    sql`SELECT COALESCE(MAX(seq), 0) + 1 AS next_seq FROM run_events WHERE run_id = ${input.runId}`,
  );
  const seqRow = seqRes.rows[0] as { next_seq: number | string } | undefined;
  const seq = Number(seqRow?.next_seq ?? 1);
  const now = new Date();
  const event = AgentEventSchema.parse({
    ...(input.payload ?? {}),
    runId: input.runId,
    seq,
    type: input.type,
    traceId: input.traceId,
    ts: now.toISOString(),
  });

  await tx.execute(
    sql`INSERT INTO run_events (run_id, seq, type, payload, trace_id, ts)
        VALUES (${event.runId}, ${event.seq}, ${event.type}, ${JSON.stringify(
          payloadOf(event),
        )}::jsonb, ${event.traceId}, ${now})`,
  );
  await tx.execute(
    sql`UPDATE runs SET status = ${
      TERMINAL_EVENT_STATUS[event.type] ?? 'running'
    }, updated_at = ${now} WHERE id = ${event.runId}`,
  );
  return event;
}

type ThreadRow = typeof assistantThreadsTable.$inferSelect;
type TurnRow = typeof assistantTurnsTable.$inferSelect;
type MessageRow = typeof assistantMessagesTable.$inferSelect;
type ProposalRow = typeof assistantProposalsTable.$inferSelect;
type ActionRow = typeof assistantProposalActionsTable.$inferSelect;

function mapTurn(row: TurnRow): AssistantTurnRecord {
  return {
    id: row.id,
    threadId: row.threadId,
    runId: row.runId,
    mode: row.mode as AssistantMode,
    status: row.status as AssistantTurnStatus,
    userMessage: row.userMessage,
    understoodRequest: (row.understoodRequest ?? null) as AssistantTurnRecord['understoodRequest'],
    replyText: row.replyText,
    proposalId: row.proposalId,
    failedError: row.failedError,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

function mapMessage(row: MessageRow): AssistantMessageRecord {
  return {
    id: row.id,
    threadId: row.threadId,
    turnId: row.turnId,
    role: row.role as 'owner' | 'assistant',
    content: row.content,
    understoodRequest: (row.understoodRequest ??
      null) as AssistantMessageRecord['understoodRequest'],
    createdAt: iso(row.createdAt),
  };
}

function mapAction(row: ActionRow): ProposalActionRecord {
  return {
    id: row.id,
    proposalId: row.proposalId,
    order: row.order,
    actionId: row.actionId,
    label: row.label,
    kind: row.kind as ProposalActionKind,
    item: { kind: row.itemKind as AssistantItemKind, id: row.itemId, title: row.itemTitle },
    input: (row.input ?? {}) as Record<string, unknown>,
    baseSnapshot: (row.baseSnapshot ?? null) as Record<string, unknown> | null,
    beforeSnapshot: (row.beforeSnapshot ?? null) as Record<string, unknown> | null,
    afterSnapshot: (row.afterSnapshot ?? null) as Record<string, unknown> | null,
    diff: (row.diff ?? []) as ActionDiffRow[],
    status: row.status as ProposalActionStatus,
    runId: row.runId,
    reason: row.reason,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

function mapProposal(row: ProposalRow, actions: ActionRow[]): ProposalRecord {
  return {
    id: row.id,
    threadId: row.threadId,
    turnId: row.turnId,
    mode: row.mode as AssistantMode,
    status: row.status as ProposalStatus,
    understoodRequest:
      row.understoodRequest as unknown as ProposalRecord['understoodRequest'],
    actions: actions.map(mapAction),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
  };
}

/**
 * Drizzle implementation of the required intent-only `AssistantRepository` port. Every write is
 * one transaction that takes its row lock (`SELECT … FOR UPDATE`) before it reads and decides
 * (design.md → Repository ports, REQ-ai-support-012 M1, REQ-ai-support-014).
 */
export class DrizzleAssistantRepository implements AssistantRepository {
  constructor(private readonly db: Db) {}

  private async actionRowsFor(
    runner: Db | Tx,
    proposalIds: string[],
  ): Promise<Map<string, ActionRow[]>> {
    const out = new Map<string, ActionRow[]>();
    if (proposalIds.length === 0) return out;
    const rows = (await runner
      .select()
      .from(assistantProposalActionsTable)
      .where(inArray(assistantProposalActionsTable.proposalId, proposalIds))
      .orderBy(asc(assistantProposalActionsTable.order))) as ActionRow[];
    for (const row of rows) {
      const list = out.get(row.proposalId) ?? [];
      list.push(row);
      out.set(row.proposalId, list);
    }
    return out;
  }

  async getThread(threadId: string): Promise<AssistantThreadDetail | null> {
    const threadRows = (await this.db
      .select()
      .from(assistantThreadsTable)
      .where(eq(assistantThreadsTable.id, threadId))
      .limit(1)) as ThreadRow[];
    const thread = threadRows[0];
    if (!thread) return null;

    const turns = (await this.db
      .select()
      .from(assistantTurnsTable)
      .where(eq(assistantTurnsTable.threadId, threadId))
      .orderBy(asc(assistantTurnsTable.createdAt))) as TurnRow[];
    const messages = (await this.db
      .select()
      .from(assistantMessagesTable)
      .where(eq(assistantMessagesTable.threadId, threadId))
      .orderBy(asc(assistantMessagesTable.createdAt))) as MessageRow[];
    const proposals = (await this.db
      .select()
      .from(assistantProposalsTable)
      .where(eq(assistantProposalsTable.threadId, threadId))
      .orderBy(asc(assistantProposalsTable.createdAt))) as ProposalRow[];
    const actionsByProposal = await this.actionRowsFor(
      this.db,
      proposals.map((p) => p.id),
    );

    const mappedTurns = turns.map(mapTurn);
    const activeTurn =
      mappedTurns.find((t) => ACTIVE_TURN_STATUSES.includes(t.status)) ?? null;

    return {
      id: thread.id,
      selection:
        thread.itemKind && thread.itemId && thread.itemTitle
          ? {
              kind: thread.itemKind as AssistantItemKind,
              id: thread.itemId,
              title: thread.itemTitle,
            }
          : null,
      activeTurn,
      turns: mappedTurns,
      messages: messages.map(mapMessage),
      proposals: proposals.map((p) => mapProposal(p, actionsByProposal.get(p.id) ?? [])),
      createdAt: iso(thread.createdAt),
      updatedAt: iso(thread.updatedAt),
    };
  }

  async getTurn(turnId: string): Promise<AssistantTurnRecord | null> {
    const rows = (await this.db
      .select()
      .from(assistantTurnsTable)
      .where(eq(assistantTurnsTable.id, turnId))
      .limit(1)) as TurnRow[];
    return rows[0] ? mapTurn(rows[0]) : null;
  }

  async beginTurn(
    input: BeginTurnInput,
    now: Date,
  ): Promise<{
    turn: AssistantTurnRecord;
    runId: string;
    proposalId: string | null;
    queuedEvent: AgentEvent;
  }> {
    return this.db.transaction(async (tx) => {
      // Lock the thread row; decide from the locked row (REQ-ai-support-012 M1).
      const threadRows = (await tx
        .select()
        .from(assistantThreadsTable)
        .where(eq(assistantThreadsTable.id, input.threadId))
        .for('update')
        .limit(1)) as ThreadRow[];
      if (!threadRows[0]) {
        if (!input.createIfMissing) {
          throw new AssistantNotFoundError(`Thread ${input.threadId} not found`);
        }
        await tx.insert(assistantThreadsTable).values({
          id: input.threadId,
          itemKind: input.selection?.kind ?? null,
          itemId: input.selection?.id ?? null,
          itemTitle: input.selection?.title ?? null,
          createdAt: now,
          updatedAt: now,
        });
      } else if (input.selection) {
        await tx
          .update(assistantThreadsTable)
          .set({
            itemKind: input.selection.kind,
            itemId: input.selection.id,
            itemTitle: input.selection.title,
            updatedAt: now,
          })
          .where(eq(assistantThreadsTable.id, input.threadId));
      }

      const active = (await tx
        .select({ id: assistantTurnsTable.id, status: assistantTurnsTable.status })
        .from(assistantTurnsTable)
        .where(
          and(
            eq(assistantTurnsTable.threadId, input.threadId),
            inArray(assistantTurnsTable.status, [...ACTIVE_TURN_STATUSES]),
          ),
        )) as Array<{ id: string; status: string }>;
      if (active[0]) {
        throw new AssistantConflictError(
          `Thread ${input.threadId} already has active turn ${active[0].id}`,
        );
      }

      await tx.insert(runsTable).values({
        id: input.runId,
        status: 'queued',
        prompt: input.message,
        createdAt: now,
        updatedAt: now,
      });
      const queuedEvent: AgentEvent = {
        type: 'queued',
        runId: input.runId,
        seq: 1,
        traceId: input.traceId,
        ts: now.toISOString(),
      };
      await tx.insert(runEventsTable).values({
        runId: input.runId,
        seq: 1,
        type: 'queued',
        payload: payloadOf(queuedEvent),
        traceId: input.traceId,
        ts: now,
      });

      const proposalId = input.mode === 'propose' ? input.proposalId : null;
      const turnRows = (await tx
        .insert(assistantTurnsTable)
        .values({
          id: input.turnId,
          threadId: input.threadId,
          runId: input.runId,
          mode: input.mode,
          status: 'queued',
          userMessage: input.message,
          proposalId,
          createdAt: now,
          updatedAt: now,
        })
        .returning()) as TurnRow[];

      await tx.insert(assistantMessagesTable).values({
        id: `msg_${input.turnId}_owner`,
        threadId: input.threadId,
        turnId: input.turnId,
        role: 'owner',
        content: input.message,
        createdAt: now,
      });

      if (input.mode === 'propose' && proposalId) {
        await tx.insert(assistantProposalsTable).values({
          id: proposalId,
          threadId: input.threadId,
          turnId: input.turnId,
          mode: 'propose',
          status: 'open',
          understoodRequest: deriveUnderstoodRequest({
            message: input.message,
            mode: 'propose',
            ...(input.selection ? { selection: input.selection } : {}),
          }) as unknown as Record<string, unknown>,
          createdAt: now,
          updatedAt: now,
        });
      }

      return {
        turn: mapTurn(turnRows[0]!),
        runId: input.runId,
        proposalId,
        queuedEvent,
      };
    });
  }

  async cancelTurn(
    turnId: string,
    now: Date,
  ): Promise<{ turn: AssistantTurnRecord; cancelledEvent: AgentEvent }> {
    return this.db.transaction(async (tx) => {
      const rows = (await tx
        .select()
        .from(assistantTurnsTable)
        .where(eq(assistantTurnsTable.id, turnId))
        .for('update')
        .limit(1)) as TurnRow[];
      const row = rows[0];
      if (!row) throw new AssistantNotFoundError(`Turn ${turnId} not found`);
      if (row.status !== 'queued' && row.status !== 'running') {
        throw new AssistantConflictError(`Turn ${turnId} is already ${row.status}`);
      }
      const traceRes = (await tx
        .select({ traceId: runEventsTable.traceId })
        .from(runEventsTable)
        .where(eq(runEventsTable.runId, row.runId))
        .orderBy(asc(runEventsTable.seq))
        .limit(1)) as Array<{ traceId: string }>;
      const traceId = traceRes[0]?.traceId ?? `trace_${row.runId}`;

      const updated = (await tx
        .update(assistantTurnsTable)
        .set({ status: 'cancelled', updatedAt: now })
        .where(eq(assistantTurnsTable.id, turnId))
        .returning()) as TurnRow[];

      const cancelledEvent = await appendEvent(
        tx,
        { runId: row.runId, traceId, type: 'cancelled' },
        ['queued', 'running'],
      );
      if (!cancelledEvent) {
        // The run ended under us: the turn cannot stay `cancelled` without its run.
        throw new AssistantConflictError(`Turn ${turnId} run is already terminal`);
      }
      return { turn: mapTurn(updated[0]!), cancelledEvent };
    });
  }

  async failQueuedTurn(
    turnId: string,
    runId: string,
    reason: string,
    now: Date,
  ): Promise<{ failedEvent: AgentEvent | null }> {
    return this.db.transaction(async (tx) => {
      const rows = (await tx
        .select()
        .from(assistantTurnsTable)
        .where(eq(assistantTurnsTable.id, turnId))
        .for('update')
        .limit(1)) as TurnRow[];
      const row = rows[0];
      if (!row || row.runId !== runId || row.status !== 'queued') {
        return { failedEvent: null };
      }
      const traceRes = (await tx
        .select({ traceId: runEventsTable.traceId })
        .from(runEventsTable)
        .where(eq(runEventsTable.runId, runId))
        .orderBy(asc(runEventsTable.seq))
        .limit(1)) as Array<{ traceId: string }>;
      const traceId = traceRes[0]?.traceId ?? `trace_${runId}`;

      await tx
        .update(assistantTurnsTable)
        .set({ status: 'failed', failedError: reason, updatedAt: now })
        .where(eq(assistantTurnsTable.id, turnId));

      const failedEvent = await appendEvent(
        tx,
        { runId, traceId, type: 'failed', payload: { error: reason } },
        ['queued'],
      );
      return { failedEvent };
    });
  }

  async listProposals(threadId: string): Promise<ProposalRecord[]> {
    const proposals = (await this.db
      .select()
      .from(assistantProposalsTable)
      .where(eq(assistantProposalsTable.threadId, threadId))
      .orderBy(asc(assistantProposalsTable.createdAt))) as ProposalRow[];
    const actionsByProposal = await this.actionRowsFor(
      this.db,
      proposals.map((p) => p.id),
    );
    return proposals.map((p) => mapProposal(p, actionsByProposal.get(p.id) ?? []));
  }

  async listOpenProposals(filter: {
    itemKind?: AssistantItemKind;
    itemId?: string;
    channelId?: string;
  }): Promise<OpenProposalSummary[]> {
    const proposals = (await this.db
      .select()
      .from(assistantProposalsTable)
      .where(eq(assistantProposalsTable.status, 'open'))) as ProposalRow[];
    const actionsByProposal = await this.actionRowsFor(
      this.db,
      proposals.map((p) => p.id),
    );
    const out: OpenProposalSummary[] = [];
    for (const proposal of proposals) {
      const actions = (actionsByProposal.get(proposal.id) ?? []).map(mapAction);
      const matching = actions.filter((action) => {
        if (filter.itemKind && action.item.kind !== filter.itemKind) return false;
        if (filter.itemId && action.item.id !== filter.itemId) return false;
        if (filter.channelId && action.item.kind === 'channel' && action.item.id !== filter.channelId)
          return false;
        return true;
      });
      if (matching.length === 0) continue;
      const mapped = mapProposal(proposal, actionsByProposal.get(proposal.id) ?? []);
      out.push({
        proposalId: mapped.id,
        threadId: mapped.threadId,
        item: matching[0]!.item,
        labels: matching.map((a) => a.label),
        actionCount: matching.length,
        understoodRequest: mapped.understoodRequest,
      });
    }
    return out;
  }

  async recordHeldProposalAction(
    input: RecordHeldProposalActionInput,
    now: Date,
  ): Promise<ProposalActionRecord> {
    return this.db.transaction(async (tx) => {
      const rows = (await tx
        .select()
        .from(assistantProposalsTable)
        .where(eq(assistantProposalsTable.id, input.proposalId))
        .for('update')
        .limit(1)) as ProposalRow[];
      const proposal = rows[0];
      if (!proposal) throw new AssistantNotFoundError(`Proposal ${input.proposalId} not found`);
      if (proposal.status !== 'open') {
        throw new AssistantConflictError(`Proposal ${input.proposalId} is ${proposal.status}`);
      }
      const existing = (await tx
        .select({ order: assistantProposalActionsTable.order })
        .from(assistantProposalActionsTable)
        .where(eq(assistantProposalActionsTable.proposalId, input.proposalId))) as Array<{
        order: number;
      }>;
      const nextOrder = existing.reduce((max, row) => Math.max(max, row.order), 0) + 1;

      const inserted = (await tx
        .insert(assistantProposalActionsTable)
        .values({
          id: input.id ?? `act_${randomUUID()}`,
          proposalId: input.proposalId,
          order: nextOrder,
          actionId: input.actionId,
          label: input.label,
          kind: input.kind,
          itemKind: input.item.kind,
          itemId: input.item.id,
          itemTitle: input.item.title,
          input: input.input,
          baseSnapshot: input.baseSnapshot,
          diff: input.diff as unknown[],
          status: 'held',
          createdAt: now,
          updatedAt: now,
        })
        .returning()) as ActionRow[];

      await tx
        .update(assistantProposalsTable)
        .set({ updatedAt: now })
        .where(eq(assistantProposalsTable.id, input.proposalId));
      return mapAction(inserted[0]!);
    });
  }

  async recordYoloProposalAction(
    input: RecordYoloProposalActionInput,
    now: Date,
  ): Promise<{ proposal: ProposalRecord; action: ProposalActionRecord }> {
    return this.db.transaction(async (tx) => {
      await tx
        .insert(assistantThreadsTable)
        .values({ id: input.threadId, createdAt: now, updatedAt: now })
        .onConflictDoNothing();

      let rows = (await tx
        .select()
        .from(assistantProposalsTable)
        .where(
          and(
            eq(assistantProposalsTable.threadId, input.threadId),
            eq(assistantProposalsTable.turnId, input.turnId),
            eq(assistantProposalsTable.mode, 'yolo'),
          ),
        )
        .for('update')
        .limit(1)) as ProposalRow[];
      if (!rows[0]) {
        const id = input.proposalId ?? `prop_yolo_${input.turnId}`;
        await tx.insert(assistantProposalsTable).values({
          id,
          threadId: input.threadId,
          turnId: input.turnId,
          mode: 'yolo',
          status: 'applied',
          understoodRequest: input.understoodRequest as unknown as Record<string, unknown>,
          createdAt: now,
          updatedAt: now,
        });
        rows = (await tx
          .select()
          .from(assistantProposalsTable)
          .where(eq(assistantProposalsTable.id, id))
          .for('update')
          .limit(1)) as ProposalRow[];
      }
      const proposal = rows[0]!;
      const existing = (await tx
        .select({ order: assistantProposalActionsTable.order })
        .from(assistantProposalActionsTable)
        .where(eq(assistantProposalActionsTable.proposalId, proposal.id))) as Array<{
        order: number;
      }>;
      const nextOrder = existing.reduce((max, row) => Math.max(max, row.order), 0) + 1;

      const inserted = (await tx
        .insert(assistantProposalActionsTable)
        .values({
          id: input.id ?? `act_${randomUUID()}`,
          proposalId: proposal.id,
          order: nextOrder,
          actionId: input.actionId,
          label: input.label,
          kind: input.kind,
          itemKind: input.item.kind,
          itemId: input.item.id,
          itemTitle: input.item.title,
          input: input.input,
          beforeSnapshot: input.beforeSnapshot ?? null,
          afterSnapshot: input.afterSnapshot ?? null,
          diff: input.diff as unknown[],
          status: input.status,
          runId: input.runId ?? null,
          reason: input.reason ?? null,
          createdAt: now,
          updatedAt: now,
        })
        .returning()) as ActionRow[];

      await tx
        .update(assistantProposalsTable)
        .set({ updatedAt: now })
        .where(eq(assistantProposalsTable.id, proposal.id));

      const allActions = (await tx
        .select()
        .from(assistantProposalActionsTable)
        .where(eq(assistantProposalActionsTable.proposalId, proposal.id))
        .orderBy(asc(assistantProposalActionsTable.order))) as ActionRow[];

      return {
        proposal: mapProposal(proposal, allActions),
        action: mapAction(inserted[0]!),
      };
    });
  }

  async applyLockedProposal(
    proposalId: string,
    executor: (
      proposal: ProposalRecord,
    ) => Promise<{ outcomes: ProposalActionOutcome[]; finalStatus: ProposalStatus }>,
    now: Date,
  ): Promise<ProposalRecord> {
    return this.db.transaction(async (tx) => {
      const rows = (await tx
        .select()
        .from(assistantProposalsTable)
        .where(eq(assistantProposalsTable.id, proposalId))
        .for('update')
        .limit(1)) as ProposalRow[];
      const proposal = rows[0];
      if (!proposal) throw new AssistantNotFoundError(`Proposal ${proposalId} not found`);
      if (proposal.status !== 'open') {
        throw new AssistantConflictError(`Proposal ${proposalId} is ${proposal.status}`);
      }
      const actionRows = (await tx
        .select()
        .from(assistantProposalActionsTable)
        .where(eq(assistantProposalActionsTable.proposalId, proposalId))
        .orderBy(asc(assistantProposalActionsTable.order))
        .for('update')) as ActionRow[];

      const { outcomes, finalStatus } = await executor(mapProposal(proposal, actionRows));

      for (const outcome of outcomes) {
        const patch: Record<string, unknown> = { status: outcome.status, updatedAt: now };
        if (outcome.beforeSnapshot !== undefined) patch.beforeSnapshot = outcome.beforeSnapshot;
        if (outcome.afterSnapshot !== undefined) patch.afterSnapshot = outcome.afterSnapshot;
        if (outcome.runId !== undefined) patch.runId = outcome.runId;
        if (outcome.reason !== undefined) patch.reason = outcome.reason;
        await tx
          .update(assistantProposalActionsTable)
          .set(patch)
          .where(eq(assistantProposalActionsTable.id, outcome.actionId));
      }
      await tx
        .update(assistantProposalsTable)
        .set({ status: finalStatus, updatedAt: now })
        .where(eq(assistantProposalsTable.id, proposalId));

      const updated = (await tx
        .select()
        .from(assistantProposalsTable)
        .where(eq(assistantProposalsTable.id, proposalId))
        .limit(1)) as ProposalRow[];
      const updatedActions = (await tx
        .select()
        .from(assistantProposalActionsTable)
        .where(eq(assistantProposalActionsTable.proposalId, proposalId))
        .orderBy(asc(assistantProposalActionsTable.order))) as ActionRow[];
      return mapProposal(updated[0]!, updatedActions);
    });
  }

  async discardProposal(proposalId: string, now: Date): Promise<ProposalRecord> {
    return this.db.transaction(async (tx) => {
      const rows = (await tx
        .select()
        .from(assistantProposalsTable)
        .where(eq(assistantProposalsTable.id, proposalId))
        .for('update')
        .limit(1)) as ProposalRow[];
      const proposal = rows[0];
      if (!proposal) throw new AssistantNotFoundError(`Proposal ${proposalId} not found`);
      if (proposal.status !== 'open') {
        throw new AssistantConflictError(`Proposal ${proposalId} is ${proposal.status}`);
      }
      await tx
        .update(assistantProposalsTable)
        .set({ status: 'discarded', updatedAt: now })
        .where(eq(assistantProposalsTable.id, proposalId));
      await tx
        .update(assistantProposalActionsTable)
        .set({ status: 'discarded', updatedAt: now })
        .where(eq(assistantProposalActionsTable.proposalId, proposalId));

      const updated = (await tx
        .select()
        .from(assistantProposalsTable)
        .where(eq(assistantProposalsTable.id, proposalId))
        .limit(1)) as ProposalRow[];
      const updatedActions = (await tx
        .select()
        .from(assistantProposalActionsTable)
        .where(eq(assistantProposalActionsTable.proposalId, proposalId))
        .orderBy(asc(assistantProposalActionsTable.order))) as ActionRow[];
      return mapProposal(updated[0]!, updatedActions);
    });
  }

  async undoLockedAction(
    actionId: string,
    executor: (ctx: { action: ProposalActionRecord; proposal: ProposalRecord }) => Promise<void>,
    now: Date,
  ): Promise<{ action: ProposalActionRecord; proposal: ProposalRecord }> {
    return this.db.transaction(async (tx) => {
      const rows = (await tx
        .select()
        .from(assistantProposalActionsTable)
        .where(eq(assistantProposalActionsTable.id, actionId))
        .for('update')
        .limit(1)) as ActionRow[];
      const actionRow = rows[0];
      if (!actionRow) throw new AssistantNotFoundError(`Action ${actionId} not found`);
      if (actionRow.kind !== 'quick-write') {
        throw new AssistantConflictError(`Workflow action ${actionId} cannot be undone`);
      }
      if (actionRow.status !== 'applied') {
        throw new AssistantConflictError(
          `Action ${actionId} is ${actionRow.status} and cannot be undone`,
        );
      }
      const proposalRows = (await tx
        .select()
        .from(assistantProposalsTable)
        .where(eq(assistantProposalsTable.id, actionRow.proposalId))
        .for('update')
        .limit(1)) as ProposalRow[];
      const proposalRow = proposalRows[0];
      if (!proposalRow) {
        throw new AssistantNotFoundError(`Proposal ${actionRow.proposalId} not found`);
      }
      const allActions = (await tx
        .select()
        .from(assistantProposalActionsTable)
        .where(eq(assistantProposalActionsTable.proposalId, proposalRow.id))
        .orderBy(asc(assistantProposalActionsTable.order))) as ActionRow[];

      await executor({
        action: mapAction(actionRow),
        proposal: mapProposal(proposalRow, allActions),
      });

      await tx
        .update(assistantProposalActionsTable)
        .set({ status: 'undone', updatedAt: now })
        .where(eq(assistantProposalActionsTable.id, actionId));

      const updatedAction = (await tx
        .select()
        .from(assistantProposalActionsTable)
        .where(eq(assistantProposalActionsTable.id, actionId))
        .limit(1)) as ActionRow[];
      const updatedActions = (await tx
        .select()
        .from(assistantProposalActionsTable)
        .where(eq(assistantProposalActionsTable.proposalId, proposalRow.id))
        .orderBy(asc(assistantProposalActionsTable.order))) as ActionRow[];
      return {
        action: mapAction(updatedAction[0]!),
        proposal: mapProposal(proposalRow, updatedActions),
      };
    });
  }
}

/** Drizzle implementation of the required `WorkContextRepository` port (REQ-ai-support-009). */
export class DrizzleWorkContextRepository implements WorkContextRepository {
  constructor(private readonly db: Db) {}

  private async readRow(
    itemKind: AssistantItemKind,
    itemId: string,
  ): Promise<WorkContextRow | null> {
    const rows = (await this.db
      .select()
      .from(workContextsTable)
      .where(and(eq(workContextsTable.itemKind, itemKind), eq(workContextsTable.itemId, itemId)))
      .limit(1)) as WorkContextRow[];
    return rows[0] ?? null;
  }

  async getWorkContext(
    itemKind: AssistantItemKind,
    itemId: string,
  ): Promise<WorkContextRecord | null> {
    const row = await this.readRow(itemKind, itemId);
    if (!row) return null;
    return {
      id: row.id,
      itemKind: row.itemKind as AssistantItemKind,
      itemId: row.itemId,
      outputRevision: row.outputRevision,
      entries: row.entries as WorkContextEntry[],
      updatedAt: iso(row.updatedAt),
    };
  }

  async upsertWorkContext(
    input: {
      itemKind: AssistantItemKind;
      itemId: string;
      outputRevision: string;
      entries: WorkContextEntry[];
    },
    now: Date,
  ): Promise<WorkContextRecord> {
    const id = `wc_${input.itemKind}_${input.itemId}`;
    await this.db
      .insert(workContextsTable)
      .values({
        id,
        itemKind: input.itemKind,
        itemId: input.itemId,
        outputRevision: input.outputRevision,
        entries: input.entries as unknown[],
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [workContextsTable.itemKind, workContextsTable.itemId],
        set: {
          outputRevision: input.outputRevision,
          entries: input.entries as unknown[],
          updatedAt: now,
        },
      });
    const saved = await this.readRow(input.itemKind, input.itemId);
    return {
      id: saved?.id ?? id,
      itemKind: input.itemKind,
      itemId: input.itemId,
      outputRevision: input.outputRevision,
      entries: input.entries,
      updatedAt: now.toISOString(),
    };
  }
}

/**
 * Counts the `open` assistant proposals that target each channel, for channel activity
 * (REQ-ai-support-001 M3). A proposal counts once per channel, whatever the number of its held
 * actions on that channel.
 */
export class DrizzleOpenProposalCounter implements OpenProposalCounter {
  constructor(private readonly db: Db) {}

  async countsForChannels(channelIds: string[]): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    if (channelIds.length === 0) return out;
    // One row per (proposal, channel) pair: a proposal counts once for a channel, and a channel
    // with several open proposals counts each of them.
    const rows = (await this.db
      .selectDistinct({
        proposalId: assistantProposalsTable.id,
        channelId: assistantProposalActionsTable.itemId,
      })
      .from(assistantProposalsTable)
      .innerJoin(
        assistantProposalActionsTable,
        eq(assistantProposalActionsTable.proposalId, assistantProposalsTable.id),
      )
      .where(
        and(
          eq(assistantProposalsTable.status, 'open'),
          eq(assistantProposalActionsTable.itemKind, 'channel'),
          inArray(assistantProposalActionsTable.itemId, channelIds),
        ),
      )) as Array<{ proposalId: string; channelId: string }>;
    for (const row of rows) {
      out.set(row.channelId, (out.get(row.channelId) ?? 0) + 1);
    }
    return out;
  }
}
