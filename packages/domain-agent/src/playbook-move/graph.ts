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
import type { ReviewRound } from '../series-plan/ports.js';
import { FakeMoveBuilderModel } from './fake-model.js';
import {
  MOVE_DEFAULT_CHECKLIST,
  PLAYBOOK_MOVE_GRAPH_VERSION,
  measureMoveDraft,
  type MoveBuilderModelPort,
  type MoveReviewRunData,
  type MoveSceneNeedData,
  type MoveSpecData,
  type MoveVersionDraft,
  type PlaybookMoveApprovalRequest,
  type PlaybookMoveObserver,
  type PlaybookMovePersistencePort,
  type PlaybookMoveTaskName,
} from './ports.js';

export interface PlaybookMoveGraphInput {
  moveId: string;
  versionId: string;
  key: string;
  name: string;
  versionNumber: number;
  mode: 'create' | 'revise';
  sceneNeed?: MoveSceneNeedData | null;
  initialSpec: MoveSpecData;
  ownerNotes?: string;
  checklist: string[];
  maxRounds?: number;
  /**
   * The owner's durable approval (REQ-playbook-020 M3): a retry of a failed finalize resumes into
   * finalize with this decision and never pauses at the approval gate again.
   */
  durableApproval?: { approved: boolean; note?: string } | null;
}

export interface PlaybookMoveGraphStateValue {
  moveId: string;
  versionId: string;
  key: string;
  name: string;
  versionNumber: number;
  mode: 'create' | 'revise';
  sceneNeed: MoveSceneNeedData | null;
  initialSpec: MoveSpecData;
  ownerNotes?: string;
  checklist: string[];
  maxRounds: number;
  durableApproval: { approved: boolean; note?: string } | null;
  draft: MoveVersionDraft | null;
  measureProblems: string[];
  round: number;
  reviewRounds: ReviewRound[];
  reviewRun: MoveReviewRunData | null;
  checklistPassed: boolean;
  approvalDecision: { approved: boolean; note?: string } | null;
  outcome: 'pending' | 'approved' | 'unapproved' | 'rejected';
  [INTERRUPT]?: Array<{ value: PlaybookMoveApprovalRequest }>;
}

/** A retry invocation that only supplies the owner's durable approval (REQ-playbook-020 M3). */
export interface PlaybookMoveRetryInput {
  durableApproval: { approved: boolean; note?: string };
}

export interface CompiledPlaybookMoveGraph {
  invoke(
    input: PlaybookMoveGraphInput | PlaybookMoveRetryInput | Command | null,
    config: {
      configurable: { thread_id: string; checkpoint_id?: string };
      signal?: AbortSignal;
    },
  ): Promise<PlaybookMoveGraphStateValue>;
  /**
   * The thread's checkpoint history, newest first, so a retry can re-enter at the checkpoint
   * immediately before the task that failed (REQ-playbook-011 M2).
   */
  getStateHistory(config: { configurable: { thread_id: string } }): AsyncIterable<{
    next: readonly string[];
    config: { configurable?: { checkpoint_id?: string } };
  }>;
}

/** The graph node that runs each canonical task, so a retry can find its re-entry checkpoint. */
export const PLAYBOOK_MOVE_TASK_NODES: Record<PlaybookMoveTaskName, string> = {
  'playbook.move.draft': 'draft_move',
  'playbook.move.measure': 'measure_move',
  'playbook.move.review': 'review_move',
  'playbook.move.revise': 'revise_move',
  'playbook.move.finalize': 'finalize_move',
};

/**
 * The checkpoint a retry of `failedTask` re-enters: the newest one whose next step is the node that
 * runs that task. A thread whose head already moved past the failed task (for example one that sits
 * at the approval pause) is rewound to this checkpoint, so the retry re-runs the task that failed
 * instead of resuming above it (REQ-playbook-011 M2, N1). `null` when the thread never reached the
 * task, which leaves the caller with the thread head it already had.
 */
export async function findPlaybookMoveReentryCheckpoint(
  graph: CompiledPlaybookMoveGraph,
  threadId: string,
  failedTask: PlaybookMoveTaskName,
): Promise<string | null> {
  const node = PLAYBOOK_MOVE_TASK_NODES[failedTask];
  if (!node) return null;
  for await (const snapshot of graph.getStateHistory({ configurable: { thread_id: threadId } })) {
    if (snapshot.next.includes(node)) {
      return snapshot.config.configurable?.checkpoint_id ?? null;
    }
  }
  return null;
}

