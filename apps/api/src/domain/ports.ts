import type { AgentEvent, RunControlMessage } from '@aio/agent-events';
import type { FieldLevel, FieldValuesMap, OutputPlan, FieldDefinition, StepId } from '@aio/contract';
import type { Channel } from './channel.js';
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

/**
 * Channel writes are serialized by a row lock (SELECT ... FOR UPDATE) inside a single
 * transaction. updateOutputPlan and setFieldDefinitions additionally support compare-and-set
 * on the plan/level the client based its save on (basePlan / baseDefinitions).
 * 
 * New methods (updateOutputPlan, updateFieldDefinitions, setStepReview) are optional for backwards
 * compatibility with in-memory test mocks. When present, they provide CAS support for
 * Postgres; otherwise the service falls back to the legacy update method.
 */
export interface ChannelRepository {
  /**
   * Inserts the channel. When `channel.createRequestId` already belongs to a stored channel,
   * inserts nothing and throws `CreateRequestTakenError` carrying that channel.
   */
  create(channel: Channel): Promise<void>;
  findById(channelId: string): Promise<Channel | null>;
  listAll(): Promise<Channel[]>;
  /**
   * Legacy: writes full channel with compare-and-set on expected.
   * Used by in-memory tests; Postgres implementation throws ChannelChangedError on conflict.
   */
  update(next: Channel, expected: Channel): Promise<void>;
  /**
   * Optional: Updates the output plan with CAS on basePlan (REQ-channel-022).
   * When not implemented, service falls back to legacy update.
   */
  updateOutputPlan?(
    channelId: string,
    nextPlan: OutputPlan,
    basePlan: OutputPlan | undefined,
    now: Date,
  ): Promise<void>;
  /**
   * Optional: Updates field definitions of one level with CAS on baseDefinitions (REQ-channel-023).
   * When not implemented, service falls back to legacy update.
   */
  updateFieldDefinitions?(
    channelId: string,
    level: FieldLevel,
    nextDefinitions: FieldDefinition[],
    baseDefinitions: FieldDefinition[] | undefined,
    now: Date,
  ): Promise<void>;
  /**
   * Optional: Atomically toggles a step's review mode (approver) inside the row lock.
   * Reads the current plan, modifies only the target step's approvers, writes back.
   * Used by REQ-channel-016.S7 to avoid losing concurrent changes to other steps.
   */
  setStepReview?(
    channelId: string,
    step: StepId,
    mode: 'owner' | 'auto',
    now: Date,
  ): Promise<void>;
  delete(channelId: string): Promise<boolean>;
  getFieldValues(channelId: string, level: FieldLevel, entityId: string): Promise<FieldValuesMap>;
  /**
   * Stores `values` for the entity with a row lock on the channel.
   * Throws `ChannelNotFoundError` when the channel no longer exists.
   */
  setFieldValues(
    channelId: string,
    level: FieldLevel,
    entityId: string,
    values: FieldValuesMap,
    now: Date,
    recordId: string,
    _expected: FieldValuesMap,
  ): Promise<void>;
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

export interface EntityIdGenerator {
  nextId(): string;
}

export interface Clock {
  now(): Date;
}

export const RUN_REPOSITORY = Symbol('RUN_REPOSITORY');
export const CHANNEL_REPOSITORY = Symbol('CHANNEL_REPOSITORY');
export const JOB_QUEUE = Symbol('JOB_QUEUE');
export const EVENT_BUS = Symbol('EVENT_BUS');
export const ID_GENERATOR = Symbol('ID_GENERATOR');
export const CLOCK = Symbol('CLOCK');
