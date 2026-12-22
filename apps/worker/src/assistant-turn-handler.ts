import type { AgentEvent } from '@aio/agent-events';
import {
  FakeAssistantModel,
  SupersededError,
  buildAssistantTurnGraph,
  type AssistantModelPort,
  type AssistantTurnGraphResult,
} from '@aio/domain-agent';
import {
  AssistantTurnStore,
  SupersededError as StoreSupersededError,
} from './assistant-turn-store.js';

/**
 * The `assistant:turn` job handler (design.md → `apps/worker`).
 *
 * Every write goes through `AssistantTurnStore`, whose CAS on `run_id` + expected status makes an
 * owner cancel or a redelivered job a quiet no-op (REQ-ai-support-011 M2, REQ-ai-support-013 M2).
 * Spans carry IDs, sizes, token counts and hashes only — never the prompt, the understood request
 * text, or a tool payload (REQ-ai-support-003 M3, N2).
 */

export interface AssistantTurnJobData {
  runId: string;
  turnId: string;
  threadId: string;
  mode: 'propose' | 'yolo';
  message: string;
  /** The turn's `open` proposal, so a Propose hold lands on it (design.md → decision 3). */
  proposalId?: string | null;
  traceId?: string;
}

export interface AssistantSpanRecord {
  name: string;
  attributes: Record<string, unknown>;
}

export interface AssistantTurnHandlerDeps {
  store?: Pick<
    AssistantTurnStore,
    | 'markTurnRunning'
    | 'appendMessage'
    | 'recordProposalAction'
    | 'markTurnCompleted'
    | 'markTurnFailed'
    | 'failAbandonedTurn'
    | 'findTurn'
    | 'recordCallManifest'
    | 'emitTurnEvent'
  >;
  model?: AssistantModelPort;
  /**
   * Runs a tool call through the API application services (never a repository). It receives the
   * turn's ids, mode, proposal and understood request, so a Propose hold lands on the turn's own
   * proposal and a YOLO write carries the turn's own context (REQ-ai-support-004 M3).
   */
  executeTool?: (
    call: { id: string; input: Record<string, unknown> },
    context: AssistantToolExecutionContext,
  ) => Promise<unknown>;
  /** Receives PII-free span records (an in-memory exporter in tests). */
  spanSink?: (span: AssistantSpanRecord) => void;
  abortSignal?: AbortSignal;
  maxSteps?: number;
  maxStallCount?: number;
}

/** The per-turn context a tool call carries (REQ-ai-support-004 M3, N2). */
export interface AssistantToolExecutionContext {
  threadId: string;
  turnId: string;
  runId: string;
  mode: 'propose' | 'yolo';
  proposalId: string | null;
  understoodRequest: {
    summary: string;
    intent: string;
    mode: 'propose' | 'yolo';
    targetItem?: { kind: 'channel' | 'series' | 'move' | 'episode'; id: string; title: string };
  };
}

/** A stable, non-reversible hash so a span can carry a prompt fingerprint, never the prompt. */
function promptHash(text: string): string {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  return (error instanceof Error && error.name === 'AbortError') || (signal?.aborted ?? false);
}

function emitSpan(
  deps: AssistantTurnHandlerDeps,
  name: string,
  attributes: Record<string, unknown>,
): void {
  deps.spanSink?.({ name, attributes });
}

/**
 * Runs one assistant turn. A redelivered job for a turn that is already `running`, `completed`,
 * `failed` or `cancelled` returns without a model call, a write or an event
 * (REQ-ai-support-013 M2). A cancelled turn makes the job resolve quietly (REQ-ai-support-011 M2).
 */
