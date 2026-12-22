import type { AgentEvent } from '@aio/agent-events';
import { deriveUnderstoodRequest } from '../domain/assistant.js';

export type AssistantMode = 'propose' | 'yolo';
export type AssistantItemKind = 'channel' | 'series' | 'move' | 'episode';
export type AssistantTurnStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
export type ProposalStatus = 'open' | 'applied' | 'partially_applied' | 'stale' | 'discarded';
export type ProposalActionKind = 'quick-write' | 'workflow';
export type ProposalActionStatus =
  'held' | 'applied' | 'running' | 'undone' | 'refused' | 'skipped' | 'discarded';

export interface AssistantItemRef {
  kind: AssistantItemKind;
  id: string;
  title: string;
}

export interface UnderstoodRequest {
  summary: string;
  intent: string;
  mode: AssistantMode;
  targetItem?: AssistantItemRef;
}

export interface ActionDiffRow {
  field: string;
  before: unknown;
  after: unknown;
}

export interface ProposalActionRecord {
  id: string;
  proposalId: string;
  order: number;
  actionId: string;
  label: string;
  kind: ProposalActionKind;
  item: AssistantItemRef;
  input: Record<string, unknown>;
  baseSnapshot: Record<string, unknown> | null;
  beforeSnapshot: Record<string, unknown> | null;
  afterSnapshot: Record<string, unknown> | null;
  diff: ActionDiffRow[];
  status: ProposalActionStatus;
  runId: string | null;
  reason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProposalRecord {
  id: string;
  threadId: string;
  turnId: string;
  mode: AssistantMode;
  status: ProposalStatus;
  understoodRequest: UnderstoodRequest;
  actions: ProposalActionRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface OpenProposalSummary {
  proposalId: string;
  threadId: string;
  item: AssistantItemRef;
  labels: string[];
  actionCount: number;
  understoodRequest: UnderstoodRequest;
}

export interface AssistantMessageRecord {
  id: string;
  threadId: string;
  turnId: string;
  role: 'owner' | 'assistant';
  content: string;
  understoodRequest: UnderstoodRequest | null;
  createdAt: string;
}

export interface AssistantTurnRecord {
  id: string;
  threadId: string;
  runId: string;
  mode: AssistantMode;
  status: AssistantTurnStatus;
  userMessage: string;
  understoodRequest: UnderstoodRequest | null;
  replyText: string | null;
  proposalId: string | null;
  failedError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AssistantThreadDetail {
  id: string;
  selection: AssistantItemRef | null;
  activeTurn: AssistantTurnRecord | null;
  turns: AssistantTurnRecord[];
  messages: AssistantMessageRecord[];
  proposals: ProposalRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface WorkContextEntry {
  stage: string;
  agentRole: string;
  summary: string;
  rationale: string;
  outputRevision: string;
  createdAt: string;
}

export interface WorkContextRecord {
  id: string;
  itemKind: AssistantItemKind;
  itemId: string;
  outputRevision: string;
  entries: WorkContextEntry[];
  updatedAt: string;
}

export class InMemoryAssistantNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AssistantNotFoundError';
  }
}

export class InMemoryAssistantConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AssistantConflictError';
  }
}

/** Required intent-only repository port (design.md -> Repository ports, REQ-ai-support-014). */
export interface ProposalActionOutcome {
  actionId: string;
  status: ProposalActionStatus;
  beforeSnapshot?: Record<string, unknown> | null;
  afterSnapshot?: Record<string, unknown> | null;
  runId?: string | null;
  reason?: string | null;
}

