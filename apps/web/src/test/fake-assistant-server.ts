import type { AgentEvent } from '@aio/contract';
import type { ComponentType } from 'react';

export interface FakeItemRef {
  kind: 'channel' | 'series' | 'move' | 'episode';
  id: string;
  title: string;
}

export interface FakeUnderstoodRequest {
  summary: string;
  intent: string;
  mode: 'propose' | 'yolo';
  targetItem?: FakeItemRef;
}

export interface FakeProposalAction {
  id: string;
  proposalId: string;
  order: number;
  actionId: string;
  label: string;
  kind: 'quick-write' | 'workflow';
  item: FakeItemRef;
  diff: Array<{ field: string; before: unknown; after: unknown }>;
  status: 'held' | 'applied' | 'running' | 'undone' | 'refused' | 'skipped' | 'discarded';
  runId: string | null;
  reason: string | null;
}

export interface FakeProposal {
  id: string;
  threadId: string;
  turnId: string;
  mode: 'propose' | 'yolo';
  status: 'open' | 'applied' | 'partially_applied' | 'stale' | 'discarded';
  understoodRequest: FakeUnderstoodRequest;
  actions: FakeProposalAction[];
}

export interface FakeAssistantThread {
  id: string;
  selection: FakeItemRef | null;
  activeTurn: {
    id: string;
    runId: string;
    mode: 'propose' | 'yolo';
    status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
    understoodRequest: FakeUnderstoodRequest | null;
    failedError?: string | null;
  } | null;
  messages: Array<{
    id: string;
    role: 'owner' | 'assistant';
    content: string;
    understoodRequest: FakeUnderstoodRequest | null;
  }>;
  proposals: FakeProposal[];
}

export interface FakeAssistantServer {
  getThread(input: { threadId: string }): Promise<FakeAssistantThread>;
  sendMessage(input: {
    threadId: string;
    message: string;
    mode: 'propose' | 'yolo';
    selection?: FakeItemRef;
  }): Promise<{ turnId: string; runId: string; proposalId: string | null }>;
  cancelTurn(input: { turnId: string }): Promise<{ ok: true }>;
  applyProposal(input: { proposalId: string }): Promise<{ proposal: FakeProposal }>;
  discardProposal(input: { proposalId: string }): Promise<{ proposal: FakeProposal }>;
  undoAction(input: {
    actionId: string;
  }): Promise<{ action: FakeProposalAction; proposal: FakeProposal }>;
  stream(
    input: { runId: string; afterSeq?: number },
    options?: { signal?: AbortSignal },
  ): Promise<AsyncIterable<AgentEvent>>;
  sentMessages(): Array<{
    threadId: string;
    message: string;
    mode: 'propose' | 'yolo';
    selection?: FakeItemRef;
  }>;
  subscriptions(): Array<{ input: { runId: string; afterSeq?: number }; closed: boolean }>;
  pushEvent(event: AgentEvent): void;
  closeAllStreams(): void;
  failNextStream(error: Error): void;
  setThread(patch: Partial<FakeAssistantThread>): void;
}

