/**
 * AI Support assistant-turn domain (design.md → `packages/domain-agent`).
 *
 * The model always sits behind `AssistantModelPort`; `FakeAssistantModel` is the deterministic
 * default in dev and tests and performs zero network calls (REQ-ai-support-010 M1, N1).
 */

export const ASSISTANT_TURN_GRAPH_VERSION = '1.0.0' as const;

export interface AssistantItemRefData {
  kind: 'channel' | 'series' | 'move' | 'episode';
  id: string;
  title: string;
}

export interface UnderstoodRequestData {
  summary: string;
  intent: string;
  mode: 'propose' | 'yolo';
  targetItem?: AssistantItemRefData;
}

export interface AssistantGenerateInput {
  role: string;
  message: string;
  mode: 'propose' | 'yolo';
  threadId?: string;
  turnId?: string;
  runId?: string;
  /** The virtual state a propose turn already holds, for a follow-up model call. */
  history?: Array<{ role: 'owner' | 'assistant'; content: string }>;
}

export interface AssistantToolRequest {
  id: string;
  input: Record<string, unknown>;
}

export interface AssistantGenerateOutput {
  understoodRequest: UnderstoodRequestData;
  replyText: string;
  /** Tool calls the model asks the graph to run before it answers again. */
  toolCalls: AssistantToolRequest[];
  /** True when the model has nothing further to do and its reply is final. */
  done: boolean;
  usage?: { promptTokens: number; completionTokens: number };
}

export interface AssistantModelPort {
  generate(
    input: AssistantGenerateInput,
    options?: { signal?: AbortSignal },
  ): Promise<AssistantGenerateOutput>;
}

/**
 * A deterministic model: same input, same understood request, same tool requests, same reply.
 * It never touches the network or a paid provider (REQ-ai-support-010 M1, N1).
 *
 * On top of the `alwaysRequestTool` switch, it is *scripted per request text*: an owner message that
 * asks to change an item's description produces exactly one `channel.update` tool call, and the
 * description it proposes is derived from the mode (the web-e2e journeys in
 * `specs/changes/ai-support/test-plan.md` §2 pin both):
 *
 * - `propose` — `Understood: <the owner's request>`, so a held diff shows the whole request;
 * - `yolo` — the value after the last ` to `, so an immediate write is the owner's own wording.
 *
 * The call carries no `channelId`: the item a turn was opened on is the thread's selection, and the
 * API's tool runner resolves that target, so the model never invents an id (REQ-ai-support-004 M3).
 */
export class FakeAssistantModel implements AssistantModelPort {
  /** Turns this instance has already scripted a tool call for (per run, turn and request text). */
  private readonly asked = new Set<string>();

  constructor(
    private readonly options: {
      /** Keep asking for the same tool so the graph's `maxSteps` cap is exercised. */
      alwaysRequestTool?: boolean;
      /** The tool id the fake model asks for (defaults to a read-only inspection). */
      toolId?: string;
      /** The tool input the fake model sends. */
      toolInput?: Record<string, unknown>;
    } = {},
  ) {}

  async generate(input: AssistantGenerateInput): Promise<AssistantGenerateOutput> {
    const summary = input.message.trim();
    const intent = inferIntent(summary);
    const understoodRequest: UnderstoodRequestData = {
      summary: summary.length > 0 ? summary : 'Assistant request',
      intent,
      mode: input.mode,
    };

    if (this.options.alwaysRequestTool) {
      return {
        understoodRequest,
        replyText: '',
        toolCalls: [
          {
            id: this.options.toolId ?? 'channel.get',
            input: this.options.toolInput ?? { channelId: 'ch_1' },
          },
        ],
        done: false,
        usage: { promptTokens: summary.length, completionTokens: 8 },
      };
    }

    const replyText = `Understood: ${understoodRequest.summary}`;
    const described = descriptionChange(summary, input.mode);
    const startSeriesPlan = /\bstart plan\b/i.test(summary);
    if (described !== null || startSeriesPlan) {
      // One tool round per turn, then the answer: the graph re-asks the model with the same turn
      // ids, so the script remembers what it already asked for instead of looping to `maxSteps`.
      const turnKey = `${input.runId ?? 'run'}:${input.turnId ?? 'turn'}:${summary}`;
      const alreadyAsked = this.asked.has(turnKey);
      this.asked.add(turnKey);
      const toolCalls = alreadyAsked
        ? []
        : startSeriesPlan
          ? [{ id: 'series.startPlan', input: {} }]
          : [{ id: 'channel.update', input: { description: described } }];
      return {
        understoodRequest,
        replyText,
        toolCalls,
        done: alreadyAsked,
        usage: { promptTokens: summary.length, completionTokens: 16 },
      };
    }

    return {
      understoodRequest,
      replyText,
      toolCalls: [],
      done: true,
      usage: { promptTokens: summary.length, completionTokens: 16 },
    };
  }
}

