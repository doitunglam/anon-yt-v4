import { HumanMessage } from '@langchain/core/messages';
import type { RunnableConfig } from '@langchain/core/runnables';
import { FakeListChatModel } from '@langchain/core/utils/testing';
import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import { randomUUID } from 'node:crypto';
import {
  delayWithSignal,
  throwIfAborted,
  type DomainAgentObserver,
  type ToolPort,
} from '../ports.js';

export const ResearcherState = Annotation.Root({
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
});

export type ResearcherStateType = typeof ResearcherState.State;

export interface ResearcherSubgraphDeps {
  toolPort: ToolPort;
  observer?: DomainAgentObserver;
  stepDelayMs: number;
}

export function buildResearcherSubgraph(deps: ResearcherSubgraphDeps) {
  const { toolPort, observer, stepDelayMs } = deps;

  const analyzeNode = async (
    state: ResearcherStateType,
    config?: RunnableConfig,
  ) => {
    throwIfAborted(config?.signal);
    await observer?.onStep?.({
      node: 'researcher.analyze',
      detail: 'Researching prompt and drafting findings',
    });
    await delayWithSignal(stepDelayMs, config?.signal);

    const model = new FakeListChatModel({
      responses: [
        `Research findings for "${state.prompt}": identified key concepts, architectural constraints, and execution steps.`,
      ],
    });

    const response = await model.invoke(
      [new HumanMessage(`Research topic: ${state.prompt}`)],
      { signal: config?.signal },
    );
    const notes =
      typeof response.content === 'string'
        ? response.content
        : JSON.stringify(response.content);

    await observer?.onMessageDelta?.({ delta: notes });

    return { researchNotes: notes };
  };

  const countWordsNode = async (
    state: ResearcherStateType,
    config?: RunnableConfig,
  ) => {
    throwIfAborted(config?.signal);
    await observer?.onStep?.({
      node: 'researcher.word_count',
      detail: 'Measuring research notes via word_count tool',
    });
    await delayWithSignal(stepDelayMs, config?.signal);

    const callId = `wc-${randomUUID().slice(0, 8)}`;
    await observer?.onToolCall?.({
      callId,
      toolName: 'word_count',
      argsSummary: `text(${state.researchNotes.length} chars)`,
    });

    try {
      const result = await toolPort.wordCount(state.researchNotes);
      await observer?.onToolResult?.({
        callId,
        toolName: 'word_count',
        ok: true,
        outputSummary: `words=${result.words}, characters=${result.characters}`,
      });
      return { wordCount: result.words };
    } catch (error) {
      await observer?.onToolResult?.({
        callId,
        toolName: 'word_count',
        ok: false,
        outputSummary: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  };

  return new StateGraph(ResearcherState)
    .addNode('analyze', analyzeNode)
    .addNode('count_words', countWordsNode)
    .addEdge(START, 'analyze')
    .addEdge('analyze', 'count_words')
    .addEdge('count_words', END)
    .compile();
}
