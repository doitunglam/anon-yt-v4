import type { ProductionSettings, UpdateProductionSettingsInput } from '@aio/contract';
import {
  DEFAULT_PRODUCTION_SETTINGS,
  mergeProductionSettings,
} from '../domain/production-settings.js';
import type { AgentEvent } from '@aio/agent-events';

export type EpisodeStatus =
  | 'planned'
  | 'waiting'
  | 'producing'
  | 'held'
  | 'failed'
  | 'cancelled'
  | 'done';

export type EpisodeStepId = 'investigation' | 'script' | 'material' | 'assembly';
export type EpisodeStepState = 'waiting' | 'running' | 'held' | 'done' | 'failed' | 'outdated';
export type EpisodeOutputStatus =
  | 'drafting'
  | 'proposed'
  | 'approved'
  | 'outdated'
  | 'skipped'
  | 'failed';

export type EpisodePendingAction =
  | { kind: 'start' }
  | { kind: 'resume' }
  | { kind: 'retry'; failedTask: string }
  | { kind: 'rework'; fromStep: EpisodeStepId; notes: string };

export interface EpisodeOutputRecord {
  id: string;
  episodeId: string;
  outputTypeId: string;
  step: EpisodeStepId;
  kind: string;
  name: string;
  approver: 'agent' | 'owner';
  status: EpisodeOutputStatus;
  approvedBy: 'agent' | 'owner' | null;
  content: unknown;
  reviewRun: { passed: boolean; rounds: unknown[] } | null;
  checklist: string[];
  note: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EpisodeStepView {
  step: EpisodeStepId;
  state: EpisodeStepState;
  round: number;
  outputs: EpisodeOutputRecord[];
}

export interface EpisodeCutRecord {
  id: string;
  episodeId: string;
  chapterOrder: number;
  order: number;
  wordStart: number;
  wordEnd: number;
  startSec: number;
  endSec: number;
  narration: string;
  sceneNeed: Record<string, unknown>;
  moveVersionId: string | null;
  moveUseId: string | null;
  status: 'planned' | 'waiting-move' | 'composed';
}

export interface EpisodeDetail {
  id: string;
  seriesId: string;
  channelId: string;
  order: number;
  title: string;
  question: string;
  pitch: string;
  status: EpisodeStatus;
  linePosition: number | null;
  currentStep: EpisodeStepId | null;
  activeRunId: string | null;
  failedTask: string | null;
  failedError: string | null;
  checklistExhausted: boolean;
  requestedAt?: string | null;
  pendingAction?: EpisodePendingAction | null;
  retryCount?: number;
  topic: { seriesPlanStatus: string };
  steps: EpisodeStepView[];
  cuts: EpisodeCutRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface EpisodeStartInput {
  episodeId: string;
  seriesId: string;
  channelId: string;
  fromStep: EpisodeStepId;
  notes?: string | null;
  episodeIdea: { title: string; question: string; pitch: string };
  channelBrief: string;
  outputPlan: unknown;
  maxRounds: number;
}

export type { ProductionSettings };

export interface EpisodeRepository {
  getDetail(episodeId: string): Promise<EpisodeDetail | null>;
  getCompositionProps(episodeId: string): Promise<Record<string, unknown> | null>;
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
  failQueuedRun(
    episodeId: string,
    runId: string,
    failedTask: string,
    failedError: string,
    now: Date,
  ): Promise<{ failedEvent: AgentEvent | null }>;
  revertApprove(episodeId: string, runId: string, now: Date): Promise<void>;
}

export interface ProductionSettingsRepository {
  getSettings(): Promise<ProductionSettings>;
  updateSettings(input: UpdateProductionSettingsInput, now: Date): Promise<ProductionSettings>;
}

export class InMemoryEpisodeNotFoundError extends Error {
  readonly code = 'NOT_FOUND';
  constructor(message: string) {
    super(message);
    this.name = 'EpisodeNotFoundError';
  }
}

export class InMemoryEpisodeConflictError extends Error {
  readonly code = 'CONFLICT';
  constructor(message: string) {
    super(message);
    this.name = 'EpisodeConflictError';
  }
}

export class InMemoryEpisodeValidationError extends Error {
  readonly code = 'BAD_REQUEST';
  constructor(message: string) {
    super(message);
    this.name = 'EpisodeValidationError';
  }
}

const STEP_ORDER: readonly EpisodeStepId[] = ['investigation', 'script', 'material', 'assembly'];

interface StoredRun {
  id: string;
  status: 'queued' | 'running' | 'awaiting_approval' | 'completed' | 'failed' | 'cancelled';
  events: AgentEvent[];
  startInput: EpisodeStartInput;
}

interface StoredEpisode {
  detail: EpisodeDetail;
  threadId: string | null;
  requestedAt: Date | null;
  pendingAction: EpisodePendingAction | null;
  retryCount: number;
  planValid: boolean;
  planRefusal: string | null;
  channelBrief: string;
  outputPlan: unknown;
  compositionProps: Record<string, unknown> | null;
}

export interface EpisodeErrorConstructors {
  EpisodeNotFoundError?: new (message: string) => Error;
  EpisodeConflictError?: new (message: string) => Error;
  EpisodeValidationError?: new (message: string) => Error;
}

/**
 * Required-port in-memory double implementing identical semantics to DrizzleEpisodeRepository
 * (specs/changes/video/design.md → Repository port, REQ-video-022).
 */
export class InMemoryEpisodeRepository implements EpisodeRepository {
  private readonly episodes = new Map<string, StoredEpisode>();
  private readonly runs = new Map<string, StoredRun>();
  private readonly NotFoundError: new (message: string) => Error;
  private readonly ConflictError: new (message: string) => Error;
  private readonly ValidationError: new (message: string) => Error;
  readonly callLog: string[] = [];

