import type { AgentEvent, RunControlMessage } from '@aio/agent-events';
import type {
  AssistantItemKind,
  AssistantItemRef,
  AssistantMode,
  OpenProposalSummary,
  ProposalStatus,
} from '@aio/contract';
import type { RunRepository } from '../domain/ports.js';
import { isTerminalEvent, isTerminalStatus } from '../domain/run.js';
import {
  AssistantConflictError,
  AssistantNotFoundError,
  type AssistantJobQueue,
  type AssistantRepository,
  type AssistantThreadDetail,
  type AssistantTurnRecord,
  type ProposalActionRecord,
  type ProposalActionOutcome,
  type ProposalRecord,
} from '../domain/assistant.js';
import type { ActionCatalogueService } from './action-catalogue.service.js';

/**
 * `AssistantService` (design.md → applications). Owner mutations lock their target row inside one
 * DB transaction (the repository does that), decide from the locked row, and publish events only
 * after the commit. Owner-wins concurrency (REQ-ai-support-011..013) lives here and in the port:
 * this service never re-reads before a write and never posts a second active turn.
 */

export interface EventBusPort {
  publishEvent(event: AgentEvent): Promise<void>;
  publishControl(message: RunControlMessage): Promise<void>;
  subscribeRunEvents(
    runId: string,
    onEvent: (event: AgentEvent) => void,
  ): Promise<() => Promise<void>>;
}

export interface AssistantIdGenerator {
  nextTurnId(): string;
  nextRunId(): string;
  nextTraceId(): string;
  nextProposalId(): string;
}

export interface AssistantClock {
  now(): Date;
}

export interface AssistantServiceDeps {
  assistantRepository: AssistantRepository;
  actionCatalogue: ActionCatalogueService;
  assistantJobQueue: AssistantJobQueue;
  eventBus: EventBusPort;
  runRepository: RunRepository;
  idGenerator: AssistantIdGenerator;
  clock: AssistantClock;
}

export interface SendMessageInput {
  threadId: string;
  message: string;
  mode: AssistantMode;
  selection?: AssistantItemRef;
  requestId?: string;
}

export interface SendMessageOutput {
  turnId: string;
  runId: string;
  proposalId: string | null;
  turn: AssistantTurnRecord;
}

export class AssistantService {
  constructor(private readonly deps: AssistantServiceDeps) {}

  async getThread(input: { threadId: string }): Promise<AssistantThreadDetail> {
    const thread = await this.deps.assistantRepository.getThread(input.threadId);
    if (!thread) throw new AssistantNotFoundError(`Thread ${input.threadId} not found`);
    return thread;
  }

  /**
   * Persists the owner message, a `queued` turn + `runs` row + seq-1 `queued` event in one
   * transaction, then enqueues `assistant:turn`. A failed enqueue closes the turn through
   * `failQueuedTurn` so the thread is never stuck busy (REQ-ai-support-012 M3, M4).
   */
  async sendMessage(input: SendMessageInput): Promise<SendMessageOutput> {
    const now = this.deps.clock.now();
    const turnId = this.deps.idGenerator.nextTurnId();
    const runId = this.deps.idGenerator.nextRunId();
    const traceId = this.deps.idGenerator.nextTraceId();
    const proposalId = input.mode === 'propose' ? this.deps.idGenerator.nextProposalId() : null;

    const started = await this.deps.assistantRepository.beginTurn(
      {
        threadId: input.threadId,
        turnId,
        runId,
        traceId,
        proposalId,
        message: input.message,
        mode: input.mode,
        ...(input.selection ? { selection: input.selection } : {}),
        createIfMissing: true,
      },
      now,
    );

    try {
      await this.deps.assistantJobQueue.enqueueAssistantTurn({
        runId: started.runId,
        turnId: started.turn.id,
        threadId: input.threadId,
        mode: input.mode,
        message: input.message,
        proposalId: started.proposalId,
        traceId,
      });
    } catch (error) {
      await this.closeFailedEnqueue(
        started.turn.id,
        started.runId,
        error instanceof Error ? error.message : String(error),
      );
      throw error;
    }

    await this.publishSafely(started.queuedEvent);
    return {
      turnId: started.turn.id,
      runId: started.runId,
      proposalId: started.proposalId,
      turn: started.turn,
    };
  }