export function createFakeAssistantServer(
  initial: FakeAssistantThread,
  options: {
    applyError?: Error;
    applyDelayMs?: number;
    sendError?: Error;
    discardError?: Error;
    undoError?: Error;
  } = {},
): FakeAssistantServer {
  let thread: FakeAssistantThread = structuredClone(initial);
  let nextStreamError: Error | null = null;
  const sent: Array<{
    threadId: string;
    message: string;
    mode: 'propose' | 'yolo';
    selection?: FakeItemRef;
  }> = [];
  const subs: Array<{
    input: { runId: string; afterSeq?: number };
    queue: AgentEvent[];
    wake: (() => void) | null;
    closed: boolean;
  }> = [];

  return {
    async getThread() {
      return structuredClone(thread);
    },
    async sendMessage(input) {
      if (options.sendError) throw options.sendError;
      sent.push(structuredClone(input));
      const runId = `run_${sent.length}`;
      const turnId = `turn_${sent.length}`;
      thread.activeTurn = {
        id: turnId,
        runId,
        mode: input.mode,
        status: 'queued',
        understoodRequest: null,
      };
      return { turnId, runId, proposalId: input.mode === 'propose' ? `prop_${sent.length}` : null };
    },
    async cancelTurn() {
      if (thread.activeTurn) {
        thread.activeTurn.status = 'cancelled';
      }
      return { ok: true };
    },
    async applyProposal({ proposalId }) {
      if (options.applyDelayMs) {
        await new Promise((r) => setTimeout(r, options.applyDelayMs));
      }
      if (options.applyError) throw options.applyError;
      const prop = thread.proposals.find((p) => p.id === proposalId);
      if (!prop) throw new Error(`Proposal ${proposalId} not found`);
      prop.status = 'applied';
      for (const act of prop.actions) {
        act.status = act.kind === 'workflow' ? 'running' : 'applied';
      }
      return { proposal: structuredClone(prop) };
    },
    async discardProposal({ proposalId }) {
      if (options.discardError) throw options.discardError;
      const prop = thread.proposals.find((p) => p.id === proposalId);
      if (!prop) throw new Error(`Proposal ${proposalId} not found`);
      prop.status = 'discarded';
      for (const act of prop.actions) {
        act.status = 'discarded';
      }
      return { proposal: structuredClone(prop) };
    },
    async undoAction({ actionId }) {
      if (options.undoError) throw options.undoError;
      for (const prop of thread.proposals) {
        const act = prop.actions.find((a) => a.id === actionId);
        if (act) {
          act.status = 'undone';
          return { action: structuredClone(act), proposal: structuredClone(prop) };
        }
      }
      throw new Error(`Action ${actionId} not found`);
    },
    async stream(input, opts) {
      if (nextStreamError) {
        const err = nextStreamError;
        nextStreamError = null;
        throw err;
      }
      const sub = {
        input: structuredClone(input),
        queue: [] as AgentEvent[],
        wake: null as (() => void) | null,
        closed: false,
      };
      subs.push(sub);
      opts?.signal?.addEventListener('abort', () => {
        sub.closed = true;
        sub.wake?.();
      });
      return {
        async *[Symbol.asyncIterator]() {
          while (!sub.closed || sub.queue.length > 0) {
            if (sub.queue.length === 0) {
              await new Promise<void>((r) => {
                sub.wake = r;
              });
              sub.wake = null;
              continue;
            }
            const next = sub.queue.shift();
            if (next) yield next;
          }
        },
      };
    },
    sentMessages: () => structuredClone(sent),
    subscriptions: () => subs.map((s) => ({ input: s.input, closed: s.closed })),
    pushEvent(event) {
      for (const s of subs) {
        if (!s.closed) {
          s.queue.push(event);
          s.wake?.();
        }
      }
    },
    closeAllStreams() {
      for (const s of subs) {
        s.closed = true;
        s.wake?.();
      }
    },
    failNextStream(error) {
      nextStreamError = error;
    },
    setThread(patch) {
      thread = { ...thread, ...structuredClone(patch) };
    },
  };
}

export interface WebAssistantModules {
  AssistantPanel: ComponentType<Record<string, unknown>>;
  ProposalCard: ComponentType<Record<string, unknown>>;
  ProposedBadge: ComponentType<Record<string, unknown>>;
  AskAssistantButton: ComponentType<Record<string, unknown>>;
}

async function importOptional<T>(relPath: string): Promise<T> {
  const url = new URL(relPath, import.meta.url).href;
  try {
    return (await import(/* @vite-ignore */ url)) as T;
  } catch (err) {
    throw new Error(
      `AI Support web module not implemented yet (${relPath}): ${(err as Error).message}`,
      {
        cause: err,
      },
    );
  }
}

export async function loadWebAssistantModules(): Promise<WebAssistantModules> {
  const [panelMod, cardMod, badgeMod, askMod] = await Promise.all([
    importOptional<{ AssistantPanel: WebAssistantModules['AssistantPanel'] }>(
      '../features/assistant-panel/components/AssistantPanel/AssistantPanel.tsx',
    ),
    importOptional<{ ProposalCard: WebAssistantModules['ProposalCard'] }>(
      '../features/assistant-panel/components/ProposalCard/ProposalCard.tsx',
    ),
    importOptional<{ ProposedBadge: WebAssistantModules['ProposedBadge'] }>(
      '../features/assistant-panel/components/ProposedBadge/ProposedBadge.tsx',
    ),
    importOptional<{ AskAssistantButton: WebAssistantModules['AskAssistantButton'] }>(
      '../features/assistant-panel/components/AskAssistantButton/AskAssistantButton.tsx',
    ),
  ]);

  return {
    AssistantPanel: panelMod.AssistantPanel,
    ProposalCard: cardMod.ProposalCard,
    ProposedBadge: badgeMod.ProposedBadge,
    AskAssistantButton: askMod.AskAssistantButton,
  };
}