  constructor(errors: EpisodeErrorConstructors = {}) {
    this.NotFoundError = errors.EpisodeNotFoundError ?? InMemoryEpisodeNotFoundError;
    this.ConflictError = errors.EpisodeConflictError ?? InMemoryEpisodeConflictError;
    this.ValidationError = errors.EpisodeValidationError ?? InMemoryEpisodeValidationError;
  }

  seed(input: {
    id: string;
    seriesId?: string;
    channelId?: string;
    order?: number;
    title?: string;
    question?: string;
    pitch?: string;
    status?: EpisodeStatus;
    seriesPlanStatus?: string;
    planValid?: boolean;
    planRefusal?: string | null;
    channelBrief?: string;
    outputPlan?: unknown;
    requestedAt?: Date | null;
    pendingAction?: EpisodePendingAction | null;
    currentStep?: EpisodeStepId | null;
    activeRunId?: string | null;
    failedTask?: string | null;
    failedError?: string | null;
    checklistExhausted?: boolean;
    steps?: EpisodeStepView[];
    cuts?: EpisodeCutRecord[];
    compositionProps?: Record<string, unknown> | null;
  }): void {
    const now = new Date().toISOString();
    const detail: EpisodeDetail = {
      id: input.id,
      seriesId: input.seriesId ?? 'se_1',
      channelId: input.channelId ?? 'ch_1',
      order: input.order ?? 1,
      title: input.title ?? 'Episode 1',
      question: input.question ?? 'Why did it happen?',
      pitch: input.pitch ?? 'A concise pitch.',
      status: input.status ?? 'planned',
      linePosition: null,
      currentStep: input.currentStep ?? null,
      activeRunId: input.activeRunId ?? null,
      failedTask: input.failedTask ?? null,
      failedError: input.failedError ?? null,
      checklistExhausted: input.checklistExhausted ?? false,
      topic: { seriesPlanStatus: input.seriesPlanStatus ?? 'approved' },
      steps:
        input.steps ??
        STEP_ORDER.map((step) => ({
          step,
          state: 'waiting' as const,
          round: 0,
          outputs: [],
        })),
      cuts: input.cuts ?? [],
      createdAt: now,
      updatedAt: now,
    };
    this.episodes.set(input.id, {
      detail,
      threadId: input.activeRunId ?? null,
      requestedAt: input.requestedAt ?? null,
      pendingAction: input.pendingAction ?? null,
      retryCount: 0,
      planValid: input.planValid ?? true,
      planRefusal: input.planRefusal ?? null,
      channelBrief: input.channelBrief ?? 'Finance channel brief',
      outputPlan: input.outputPlan ?? { types: [] },
      compositionProps: input.compositionProps ?? null,
    });
    if (input.activeRunId) {
      const startInput: EpisodeStartInput = {
        episodeId: detail.id,
        seriesId: detail.seriesId,
        channelId: detail.channelId,
        fromStep: 'investigation',
        notes: null,
        episodeIdea: { title: detail.title, question: detail.question, pitch: detail.pitch },
        channelBrief: input.channelBrief ?? 'Finance channel brief',
        outputPlan: input.outputPlan ?? { types: [] },
        maxRounds: 3,
      };
      const runStatus =
        detail.status === 'held'
          ? 'awaiting_approval'
          : detail.status === 'producing'
            ? 'running'
            : detail.status === 'failed'
              ? 'failed'
              : detail.status === 'cancelled'
                ? 'cancelled'
                : detail.status === 'done'
                  ? 'completed'
                  : 'queued';
      this.runs.set(input.activeRunId, {
        id: input.activeRunId,
        status: runStatus,
        events: [
          {
            type: 'queued',
            runId: input.activeRunId,
            seq: 1,
            traceId: 'trace_seed',
            ts: now,
            payload: { startInput },
          } as unknown as AgentEvent,
        ],
        startInput,
      });
    }
  }

