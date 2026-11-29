import { HumanMessage } from '@langchain/core/messages';
import type { RunnableConfig } from '@langchain/core/runnables';
import { FakeListChatModel } from '@langchain/core/utils/testing';
import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import {
  delayWithSignal,
  throwIfAborted,
  type ApprovalDecision,
  type DomainAgentObserver,
} from '../ports.js';

export const WriterState = Annotation.Root({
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
});

export type WriterStateType = typeof WriterState.State;

export interface WriterSubgraphDeps {
  observer?: DomainAgentObserver;
  stepDelayMs: number;
}

export function buildWriterSubgraph(deps: WriterSubgraphDeps) {
  const { observer, stepDelayMs } = deps;

  const draftNode = async (
    state: WriterStateType,
    config?: RunnableConfig,
  ) => {
    throwIfAborted(config?.signal);
    await observer?.onStep?.({
      node: 'writer.draft',
      detail: 'Synthesizing final response from approved research',
    });
    await delayWithSignal(stepDelayMs, config?.signal);

    const approvalNote = state.approvalDecision?.note
      ? ` Reviewer note: ${state.approvalDecision.note}.`
      : '';

    const model = new FakeListChatModel({
      responses: [
        `Final deliverable for "${state.prompt}": based on ${state.wordCount} words of research (${state.researchNotes}).${approvalNote}`,
      ],
    });

    const response = await model.invoke(
      [
        new HumanMessage(
          `Write final output for ${state.prompt} using: ${state.researchNotes}`,
        ),
      ],
      { signal: config?.signal },
    );

    const draft =
      typeof response.content === 'string'
        ? response.content
        : JSON.stringify(response.content);

    await observer?.onMessageDelta?.({ delta: draft });

    return { finalOutput: draft };
  };

  return new StateGraph(WriterState)
    .addNode('draft', draftNode)
    .addEdge(START, 'draft')
    .addEdge('draft', END)
    .compile();
}