export async function handleAssistantTurnJob(
  deps: AssistantTurnHandlerDeps,
  job: { data: AssistantTurnJobData },
): Promise<void> {
  const data = job.data;
  const store = deps.store;
  const model = deps.model ?? new FakeAssistantModel();

  // Without a persistence store (a span-only harness) the turn still runs; it just writes nothing.
  if (store) {
    // A claim refuses a turn that is not `queued` for this run: a redelivery or owner cancel.
    try {
      await store.markTurnRunning({
        turnId: data.turnId,
        runId: data.runId,
        traceId: data.traceId,
      });
    } catch (error) {
      if (error instanceof StoreSupersededError || error instanceof SupersededError) {
        // Already claimed by another delivery, already terminal, or cancelled: a quiet no-op.
        return;
      }
      // A real read/claim error must not be swallowed: it rejects to `failAbandonedTurn`
      // (REQ-ai-support-013 M4, M5).
      throw error;
    }
  }

  emitSpan(deps, 'assistant.turn', {
    'aio.run_id': data.runId,
    'aio.turn_id': data.turnId,
    'aio.thread_id': data.threadId,
    'aio.mode': data.mode,
    'aio.prompt_chars': data.message.length,
    'aio.prompt_hash': promptHash(data.message),
  });

  const graph = buildAssistantTurnGraph({
    model,
    ...(deps.maxSteps !== undefined ? { maxSteps: deps.maxSteps } : {}),
    ...(deps.abortSignal ? { abortSignal: deps.abortSignal } : {}),
    ...(deps.executeTool
      ? {
          executeTool: (call, context) =>
            deps.executeTool!(call, {
              threadId: context.threadId,
              turnId: context.turnId,
              runId: context.runId,
              mode: context.mode,
              // Only a Propose turn holds an `open` proposal; a YOLO turn has none to hold into.
              proposalId: context.mode === 'propose' ? (data.proposalId ?? null) : null,
              understoodRequest: context.understoodRequest,
            }),
        }
      : {}),
    onToolCall: async (call) => {
      // The ordered `tool.call`/`tool.result` pair is what the panel's live stream shows while the
      // turn runs (REQ-ai-support-002 M2). A PII-free summary only: the argument *keys*, never the
      // values (REQ-ai-support-003 M3, N2).
      if (!store) return;
      await store
        .emitTurnEvent({
          type: 'tool.call',
          runId: data.runId,
          traceId: data.traceId ?? '',
          callId: call.id,
          toolName: call.id,
          argsSummary: Object.keys(call.input).join(','),
        })
        .catch(() => undefined);
    },
    onToolResult: async (call, ok) => {
      if (!store) return;
      await store
        .emitTurnEvent({
          type: 'tool.result',
          runId: data.runId,
          traceId: data.traceId ?? '',
          callId: call.id,
          toolName: call.id,
          ok,
        })
        .catch(() => undefined);
    },
    recordManifest: async (manifest) => {
      if (!store) return;
      await store.recordCallManifest({
        runId: manifest.runId,
        role: manifest.role,
        contractVersion: manifest.contractVersion,
        blocks: manifest.blocks,
        systemChars: manifest.systemChars,
        userChars: manifest.userChars,
        stepsUsed: manifest.stepsUsed,
      });
    },
  });

  let result: AssistantTurnGraphResult;
  try {
    result = await graph.invoke({
      runId: data.runId,
      threadId: data.threadId,
      turnId: data.turnId,
      mode: data.mode,
      message: data.message,
    });
  } catch (error) {
    if (isAbortError(error, deps.abortSignal)) {
      // The owner's cancel already closed the turn and run in one transaction. Write nothing.
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    if (store) {
      try {
        await store.markTurnFailed({ turnId: data.turnId, runId: data.runId, error: message });
      } catch (failure) {
        if (failure instanceof StoreSupersededError || failure instanceof SupersededError) return;
        throw failure;
      }
    }
    throw error;
  }

  emitSpan(deps, 'assistant.turn.model', {
    'aio.run_id': data.runId,
    'aio.turn_id': data.turnId,
    'aio.prompt_tokens': result.understoodRequest.summary.length,
    'aio.steps_used': result.stepsUsed,
    'aio.reply_chars': result.replyText.length,
    'aio.tool_calls': result.toolSteps.length,
  });

  if (!store) return;
  try {
    // The reply streams as one delta before the terminal event, so an open panel shows the live
    // reply and then settles on the persisted message (REQ-ai-support-002 M1, M2).
    await store
      .emitTurnEvent({
        type: 'message.delta',
        runId: data.runId,
        traceId: data.traceId ?? '',
        delta: result.replyText,
      })
      .catch(() => undefined);
    await store.appendMessage({
      threadId: data.threadId,
      turnId: data.turnId,
      runId: data.runId,
      content: result.replyText,
      understoodRequest: result.understoodRequest as unknown as Record<string, unknown>,
    });
    await store.markTurnCompleted({
      turnId: data.turnId,
      runId: data.runId,
      replyText: result.replyText,
      understoodRequest: result.understoodRequest as unknown as Record<string, unknown>,
      traceId: data.traceId,
    });
  } catch (error) {
    if (error instanceof StoreSupersededError || error instanceof SupersededError) {
      // The owner cancelled mid-turn: the terminal event is theirs alone.
      return;
    }
    throw error;
  }
}

/**
 * Closes the turn of a stalled or claim-failed job (REQ-ai-support-013 M3, M4). CAS once on a
 * `queued`/`running` turn; an already-terminal turn is a no-op that publishes nothing.
 */
export async function failAbandonedTurn(
  deps: {
    store: Pick<AssistantTurnStore, 'failAbandonedTurn'>;
    publishEvent?: (event: AgentEvent | Record<string, unknown>) => Promise<void>;
  },
  jobData: { turnId: string; runId: string },
  reason: string,
): Promise<void> {
  const result = await deps.store.failAbandonedTurn({
    turnId: jobData.turnId,
    runId: jobData.runId,
    reason,
  });
  const failedEvent = (result as { failedEvent?: AgentEvent | null } | void)?.failedEvent ?? null;
  if (failedEvent && deps.publishEvent) {
    await deps.publishEvent(failedEvent);
  }
}