  getRun(runId: string): StoredRun | undefined {
    return this.runs.get(runId);
  }

  private computeLinePosition(episodeId: string): number | null {
    const waiting = [...this.episodes.values()]
      .filter((e) => e.detail.status === 'waiting')
      .sort((a, b) => {
        const ta = a.requestedAt?.getTime() ?? 0;
        const tb = b.requestedAt?.getTime() ?? 0;
        return ta !== tb ? ta - tb : a.detail.id.localeCompare(b.detail.id);
      });
    const idx = waiting.findIndex((e) => e.detail.id === episodeId);
    return idx === -1 ? null : idx + 1;
  }

  private snapshot(entry: StoredEpisode): EpisodeDetail {
    return structuredClone({
      ...entry.detail,
      linePosition: this.computeLinePosition(entry.detail.id),
      requestedAt: entry.requestedAt?.toISOString() ?? null,
      pendingAction: entry.pendingAction,
      retryCount: entry.retryCount,
    });
  }

  private cancelActiveRunLocked(runId: string | null, now: Date): AgentEvent | null {
    if (!runId) return null;
    const run = this.runs.get(runId);
    if (!run || ['completed', 'failed', 'cancelled'].includes(run.status)) return null;
    run.status = 'cancelled';
    const event = {
      type: 'cancelled',
      runId,
      seq: run.events.length + 1,
      traceId: 'trace_cancel',
      ts: now.toISOString(),
      reason: 'owner',
    } as unknown as AgentEvent;
    run.events.push(event);
    return event;
  }

  async getDetail(episodeId: string): Promise<EpisodeDetail | null> {
    this.callLog.push(`getDetail:${episodeId}`);
    const entry = this.episodes.get(episodeId);
    return entry ? this.snapshot(entry) : null;
  }

  async getCompositionProps(episodeId: string): Promise<Record<string, unknown> | null> {
    this.callLog.push(`getCompositionProps:${episodeId}`);
    const entry = this.episodes.get(episodeId);
    return entry?.compositionProps ? structuredClone(entry.compositionProps) : null;
  }