/**
 * The description a scripted turn proposes, or `null` when the message is not a description change.
 * Deterministic on the request text and the mode alone, so a journey never waits on time or luck.
 */
function descriptionChange(message: string, mode: 'propose' | 'yolo'): string | null {
  if (!/\bdescription\b/i.test(message)) return null;
  if (mode === 'propose') return `Understood: ${message}`;
  const marker = message.lastIndexOf(' to ');
  const value = marker === -1 ? '' : message.slice(marker + 4).trim();
  return value.length > 0 ? value : `Understood: ${message}`;
}

function inferIntent(message: string): string {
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

// --- Call builder (role contracts & prefix caching) ------------------------

export interface RoleContract {
  role: string;
  contractVersion: string;
  allowedBlocks: string[];
  maxSteps?: number;
}

export type BlockTier = 'stable' | 'entity' | 'turn';

export interface CallBlock {
  tier: BlockTier;
  content: string;
}

export interface ComposedCall {
  systemPrefix: string;
  userMessage: string;
  manifest: {
    role: string;
    contractVersion: string;
    blocks: string[];
    systemChars: number;
    userChars: number;
  };
}

/** Declared role contracts. An undeclared version is refused, never silently downgraded. */
export const ROLE_CONTRACTS: readonly RoleContract[] = [
  {
    role: 'assistant',
    contractVersion: 'v1',
    allowedBlocks: ['instructions', 'channel', 'series', 'episode', 'screen', 'turn'],
    maxSteps: 8,
  },
];

export class AssistantValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AssistantValidationError';
  }
}

/**
 * Composes one model call from a declared `(role, contractVersion)` manifest
 * (REQ-ai-support-010 M2, N2):
 *
 * - `stable` and `entity` tiers go in `systemPrefix`, byte-identical across revise rounds, so
 *   provider prefix caching hits;
 * - `turn` blocks go in `userMessage`;
 * - any block outside `allowedBlocks` is dropped;
 * - an undeclared `contractVersion` throws `AssistantValidationError` naming role and version.
 */
export const CallBuilder = {
  compose(contract: RoleContract, blocks: Record<string, CallBlock>): ComposedCall {
    const declared = ROLE_CONTRACTS.find(
      (candidate) =>
        candidate.role === contract.role && candidate.contractVersion === contract.contractVersion,
    );
    if (!declared) {
      throw new AssistantValidationError(
        `Undeclared contract version for ${contract.role}: ${contract.contractVersion}`,
      );
    }

    const allowed = new Set(contract.allowedBlocks);
    const included = Object.keys(blocks).filter((name) => allowed.has(name));

    const prefixParts: string[] = [];
    const turnParts: string[] = [];
    for (const name of included) {
      const block = blocks[name]!;
      if (block.tier === 'turn') turnParts.push(block.content);
      else prefixParts.push(block.content);
    }

    const systemPrefix = prefixParts.join('\n\n');
    const userMessage = turnParts.join('\n\n');
    return {
      systemPrefix,
      userMessage,
      manifest: {
        role: contract.role,
        contractVersion: contract.contractVersion,
        blocks: included,
        systemChars: systemPrefix.length,
        userChars: userMessage.length,
      },
    };
  },
};

// --- Persistence & session ports ------------------------------------------

