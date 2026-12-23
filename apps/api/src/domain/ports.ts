import type {
  AgentEvent,
  EpisodeStartInput,
  PlaybookMoveResumeJobData,
  PlaybookMoveRetryJobData,
  PlaybookMoveStartJobData,
  RunControlMessage,
  SeriesPlanResumeJobData,
  SeriesPlanRetryJobData,
  SeriesPlanStartJobData,
  SeriesPlanStartInput,
} from '@aio/agent-events';
import type {
  BeatAnchorKind,
  EvidenceType,
  FieldDefinition,
  FieldDefinitionInput,
  FieldLevel,
  FieldValuePatch,
  FieldValuesMap,
  MaterialKind,
  MoveCarries,
  MoveFamily,
  OutputPlan,
  OutputType,
  SalvageMode,
  SeriesPlan,
  StepId,
  TimingToken,
} from '@aio/contract';
import type { Channel } from './channel.js';
import type {
  PlaybookMove,
  PlaybookMoveUse,
  PlaybookMoveVersion,
  PlaybookMoveWithVersions,
} from './playbook.js';
import type { Run } from './run.js';
import type { Episode, Series, SeriesActivityCounts } from './series.js';
import type {
  EpisodeCompositionProps,
  EpisodeDetail,
  EpisodeStepId,
  NewItemDefaults,
  ProductionSettings,
  UpdateNewItemDefaultsInput,
  UpdateProductionSettingsInput,
} from '@aio/contract';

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
    options?: { actor: 'owner' | 'agent' },
  ): Promise<FieldValuesMap>;
}

export interface JobQueue {
  enqueueStart(payload: StartJobPayload): Promise<void>;
  enqueueResume(payload: ResumeJobPayload): Promise<void>;
}

/** The metadata patch of `updateSeries`: the fields the caller gave, plus the write time. */
export interface SeriesMetadataPatch {
  title?: string;
  topic?: string;
  episodeCount?: number;
}

/** The intent of `startPlan` / `reworkPlan`: a new run on a new or the existing plan thread. */
export interface PlanRunIntent {
  mode: 'initial' | 'rework';
  runId: string;
  traceId: string;
  ownerNotes?: string;
}

export interface PlanRunStarted {
  series: Series;
  channel: Channel;
  previousPlan: SeriesPlan | null;
  /** Episodes the plan must keep: any whose status is not `planned`. */
  lockedEpisodes: Episode[];
  queuedEvent: AgentEvent;
  cancelledEvent: AgentEvent | null;
  /** The start input stored with the run's seq-1 queued event (REQ-series-011 M5). */
  startInput: SeriesPlanStartInput;
}

export interface SeriesApproveResult {
  series: Series;
  runId: string;
  threadId: string;
}

export interface SeriesRetryStarted {
  series: Series;
  failedTask: string;
  threadId: string;
  queuedEvent: AgentEvent;
  /** The failed attempt's start input the retry run inherits (REQ-series-011 M5). */
  startInput?: SeriesPlanStartInput;
}

/**
 * Every write is one atomic step that decides from the stored (locked) row, never from a copy the
 * caller read earlier (design.md → Repository port, REQ-series-017 M1, REQ-series-019 M1).
 * There is no whole-row `update(series)` (REQ-series-019 M2).
 */
