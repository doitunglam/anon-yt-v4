import type {
  AgentEvent,
  PlaybookMoveResumeJobData,
  PlaybookMoveRetryJobData,
  PlaybookMoveStartJobData,
  RunControlMessage,
  SeriesPlanResumeJobData,
  SeriesPlanRetryJobData,
  SeriesPlanStartJobData,
} from '@aio/agent-events';
import type { FieldLevel, FieldValuesMap } from '@aio/contract';
import type { Channel } from './channel.js';
import type {
  PlaybookMove,
  PlaybookMoveUse,
  PlaybookMoveVersion,
  PlaybookMoveWithVersions,
} from './playbook.js';
import type { Run } from './run.js';
import type { Episode, Series, SeriesActivityCounts } from './series.js';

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

export interface ChannelRepository {
  create(channel: Channel): Promise<void>;
  findById(channelId: string): Promise<Channel | null>;
  listAll(): Promise<Channel[]>;
  update(channel: Channel): Promise<void>;
  delete(channelId: string): Promise<boolean>;
  getFieldValues(channelId: string, level: FieldLevel, entityId: string): Promise<FieldValuesMap>;
  setFieldValues(
    channelId: string,
    level: FieldLevel,
    entityId: string,
    values: FieldValuesMap,
    now: Date,
    recordId: string,
  ): Promise<void>;
}

export interface JobQueue {
  enqueueStart(payload: StartJobPayload): Promise<void>;
  enqueueResume(payload: ResumeJobPayload): Promise<void>;
}

export interface SeriesRepository {
  create(series: Series): Promise<void>;
  findById(seriesId: string): Promise<Series | null>;
  listByChannel(channelId: string): Promise<Series[]>;
  update(series: Series): Promise<void>;
  delete(seriesId: string): Promise<boolean>;
  listEpisodes(seriesId: string): Promise<Episode[]>;
  countPlannedEpisodesBySeriesIds(seriesIds: string[]): Promise<Map<string, number>>;
  getChannelActivity(channelId: string): Promise<SeriesActivityCounts>;
  listChannelActivities(channelIds: string[]): Promise<Map<string, SeriesActivityCounts>>;
}

export interface SeriesJobQueue {
  enqueueSeriesPlanStart(payload: Omit<SeriesPlanStartJobData, 'kind'>): Promise<void>;
  enqueueSeriesPlanResume(payload: Omit<SeriesPlanResumeJobData, 'kind'>): Promise<void>;
  enqueueSeriesPlanRetry(payload: Omit<SeriesPlanRetryJobData, 'kind'>): Promise<void>;
}

export interface PlaybookRepository {
  listMovesWithVersions(): Promise<PlaybookMoveWithVersions[]>;
  findMoveById(moveId: string): Promise<PlaybookMoveWithVersions | null>;
  findMoveByKey(key: string): Promise<PlaybookMoveWithVersions | null>;
  findVersionById(versionId: string): Promise<PlaybookMoveVersion | null>;
  createMoveWithVersion(move: PlaybookMove, version: PlaybookMoveVersion): Promise<void>;
  createVersion(version: PlaybookMoveVersion): Promise<void>;
  updateVersion(version: PlaybookMoveVersion): Promise<void>;
  createMoveUse(use: PlaybookMoveUse): Promise<void>;
  listMoveUsesByVersion(versionId: string): Promise<PlaybookMoveUse[]>;
}

export interface PlaybookJobQueue {
  enqueuePlaybookMoveStart(payload: Omit<PlaybookMoveStartJobData, 'kind'>): Promise<void>;
  enqueuePlaybookMoveResume(payload: Omit<PlaybookMoveResumeJobData, 'kind'>): Promise<void>;
  enqueuePlaybookMoveRetry(payload: Omit<PlaybookMoveRetryJobData, 'kind'>): Promise<void>;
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
export const SERIES_REPOSITORY = Symbol('SERIES_REPOSITORY');
export const PLAYBOOK_REPOSITORY = Symbol('PLAYBOOK_REPOSITORY');
export const JOB_QUEUE = Symbol('JOB_QUEUE');
export const SERIES_JOB_QUEUE = Symbol('SERIES_JOB_QUEUE');
export const PLAYBOOK_JOB_QUEUE = Symbol('PLAYBOOK_JOB_QUEUE');
export const EVENT_BUS = Symbol('EVENT_BUS');
export const ID_GENERATOR = Symbol('ID_GENERATOR');
export const CLOCK = Symbol('CLOCK');