  /**
   * Closes a turn whose enqueue failed. The first attempt preserves the original enqueue reason;
   * a transient failure of the cleanup itself retries once with that same reason, so the stored
   * error is never replaced by "unknown error" and the committed `failed` event is published
   * (REQ-ai-support-012 M4).
   */
  private async closeFailedEnqueue(turnId: string, runId: string, reason: string): Promise<void> {
    const message = `Could not queue the turn: ${reason}`;
    const now = this.deps.clock.now();
    try {
      const first = await this.deps.assistantRepository.failQueuedTurn(turnId, runId, message, now);
      if (first.failedEvent) await this.publishSafely(first.failedEvent);
      return;
    } catch {
      // fall through to the cleanup retry, which keeps the same reason
    }
    try {
      const retry = await this.deps.assistantRepository.failQueuedTurn(
        turnId,
        runId,
        message,
        this.deps.clock.now(),
      );
      if (retry.failedEvent) await this.publishSafely(retry.failedEvent);
    } catch {
      // The turn stays `queued`; the worker's stall recovery closes it (REQ-ai-support-013).
    }
  }

  /**
   * Cancels a `queued` or `running` turn and its run in ONE transaction, then publishes the
   * terminal event and the Redis cancel control (REQ-ai-support-011 M3, REQ-ai-support-012 M2).
   */
  async cancelTurn(input: { turnId: string }): Promise<{ ok: true; turn: AssistantTurnRecord }> {
    const { turn, cancelledEvent } = await this.deps.assistantRepository.cancelTurn(
      input.turnId,
      this.deps.clock.now(),
    );
    await this.publishSafely(cancelledEvent);
    await this.publishControlSafely({
      action: 'cancel',
      runId: turn.runId,
      reason: 'Cancelled by owner',
    });
    return { ok: true, turn };
  }

  /**
   * Queues an owner steering message for the next graph step. A terminal or missing turn is a
   * `CONFLICT` / `NOT_FOUND`; the message is never injected mid-tool-call (REQ-ai-support-002 M3).
   */
  async steerTurn(input: { turnId: string; message: string }): Promise<{ ok: true; queued: true }> {
    const turn = await this.deps.assistantRepository.getTurn(input.turnId);
    if (!turn) throw new AssistantNotFoundError(`Turn ${input.turnId} not found`);
    if (turn.status !== 'queued' && turn.status !== 'running') {
      throw new AssistantConflictError(`Turn ${input.turnId} is already ${turn.status}`);
    }
    await this.deps.assistantJobQueue.pushSteeringMessage(turn.runId, input.message);
    return { ok: true, queued: true };
  }

  listProposals(input: { threadId: string }): Promise<{ proposals: ProposalRecord[] }> {
    void input;
    return this.deps.assistantRepository
      .listProposals(input.threadId)
      .then((proposals) => ({ proposals }));
  }

  listOpenProposals(input: {
    itemKind?: AssistantItemKind;
    itemId?: string;
    channelId?: string;
  }): Promise<{ proposals: OpenProposalSummary[] }> {
    return this.deps.assistantRepository
      .listOpenProposals(input)
      .then((proposals) => ({ proposals }));
  }

  /**
   * Applies an open proposal under its row lock: each `held` action runs in order through its
   * application service. A refusal marks that action `refused`, the rest `skipped`, and ends the
   * proposal `stale` (none applied) or `partially_applied` (some applied); an owner edit wins
   * (REQ-ai-support-006 M1..M3).
   */
  async applyProposal(input: { proposalId: string }): Promise<{ proposal: ProposalRecord }> {
    const now = this.deps.clock.now();
    const proposal = await this.deps.assistantRepository.applyLockedProposal(
      input.proposalId,
      async (locked) => {
        const outcomes: ProposalActionOutcome[] = [];
        const held = locked.actions
          .filter((action) => action.status === 'held')
          .sort((a, b) => a.order - b.order);
        let stopped = false;
        let appliedCount = 0;

        for (const action of held) {
          if (stopped) {
            outcomes.push({
              actionId: action.id,
              status: 'skipped',
              reason: 'Stopped after refused action',
            });
            continue;
          }
          try {
            const result = await this.deps.actionCatalogue.applyHeldAction(action);
            if (result.status === 'applied') appliedCount += 1;
            outcomes.push({
              actionId: action.id,
              status: result.status,
              beforeSnapshot: result.beforeSnapshot ?? undefined,
              afterSnapshot: result.afterSnapshot ?? undefined,
              runId: result.runId ?? undefined,
              reason: null,
            });
          } catch (error) {
            if (error instanceof AssistantConflictError || error instanceof Error) {
              stopped = true;
              outcomes.push({
                actionId: action.id,
                status: 'refused',
                reason:
                  error instanceof AssistantConflictError &&
                  /Changed since proposed/i.test(error.message)
                    ? 'Changed since proposed'
                    : error.message,
              });
              continue;
            }
            throw error;
          }
        }

        const finalStatus: ProposalStatus = stopped
          ? appliedCount > 0
            ? 'partially_applied'
            : 'stale'
          : 'applied';
        return { outcomes, finalStatus };
      },
      now,
    );
    return { proposal };
  }

