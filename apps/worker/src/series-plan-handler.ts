import type { AgentEvent, SeriesPlanJobData } from '@aio/agent-events';
import type { SeriesPlannerModelPort } from '@aio/domain-agent';
import type { BaseCheckpointSaver } from '@langchain/langgraph';
import type { SeriesPlanStorePort } from './series-plan-store.js';

export type EmitSeriesPlanEventInput =
  | { type: 'running'; runId: string; traceId: string; workerId?: string }
  | { type: 'step'; runId: string; traceId: string; node: string; detail?: string }
  | {
      type: 'awaiting_approval';
      runId: string;
      traceId: string;
      prompt: string;
      interruptId?: string;
    }
  | { type: 'resumed'; runId: string; traceId: string; approved: boolean; note?: string }
  | { type: 'completed'; runId: string; traceId: string; output?: string }
  | {
      type: 'failed';
      runId: string;
      traceId: string;
      error: string;
      code?: string;
      failedTask?: string;
    }
  | { type: 'cancelled'; runId: string; traceId: string; reason?: string };

export interface SeriesPlanEventEmitter {
  emit(event: EmitSeriesPlanEventInput): Promise<AgentEvent>;
  findLatestTraceId?(runId: string): Promise<string | null>;
}

export interface SeriesPlanHandlerDeps {
  checkpointer: BaseCheckpointSaver;
  eventEmitter: SeriesPlanEventEmitter;
  seriesStore: SeriesPlanStorePort;
  modelPort?: SeriesPlannerModelPort;
  workerId: string;
  signal?: AbortSignal;
}

export async function executeSeriesPlanJob(
  _jobData: SeriesPlanJobData,
  _deps: SeriesPlanHandlerDeps,
): Promise<void> {
  throw new Error('NotImplemented');
}