export interface AssistantTurnPersistencePort {
  markTurnRunning(input: { turnId: string; runId: string }): Promise<void>;
  appendMessage(input: {
    threadId: string;
    turnId: string;
    runId: string;
    content: string;
    understoodRequest: Record<string, unknown>;
  }): Promise<void>;
  recordProposalAction(input: {
    runId: string;
    proposalId: string;
    actionId: string;
    label: string;
    kind: 'quick-write' | 'workflow';
  }): Promise<void>;
  markTurnCompleted(input: {
    turnId: string;
    runId: string;
    replyText: string;
    understoodRequest: Record<string, unknown>;
  }): Promise<{ event?: Record<string, unknown> } | void>;
  markTurnFailed(input: {
    turnId: string;
    runId: string;
    error: string;
  }): Promise<{ event?: Record<string, unknown> } | void>;
  failAbandonedTurn?(input: {
    turnId: string;
    runId: string;
    reason: string;
  }): Promise<{ failedEvent: Record<string, unknown> | null } | void>;
}

/** Thrown when a CAS write updated 0 rows: the owner's action won. */
export class SupersededError extends Error {
  constructor(turnId: string) {
    super(`Turn ${turnId} was superseded by an owner action`);
    this.name = 'SupersededError';
  }
}

export interface WorkContextPort {
  getWorkContext(
    itemKind: AssistantItemRefData['kind'],
    itemId: string,
  ): Promise<{ outputRevision: string; entries: unknown[] } | null>;
  getCurrentRevision(itemKind: AssistantItemRefData['kind'], itemId: string): Promise<string>;
}

/**
 * A resumable earlier-stage session (REQ-ai-support-009 M3). `askAgent` resumes it for exactly
 * one call and returns its answer; between calls it holds zero idle leases or processes (N2).
 */
export interface AgentSessionPort {
  askAgent(input: {
    itemKind: string;
    itemId: string;
    targetStage: string;
    question: string;
  }): Promise<{ answer: string; targetStage: string }>;
}

interface SessionCheckpoint {
  itemKind: string;
  itemId: string;
  stage: string;
  summary: string;
}

export class InMemoryAgentSessionPort implements AgentSessionPort {
  private readonly checkpoints = new Map<string, SessionCheckpoint>();
  private leases = 0;

  private key(itemKind: string, itemId: string, stage: string): string {
    return `${itemKind}:${itemId}:${stage}`;
  }

  async saveCheckpoint(input: SessionCheckpoint): Promise<void> {
    this.checkpoints.set(this.key(input.itemKind, input.itemId, input.stage), { ...input });
  }

  async askAgent(input: {
    itemKind: string;
    itemId: string;
    targetStage: string;
    question: string;
  }): Promise<{ answer: string; targetStage: string }> {
    const checkpoint = this.checkpoints.get(
      this.key(input.itemKind, input.itemId, input.targetStage),
    );
    // Resume for one call only: the lease is released before the promise resolves.
    this.leases += 1;
    try {
      const answer = checkpoint
        ? `Earlier ${input.targetStage} session answered: ${checkpoint.summary}`
        : `No ${input.targetStage} session has saved a checkpoint for ${input.itemId}`;
      return { answer, targetStage: input.targetStage };
    } finally {
      this.leases -= 1;
    }
  }

  activeLeases(): number {
    return this.leases;
  }
}

// --- The versioned assistant-turn graph -----------------------------------

export interface AssistantTurnGraphInput {
  runId: string;
  threadId: string;
  turnId: string;
  mode: 'propose' | 'yolo';
  message: string;
  history?: Array<{ role: 'owner' | 'assistant'; content: string }>;
}

export interface AssistantTurnGraphResult {
  runId: string;
  turnId: string;
  mode: 'propose' | 'yolo';
  understoodRequest: UnderstoodRequestData;
  replyText: string;
  stepsUsed: number;
  toolSteps: AssistantToolRequest[];
}

export interface CallManifestRecord {
  runId: string;
  role: string;
  contractVersion: string;
  blocks: string[];
  systemChars: number;
  userChars: number;
  stepsUsed: number;
}

