import type {
  ActionDiffRow,
  AssistantItemKind,
  AssistantItemRef,
  AssistantMode,
  AssistantTurnStatus,
  ProposalActionKind,
  ProposalActionStatus,
  ProposalStatus,
  UnderstoodRequest,
} from '@aio/contract';

/**
 * AI Support domain (design.md → Data Model, Repository ports; REQ-ai-support-014).
 *
 * The domain layer holds the records, the state guards, and the error types. It imports no
 * NestJS, Drizzle, BullMQ or LangChain code: the repository ports are intent-only and every
 * write is one atomic step that reads the locked row before it decides.
 */

export type AssistantTurnStatusType = AssistantTurnStatus;

/** The statuses in which a turn still occupies its thread (`assistant_turns_one_active ...`). */
export const ACTIVE_TURN_STATUSES: readonly AssistantTurnStatus[] = ['queued', 'running'];

/** The statuses in which `beginTurn` must refuse a new turn with `CONFLICT`. */
export function isActiveTurnStatus(status: AssistantTurnStatus): boolean {
  return status === 'queued' || status === 'running';
}

/** The terminal turn statuses (`completed | failed | cancelled`). */
export function isTerminalTurnStatus(status: AssistantTurnStatus): boolean {
  return status === 'completed' || status === 'failed' || status === 'cancelled';
}

/**
 * The `understoodRequest` a turn starts with: summary = the owner's message, target = the selected
 * item, mode = the turn's mode, and the intent inferred from the message (REQ-ai-support-003 M1).
 *
 * A turn's proposal is written with this request inside `beginTurn`, before the worker's model has
 * run, so `assistant_proposals.understood_request` is never a `"pending"` placeholder (N1). The
 * inference mirrors the deterministic model's own derivation of the same request, so the proposal,
 * the turn and the assistant message agree for a given turn.
 */
export function deriveUnderstoodRequest(input: {
  message: string;
  mode: AssistantMode;
  selection?: AssistantItemRef;
}): UnderstoodRequest {
  const summary = input.message.trim();
  return {
    summary: summary.length > 0 ? summary : 'Assistant request',
    intent: inferRequestIntent(summary),
    mode: input.mode,
    ...(input.selection ? { targetItem: input.selection } : {}),
  };
}

/** The intent keywords a request names, in the order they are checked. */
function inferRequestIntent(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes('delete')) return 'delete';
  if (lower.includes('create') || lower.includes('new')) return 'create';
  if (lower.includes('plan')) return 'series.startPlan';
  if (lower.includes('produce') || lower.includes('episode')) return 'episode.produce';
  if (lower.includes('update') || lower.includes('change') || lower.includes('description')) {
    return 'channel.update';
  }
  return 'assistant.reply';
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

/** An outcome the apply executor returns for one held action (design.md → Repository ports). */
export interface ProposalActionOutcome {
  actionId: string;
  status: ProposalActionStatus;
  beforeSnapshot?: Record<string, unknown> | null;
  afterSnapshot?: Record<string, unknown> | null;
  runId?: string | null;
  reason?: string | null;
}

export interface BeginTurnInput {
  threadId: string;
  turnId: string;
  runId: string;
  traceId: string;
  proposalId: string | null;
  message: string;
  mode: AssistantMode;
  selection?: AssistantItemRef;
  createIfMissing?: boolean;
}

export interface RecordHeldProposalActionInput {
  id?: string;
  proposalId: string;
  actionId: string;
  label: string;
  kind: ProposalActionKind;
  item: AssistantItemRef;
  input: Record<string, unknown>;
  baseSnapshot: Record<string, unknown> | null;
  diff: ActionDiffRow[];
}

export interface RecordYoloProposalActionInput {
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
}

/** REQ-ai-support-014: every method is required; no optional writes, no pre-lock overwrites. */
export interface AssistantRepository {
  getThread(threadId: string): Promise<AssistantThreadDetail | null>;
  getTurn(turnId: string): Promise<AssistantTurnRecord | null>;
  beginTurn(
    input: BeginTurnInput,
    now: Date,
  ): Promise<{
    turn: AssistantTurnRecord;
    runId: string;
    proposalId: string | null;
    queuedEvent: import('@aio/agent-events').AgentEvent;
  }>;
  cancelTurn(
    turnId: string,
    now: Date,
  ): Promise<{
    turn: AssistantTurnRecord;
    cancelledEvent: import('@aio/agent-events').AgentEvent;
  }>;
  failQueuedTurn(
    turnId: string,
    runId: string,
    reason: string,
    now: Date,
  ): Promise<{ failedEvent: import('@aio/agent-events').AgentEvent | null }>;
  listProposals(threadId: string): Promise<ProposalRecord[]>;
  listOpenProposals(filter: {
    itemKind?: AssistantItemKind;
    itemId?: string;
    channelId?: string;
  }): Promise<OpenProposalSummary[]>;
  recordHeldProposalAction(
    input: RecordHeldProposalActionInput,
    now: Date,
  ): Promise<ProposalActionRecord>;
  recordYoloProposalAction(
    input: RecordYoloProposalActionInput,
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

/** The worker enqueue port: one `assistant:turn` job per turn and per-run steering. */
export interface AssistantJobQueue {
  enqueueAssistantTurn(payload: {
    runId: string;
    turnId: string;
    threadId: string;
    mode: AssistantMode;
    message: string;
    proposalId?: string | null;
    traceId?: string;
  }): Promise<void>;
  pushSteeringMessage(runId: string, message: string): Promise<void>;
}

// --- Errors ---------------------------------------------------------------

export class AssistantNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AssistantNotFoundError';
  }
}

export class AssistantConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AssistantConflictError';
  }
}

export class AssistantValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AssistantValidationError';
  }
}

/** Raised by the single-tx apply/discard/undo port methods when the row moved under the caller. */
export function assertOpenProposal(proposal: ProposalRecord): void {
  if (proposal.status !== 'open') {
    throw new AssistantConflictError(`Proposal ${proposal.id} is ${proposal.status}`);
  }
}

export function assertNotTerminal(status: AssistantTurnStatus): void {
  if (isTerminalTurnStatus(status)) {
    throw new AssistantConflictError(`Turn is already ${status}`);
  }
}