  async beginProduce(
    episodeId: string,
    ids: { runId: string; traceId: string },
    now: Date,
  ): Promise<{
    episode: EpisodeDetail;
    runId: string;
    startInput: EpisodeStartInput;
    queuedEvent: AgentEvent;
  }> {
    this.callLog.push(`beginProduce:${episodeId}`);
    const entry = this.episodes.get(episodeId);
    if (!entry) throw new this.NotFoundError(`Episode ${episodeId} not found`);
    if (entry.detail.status !== 'planned' && entry.detail.status !== 'cancelled') {
      throw new this.ConflictError(
        `Episode ${episodeId} cannot be produced from status ${entry.detail.status}`,
      );
    }
    if (entry.detail.topic.seriesPlanStatus !== 'approved') {
      throw new this.ConflictError('Series plan must be approved before producing');
    }
    if (!entry.planValid) {
      throw new this.ValidationError(entry.planRefusal ?? 'Channel output plan is invalid');
    }

    const startInput: EpisodeStartInput = {
      episodeId: entry.detail.id,
      seriesId: entry.detail.seriesId,
      channelId: entry.detail.channelId,
      fromStep: 'investigation',
      notes: null,
      episodeIdea: {
        title: entry.detail.title,
        question: entry.detail.question,
        pitch: entry.detail.pitch,
      },
      channelBrief: entry.channelBrief,
      outputPlan: entry.outputPlan,
      maxRounds: 3,
    };

    const queuedEvent = {
      type: 'queued',
      runId: ids.runId,
      seq: 1,
      traceId: ids.traceId,
      ts: now.toISOString(),
      payload: { startInput },
    } as unknown as AgentEvent;

    this.runs.set(ids.runId, {
      id: ids.runId,
      status: 'queued',
      events: [queuedEvent],
      startInput,
    });

    entry.detail.status = 'waiting';
    entry.detail.activeRunId = ids.runId;
    entry.threadId = ids.runId;
    entry.detail.currentStep = 'investigation';
    entry.detail.failedTask = null;
    entry.detail.failedError = null;
    entry.detail.checklistExhausted = false;
    entry.detail.steps = STEP_ORDER.map((step) => ({
      step,
      state: 'waiting',
      round: 0,
      outputs: [],
    }));
    entry.detail.updatedAt = now.toISOString();
    entry.requestedAt = now;
    entry.pendingAction = { kind: 'start' };

    return { episode: this.snapshot(entry), runId: ids.runId, startInput, queuedEvent };
  }

  async approveOutput(
    episodeId: string,
    outputId: string,
    input: { note?: string },
    now: Date,
  ): Promise<{ episode: EpisodeDetail; releasedGate: boolean }> {
    this.callLog.push(`approveOutput:${episodeId}:${outputId}`);
    const entry = this.episodes.get(episodeId);
    if (!entry) throw new this.NotFoundError(`Episode ${episodeId} not found`);
    if (
      entry.detail.status === 'planned' ||
      entry.detail.status === 'failed' ||
      entry.detail.status === 'cancelled'
    ) {
      throw new this.ConflictError(
        `Cannot approve output while episode ${episodeId} is ${entry.detail.status}`,
      );
    }

    let targetStep: EpisodeStepView | undefined;
    let targetOutput: EpisodeOutputRecord | undefined;
    for (const step of entry.detail.steps) {
      const found = step.outputs.find((o) => o.id === outputId);
      if (found) {
        targetStep = step;
        targetOutput = found;
        break;
      }
    }
    if (!targetOutput || !targetStep) {
      throw new this.NotFoundError(`Output ${outputId} not found`);
    }
    if (targetOutput.status !== 'proposed') {
      throw new this.ConflictError(
        `Output ${outputId} is ${targetOutput.status}, expected proposed`,
      );
    }

    targetOutput.status = 'approved';
    targetOutput.approvedBy = 'owner';
    if (input.note !== undefined) targetOutput.note = input.note;
    targetOutput.updatedAt = now.toISOString();

    let releasedGate = false;
    if (entry.detail.status === 'held' && targetStep.state === 'held') {
      const remaining = targetStep.outputs.filter(
        (o) => o.approver === 'owner' && o.status === 'proposed',
      );
      if (remaining.length === 0) {
        entry.detail.status = 'waiting';
        entry.pendingAction = { kind: 'resume' };
        releasedGate = true;
      }
    }
    entry.detail.updatedAt = now.toISOString();
    return { episode: this.snapshot(entry), releasedGate };
  }