export interface AssistantRepository {
  getThread(threadId: string): Promise<AssistantThreadDetail | null>;
  getTurn(turnId: string): Promise<AssistantTurnRecord | null>;
  beginTurn(
    input: {
      threadId: string;
      turnId: string;
      runId: string;
      traceId: string;
      proposalId: string | null;
      message: string;
      mode: AssistantMode;
      selection?: AssistantItemRef;
      createIfMissing?: boolean;
    },
    now: Date,
  ): Promise<{
    turn: AssistantTurnRecord;
    runId: string;
    proposalId: string | null;
    queuedEvent: AgentEvent;
  }>;
  cancelTurn(
    turnId: string,
    now: Date,
  ): Promise<{ turn: AssistantTurnRecord; cancelledEvent: AgentEvent }>;
  failQueuedTurn(
    turnId: string,
    runId: string,
    reason: string,
    now: Date,
  ): Promise<{ failedEvent: AgentEvent | null }>;
  listProposals(threadId: string): Promise<ProposalRecord[]>;
  listOpenProposals(filter: {
    itemKind?: AssistantItemKind;
    itemId?: string;
    channelId?: string;
  }): Promise<OpenProposalSummary[]>;
  recordHeldProposalAction(
    input: {
      id?: string;
      proposalId: string;
      actionId: string;
      label: string;
      kind: ProposalActionKind;
      item: AssistantItemRef;
      input: Record<string, unknown>;
      baseSnapshot: Record<string, unknown> | null;
      diff: ActionDiffRow[];
    },
    now: Date,
  ): Promise<ProposalActionRecord>;
  recordYoloProposalAction(
    input: {
      proposalId?: string;
      id?: string;
      threadId: string;
      turnId: string;
      understoodRequest: UnderstoodRequest;
      actionId: string;
      label: string;
      kind: ProposalActionKind;
      item: AssistantItemRef;
      input: Record<string, unknown>;
      beforeSnapshot?: Record<string, unknown> | null;
      afterSnapshot?: Record<string, unknown> | null;
      diff: ActionDiffRow[];
      status: ProposalActionStatus;
      runId?: string | null;
      reason?: string | null;
    },
    now: Date,
  ): Promise<{ proposal: ProposalRecord; action: ProposalActionRecord }>;
  applyLockedProposal(
    proposalId: string,
    executor: (
      proposal: ProposalRecord,
    ) => Promise<{ outcomes: ProposalActionOutcome[]; finalStatus: ProposalStatus }>,
    now: Date,
  ): Promise<ProposalRecord>;
  discardProposal(proposalId: string, now: Date): Promise<ProposalRecord>;
  undoLockedAction(
    actionId: string,
    executor: (ctx: { action: ProposalActionRecord; proposal: ProposalRecord }) => Promise<void>,
    now: Date,
  ): Promise<{ action: ProposalActionRecord; proposal: ProposalRecord }>;
}

/** Required intent-only work-context repository port (REQ-ai-support-009, REQ-ai-support-014). */
export interface WorkContextRepository {
  getWorkContext(itemKind: AssistantItemKind, itemId: string): Promise<WorkContextRecord | null>;
  upsertWorkContext(
    input: {
      itemKind: AssistantItemKind;
      itemId: string;
      outputRevision: string;
      entries: WorkContextEntry[];
    },
    now: Date,
  ): Promise<WorkContextRecord>;
}

export class InMemoryAssistantRepository implements AssistantRepository {
  private readonly threads = new Map<
    string,
    { id: string; selection: AssistantItemRef | null; createdAt: string; updatedAt: string }
  >();
  private readonly turns = new Map<string, AssistantTurnRecord>();
  private readonly messages = new Map<string, AssistantMessageRecord[]>();
  private readonly proposals = new Map<string, ProposalRecord>();
  private readonly actions = new Map<string, ProposalActionRecord>();
  private readonly runEvents = new Map<string, AgentEvent[]>();
  private readonly locks = new Map<string, Promise<void>>();
  private actionSeq = 0;
  private readonly notFoundCtor: new (msg: string) => Error;
  private readonly conflictCtor: new (msg: string) => Error;