export interface BuildPlaybookMoveGraphOptions {
  modelPort?: MoveBuilderModelPort;
  persistencePort?: PlaybookMovePersistencePort;
  observer?: PlaybookMoveObserver;
}

const DEFAULT_SPEC: MoveSpecData = {
  intent: '',
  evidenceTypes: ['context'],
  useWhen: '',
  avoidWhen: '',
  carries: 'graphic',
  family: 'document',
  slots: [],
  variants: ['default'],
  beats: [],
};

const PlaybookMoveAnnotation = Annotation.Root({
  moveId: Annotation<string>({ reducer: (_p, n) => n, default: () => '' }),
  versionId: Annotation<string>({ reducer: (_p, n) => n, default: () => '' }),
  key: Annotation<string>({ reducer: (_p, n) => n, default: () => '' }),
  name: Annotation<string>({ reducer: (_p, n) => n, default: () => '' }),
  versionNumber: Annotation<number>({ reducer: (_p, n) => n, default: () => 1 }),
  mode: Annotation<'create' | 'revise'>({ reducer: (_p, n) => n, default: () => 'create' }),
  sceneNeed: Annotation<MoveSceneNeedData | null>({ reducer: (_p, n) => n, default: () => null }),
  initialSpec: Annotation<MoveSpecData>({
    reducer: (_p, n) => n,
    default: () => DEFAULT_SPEC,
  }),
  ownerNotes: Annotation<string | undefined>({ reducer: (_p, n) => n, default: () => undefined }),
  checklist: Annotation<string[]>({ reducer: (_p, n) => n, default: () => [] }),
  maxRounds: Annotation<number>({ reducer: (_p, n) => n, default: () => 3 }),
  durableApproval: Annotation<{ approved: boolean; note?: string } | null>({
    reducer: (_p, n) => n,
    default: () => null,
  }),
  draft: Annotation<MoveVersionDraft | null>({ reducer: (_p, n) => n, default: () => null }),
  measureProblems: Annotation<string[]>({ reducer: (_p, n) => n, default: () => [] }),
  round: Annotation<number>({ reducer: (_p, n) => n, default: () => 1 }),
  reviewRounds: Annotation<ReviewRound[]>({ reducer: (_p, n) => n, default: () => [] }),
  reviewRun: Annotation<MoveReviewRunData | null>({ reducer: (_p, n) => n, default: () => null }),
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

type InternalState = typeof PlaybookMoveAnnotation.State;

export function buildPlaybookMoveGraph(
  checkpointer: BaseCheckpointSaver,
  options: BuildPlaybookMoveGraphOptions = {},
): CompiledPlaybookMoveGraph {
  const modelPort = options.modelPort ?? new FakeMoveBuilderModel();
  const persistencePort = options.persistencePort;
  const observer = options.observer;

  const draftNode = async (state: InternalState, config?: RunnableConfig) => {
    throwIfAborted(config?.signal);
    const round = 1;
    await observer?.onTaskStart?.({ taskName: 'playbook.move.draft', round });

    const draft = await modelPort.draftMove({
      moveId: state.moveId,
      versionId: state.versionId,
      key: state.key,
      name: state.name,
      versionNumber: state.versionNumber,
      mode: state.mode,
      sceneNeed: state.sceneNeed,
      initialSpec: state.initialSpec,
      ownerNotes: state.ownerNotes,
    });

    await persistencePort?.saveDraft?.(state.versionId, draft);
    await observer?.onTaskComplete?.({ taskName: 'playbook.move.draft', round });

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
    await observer?.onTaskStart?.({ taskName: 'playbook.move.measure', round: state.round });
    const problems = state.draft ? measureMoveDraft(state.name, state.draft) : ['Draft is missing'];
    await observer?.onTaskComplete?.({ taskName: 'playbook.move.measure', round: state.round });
    return {
      measureProblems: problems,
    };
  };

  const reviewNode = async (state: InternalState, config?: RunnableConfig) => {
    throwIfAborted(config?.signal);
    await observer?.onTaskStart?.({ taskName: 'playbook.move.review', round: state.round });

    const effectiveChecklist =
      state.checklist.length > 0 ? state.checklist : [...MOVE_DEFAULT_CHECKLIST];

    const checks = await modelPort.reviewMove({
      name: state.name,
      draft: state.draft!,
      checklist: effectiveChecklist,
      measureProblems: state.measureProblems,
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
    const reviewRun: MoveReviewRunData = {
      passed: allPassed,
      rounds: nextRounds,
    };
    const exhausted = !allPassed && state.round >= state.maxRounds;

    await observer?.onTaskComplete?.({ taskName: 'playbook.move.review', round: state.round });

    return {
      reviewRounds: nextRounds,
      reviewRun,
      checklistPassed: allPassed,
      outcome: exhausted ? ('unapproved' as const) : ('pending' as const),
    };
  };

  const routeAfterReview = (state: InternalState): 'approval_gate' | 'revise_move' | typeof END => {
    if (state.checklistPassed) {
      return 'approval_gate';
    }
    if (state.round < state.maxRounds) {
      return 'revise_move';
    }
    return END;
  };

  const reviseNode = async (state: InternalState, config?: RunnableConfig) => {
    throwIfAborted(config?.signal);
    await observer?.onTaskStart?.({ taskName: 'playbook.move.revise', round: state.round });

    const latestRound = state.reviewRounds[state.reviewRounds.length - 1];
    const failedChecks = latestRound ? latestRound.checks.filter((c) => !c.passed) : [];

    const revised = await modelPort.reviseMove({
      name: state.name,
      draft: state.draft!,
      failedChecks,
      measureProblems: state.measureProblems,
      ownerNotes: state.ownerNotes,
      round: state.round,
    });

    await persistencePort?.saveDraft?.(state.versionId, revised);
    await observer?.onTaskComplete?.({ taskName: 'playbook.move.revise', round: state.round });

    return {
      draft: revised,
      round: state.round + 1,
    };
  };

  // Persisting "ready for approval" lives in its own node: LangGraph re-executes an
  // interrupted node from the top on resume, so doing it inside approval_gate would flip
  // build_status back to 'ready' while the approved resume is still finalizing.
  const markReadyNode = async (state: InternalState, config?: RunnableConfig) => {
    throwIfAborted(config?.signal);

    if (state.draft && state.reviewRun) {
      await persistencePort?.markReadyForApproval({
        versionId: state.versionId,
        draft: state.draft,
        reviewRun: state.reviewRun,
      });
    }

    return {};
  };

  const approvalGateNode = async (state: InternalState, config?: RunnableConfig) => {
    throwIfAborted(config?.signal);

    // REQ-playbook-020 M3: a retry of a failed finalize carries the owner's durable approval and
    // never pauses again.
    if (state.durableApproval) {
      return {
        approvalDecision: {
          approved: state.durableApproval.approved,
          note: state.durableApproval.note,
        },
      };
    }

    const request: PlaybookMoveApprovalRequest = {
      graphVersion: PLAYBOOK_MOVE_GRAPH_VERSION,
      moveId: state.moveId,
      versionId: state.versionId,
      prompt: `Approve playbook move "${state.name}" v${state.versionNumber}?`,
      interruptId: `playbook-move-approval-${PLAYBOOK_MOVE_GRAPH_VERSION}-${state.versionId}-r${state.round}`,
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

  const routeAfterApproval = (state: InternalState): 'finalize_move' | typeof END => {
    if (state.approvalDecision?.approved) {
      return 'finalize_move';
    }
    return END;
  };

  const finalizeNode = async (state: InternalState, config?: RunnableConfig) => {
    throwIfAborted(config?.signal);
    await observer?.onTaskStart?.({ taskName: 'playbook.move.finalize', round: state.round });

    if (state.draft && state.reviewRun) {
      await persistencePort?.markApproved({
        versionId: state.versionId,
        draft: state.draft,
        reviewRun: state.reviewRun,
        note: state.approvalDecision?.note,
      });
    }

    await observer?.onTaskComplete?.({ taskName: 'playbook.move.finalize', round: state.round });

    return {
      outcome: 'approved' as const,
    };
  };

  const compiled = new StateGraph(PlaybookMoveAnnotation)
    .addNode('draft_move', draftNode)
    .addNode('measure_move', measureNode)
    .addNode('review_move', reviewNode)
    .addNode('revise_move', reviseNode)
    .addNode('mark_ready', markReadyNode)
    .addNode('approval_gate', approvalGateNode)
    .addNode('finalize_move', finalizeNode)
    .addEdge(START, 'draft_move')
    .addEdge('draft_move', 'measure_move')
    .addEdge('measure_move', 'review_move')
    .addConditionalEdges('review_move', routeAfterReview, {
      approval_gate: 'mark_ready',
      revise_move: 'revise_move',
      [END]: END,
    })
    .addEdge('revise_move', 'measure_move')
    .addEdge('mark_ready', 'approval_gate')
    .addConditionalEdges('approval_gate', routeAfterApproval, {
      finalize_move: 'finalize_move',
      [END]: END,
    })
    .addEdge('finalize_move', END)
    .compile({ checkpointer });

  return compiled as unknown as CompiledPlaybookMoveGraph;
}