  async beginRework(
    episodeId: string,
    input: { step: EpisodeStepId; notes: string; runId: string; traceId: string },
    now: Date,
  ): Promise<{
    episode: EpisodeDetail;
    runId: string;
    startInput: EpisodeStartInput;
    queuedEvent: AgentEvent;
    cancelledEvent: AgentEvent | null;
  }> {
    this.callLog.push(`beginRework:${episodeId}:${input.step}`);
    const entry = this.episodes.get(episodeId);
    if (!entry) throw new this.NotFoundError(`Episode ${episodeId} not found`);
    if (entry.detail.status === 'producing' || entry.detail.status === 'waiting') {
      throw new this.ConflictError('Episode is busy');
    }
    const stepIdx = STEP_ORDER.indexOf(input.step);
    if (stepIdx === -1) {
      throw new this.ValidationError('Invalid rework step');
    }
    if (!input.notes.trim()) {
      throw new this.ValidationError('Rework notes are required');
    }
    const targetStep = entry.detail.steps[stepIdx];
    if (!targetStep || targetStep.state === 'waiting' || targetStep.state === 'outdated') {
      throw new this.ConflictError('Step has not started');
    }

    const cancelledEvent = this.cancelActiveRunLocked(entry.detail.activeRunId, now);

    targetStep.round += 1;
    targetStep.state = 'waiting';
    for (let i = stepIdx + 1; i < entry.detail.steps.length; i += 1) {
      const later = entry.detail.steps[i]!;
      later.state = 'outdated';
      for (const out of later.outputs) out.status = 'outdated';
    }
    if (input.step === 'investigation' || input.step === 'script') {
      entry.detail.cuts = [];
    } else if (input.step === 'material') {
      for (const cut of entry.detail.cuts) {
        cut.moveVersionId = null;
        cut.moveUseId = null;
        cut.status = 'planned';
      }
    }

    const startInput: EpisodeStartInput = {
      episodeId: entry.detail.id,
      seriesId: entry.detail.seriesId,
      channelId: entry.detail.channelId,
      fromStep: input.step,
      notes: input.notes,
      episodeIdea: {
        title: entry.detail.title,
        question: entry.detail.question,
        pitch: entry.detail.pitch,
      },
      channelBrief: entry.channelBrief,
      outputPlan: entry.outputPlan,
      maxRounds: 3,
    };

    const queuedEvent = {
      type: 'queued',
      runId: input.runId,
      seq: 1,
      traceId: input.traceId,
      ts: now.toISOString(),
      payload: { startInput },
    } as unknown as AgentEvent;

    this.runs.set(input.runId, {
      id: input.runId,
      status: 'queued',
      events: [queuedEvent],
      startInput,
    });

    entry.detail.status = 'waiting';
    entry.detail.activeRunId = input.runId;
    entry.threadId = input.runId;
    entry.detail.currentStep = input.step;
    entry.detail.failedTask = null;
    entry.detail.failedError = null;
    entry.detail.checklistExhausted = false;
    entry.pendingAction = { kind: 'rework', fromStep: input.step, notes: input.notes };
    entry.detail.updatedAt = now.toISOString();

    return {
      episode: this.snapshot(entry),
      runId: input.runId,
      startInput,
      queuedEvent,
      cancelledEvent,
    };
  }

  async beginRetry(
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
  }> {
    this.callLog.push(`beginRetry:${episodeId}`);
    const entry = this.episodes.get(episodeId);
    if (!entry) throw new this.NotFoundError(`Episode ${episodeId} not found`);
    if (
      entry.detail.status !== 'failed' ||
      entry.detail.checklistExhausted ||
      !entry.detail.activeRunId ||
      !entry.detail.failedTask
    ) {
      throw new this.ConflictError(`Episode ${episodeId} cannot be retried`);
    }
    const prevRun = this.runs.get(entry.detail.activeRunId);
    if (!prevRun) throw new this.ConflictError('Active run missing');

    const failedTask = entry.detail.failedTask;
    const threadId = entry.threadId ?? entry.detail.activeRunId;
    const startInput = structuredClone(prevRun.startInput);
    const queuedEvent = {
      type: 'queued',
      runId: ids.runId,
      seq: 1,
      traceId: ids.traceId,
      ts: now.toISOString(),
      payload: { startInput },
    } as unknown as AgentEvent;

    this.runs.set(ids.runId, {
      id: ids.runId,
      status: 'queued',
      events: [queuedEvent],
      startInput,
    });

    entry.retryCount += 1;
    entry.threadId = threadId;
    entry.detail.activeRunId = ids.runId;
    entry.detail.status = 'waiting';
    entry.detail.failedTask = null;
    entry.detail.failedError = null;
    entry.pendingAction = { kind: 'retry', failedTask };
    entry.detail.updatedAt = now.toISOString();

    return {
      episode: this.snapshot(entry),
      runId: ids.runId,
      threadId,
      failedTask,
      retryCount: entry.retryCount,
      startInput,
      queuedEvent,
    };
  }

