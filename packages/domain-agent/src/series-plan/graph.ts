import type { RunnableConfig } from '@langchain/core/runnables';
import {
  Annotation,
  END,
  START,
  StateGraph,
  interrupt,
  type BaseCheckpointSaver,
  type Command,
  type INTERRUPT,
} from '@langchain/langgraph';
import { throwIfAborted } from '../ports.js';
import { FakeSeriesPlannerModel } from './fake-model.js';
import {
  SERIES_PLAN_DEFAULT_CHECKLIST,
  SERIES_PLAN_GRAPH_VERSION,
  type LockedEpisodeInfo,
  type PlanReviewRun,
  type ReviewRound,
  type SeriesPlan,
  type SeriesPlanApprovalRequest,
  SeriesPlanSupersededError,
  type SeriesPlanObserver,
  type SeriesPlanPersistencePort,
  type SeriesPlannerModelPort,
} from './ports.js';

/** Stops the graph when a job write updated 0 rows (the run was superseded). */
async function assertWrote<T>(
  write: Promise<T | void> | undefined,
  seriesId: string,
): Promise<void> {
  const outcome = await write;
  if (outcome === false) {
    throw new SeriesPlanSupersededError(seriesId);
  }
}

export interface SeriesPlanGraphInput {
  seriesId: string;
  channelId: string;
  title: string;
  topic: string;
  episodeCount: number;
  channelBrief: string;
  customFields: Record<string, string>;
  planBrief: string;
  checklist: string[];
  approver: 'owner' | 'agent';
  mode: 'initial' | 'rework';
  ownerNotes?: string;
  previousPlan?: SeriesPlan | null;
  lockedEpisodes?: LockedEpisodeInfo[];
  maxRounds?: number;
}

export interface SeriesPlanGraphStateValue {
  seriesId: string;
  channelId: string;
  title: string;
  topic: string;
  episodeCount: number;
  channelBrief: string;
  customFields: Record<string, string>;
  planBrief: string;
  checklist: string[];
  approver: 'owner' | 'agent';
  mode: 'initial' | 'rework';
  ownerNotes?: string;
  previousPlan: SeriesPlan | null;
  lockedEpisodes: LockedEpisodeInfo[];
  maxRounds: number;
  draft: SeriesPlan | null;
  measureProblems: string[];
  round: number;
  reviewRounds: ReviewRound[];
  reviewRun: PlanReviewRun | null;
  checklistPassed: boolean;
  approvalDecision: { approved: boolean; note?: string } | null;
  outcome: 'pending' | 'approved' | 'unapproved' | 'rejected';
  [INTERRUPT]?: Array<{ value: SeriesPlanApprovalRequest }>;
}

export interface CompiledSeriesPlanGraph {
  invoke(
    input: SeriesPlanGraphInput | Command | null,
    config: { configurable: { thread_id: string }; signal?: AbortSignal },
  ): Promise<SeriesPlanGraphStateValue>;
}

export interface BuildSeriesPlanGraphOptions {
  modelPort?: SeriesPlannerModelPort;
  persistencePort?: SeriesPlanPersistencePort;
  observer?: SeriesPlanObserver;
}

const SeriesPlanAnnotation = Annotation.Root({
  seriesId: Annotation<string>({ reducer: (_p, n) => n, default: () => '' }),
  channelId: Annotation<string>({ reducer: (_p, n) => n, default: () => '' }),
  title: Annotation<string>({ reducer: (_p, n) => n, default: () => '' }),
  topic: Annotation<string>({ reducer: (_p, n) => n, default: () => '' }),
  episodeCount: Annotation<number>({ reducer: (_p, n) => n, default: () => 5 }),
  channelBrief: Annotation<string>({ reducer: (_p, n) => n, default: () => '' }),
  customFields: Annotation<Record<string, string>>({
    reducer: (_p, n) => n,
    default: () => ({}),
  }),
  planBrief: Annotation<string>({ reducer: (_p, n) => n, default: () => '' }),
  checklist: Annotation<string[]>({ reducer: (_p, n) => n, default: () => [] }),
  approver: Annotation<'owner' | 'agent'>({ reducer: (_p, n) => n, default: () => 'owner' }),
  mode: Annotation<'initial' | 'rework'>({ reducer: (_p, n) => n, default: () => 'initial' }),
  ownerNotes: Annotation<string | undefined>({ reducer: (_p, n) => n, default: () => undefined }),
  previousPlan: Annotation<SeriesPlan | null>({ reducer: (_p, n) => n, default: () => null }),
  lockedEpisodes: Annotation<LockedEpisodeInfo[]>({
    reducer: (_p, n) => n,
    default: () => [],
  }),
  maxRounds: Annotation<number>({ reducer: (_p, n) => n, default: () => 3 }),
  draft: Annotation<SeriesPlan | null>({ reducer: (_p, n) => n, default: () => null }),
  measureProblems: Annotation<string[]>({ reducer: (_p, n) => n, default: () => [] }),
  round: Annotation<number>({ reducer: (_p, n) => n, default: () => 1 }),
  reviewRounds: Annotation<ReviewRound[]>({ reducer: (_p, n) => n, default: () => [] }),
  reviewRun: Annotation<PlanReviewRun | null>({ reducer: (_p, n) => n, default: () => null }),
  checklistPassed: Annotation<boolean>({ reducer: (_p, n) => n, default: () => false }),
  approvalDecision: Annotation<{ approved: boolean; note?: string } | null>({
    reducer: (_p, n) => n,
    default: () => null,
  }),
  outcome: Annotation<'pending' | 'approved' | 'unapproved' | 'rejected'>({
    reducer: (_p, n) => n,
    default: () => 'pending',
  }),
});