export interface SeriesRepository {
  create(series: Series): Promise<void>;
  findById(seriesId: string): Promise<Series | null>;
  listByChannel(channelId: string): Promise<Series[]>;
  listEpisodes(seriesId: string): Promise<Episode[]>;
  countPlannedEpisodesBySeriesIds(seriesIds: string[]): Promise<Map<string, number>>;
  getChannelActivity(channelId: string): Promise<SeriesActivityCounts>;
  listChannelActivities(channelIds: string[]): Promise<Map<string, SeriesActivityCounts>>;
  /** Writes the named metadata fields and `updated_at` only, on the locked row. */
  updateMetadata(seriesId: string, patch: SeriesMetadataPatch, now: Date): Promise<Series>;
  /** Starts or reworks a plan: cancels a non-terminal active run in the same transaction. */
  beginPlanRun(seriesId: string, intent: PlanRunIntent, now: Date): Promise<PlanRunStarted>;
  /** Approves a proposed plan: the same run becomes `drafting` (`approving`). */
  approve(seriesId: string, now: Date): Promise<SeriesApproveResult>;
  /** Starts a retry run on the same plan thread, only after a task failure. */
  beginRetry(
    seriesId: string,
    intent: { runId: string; traceId: string },
    now: Date,
  ): Promise<SeriesRetryStarted>;
  /** Closes a run whose enqueue failed: never leaves the series drafting (REQ-series-017 M4). */
  failQueuedRun(
    seriesId: string,
    runId: string,
    failedTask: string,
    failedError: string,
    now: Date,
  ): Promise<AgentEvent | null>;
  /** Undoes the approve transition when the resume enqueue failed (REQ-series-017 M4). */
  revertApprove(seriesId: string, runId: string, now: Date): Promise<void>;
  /** Cancels a non-terminal active run and deletes the series, its episodes and value rows. */
  delete(seriesId: string, now: Date): Promise<{ cancelledEvent: AgentEvent | null }>;
}

export interface SeriesJobQueue {
  enqueueSeriesPlanStart(payload: Omit<SeriesPlanStartJobData, 'kind'>): Promise<void>;
  enqueueSeriesPlanResume(payload: Omit<SeriesPlanResumeJobData, 'kind'>): Promise<void>;
  enqueueSeriesPlanRetry(payload: Omit<SeriesPlanRetryJobData, 'kind'>): Promise<void>;
}

/** Start input stored in the run's seq-1 queued event (REQ-playbook-019 M2). */
export interface PlaybookMoveStartInput {
  versionId: string;
  mode: 'create' | 'revise';
  ownerNotes: string | undefined;
  checklist: readonly string[];
  maxRounds: number;
  initialSpec: {
    intent: string;
    evidenceTypes: EvidenceType[];
    useWhen: string;
    avoidWhen: string;
    carries: MoveCarries;
    family: MoveFamily;
    slots: { name: string; material: MaterialKind; maxChars: number | null; required: boolean }[];
    variants: string[];
    beats: { name: string; anchor: BeatAnchorKind; timing: TimingToken; holdSec: number }[];
  };
}

/**
 * Every write is one atomic step (on Postgres: one transaction that takes the row lock before
 * it reads the state it changes). There are no optional write methods and no fallbacks
 * (REQ-playbook-019, design.md → Repository port).
 *
 * A write method takes the caller's _intent_ and nothing derived from an earlier read.
 * It reads, validates, derives and writes from the locked row.
 */
export interface PlaybookRepository {
  listMovesWithVersions(): Promise<PlaybookMoveWithVersions[]>;
  findMoveById(moveId: string): Promise<PlaybookMoveWithVersions | null>;
  findMoveByKey(key: string): Promise<PlaybookMoveWithVersions | null>;
  findVersionById(versionId: string): Promise<PlaybookMoveVersion | null>;

  /** Creates a new move + v1 (optionally starting a build). Maps a unique violation on key to PlaybookConflictError. */
  createMoveWithVersion(
    move: PlaybookMove,
    version: PlaybookMoveVersion,
    now: Date,
    run?: { runId: string; traceId: string; startInput: PlaybookMoveStartInput },
  ): Promise<{
    move: PlaybookMove;
    version: PlaybookMoveVersion;
    startInput?: PlaybookMoveStartInput;
    queuedEvent?: { runId: string; seq: 1; type: 'queued' };
  }>;

  /** Builds an idle/failed proposed version: locks version + parent move; asserts proposed + idle|failed and no other version building; inserts run + seq-1 queued event with startInput; sets building and sets thread_id = the new build run (REQ-playbook-020 M5, N5). */
  beginBuildVersion(
    versionId: string,
    intent: { runId: string; traceId: string; notes?: string; startInput: PlaybookMoveStartInput },
    now: Date,
  ): Promise<{
    move: PlaybookMove;
    version: PlaybookMoveVersion;
    startInput: PlaybookMoveStartInput;
    queuedEvent: { runId: string; seq: 1; type: 'queued' };
  }>;