  private async withKeyLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((r) => {
      release = r;
    });
    const tail = prev.then(() => next);
    this.locks.set(key, tail);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.locks.get(key) === tail) {
        this.locks.delete(key);
      }
    }
  }

  constructor(
    errors: {
      NotFound?: new (msg: string) => Error;
      Conflict?: new (msg: string) => Error;
    } = {},
  ) {
    this.notFoundCtor = errors.NotFound ?? InMemoryAssistantNotFoundError;
    this.conflictCtor = errors.Conflict ?? InMemoryAssistantConflictError;
  }

  seedThread(input: { id: string; selection?: AssistantItemRef | null; createdAt?: string }): void {
    const now = input.createdAt ?? '2026-11-30T12:00:00.000Z';
    this.threads.set(input.id, {
      id: input.id,
      selection: input.selection ?? null,
      createdAt: now,
      updatedAt: now,
    });
    if (!this.messages.has(input.id)) this.messages.set(input.id, []);
  }

  seedProposal(proposal: ProposalRecord): void {
    if (!this.threads.has(proposal.threadId)) {
      this.seedThread({ id: proposal.threadId });
    }
    this.proposals.set(proposal.id, structuredClone(proposal));
    for (const action of proposal.actions) {
      this.actions.set(action.id, structuredClone(action));
    }
  }

  seedTurn(turn: AssistantTurnRecord): void {
    if (!this.threads.has(turn.threadId)) {
      this.seedThread({ id: turn.threadId });
    }
    this.turns.set(turn.id, structuredClone(turn));
  }

  async getThread(threadId: string): Promise<AssistantThreadDetail | null> {
    const thr = this.threads.get(threadId);
    if (!thr) return null;
    const turns = [...this.turns.values()].filter((t) => t.threadId === threadId);
    const activeTurn = turns.find((t) => t.status === 'queued' || t.status === 'running') ?? null;
    const proposals = await this.listProposals(threadId);
    return {
      id: thr.id,
      selection: thr.selection ? structuredClone(thr.selection) : null,
      activeTurn: activeTurn ? structuredClone(activeTurn) : null,
      turns: structuredClone(turns),
      messages: structuredClone(this.messages.get(threadId) ?? []),
      proposals,
      createdAt: thr.createdAt,
      updatedAt: thr.updatedAt,
    };
  }

  async getTurn(turnId: string): Promise<AssistantTurnRecord | null> {
    const turn = this.turns.get(turnId);
    return turn ? structuredClone(turn) : null;
  }

  async beginTurn(
    input: {
      threadId: string;
      turnId: string;
      runId: string;
      traceId: string;
      proposalId: string | null;
      message: string;
      mode: AssistantMode;
      selection?: AssistantItemRef;
      createIfMissing?: boolean;
    },
    now: Date,
  ): Promise<{
    turn: AssistantTurnRecord;
    runId: string;
    proposalId: string | null;
    queuedEvent: AgentEvent;
  }> {
    const iso = now.toISOString();
    let thr = this.threads.get(input.threadId);
    if (!thr) {
      if (!input.createIfMissing) {
        throw new this.notFoundCtor(`Thread ${input.threadId} not found`);
      }
      thr = {
        id: input.threadId,
        selection: input.selection ?? null,
        createdAt: iso,
        updatedAt: iso,
      };
      this.threads.set(input.threadId, thr);
      this.messages.set(input.threadId, []);
    } else if (input.selection) {
      thr.selection = structuredClone(input.selection);
      thr.updatedAt = iso;
    }

    const active = [...this.turns.values()].find(
      (t) => t.threadId === input.threadId && (t.status === 'queued' || t.status === 'running'),
    );
    if (active) {
      throw new this.conflictCtor(`Thread ${input.threadId} already has active turn ${active.id}`);
    }

    const turn: AssistantTurnRecord = {
      id: input.turnId,
      threadId: input.threadId,
      runId: input.runId,
      mode: input.mode,
      status: 'queued',
      userMessage: input.message,
      understoodRequest: null,
      replyText: null,
      proposalId: input.mode === 'propose' ? input.proposalId : null,
      failedError: null,
      createdAt: iso,
      updatedAt: iso,
    };
    this.turns.set(turn.id, turn);

    const msgs = this.messages.get(input.threadId) ?? [];
    msgs.push({
      id: `msg_${input.turnId}_owner`,
      threadId: input.threadId,
      turnId: input.turnId,
      role: 'owner',
      content: input.message,
      understoodRequest: null,
      createdAt: iso,
    });
    this.messages.set(input.threadId, msgs);

    if (input.mode === 'propose' && input.proposalId) {
      this.proposals.set(input.proposalId, {
        id: input.proposalId,
        threadId: input.threadId,
        turnId: input.turnId,
        mode: 'propose',
        status: 'open',
        understoodRequest: deriveUnderstoodRequest({
          message: input.message,
          mode: 'propose',
          ...(input.selection ? { selection: input.selection } : {}),
        }),
        actions: [],
        createdAt: iso,
        updatedAt: iso,
      });
    }

    const queuedEvent: AgentEvent = {
      type: 'queued',
      runId: input.runId,
      seq: 1,
      traceId: input.traceId,
      ts: iso,
    };
    this.runEvents.set(input.runId, [queuedEvent]);

    return {
      turn: structuredClone(turn),
      runId: input.runId,
      proposalId: turn.proposalId,
      queuedEvent,
    };
  }

  async cancelTurn(
    turnId: string,
    now: Date,
  ): Promise<{ turn: AssistantTurnRecord; cancelledEvent: AgentEvent }> {
    const turn = this.turns.get(turnId);
    if (!turn) throw new this.notFoundCtor(`Turn ${turnId} not found`);
    if (turn.status !== 'queued' && turn.status !== 'running') {
      throw new this.conflictCtor(`Turn ${turnId} is already ${turn.status}`);
    }
    const iso = now.toISOString();
    turn.status = 'cancelled';
    turn.updatedAt = iso;
    const evs = this.runEvents.get(turn.runId) ?? [];
    const cancelledEvent: AgentEvent = {
      type: 'cancelled',
      runId: turn.runId,
      seq: evs.length + 1,
      traceId: `trace_${turn.runId}`,
      ts: iso,
    };
    evs.push(cancelledEvent);
    this.runEvents.set(turn.runId, evs);
    return { turn: structuredClone(turn), cancelledEvent };
  }

  async failQueuedTurn(
    turnId: string,
    runId: string,
    reason: string,
    now: Date,
  ): Promise<{ failedEvent: AgentEvent | null }> {
    const turn = this.turns.get(turnId);
    if (!turn || turn.runId !== runId || turn.status !== 'queued') {
      return { failedEvent: null };
    }
    const iso = now.toISOString();
    turn.status = 'failed';
    turn.failedError = reason;
    turn.updatedAt = iso;
    const evs = this.runEvents.get(runId) ?? [];
    const failedEvent: AgentEvent = {
      type: 'failed',
      runId,
      seq: evs.length + 1,
      traceId: `trace_${runId}`,
      ts: iso,
      error: reason,
    };
    evs.push(failedEvent);
    this.runEvents.set(runId, evs);
    return { failedEvent };
  }

  async listProposals(threadId: string): Promise<ProposalRecord[]> {
    return [...this.proposals.values()]
      .filter((p) => p.threadId === threadId)
      .map((p) => ({
        ...structuredClone(p),
        actions: [...this.actions.values()]
          .filter((a) => a.proposalId === p.id)
          .sort((a, b) => a.order - b.order)
          .map((a) => structuredClone(a)),
      }));
  }

  async listOpenProposals(filter: {
    itemKind?: AssistantItemKind;
    itemId?: string;
    channelId?: string;
  }): Promise<OpenProposalSummary[]> {
    const out: OpenProposalSummary[] = [];
    for (const prop of this.proposals.values()) {
      if (prop.status !== 'open') continue;
      const acts = [...this.actions.values()].filter((a) => a.proposalId === prop.id);
      const matching = acts.filter((a) => {
        if (filter.itemKind && a.item.kind !== filter.itemKind) return false;
        if (filter.itemId && a.item.id !== filter.itemId) return false;
        if (filter.channelId && a.item.kind === 'channel' && a.item.id !== filter.channelId) {
          return false;
        }
        return true;
      });
      if (matching.length === 0) continue;
      out.push({
        proposalId: prop.id,
        threadId: prop.threadId,
        item: structuredClone(matching[0]!.item),
        labels: matching.map((a) => a.label),
        actionCount: matching.length,
        understoodRequest: structuredClone(prop.understoodRequest),
      });
    }
    return out;
  }

  async recordHeldProposalAction(
    input: {
      id?: string;
      proposalId: string;
      actionId: string;
      label: string;
      kind: ProposalActionKind;
      item: AssistantItemRef;
      input: Record<string, unknown>;
      baseSnapshot: Record<string, unknown> | null;
      diff: ActionDiffRow[];
    },
    now: Date,
  ): Promise<ProposalActionRecord> {
    return this.withKeyLock(`proposal:${input.proposalId}`, async () => {
      const prop = this.proposals.get(input.proposalId);
      if (!prop) throw new this.notFoundCtor(`Proposal ${input.proposalId} not found`);
      if (prop.status !== 'open') {
        throw new this.conflictCtor(`Proposal ${input.proposalId} is ${prop.status}`);
      }
      const existing = [...this.actions.values()].filter((a) => a.proposalId === input.proposalId);
      const nextOrder = existing.reduce((max, a) => Math.max(max, a.order), 0) + 1;
      const iso = now.toISOString();
      const record: ProposalActionRecord = {
        id: input.id ?? `act_${++this.actionSeq}`,
        proposalId: input.proposalId,
        order: nextOrder,
        actionId: input.actionId,
        label: input.label,
        kind: input.kind,
        item: structuredClone(input.item),
        input: structuredClone(input.input),
        baseSnapshot: input.baseSnapshot ? structuredClone(input.baseSnapshot) : null,
        beforeSnapshot: null,
        afterSnapshot: null,
        diff: structuredClone(input.diff),
        status: 'held',
        runId: null,
        reason: null,
        createdAt: iso,
        updatedAt: iso,
      };
      this.actions.set(record.id, record);
      prop.updatedAt = iso;
      return structuredClone(record);
    });
  }

  async recordYoloProposalAction(
    input: {
      proposalId?: string;
      id?: string;
      threadId: string;
      turnId: string;
      understoodRequest: UnderstoodRequest;
      actionId: string;
      label: string;
      kind: ProposalActionKind;
      item: AssistantItemRef;
      input: Record<string, unknown>;
      beforeSnapshot?: Record<string, unknown> | null;
      afterSnapshot?: Record<string, unknown> | null;
      diff: ActionDiffRow[];
      status: ProposalActionStatus;
      runId?: string | null;
      reason?: string | null;
    },
    now: Date,
  ): Promise<{ proposal: ProposalRecord; action: ProposalActionRecord }> {
    const iso = now.toISOString();
    if (!this.threads.has(input.threadId)) {
      this.seedThread({ id: input.threadId, createdAt: iso });
    }
    let prop = [...this.proposals.values()].find(
      (p) => p.threadId === input.threadId && p.turnId === input.turnId && p.mode === 'yolo',
    );
    if (!prop) {
      const propId = input.proposalId ?? `prop_yolo_${input.turnId}`;
      prop = {
        id: propId,
        threadId: input.threadId,
        turnId: input.turnId,
        mode: 'yolo',
        status: 'applied',
        understoodRequest: structuredClone(input.understoodRequest),
        actions: [],
        createdAt: iso,
        updatedAt: iso,
      };
      this.proposals.set(prop.id, prop);
    }
    const existing = [...this.actions.values()].filter((a) => a.proposalId === prop.id);
    const nextOrder = existing.reduce((max, a) => Math.max(max, a.order), 0) + 1;
    const action: ProposalActionRecord = {
      id: input.id ?? `act_${++this.actionSeq}`,
      proposalId: prop.id,
      order: nextOrder,
      actionId: input.actionId,
      label: input.label,
      kind: input.kind,
      item: structuredClone(input.item),
      input: structuredClone(input.input),
      baseSnapshot: null,
      beforeSnapshot: input.beforeSnapshot ? structuredClone(input.beforeSnapshot) : null,
      afterSnapshot: input.afterSnapshot ? structuredClone(input.afterSnapshot) : null,
      diff: structuredClone(input.diff),
      status: input.status,
      runId: input.runId ?? null,
      reason: input.reason ?? null,
      createdAt: iso,
      updatedAt: iso,
    };
    this.actions.set(action.id, action);
    prop.updatedAt = iso;
    const actions = [...this.actions.values()]
      .filter((a) => a.proposalId === prop.id)
      .sort((a, b) => a.order - b.order)
      .map((a) => structuredClone(a));
    return {
      proposal: { ...structuredClone(prop), actions },
      action: structuredClone(action),
    };
  }

  async applyLockedProposal(
    proposalId: string,
    executor: (
      proposal: ProposalRecord,
    ) => Promise<{ outcomes: ProposalActionOutcome[]; finalStatus: ProposalStatus }>,
    now: Date,
  ): Promise<ProposalRecord> {
    return this.withKeyLock(`proposal:${proposalId}`, async () => {
      const prop = this.proposals.get(proposalId);
      if (!prop) throw new this.notFoundCtor(`Proposal ${proposalId} not found`);
      if (prop.status !== 'open') {
        throw new this.conflictCtor(`Proposal ${proposalId} is ${prop.status}`);
      }
      const initialActions = [...this.actions.values()]
        .filter((a) => a.proposalId === proposalId)
        .sort((a, b) => a.order - b.order)
        .map((a) => structuredClone(a));
      const { outcomes, finalStatus } = await executor({
        ...structuredClone(prop),
        actions: initialActions,
      });
      const iso = now.toISOString();
      for (const o of outcomes) {
        const act = this.actions.get(o.actionId);
        if (!act) continue;
        act.status = o.status;
        if (o.beforeSnapshot !== undefined) act.beforeSnapshot = o.beforeSnapshot;
        if (o.afterSnapshot !== undefined) act.afterSnapshot = o.afterSnapshot;
        if (o.runId !== undefined) act.runId = o.runId;
        if (o.reason !== undefined) act.reason = o.reason;
        act.updatedAt = iso;
      }
      prop.status = finalStatus;
      prop.updatedAt = iso;
      const actions = [...this.actions.values()]
        .filter((a) => a.proposalId === proposalId)
        .sort((a, b) => a.order - b.order)
        .map((a) => structuredClone(a));
      return { ...structuredClone(prop), actions };
    });
  }

  async discardProposal(proposalId: string, now: Date): Promise<ProposalRecord> {
    return this.withKeyLock(`proposal:${proposalId}`, async () => {
      const prop = this.proposals.get(proposalId);
      if (!prop) throw new this.notFoundCtor(`Proposal ${proposalId} not found`);
      if (prop.status !== 'open') {
        throw new this.conflictCtor(`Proposal ${proposalId} is ${prop.status}`);
      }
      const iso = now.toISOString();
      prop.status = 'discarded';
      prop.updatedAt = iso;
      const actions: ProposalActionRecord[] = [];
      for (const act of this.actions.values()) {
        if (act.proposalId === proposalId) {
          act.status = 'discarded';
          act.updatedAt = iso;
          actions.push(structuredClone(act));
        }
      }
      actions.sort((a, b) => a.order - b.order);
      return { ...structuredClone(prop), actions };
    });
  }

  async undoLockedAction(
    actionId: string,
    executor: (ctx: { action: ProposalActionRecord; proposal: ProposalRecord }) => Promise<void>,
    now: Date,
  ): Promise<{ action: ProposalActionRecord; proposal: ProposalRecord }> {
    return this.withKeyLock(`action:${actionId}`, async () => {
      const act = this.actions.get(actionId);
      if (!act) throw new this.notFoundCtor(`Action ${actionId} not found`);
      const prop = this.proposals.get(act.proposalId);
      if (!prop) throw new this.notFoundCtor(`Proposal ${act.proposalId} not found`);
      if (act.kind !== 'quick-write') {
        throw new this.conflictCtor(`Workflow action ${actionId} cannot be undone`);
      }
      if (act.status !== 'applied') {
        throw new this.conflictCtor(`Action ${actionId} is ${act.status} and cannot be undone`);
      }
      const snapshotProposal: ProposalRecord = {
        ...structuredClone(prop),
        actions: [...this.actions.values()]
          .filter((a) => a.proposalId === prop.id)
          .sort((a, b) => a.order - b.order)
          .map((a) => structuredClone(a)),
      };
      await executor({ action: structuredClone(act), proposal: snapshotProposal });
      act.status = 'undone';
      act.updatedAt = now.toISOString();
      return {
        action: structuredClone(act),
        proposal: {
          ...structuredClone(prop),
          actions: [...this.actions.values()]
            .filter((a) => a.proposalId === prop.id)
            .sort((a, b) => a.order - b.order)
            .map((a) => structuredClone(a)),
        },
      };
    });
  }
}

