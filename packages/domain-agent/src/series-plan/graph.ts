import type { BaseCheckpointSaver, Command, INTERRUPT } from '@langchain/langgraph';
import type {
  LockedEpisodeInfo,
  PlanReviewRun,
  ReviewRound,
  SeriesPlan,
  SeriesPlanApprovalRequest,
  SeriesPlanObserver,
  SeriesPlanPersistencePort,
  SeriesPlannerModelPort,
} from './ports.js';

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

export function buildSeriesPlanGraph(
  _checkpointer: BaseCheckpointSaver,
  _options: BuildSeriesPlanGraphOptions = {},
): CompiledSeriesPlanGraph {
  throw new Error('NotImplemented');
}