  async cancelEpisode(
    episodeId: string,
    now: Date,
  ): Promise<{ episode: EpisodeDetail; cancelledEvent: AgentEvent | null }> {
    this.callLog.push(`cancelEpisode:${episodeId}`);
    const entry = this.episodes.get(episodeId);
    if (!entry) throw new this.NotFoundError(`Episode ${episodeId} not found`);
    if (
      entry.detail.status !== 'waiting' &&
      entry.detail.status !== 'producing' &&
      entry.detail.status !== 'held'
    ) {
      throw new this.ConflictError(
        `Episode ${episodeId} cannot be cancelled from status ${entry.detail.status}`,
      );
    }

    const cancelledEvent = this.cancelActiveRunLocked(entry.detail.activeRunId, now);
    entry.detail.status = 'cancelled';
    entry.pendingAction = null;
    entry.detail.updatedAt = now.toISOString();
    return { episode: this.snapshot(entry), cancelledEvent };
  }

  async failQueuedRun(
    episodeId: string,
    runId: string,
    failedTask: string,
    failedError: string,
    now: Date,
  ): Promise<{ failedEvent: AgentEvent | null }> {
    this.callLog.push(`failQueuedRun:${episodeId}:${runId}`);
    const entry = this.episodes.get(episodeId);
    if (!entry || entry.detail.activeRunId !== runId || entry.detail.status !== 'waiting') {
      return { failedEvent: null };
    }
    const run = this.runs.get(runId);
    let failedEvent: AgentEvent | null = null;
    if (run && !['completed', 'failed', 'cancelled'].includes(run.status)) {
      run.status = 'failed';
      failedEvent = {
        type: 'failed',
        runId,
        seq: run.events.length + 1,
        traceId: 'trace_fail',
        ts: now.toISOString(),
        failedTask,
        error: failedError,
      } as unknown as AgentEvent;
      run.events.push(failedEvent);
    }
    entry.detail.status = 'failed';
    entry.detail.failedTask = failedTask;
    entry.detail.failedError = failedError;
    entry.detail.checklistExhausted = false;
    entry.pendingAction = null;
    entry.detail.updatedAt = now.toISOString();
    return { failedEvent };
  }

  async revertApprove(episodeId: string, runId: string, now: Date): Promise<void> {
    this.callLog.push(`revertApprove:${episodeId}:${runId}`);
    const entry = this.episodes.get(episodeId);
    if (
      !entry ||
      entry.detail.activeRunId !== runId ||
      entry.detail.status !== 'waiting' ||
      entry.pendingAction?.kind !== 'resume'
    ) {
      return;
    }
    entry.detail.status = 'held';
    entry.pendingAction = null;
    // The released step returns to `held` with the episode (REQ-video-019 M4, S11).
    const released = STEP_ORDER.map((step) =>
      entry.detail.steps.find((s) => s.step === step && s.state === 'waiting'),
    ).find((step) => step !== undefined);
    if (released) released.state = 'held';
    entry.detail.updatedAt = now.toISOString();
  }
}

export class InMemoryProductionSettingsRepository implements ProductionSettingsRepository {
  private settings = { ...DEFAULT_PRODUCTION_SETTINGS };
  private readonly ValidationError: new (message: string) => Error;

  constructor(errors: Pick<EpisodeErrorConstructors, 'EpisodeValidationError'> = {}) {
    this.ValidationError = errors.EpisodeValidationError ?? InMemoryEpisodeValidationError;
  }

  async getSettings(): Promise<ProductionSettings> {
    return { ...this.settings };
  }