type InternalState = typeof SeriesPlanAnnotation.State;

function measurePlan(plan: SeriesPlan | null, expectedCount: number): string[] {
  const problems: string[] = [];
  if (!plan) {
    problems.push('Draft plan is missing');
    return problems;
  }
  if (!plan.premise.trim()) {
    problems.push('Series premise is empty');
  }
  if (!plan.promise.trim()) {
    problems.push('Series viewer promise is empty');
  }
  if (plan.episodes.length !== expectedCount) {
    problems.push(`Expected ${expectedCount} episodes, but drafted ${plan.episodes.length}`);
  }
  for (const ep of plan.episodes) {
    if (!ep.title.trim()) {
      problems.push(`Episode ${ep.order} title is empty`);
    }
    if (!ep.question.trim()) {
      problems.push(`Episode ${ep.order} question is empty`);
    }
    if (!ep.pitch.trim()) {
      problems.push(`Episode ${ep.order} pitch is empty`);
    }
  }
  return problems;
}

export function buildSeriesPlanGraph(
  checkpointer: BaseCheckpointSaver,
  options: BuildSeriesPlanGraphOptions = {},
): CompiledSeriesPlanGraph {
  const modelPort = options.modelPort ?? new FakeSeriesPlannerModel();
  const persistencePort = options.persistencePort;
  const observer = options.observer;

  const draftNode = async (state: InternalState, config?: RunnableConfig) => {
    throwIfAborted(config?.signal);
    const round = 1;
    await observer?.onTaskStart?.({ taskName: 'series.plan.draft', round });

    const draft = await modelPort.draftPlan({
      seriesId: state.seriesId,
      channelId: state.channelId,
      title: state.title,
      topic: state.topic,
      episodeCount: state.episodeCount,
      channelBrief: state.channelBrief,
      customFields: state.customFields,
      planBrief: state.planBrief,
      mode: state.mode,
      ownerNotes: state.ownerNotes,
      previousPlan: state.previousPlan,
      lockedEpisodes: state.lockedEpisodes,
    });

    await assertWrote(persistencePort?.saveDraft?.(state.seriesId, draft), state.seriesId);
    await observer?.onTaskComplete?.({ taskName: 'series.plan.draft', round });

    return {
      draft,
      round,
      reviewRounds: [],
      reviewRun: null,
      checklistPassed: false,
      outcome: 'pending' as const,
    };
  };

  const measureNode = async (state: InternalState, config?: RunnableConfig) => {
    throwIfAborted(config?.signal);
    await observer?.onTaskStart?.({ taskName: 'series.plan.measure', round: state.round });
    const problems = measurePlan(state.draft, state.episodeCount);
    await observer?.onTaskComplete?.({ taskName: 'series.plan.measure', round: state.round });
    return {
      measureProblems: problems,
    };
  };

  const reviewNode = async (state: InternalState, config?: RunnableConfig) => {
    throwIfAborted(config?.signal);
    await observer?.onTaskStart?.({ taskName: 'series.plan.review', round: state.round });

    const effectiveChecklist =
      state.checklist.length > 0 ? state.checklist : [...SERIES_PLAN_DEFAULT_CHECKLIST];

    const checks = await modelPort.reviewPlan({
      plan: state.draft!,
      checklist: effectiveChecklist,
      measureProblems: state.measureProblems,
      lockedEpisodes: state.lockedEpisodes,
      round: state.round,
    });

    const allPassed =
      state.measureProblems.length === 0 &&
      checks.length > 0 &&
      checks.every((item) => item.passed);

    const reviewRound: ReviewRound = {
      round: state.round,
      checks,
      allPassed,
    };
    const nextRounds = [...state.reviewRounds, reviewRound];
    const reviewRun: PlanReviewRun = {
      passed: allPassed,
      rounds: nextRounds,
    };
    const exhausted = !allPassed && state.round >= state.maxRounds;

    await observer?.onTaskComplete?.({ taskName: 'series.plan.review', round: state.round });

    return {
      reviewRounds: nextRounds,
      reviewRun,
      checklistPassed: allPassed,
      outcome: exhausted ? ('unapproved' as const) : ('pending' as const),
    };
  };

  const routeAfterReview = (
    state: InternalState,
  ): 'approval_gate' | 'materialize_plan' | 'revise_plan' | typeof END => {
    if (state.checklistPassed) {
      return state.approver === 'owner' ? 'approval_gate' : 'materialize_plan';
    }
    if (state.round < state.maxRounds) {
      return 'revise_plan';
    }
    return END;
  };

  const reviseNode = async (state: InternalState, config?: RunnableConfig) => {
    throwIfAborted(config?.signal);
    await observer?.onTaskStart?.({ taskName: 'series.plan.revise', round: state.round });

    const latestRound = state.reviewRounds[state.reviewRounds.length - 1];
    const failedChecks = latestRound ? latestRound.checks.filter((c) => !c.passed) : [];

    const revised = await modelPort.revisePlan({
      plan: state.draft!,
      failedChecks,
      measureProblems: state.measureProblems,
      episodeCount: state.episodeCount,
      lockedEpisodes: state.lockedEpisodes,
      round: state.round,
    });

    await assertWrote(persistencePort?.saveDraft?.(state.seriesId, revised), state.seriesId);
    await observer?.onTaskComplete?.({ taskName: 'series.plan.revise', round: state.round });

    return {
      draft: revised,
      round: state.round + 1,
    };
  };

  const approvalGateNode = async (state: InternalState, config?: RunnableConfig) => {
    throwIfAborted(config?.signal);

    if (state.draft && state.reviewRun) {
      await assertWrote(
        persistencePort?.markProposed({
          seriesId: state.seriesId,
          plan: state.draft,
          reviewRun: state.reviewRun,
        }),
        state.seriesId,
      );
    }

    const request: SeriesPlanApprovalRequest = {
      graphVersion: SERIES_PLAN_GRAPH_VERSION,
      seriesId: state.seriesId,
      prompt: `Approve series plan for "${state.title}" (${state.draft?.episodes.length ?? state.episodeCount} episodes)?`,
      interruptId: `series-plan-approval-${SERIES_PLAN_GRAPH_VERSION}-${state.seriesId}-r${state.round}`,
    };

    const decision = interrupt(request) as { approved: boolean; note?: string };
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

  const routeAfterApproval = (state: InternalState): 'materialize_plan' | typeof END => {
    if (state.approvalDecision?.approved) {
      return 'materialize_plan';
    }
    return END;
  };

  const materializeNode = async (state: InternalState, config?: RunnableConfig) => {
    throwIfAborted(config?.signal);
    await observer?.onTaskStart?.({ taskName: 'series.plan.materialize', round: state.round });

    if (state.draft && state.reviewRun) {
      await assertWrote(
        persistencePort?.approveAndMaterializeEpisodes({
          seriesId: state.seriesId,
          channelId: state.channelId,
          plan: state.draft,
          reviewRun: state.reviewRun,
        }),
        state.seriesId,
      );
    }

    await observer?.onTaskComplete?.({ taskName: 'series.plan.materialize', round: state.round });

    return {
      outcome: 'approved' as const,
    };
  };

  const compiled = new StateGraph(SeriesPlanAnnotation)
    .addNode('draft_plan', draftNode)
    .addNode('measure_plan', measureNode)
    .addNode('review_plan', reviewNode)
    .addNode('revise_plan', reviseNode)
    .addNode('approval_gate', approvalGateNode)
    .addNode('materialize_plan', materializeNode)
    .addEdge(START, 'draft_plan')
    .addEdge('draft_plan', 'measure_plan')
    .addEdge('measure_plan', 'review_plan')
    .addConditionalEdges('review_plan', routeAfterReview, {
      approval_gate: 'approval_gate',
      materialize_plan: 'materialize_plan',
      revise_plan: 'revise_plan',
      [END]: END,
    })
    .addEdge('revise_plan', 'measure_plan')
    .addConditionalEdges('approval_gate', routeAfterApproval, {
      materialize_plan: 'materialize_plan',
      [END]: END,
    })
    .addEdge('materialize_plan', END)
    .compile({ checkpointer });

  return compiled as unknown as CompiledSeriesPlanGraph;
}