  /** Creates v(n+1) and builds: locks parent move; asserts no version building; inserts v(n+1) building + run + seq-1 queued event with startInput. */
  beginReviseMove(
    moveId: string,
    intent: {
      versionId: string;
      runId: string;
      traceId: string;
      notes: string;
      startInput: PlaybookMoveStartInput;
    },
    now: Date,
  ): Promise<{
    move: PlaybookMove;
    version: PlaybookMoveVersion;
    startInput: PlaybookMoveStartInput;
    queuedEvent: { runId: string; seq: 1; type: 'queued' };
  }>;

  /** Approves a ready version: locks version; asserts proposed + ready + reviewRun.passed; if activeRunId set, asserts run awaiting_approval and sets building (approving); else sets approved directly. */
  approveVersion(
    versionId: string,
    now: Date,
  ): Promise<{ version: PlaybookMoveVersion; runId: string | null; threadId: string | null }>;

  /** Rejects a proposed version: locks version; asserts proposed; cancels any non-terminal active run (runs.status = 'cancelled' + terminal cancelled event); sets status = 'rejected', buildStatus = 'idle'. */
  rejectVersion(
    versionId: string,
    intent: { note?: string },
    now: Date,
  ): Promise<{
    version: PlaybookMoveVersion;
    cancelledEvent: { runId: string; seq: number; type: 'cancelled' } | null;
  }>;

  /** Retries a transient failure: locks version; asserts proposed + task failure (not checklist-exhausted); increments retryCount, inherits startInput in seq-1 queued event, sets building. */
  beginRetryMoveBuild(
    versionId: string,
    intent: { runId: string; traceId: string; startInput: PlaybookMoveStartInput },
    now: Date,
  ): Promise<{
    version: PlaybookMoveVersion;
    failedTask: string;
    threadId: string;
    retryCount: number;
    startInput: PlaybookMoveStartInput;
    queuedEvent: { runId: string; seq: 1; type: 'queued' };
  }>;

  /** Enqueue failed: compare-and-set on active_run_id = runId and building: marks run failed + terminal failed event, version failed. */
  failQueuedRun(
    versionId: string,
    runId: string,
    failedTask: string,
    failedError: string,
    now: Date,
  ): Promise<{ runId: string; seq: number; type: 'failed' } | null>;

  /** Revert approve: compare-and-set on active_run_id = runId and building: restores build_status = 'ready'. */
  revertApprove(versionId: string, runId: string, now: Date): Promise<void>;

  /** Records a cut use: locks target version FOR SHARE; asserts not rejected and validates variant/slots/anchors; inserts playbook_move_uses. */
  createMoveUse(use: PlaybookMoveUse): Promise<void>;
  listMoveUsesByVersion(versionId: string): Promise<PlaybookMoveUse[]>;
}

export interface PlaybookJobQueue {
  enqueuePlaybookMoveStart(payload: Omit<PlaybookMoveStartJobData, 'kind'>): Promise<void>;
  enqueuePlaybookMoveResume(payload: Omit<PlaybookMoveResumeJobData, 'kind'>): Promise<void>;
  enqueuePlaybookMoveRetry(payload: Omit<PlaybookMoveRetryJobData, 'kind'>): Promise<void>;
}

export interface EpisodeJobQueue {
  /** Enqueues `episode:admit` (deterministic jobId so a repeat enqueue is one job). */
  enqueueEpisodeAdmit(payload?: { traceId?: string }): Promise<void>;
}

export interface NewItemDefaultsRepository {
  get(): Promise<NewItemDefaults>;
  /** Writes only the sent values in one statement, so concurrent writers keep each other's. */
  update(input: UpdateNewItemDefaultsInput, now: Date): Promise<NewItemDefaults>;
}