  /** Discards an open proposal and its held actions with zero domain writes (REQ-ai-support-005 M3). */
  async discardProposal(input: { proposalId: string }): Promise<{ proposal: ProposalRecord }> {
    const proposal = await this.deps.assistantRepository.discardProposal(
      input.proposalId,
      this.deps.clock.now(),
    );
    return { proposal };
  }

  /**
   * Undoes an applied quick-write when its target is unchanged since; an owner edit since fails
   * with `CONFLICT` (`"Changed since"`), and workflow / non-applied actions cannot be undone
   * (REQ-ai-support-007 M2, M3).
   */
  async undoAction(input: {
    actionId: string;
  }): Promise<{ action: ProposalActionRecord; proposal: ProposalRecord }> {
    return this.deps.assistantRepository.undoLockedAction(
      input.actionId,
      async ({ action }) => {
        await this.deps.actionCatalogue.undoAction(action);
      },
      this.deps.clock.now(),
    );
  }

  /**
   * Streams one run's ordered events from the single oRPC event stack (REQ-ai-support-002 M2, N2).
   *
   * The stored events after `afterSeq` are replayed first, then live events from the run's Redis
   * channel, each `seq` yielded exactly once and never repeated. How a stream ends differs by
   * source, and both are pinned by the locked API e2e tests:
   *
   * - a replayed terminal event ends the stream and is the last thing sent (S2: a reconnect
   *   replays only the missed events, so the terminal frame is never duplicated);
   * - a live terminal event is the stream's return value as well as its last yield (S1: the
   *   last frame of a live reply is the terminal event itself).
   *
   * An unknown run is `NOT_FOUND`, read inside the caller's error guard so a refused stream
   * answers an oRPC error frame.
   */
  async *streamRunEvents(
    input: { runId: string; afterSeq?: number },
    signal?: AbortSignal,
  ): AsyncGenerator<AgentEvent, AgentEvent | void, void> {
    const run = await this.deps.runRepository.findById(input.runId);
    if (!run) throw new AssistantNotFoundError(`Run ${input.runId} not found`);

    const runId = run.id;
    const buffer: AgentEvent[] = [];
    let notify: (() => void) | null = null;
    let aborted = signal?.aborted ?? false;

    const wake = () => {
      const fn = notify;
      notify = null;
      fn?.();
    };
    const onAbort = () => {
      aborted = true;
      wake();
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    // Subscribe before replaying from Postgres so nothing emitted during replay is missed.
    const unsubscribe = await this.deps.eventBus.subscribeRunEvents(runId, (event) => {
      buffer.push(event);
      wake();
    });

    try {
      let lastYieldedSeq = input.afterSeq ?? 0;

      const replayed = await this.deps.runRepository.listEventsAfter(runId, input.afterSeq);
      for (const event of replayed) {
        if (aborted) return;
        if (event.seq <= lastYieldedSeq) continue;
        lastYieldedSeq = event.seq;
        yield event;
        // A replayed terminal event ends the stream and is never repeated (N2).
        if (isTerminalEvent(event)) return;
      }

      while (!aborted) {
        while (buffer.length > 0) {
          const event = buffer.shift()!;
          if (event.seq <= lastYieldedSeq) continue;
          lastYieldedSeq = event.seq;
          yield event;
          if (isTerminalEvent(event)) return event;
        }

        // The run ended while this stream was open: deliver its last stored events (the terminal
        // one included) and only then end, never waiting for an event that can never come.
        const refreshed = await this.deps.runRepository.findById(runId);
        if (!refreshed) return;
        if (isTerminalStatus(refreshed.status)) {
          const rest = await this.deps.runRepository.listEventsAfter(runId, lastYieldedSeq);
          for (const event of rest) {
            if (event.seq <= lastYieldedSeq) continue;
            lastYieldedSeq = event.seq;
            yield event;
            if (isTerminalEvent(event)) return;
          }
          return;
        }

        if (aborted) return;
        if (buffer.length > 0) continue;
        await new Promise<void>((resolve) => {
          notify = resolve;
        });
      }
    } finally {
      signal?.removeEventListener('abort', onAbort);
      await unsubscribe();
    }
  }

  /** The catalogue is the single registry, exposed for the UI and generated tools. */
  listActions(): ReturnType<ActionCatalogueService['listActions']> {
    return this.deps.actionCatalogue.listActions();
  }

  private async publishSafely(event: AgentEvent): Promise<void> {
    try {
      await this.deps.eventBus.publishEvent(event);
    } catch {
      // The event is already committed; a publish failure must not undo the write.
    }
  }

  private async publishControlSafely(message: RunControlMessage): Promise<void> {
    try {
      await this.deps.eventBus.publishControl(message);
    } catch {
      // Best-effort control signal; the cancellation is already committed.
    }
  }
}