export class InMemoryWorkContextRepository implements WorkContextRepository {
  private readonly contexts = new Map<string, WorkContextRecord>();

  private key(itemKind: AssistantItemKind, itemId: string): string {
    return `${itemKind}:${itemId}`;
  }

  async getWorkContext(
    itemKind: AssistantItemKind,
    itemId: string,
  ): Promise<WorkContextRecord | null> {
    const rec = this.contexts.get(this.key(itemKind, itemId));
    return rec ? structuredClone(rec) : null;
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
    const k = this.key(input.itemKind, input.itemId);
    const rec: WorkContextRecord = {
      id: `wc_${input.itemKind}_${input.itemId}`,
      itemKind: input.itemKind,
      itemId: input.itemId,
      outputRevision: input.outputRevision,
      entries: structuredClone(input.entries),
      updatedAt: now.toISOString(),
    };
    this.contexts.set(k, rec);
    return structuredClone(rec);
  }
}

async function importOptional<T>(baseWithoutExt: string): Promise<T> {
  const jsUrl = new URL(`${baseWithoutExt}.js`, import.meta.url).href;
  try {
    return (await import(/* @vite-ignore */ jsUrl)) as T;
  } catch {
    const tsUrl = new URL(`${baseWithoutExt}.ts`, import.meta.url).href;
    try {
      return (await import(/* @vite-ignore */ tsUrl)) as T;
    } catch (err) {
      throw new Error(
        `AI Support API module not implemented yet (${baseWithoutExt}.ts): ${(err as Error).message}`,
        { cause: err },
      );
    }
  }
}

