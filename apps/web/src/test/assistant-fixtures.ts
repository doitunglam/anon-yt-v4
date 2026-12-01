import type { AgentEvent } from '@aio/contract';
import type {
  AssistantApi,
  AssistantItemRefValue,
  AssistantThread,
  ProposalActionValue,
  ProposalValue,
  UnderstoodRequestValue,
} from '../features/assistant-panel/types';
import { createFakeAssistantServer, type FakeAssistantServer } from './fake-assistant-server';

/**
 * Shared fixtures for the AI Support UI layer (`*.stories.tsx`) and its interaction tests.
 *
 * The panel and its cards render whatever the server returned, so every story states the server's
 * answer: a thread (`makeThread`), its proposals (`makeProposal`/`makeAction`) and the
 * `understoodRequest` that the reply and the card must both show. Live stories push ordered
 * `AgentEvent`s (`makeEvent`) into the fake server's own stream.
 */

export const THREAD_ID = 'thr_1';

/** The exact summary REQ-ai-support-003.S2 pins, rendered beside the reply and the card. */
export const UNDERSTOOD_SUMMARY =
  'Update Macro Watch description to focus on central bank liquidity';

/** The request the owner typed; worded differently so it never collides with the summary. */
export const OWNER_REQUEST = 'Make Macro Watch about central bank liquidity please';

export const MACRO_WATCH: AssistantItemRefValue = {
  kind: 'channel',
  id: 'ch_1',
  title: 'Macro Watch',
};

export const LIQUIDITY_SERIES: AssistantItemRefValue = {
  kind: 'series',
  id: 'ser_1',
  title: 'Liquidity',
};

export function makeUnderstood(
  overrides: Partial<UnderstoodRequestValue> = {},
): UnderstoodRequestValue {
  return {
    summary: UNDERSTOOD_SUMMARY,
    intent: 'channel.update',
    mode: 'propose',
    targetItem: MACRO_WATCH,
    ...overrides,
  };
}

/** One proposal action; the default is the held `channel.update` quick-write with its diff. */
export function makeAction(overrides: Partial<ProposalActionValue> = {}): ProposalActionValue {
  return {
    id: 'act_1',
    proposalId: 'prop_1',
    order: 1,
    actionId: 'channel.update',
    label: 'Update channel',
    kind: 'quick-write',
    item: MACRO_WATCH,
    diff: [{ field: 'description', before: 'Old desc', after: 'Central bank liquidity explainer' }],
    status: 'held',
    runId: null,
    reason: null,
    ...overrides,
  };
}

/** The workflow row of the two-action proposal (`series.startPlan` on `ser_1`). */
export function makeWorkflowAction(
  overrides: Partial<ProposalActionValue> = {},
): ProposalActionValue {
  return makeAction({
    id: 'act_2',
    order: 2,
    actionId: 'series.startPlan',
    label: 'Start series plan',
    kind: 'workflow',
    item: LIQUIDITY_SERIES,
    diff: [],
    ...overrides,
  });
}

/** One proposal; the default is `open` with the quick-write then the workflow, both `held`. */
export function makeProposal(overrides: Partial<ProposalValue> = {}): ProposalValue {
  return {
    id: 'prop_1',
    threadId: THREAD_ID,
    turnId: 'turn_1',
    mode: 'propose',
    status: 'open',
    understoodRequest: makeUnderstood(),
    actions: [makeAction(), makeWorkflowAction()],
    ...overrides,
  };
}

/** The owner message plus the assistant reply that carries the same `understoodRequest`. */
export function makeMessages(): AssistantThread['messages'] {
  return [
    { id: 'msg_1', role: 'owner', content: OWNER_REQUEST, understoodRequest: null },
    {
      id: 'msg_2',
      role: 'assistant',
      content: 'I proposed updating the channel description and starting the series plan.',
      understoodRequest: makeUnderstood(),
    },
  ];
}