export interface BuildAssistantTurnGraphOptions {
  model: AssistantModelPort;
  /** Caps the tool loop (default 8) and forces a final answer at the cap. */
  maxSteps?: number;
  /** Persists a PII-free `call_manifests` row after the turn. */
  recordManifest?: (manifest: CallManifestRecord) => Promise<void>;
  /**
   * Runs one tool call; the assistant tools route through the API application services. The second
   * argument is the turn's own context, so the executor can carry `understoodRequest` (and with it
   * the turn's ids and mode) without the worker re-deriving it (REQ-ai-support-004 M3).
   */
  executeTool?: (call: AssistantToolRequest, context: AssistantToolTurnContext) => Promise<unknown>;
  /** Announces one tool call before it runs, so the live stream shows it (REQ-ai-support-002 M2). */
  onToolCall?: (call: AssistantToolRequest) => Promise<void> | void;
  /** Reports one tool call's outcome, so the live stream pairs it with its `tool.call`. */
  onToolResult?: (call: AssistantToolRequest, ok: boolean) => Promise<void> | void;
  abortSignal?: AbortSignal;
}

/** The per-turn request context handed to every tool call (REQ-ai-support-004 M3, N2). */
export interface AssistantToolTurnContext {
  threadId: string;
  turnId: string;
  runId: string;
  mode: 'propose' | 'yolo';
  understoodRequest: UnderstoodRequestData;
}

export interface CompiledAssistantTurnGraph {
  version: string;
  invoke(input: AssistantTurnGraphInput): Promise<AssistantTurnGraphResult>;
}

/**
 * The `assistant-turn` graph (version 1.0.0): ask the model, run any requested tools, repeat until
 * the model answers or `maxSteps` is reached — at which point a final answer is forced and no new
 * tool step starts (REQ-ai-support-010 M3).
 */
export function buildAssistantTurnGraph(
  options: BuildAssistantTurnGraphOptions,
): CompiledAssistantTurnGraph {
  const maxSteps = options.maxSteps ?? 8;

  return {
    version: ASSISTANT_TURN_GRAPH_VERSION,
    async invoke(input: AssistantTurnGraphInput): Promise<AssistantTurnGraphResult> {
      const history = [...(input.history ?? [])];
      const toolSteps: AssistantToolRequest[] = [];
      let stepsUsed = 0;
      // Both are assigned on every path that leaves the loop; the loop is the only exit.
      let understoodRequest!: UnderstoodRequestData;
      let replyText!: string;

      for (;;) {
        options.abortSignal?.throwIfAborted();
        const atCap = stepsUsed >= maxSteps;
        const output = await options.model.generate(
          {
            role: 'assistant',
            message: input.message,
            mode: input.mode,
            threadId: input.threadId,
            turnId: input.turnId,
            runId: input.runId,
            history,
          },
          options.abortSignal ? { signal: options.abortSignal } : undefined,
        );
        understoodRequest = output.understoodRequest;

        if (output.done || atCap || output.toolCalls.length === 0) {
          // The cap forces a final, non-tool answer.
          replyText =
            output.replyText.length > 0
              ? output.replyText
              : `Completed after ${stepsUsed} step(s).`;
          break;
        }

        for (const call of output.toolCalls) {
          stepsUsed += 1;
          toolSteps.push(call);
          await options.onToolCall?.(call);
          let ok = true;
          try {
            if (options.executeTool) {
              await options.executeTool(call, {
                threadId: input.threadId,
                turnId: input.turnId,
                runId: input.runId,
                mode: input.mode,
                understoodRequest,
              });
            }
          } catch (error) {
            ok = false;
            throw error;
          } finally {
            await options.onToolResult?.(call, ok);
          }
          if (stepsUsed >= maxSteps) break;
        }
      }

      const composed = CallBuilder.compose(
        {
          role: 'assistant',
          contractVersion: 'v1',
          allowedBlocks: ['instructions', 'turn'],
        },
        {
          instructions: { tier: 'stable', content: 'You are the AI Support assistant.' },
          turn: { tier: 'turn', content: input.message },
        },
      );

      if (options.recordManifest) {
        await options.recordManifest({
          runId: input.runId,
          role: composed.manifest.role,
          contractVersion: composed.manifest.contractVersion,
          blocks: composed.manifest.blocks,
          systemChars: composed.manifest.systemChars,
          userChars: composed.manifest.userChars,
          stepsUsed,
        });
      }

      return {
        runId: input.runId,
        turnId: input.turnId,
        mode: input.mode,
        understoodRequest,
        replyText,
        stepsUsed,
        toolSteps,
      };
    },
  };
}