export interface ApiAssistantModules {
  AssistantService: new (deps: Record<string, unknown>) => {
    getThread(input: { threadId: string }): Promise<AssistantThreadDetail>;
    sendMessage(input: {
      threadId: string;
      message: string;
      mode: AssistantMode;
      selection?: AssistantItemRef;
    }): Promise<{
      turnId: string;
      runId: string;
      proposalId: string | null;
      turn: AssistantTurnRecord;
    }>;
    cancelTurn(input: { turnId: string }): Promise<{ ok: true; turn: AssistantTurnRecord }>;
    steerTurn(input: { turnId: string; message: string }): Promise<{ ok: true; queued: true }>;
    listProposals(input: { threadId: string }): Promise<{ proposals: ProposalRecord[] }>;
    listOpenProposals(input: {
      itemKind?: AssistantItemKind;
      itemId?: string;
      channelId?: string;
    }): Promise<{ proposals: OpenProposalSummary[] }>;
    applyProposal(input: { proposalId: string }): Promise<{ proposal: ProposalRecord }>;
    discardProposal(input: { proposalId: string }): Promise<{ proposal: ProposalRecord }>;
    undoAction(input: {
      actionId: string;
    }): Promise<{ action: ProposalActionRecord; proposal: ProposalRecord }>;
  };
  ActionCatalogueService: new (deps: Record<string, unknown>) => {
    listActions(): Array<{
      id: string;
      label: string;
      domain: string;
      kind: ProposalActionKind;
      inputSchema: unknown;
    }>;
    buildAssistantTools(ctx: {
      threadId: string;
      turnId: string;
      mode: AssistantMode;
      proposalId: string | null;
      understoodRequest: UnderstoodRequest;
    }): Array<{
      id: string;
      label: string;
      execute(input: Record<string, unknown>): Promise<unknown>;
    }>;
    executeAction(
      actionId: string,
      input: Record<string, unknown>,
      ctx?: Record<string, unknown>,
    ): Promise<unknown>;
  };
  WorkContextService: new (deps: Record<string, unknown>) => {
    loadForItem(
      itemKind: AssistantItemKind,
      itemId: string,
    ): Promise<{ path: 'hot' | 'cold'; entries: WorkContextEntry[]; outputRevision: string }>;
  };
  DrizzleAssistantRepository: new (db: unknown) => AssistantRepository;
  DrizzleWorkContextRepository: new (db: unknown) => WorkContextRepository;
  AssistantNotFoundError: new (message: string) => Error;
  AssistantConflictError: new (message: string) => Error;
  AssistantValidationError: new (message: string) => Error;
}

