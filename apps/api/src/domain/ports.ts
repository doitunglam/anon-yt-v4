import type { AgentEvent, RunControlMessage } from '@aio/agent-events';
import type {
  FieldDefinition,
  FieldDefinitionInput,
  FieldLevel,
  FieldValuePatch,
  FieldValuesMap,
  OutputPlan,
  OutputType,
  SalvageMode,
  StepId,
} from '@aio/contract';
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

/** The metadata patch of `update`: the fields the caller gave, plus the write time. */
export interface ChannelMetadataPatch {
  id: string;
  name?: string;
  description?: string;
  language?: string;
  updatedAt: Date;
}

/** The plan intent of `updateOutputPlan`: `salvage` absent means "keep the locked one". */
export interface OutputPlanIntent {
  types: OutputType[];
  salvage?: SalvageMode;
}

/**
 * Every write is one atomic step (on Postgres: one transaction that takes the row lock before
 * it reads the state it changes). There are no optional write methods and no fallbacks
 * (REQ-channel-024, design.md → Repository port).
 *
 * Round 4 (REQ-channel-025): a write method takes the caller's _intent_ and nothing derived from
 * an earlier read. It reads, validates, derives and writes from the locked row.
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
   * Metadata only: under the lock writes every one of `name`, `description`, `language` the patch
   * names (also when it equals the stored value) and `updated_at`, nothing else.
   */
  update(patch: ChannelMetadataPatch): Promise<void>;
  /**
   * Compare-and-set on `basePlan` (_Plan equality_), replaces the plan exactly, and applies the
   * `givenTo` pruning to the definitions as locked, in the same transaction (REQ-channel-020 M4).
   */
  updateOutputPlan(
    channelId: string,
    plan: OutputPlanIntent,
    basePlan: OutputPlan,
    now: Date,
  ): Promise<void>;
  /** Sets the `approver` of that step's output types on the stored plan. */
  setStepReview(channelId: string, step: StepId, mode: 'owner' | 'auto', now: Date): Promise<void>;
  /**
   * Compare-and-set on `baseDefinitions` (_Level equality_), replaces exactly that level and keeps
   * the other levels as locked (REQ-channel-023).
   */
  updateFieldDefinitions(
    channelId: string,
    level: FieldLevel,
    definitions: FieldDefinitionInput[],
    baseDefinitions: FieldDefinition[],
    now: Date,
  ): Promise<void>;
  delete(channelId: string): Promise<boolean>;
  getFieldValues(channelId: string, level: FieldLevel, entityId: string): Promise<FieldValuesMap>;
  /**
   * Merges only the keys of `patch` into the stored map (`null` deletes), upserts, and returns the
   * stored map after the write (REQ-channel-011 M5).
   */
  setFieldValues(
    channelId: string,
    level: FieldLevel,
    entityId: string,
    patch: FieldValuePatch,
    now: Date,
    recordId: string,
  ): Promise<FieldValuesMap>;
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
