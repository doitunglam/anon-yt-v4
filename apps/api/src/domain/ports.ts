import type { AgentEvent, RunControlMessage } from '@aio/agent-events';
import type { Run } from './run.js';

export interface StartJobPayload {
  runId: string;
  prompt: string;
  traceId: string;
}

export interface ResumeJobPayload {
  runId: string;
  approved: boolean;
  note?: string;
}

export interface RunRepository {
  createRunWithEvent(run: Run, initialEvent: AgentEvent): Promise<void>;
  findById(runId: string): Promise<Run | null>;
  listAll(): Promise<Run[]>;
  listEventsAfter(runId: string, afterSeq?: number): Promise<AgentEvent[]>;
  checkHealth(): Promise<boolean>;
}

export interface JobQueue {
  enqueueStart(payload: StartJobPayload): Promise<void>;
  enqueueResume(payload: ResumeJobPayload): Promise<void>;
}

export interface EventBus {
  publishEvent(event: AgentEvent): Promise<void>;
  publishControl(message: RunControlMessage): Promise<void>;
  subscribeRunEvents(
    runId: string,
    onEvent: (event: AgentEvent) => void,
  ): Promise<() => Promise<void>>;
}

export interface IdGenerator {
  nextRunId(): string;
  nextTraceId(): string;
}

export interface Clock {
  now(): Date;
}

export const RUN_REPOSITORY = Symbol('RUN_REPOSITORY');
export const JOB_QUEUE = Symbol('JOB_QUEUE');
export const EVENT_BUS = Symbol('EVENT_BUS');
export const ID_GENERATOR = Symbol('ID_GENERATOR');
export const CLOCK = Symbol('CLOCK');
