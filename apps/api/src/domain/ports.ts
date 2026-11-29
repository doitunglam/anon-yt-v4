import type { AgentEvent, RunControlMessage } from '@aio/agent-events';
import type { FieldLevel, FieldValuesMap } from '@aio/contract';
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
 * Every write that targets an existing channel is a compare-and-set on what the caller read
 * (design.md → Concurrency): it writes only if the stored state still equals `expected`, and
 * otherwise throws `ChannelChangedError` without writing anything. The caller re-reads and
 * re-applies its change, so no write ever overwrites a change it did not see.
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
   * Writes `next` if the stored channel's content (name, niche, description, language, output
   * plan, field definitions) still equals `expected`; otherwise throws `ChannelChangedError`
   * (also when the channel is gone).
   */
  update(next: Channel, expected: Channel): Promise<void>;
  delete(channelId: string): Promise<boolean>;
  getFieldValues(channelId: string, level: FieldLevel, entityId: string): Promise<FieldValuesMap>;
  /**
   * Stores `values` for the entity if its stored values still equal `expected` (`{}` when it
   * has none); otherwise throws `ChannelChangedError`. Throws `ChannelNotFoundError` when the
   * channel no longer exists.
   */
  setFieldValues(
    channelId: string,
    level: FieldLevel,
    entityId: string,
    values: FieldValuesMap,
    now: Date,
    recordId: string,
    expected: FieldValuesMap,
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