/** A thread with a `running` turn streaming `run_1`, which is what subscribes the panel. */
export function makeRunningThread(runId = 'run_1'): AssistantThread {
  return makeThread({
    messages: [makeMessages()[0]!],
    activeTurn: {
      id: 'turn_live',
      runId,
      mode: 'propose',
      status: 'running',
      understoodRequest: null,
    },
  });
}

/** One thread; the default is an empty idle thread scoped to `Macro Watch`. */
export function makeThread(overrides: Partial<AssistantThread> = {}): AssistantThread {
  return {
    id: THREAD_ID,
    selection: MACRO_WATCH,
    activeTurn: null,
    messages: [],
    proposals: [],
    ...overrides,
  };
}

/** What a panel story makes one mutation do: settle through the fake, hold forever, or reject. */
export type MutationBehaviour = 'serve' | 'hold' | 'reject';

export interface PanelServerControls {
  /** `getThread` rejects with this, so the panel renders its load-error banner. */
  threadError?: Error;
  /** Per mutation: let the fake serve it, hold it pending, or reject with the given error. */
  behaviour?: Partial<Record<'apply' | 'discard' | 'undo' | 'send' | 'cancel', MutationBehaviour>>;
  failure?: Partial<Record<'apply' | 'discard' | 'undo' | 'send' | 'cancel', Error>>;
}

/**
 * The panel's API over a fake assistant server, with two additions a story needs:
 *
 * - `reads()` counts `getThread` calls, so a story can prove an error really re-read the server
 *   instead of keeping optimistic state (REQ-ai-support-001 M4, M5);
 * - a mutation can be held forever or made to reject (a pending Apply, a `CONFLICT`) without
 *   changing the shared fake server, which is locked.
 */
export interface PanelServer {
  api: AssistantApi;
  server: FakeAssistantServer;
  reads: () => number;
  calls: { apply: number; discard: number; undo: number; send: number; cancel: number };
}

/** The thread is stored the way the fake server stores it, then served as the panel's type. */
type FakeThread = Parameters<typeof createFakeAssistantServer>[0];

export function makePanelServer(
  thread: AssistantThread,
  controls: PanelServerControls = {},
): PanelServer {
  const server = createFakeAssistantServer(thread as unknown as FakeThread);
  const calls = { apply: 0, discard: 0, undo: 0, send: 0, cancel: 0 };
  let reads = 0;
  const behaviour = controls.behaviour ?? {};
  const failure = controls.failure ?? {};

  /** Runs one mutation under its story's behaviour; `hold` never settles, like a slow server. */
  async function mutate<T>(name: keyof PanelServer['calls'], serve: () => Promise<T>): Promise<T> {
    calls[name] += 1;
    const mode = behaviour[name] ?? 'serve';
    if (mode === 'hold') return new Promise<T>(() => {});
    if (mode === 'reject') throw failure[name] ?? new Error(`${name} failed`);
    return serve();
  }

  const api: AssistantApi = {
    getThread(input) {
      reads += 1;
      if (controls.threadError) return Promise.reject(controls.threadError);
      return server.getThread(input) as Promise<AssistantThread>;
    },
    sendMessage: (input) => mutate('send', () => server.sendMessage(input)),
    cancelTurn: (input) => mutate('cancel', () => server.cancelTurn(input)),
    applyProposal: (input) => mutate('apply', () => server.applyProposal(input)),
    discardProposal: (input) => mutate('discard', () => server.discardProposal(input)),
    undoAction: (input) => mutate('undo', () => server.undoAction(input)),
    stream: (input, options) => server.stream(input, options),
  };

  return { api, server, reads: () => reads, calls };
}

/** One ordered agent event of `runId`, the way the API emits it on the assistant WebSocket. */
export function makeEvent(
  runId: string,
  seq: number,
  type: AgentEvent['type'],
  extra: Record<string, unknown> = {},
): AgentEvent {
  return {
    runId,
    seq,
    type,
    traceId: `tr_${runId}`,
    ts: `2026-12-01T10:00:${String(seq % 60).padStart(2, '0')}Z`,
    ...extra,
  } as AgentEvent;
}
