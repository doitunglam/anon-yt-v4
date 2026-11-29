import type { RunnableConfig } from '@langchain/core/runnables';
import {
  Annotation,
  END,
  START,
  StateGraph,
  interrupt,
  type BaseCheckpointSaver,
} from '@langchain/langgraph';
import {
  delayWithSignal,
  throwIfAborted,
  type ApprovalDecision,
  type ApprovalRequest,
  type DomainAgentObserver,
  type ToolPort,
} from './ports.js';
import { buildResearcherSubgraph } from './subgraphs/researcher.js';
import { buildWriterSubgraph } from './subgraphs/writer.js';
import { DefaultToolPort } from './tools/word-count.tool.js';

export const GRAPH_VERSION = '1.0.0' as const;

export const AgentGraphState = Annotation.Root({
  prompt: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => '',
  }),
  researchNotes: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => '',
  }),
  wordCount: Annotation<number>({
    reducer: (_prev, next) => next,
    default: () => 0,
  }),
  approvalDecision: Annotation<ApprovalDecision | null>({
    reducer: (_prev, next) => next,
    default: () => null,
  }),
  finalOutput: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => '',
  }),
  outcome: Annotation<'pending' | 'completed' | 'rejected'>({
    reducer: (_prev, next) => next,
    default: () => 'pending',
  }),
  graphVersion: Annotation<string>({
    reducer: (_prev, next) => next,
    default: () => GRAPH_VERSION,
  }),
});

export type AgentState = typeof AgentGraphState.State;

export interface BuildGraphOptions {
  toolPort?: ToolPort;
  observer?: DomainAgentObserver;
  stepDelayMs?: number;
}

export function buildGraph(
  checkpointer?: BaseCheckpointSaver,
  options: BuildGraphOptions = {},
) {
  const toolPort = options.toolPort ?? new DefaultToolPort();
  const observer = options.observer;
  const stepDelayMs = options.stepDelayMs ?? 0;

  const researcherSubgraph = buildResearcherSubgraph({
    toolPort,
    observer,
    stepDelayMs,
  });

  const writerSubgraph = buildWriterSubgraph({
    observer,
    stepDelayMs,
  });

  const supervisorNode = async (
    state: AgentState,
    config?: RunnableConfig,
  ) => {
    throwIfAborted(config?.signal);
    await observer?.onStep?.({
      node: 'supervisor',
      detail: `Routing prompt to researcher (graph v${GRAPH_VERSION})`,
    });
    await delayWithSignal(stepDelayMs, config?.signal);
    return {
      graphVersion: GRAPH_VERSION,
      outcome: 'pending' as const,
      prompt: state.prompt,
    };
  };

  const researcherNode = async (
    state: AgentState,
    config?: RunnableConfig,
  ) => {
    throwIfAborted(config?.signal);
    await observer?.onStep?.({
      node: 'researcher',
      detail: 'Running researcher subgraph',
    });
    const result = await researcherSubgraph.invoke(
      {
        prompt: state.prompt,
        researchNotes: state.researchNotes,
        wordCount: state.wordCount,
      },
      { signal: config?.signal },
    );
    return {
      researchNotes: result.researchNotes,
      wordCount: result.wordCount,
    };
  };

  const approvalGateNode = async (
    state: AgentState,
    config?: RunnableConfig,
  ) => {
    throwIfAborted(config?.signal);

    const request: ApprovalRequest = {
      interruptId: `approval-${GRAPH_VERSION}-${state.wordCount}`,
      prompt: `Approve research (${state.wordCount} words) before drafting final output?`,
      summary: state.researchNotes,
      wordCount: state.wordCount,
      graphVersion: GRAPH_VERSION,
    };

    const decision = interrupt(request) as ApprovalDecision;

    if (!decision?.approved) {
      return {
        approvalDecision: {
          approved: false,
          note: decision?.note,
        },
        outcome: 'rejected' as const,
      };
    }

    return {
      approvalDecision: {
        approved: true,
        note: decision.note,
      },
    };
  };

  const routeAfterApproval = (state: AgentState): 'writer' | typeof END => {
    if (state.approvalDecision?.approved) {
      return 'writer';
    }
    return END;
  };

  const writerNode = async (state: AgentState, config?: RunnableConfig) => {
    throwIfAborted(config?.signal);
    await observer?.onStep?.({
      node: 'writer',
      detail: 'Running writer subgraph',
    });
    const result = await writerSubgraph.invoke(
      {
        prompt: state.prompt,
        researchNotes: state.researchNotes,
        wordCount: state.wordCount,
        approvalDecision: state.approvalDecision,
        finalOutput: state.finalOutput,
      },
      { signal: config?.signal },
    );
    return {
      finalOutput: result.finalOutput,
      outcome: 'completed' as const,
    };
  };

  return new StateGraph(AgentGraphState)
    .addNode('supervisor', supervisorNode)
    .addNode('researcher', researcherNode)
    .addNode('approval_gate', approvalGateNode)
    .addNode('writer', writerNode)
    .addEdge(START, 'supervisor')
    .addEdge('supervisor', 'researcher')
    .addEdge('researcher', 'approval_gate')
    .addConditionalEdges('approval_gate', routeAfterApproval, {
      writer: 'writer',
      [END]: END,
    })
    .addEdge('writer', END)
    .compile({ checkpointer });
}