export async function loadApiAssistantModules(): Promise<ApiAssistantModules> {
  const [domainMod, serviceMod, catalogueMod, workCtxMod, repoMod] = await Promise.all([
    importOptional<{
      AssistantNotFoundError: ApiAssistantModules['AssistantNotFoundError'];
      AssistantConflictError: ApiAssistantModules['AssistantConflictError'];
      AssistantValidationError: ApiAssistantModules['AssistantValidationError'];
    }>('../domain/assistant'),
    importOptional<{ AssistantService: ApiAssistantModules['AssistantService'] }>(
      '../application/assistant.service',
    ),
    importOptional<{ ActionCatalogueService: ApiAssistantModules['ActionCatalogueService'] }>(
      '../application/action-catalogue.service',
    ),
    importOptional<{ WorkContextService: ApiAssistantModules['WorkContextService'] }>(
      '../application/work-context.service',
    ),
    importOptional<{
      DrizzleAssistantRepository: ApiAssistantModules['DrizzleAssistantRepository'];
      DrizzleWorkContextRepository: ApiAssistantModules['DrizzleWorkContextRepository'];
    }>('../infrastructure/db/drizzle-assistant.repository'),
  ]);

  return {
    AssistantService: serviceMod.AssistantService,
    ActionCatalogueService: catalogueMod.ActionCatalogueService,
    WorkContextService: workCtxMod.WorkContextService,
    DrizzleAssistantRepository: repoMod.DrizzleAssistantRepository,
    DrizzleWorkContextRepository: repoMod.DrizzleWorkContextRepository,
    AssistantNotFoundError: domainMod.AssistantNotFoundError,
    AssistantConflictError: domainMod.AssistantConflictError,
    AssistantValidationError: domainMod.AssistantValidationError,
  };
}
