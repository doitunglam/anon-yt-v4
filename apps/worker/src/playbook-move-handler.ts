import type { AgentEvent, PlaybookMoveJobData } from '@aio/agent-events';
import type { MoveBuilderModelPort } from '@aio/domain-agent';
import type { BaseCheckpointSaver } from '@langchain/langgraph';
import type { Tracer } from '@opentelemetry/api';
import type { PlaybookMoveStorePort } from './playbook-move-store.js';

export type EmitPlaybookMoveEventInput =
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

export interface PlaybookMoveEventEmitter {
  emit(event: EmitPlaybookMoveEventInput): Promise<AgentEvent>;
  findLatestTraceId?(runId: string): Promise<string | null>;
}

export interface PlaybookMoveHandlerDeps {
  checkpointer: BaseCheckpointSaver;
  eventEmitter: PlaybookMoveEventEmitter;
  moveStore: PlaybookMoveStorePort;
  modelPort?: MoveBuilderModelPort;
  tracer?: Tracer;
  workerId: string;
  signal?: AbortSignal;
}

export async function executePlaybookMoveJob(
  _jobData: PlaybookMoveJobData,
  _deps: PlaybookMoveHandlerDeps,
): Promise<void> {
  throw new Error('NotImplemented');
}
