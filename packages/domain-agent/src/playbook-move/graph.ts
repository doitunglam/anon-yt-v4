import type { BaseCheckpointSaver, Command, INTERRUPT } from '@langchain/langgraph';
import type { ReviewRound } from '../series-plan/ports.js';
import type {
  MoveBuilderModelPort,
  MoveReviewRunData,
  MoveSceneNeedData,
  MoveSpecData,
  MoveVersionDraft,
  PlaybookMoveApprovalRequest,
  PlaybookMoveObserver,
  PlaybookMovePersistencePort,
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

export interface CompiledPlaybookMoveGraph {
  invoke(
    input: PlaybookMoveGraphInput | Command | null,
    config: { configurable: { thread_id: string }; signal?: AbortSignal },
  ): Promise<PlaybookMoveGraphStateValue>;
}

export interface BuildPlaybookMoveGraphOptions {
  modelPort?: MoveBuilderModelPort;
  persistencePort?: PlaybookMovePersistencePort;
  observer?: PlaybookMoveObserver;
}

export function buildPlaybookMoveGraph(
  _checkpointer: BaseCheckpointSaver,
  _options: BuildPlaybookMoveGraphOptions = {},
): CompiledPlaybookMoveGraph {
  throw new Error('NotImplemented');
}