  async updateSettings(input: UpdateProductionSettingsInput): Promise<ProductionSettings> {
    this.settings = mergeProductionSettings(this.settings, input, this.ValidationError);
    return { ...this.settings };
  }
}

async function importOptional<T>(baseWithoutExt: string): Promise<T> {
  const jsUrl = new URL(`${baseWithoutExt}.js`, import.meta.url).href;
  try {
    return (await import(/* @vite-ignore */ jsUrl)) as T;
  } catch {
    const tsUrl = new URL(`${baseWithoutExt}.ts`, import.meta.url).href;
    try {
      return (await import(/* @vite-ignore */ tsUrl)) as T;
    } catch (err) {
      throw new Error(
        `Video production module not implemented yet (${baseWithoutExt}.ts): ${(err as Error).message}`,
        { cause: err },
      );
    }
  }
}

export interface ApiVideoModules {
  EpisodesService: new (deps: Record<string, unknown>) => {
    get(input: { episodeId: string }): Promise<EpisodeDetail>;
    produce(input: { episodeId: string }): Promise<{ runId: string; episode: EpisodeDetail }>;
    approveOutput(input: {
      episodeId: string;
      outputId: string;
      note?: string;
    }): Promise<{ ok: boolean; episode: EpisodeDetail }>;
    rework(input: {
      episodeId: string;
      step: string;
      notes: string;
    }): Promise<{ runId: string; episode: EpisodeDetail }>;
    retry(input: { episodeId: string }): Promise<{ runId: string; failedTask: string }>;
    cancel(input: { episodeId: string }): Promise<{ ok: boolean; episode: EpisodeDetail }>;
    composition(input: { episodeId: string }): Promise<Record<string, unknown> | null>;
    events(input: { episodeId: string; afterSeq?: number }): AsyncIterable<AgentEvent>;
  };
  ProductionSettingsService: new (deps: Record<string, unknown>) => {
    getSettings(): Promise<ProductionSettings>;
    updateSettings(input: UpdateProductionSettingsInput): Promise<ProductionSettings>;
  };
  DrizzleEpisodeRepository: new (db: unknown) => EpisodeRepository;
  DrizzleProductionSettingsRepository: new (db: unknown) => ProductionSettingsRepository;
  EpisodeConflictError: new (...args: unknown[]) => Error;
  EpisodeNotFoundError: new (...args: unknown[]) => Error;
  EpisodeValidationError: new (...args: unknown[]) => Error;
}

export async function loadApiVideoModules(): Promise<ApiVideoModules> {
  const [serviceMod, settingsMod, repoMod, settingsRepoMod, domainMod] = await Promise.all([
    importOptional<{ EpisodesService: ApiVideoModules['EpisodesService'] }>(
      '../application/episodes.service',
    ),
    importOptional<{ ProductionSettingsService: ApiVideoModules['ProductionSettingsService'] }>(
      '../application/production-settings.service',
    ),
    importOptional<{
      DrizzleEpisodeRepository: ApiVideoModules['DrizzleEpisodeRepository'];
    }>('../infrastructure/db/drizzle-episode.repository'),
    importOptional<{
      DrizzleProductionSettingsRepository: ApiVideoModules['DrizzleProductionSettingsRepository'];
    }>('../infrastructure/db/drizzle-production-settings.repository'),
    importOptional<{
      EpisodeConflictError: ApiVideoModules['EpisodeConflictError'];
      EpisodeNotFoundError: ApiVideoModules['EpisodeNotFoundError'];
      EpisodeValidationError: ApiVideoModules['EpisodeValidationError'];
    }>('../domain/episode'),
  ]);
  return {
    EpisodesService: serviceMod.EpisodesService,
    ProductionSettingsService: settingsMod.ProductionSettingsService,
    DrizzleEpisodeRepository: repoMod.DrizzleEpisodeRepository,
    DrizzleProductionSettingsRepository: settingsRepoMod.DrizzleProductionSettingsRepository,
    EpisodeConflictError: domainMod.EpisodeConflictError,
    EpisodeNotFoundError: domainMod.EpisodeNotFoundError,
    EpisodeValidationError: domainMod.EpisodeValidationError,
  };
}