export interface ProductionSettingsRepository {
  getSettings(): Promise<ProductionSettings>;
  /** Locks the settings row, validates 1..10, and writes only `episodes_in_production`. */
  updateSettings(input: UpdateProductionSettingsInput, now: Date): Promise<ProductionSettings>;
}

/**
 * Every write is one atomic transaction that takes the required row lock (`SELECT … FOR UPDATE`)
 * and decides solely from the locked row (REQ-video-019, REQ-video-022, design.md → Repository
 * port). There are no optional write methods and no pre-lock read passed back to a full-row
 * update.
 */
export interface EpisodeRepository {
  getDetail(episodeId: string): Promise<EpisodeDetail | null>;
  getCompositionProps(episodeId: string): Promise<EpisodeCompositionProps | null>;

  beginProduce(
    episodeId: string,
    ids: { runId: string; traceId: string },
    now: Date,
  ): Promise<{
    episode: EpisodeDetail;
    runId: string;
    startInput: EpisodeStartInput;
    queuedEvent: AgentEvent;
  }>;

  approveOutput(
    episodeId: string,
    outputId: string,
    input: { note?: string },
    now: Date,
  ): Promise<{ episode: EpisodeDetail; releasedGate: boolean }>;

  beginRework(
    episodeId: string,
    input: { step: EpisodeStepId; notes: string; runId: string; traceId: string },
    now: Date,
  ): Promise<{
    episode: EpisodeDetail;
    runId: string;
    startInput: EpisodeStartInput;
    queuedEvent: AgentEvent;
    cancelledEvent: AgentEvent | null;
  }>;

  beginRetry(
    episodeId: string,
    ids: { runId: string; traceId: string },
    now: Date,
  ): Promise<{
    episode: EpisodeDetail;
    runId: string;
    threadId: string;
    failedTask: string;
    retryCount: number;
    startInput: EpisodeStartInput;
    queuedEvent: AgentEvent;
  }>;

  cancelEpisode(
    episodeId: string,
    now: Date,
  ): Promise<{ episode: EpisodeDetail; cancelledEvent: AgentEvent | null }>;

  /** CAS on `active_run_id = runId` and `status = 'waiting'`: closes the queued run. */
  failQueuedRun(
    episodeId: string,
    runId: string,
    failedTask: string,
    failedError: string,
    now: Date,
  ): Promise<{ failedEvent: AgentEvent | null }>;

  /** CAS on `active_run_id = runId`, `status = 'waiting'`, `pendingAction.kind = 'resume'`. */
  revertApprove(episodeId: string, runId: string, now: Date): Promise<void>;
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

/** Counts open assistant proposals targeting channels (REQ-ai-support-001 M3). */
export interface OpenProposalCounter {
  countsForChannels(channelIds: string[]): Promise<Map<string, number>>;
}

export const RUN_REPOSITORY = Symbol('RUN_REPOSITORY');
export const CHANNEL_REPOSITORY = Symbol('CHANNEL_REPOSITORY');
export const SERIES_REPOSITORY = Symbol('SERIES_REPOSITORY');
export const PLAYBOOK_REPOSITORY = Symbol('PLAYBOOK_REPOSITORY');
export const JOB_QUEUE = Symbol('JOB_QUEUE');
export const SERIES_JOB_QUEUE = Symbol('SERIES_JOB_QUEUE');
export const PLAYBOOK_JOB_QUEUE = Symbol('PLAYBOOK_JOB_QUEUE');
export const EPISODE_REPOSITORY = Symbol('EPISODE_REPOSITORY');
export const NEW_ITEM_DEFAULTS_REPOSITORY = Symbol('NEW_ITEM_DEFAULTS_REPOSITORY');
export const PRODUCTION_SETTINGS_REPOSITORY = Symbol('PRODUCTION_SETTINGS_REPOSITORY');
export const EPISODE_JOB_QUEUE = Symbol('EPISODE_JOB_QUEUE');
export const EVENT_BUS = Symbol('EVENT_BUS');
export const ID_GENERATOR = Symbol('ID_GENERATOR');
export const CLOCK = Symbol('CLOCK');
