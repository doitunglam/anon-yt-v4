import type { AgentEvent } from '@aio/agent-events';
import {
  type ApproveMoveVersionInput,
  type ApproveMoveVersionOutput,
  type BuildMoveVersionInput,
  type BuildMoveVersionOutput,
  type CreateMoveInput,
  type CreateMoveOutput,
  type CreateMoveUseInput,
  type GetMoveInput,
  type ListMoveUsesInput,
  type ListMoveUsesOutput,
  type ListMovesOutput,
  type MaterialKind,
  type MoveBeat,
  type MoveDetail,
  type MoveEventsInput,
  type MoveSlot,
  type MoveUse,
  type MoveVersionDetail,
  type RejectMoveVersionInput,
  type RejectMoveVersionOutput,
  type ResolveSceneNeedOutput,
  type RetryMoveBuildInput,
  type RetryMoveBuildOutput,
  type ReviseMoveInput,
  type ReviseMoveOutput,
  type SceneNeedInput,
} from '@aio/contract';
import {
  assertCanApproveVersion,
  assertCanBuildVersion,
  assertCanRejectVersion,
  assertCanRetryMoveBuild,
  assertCanReviseMove,
  deriveGeneralMoveIdentity,
  InvalidPlaybookInputError,
  matchMoveCards,
  MOVE_DEFAULT_CHECKLIST,
  moveCards,
  MoveNotFoundError,
  MoveVersionNotFoundError,
  selectActiveVersion,
  validateMoveUse,
  type PlaybookMove,
  type PlaybookMoveUse,
  type PlaybookMoveVersion,
} from '../domain/playbook.js';
import type {
  Clock,
  EntityIdGenerator,
  EventBus,
  IdGenerator,
  PlaybookJobQueue,
  PlaybookMoveStartInput,
  ProductionSettingsRepository,
  PlaybookRepository,
  RunRepository,
} from '../domain/ports.js';
import { isTerminalEvent, isTerminalStatus } from '../domain/run.js';

export interface PlaybookServiceDeps {
  playbookRepository: PlaybookRepository;
  productionSettingsRepository: Pick<ProductionSettingsRepository, 'getSettings'>;
  runRepository: RunRepository;
  playbookJobQueue: PlaybookJobQueue;
  eventBus: EventBus;
  entityIdGenerator: EntityIdGenerator;
  idGenerator: IdGenerator;
  clock: Clock;
}

function toMoveVersionDetailDto(version: PlaybookMoveVersion): MoveVersionDetail {
  return {
    id: version.id,
    moveId: version.moveId,
    versionNumber: version.versionNumber,
    status: version.status,
    buildStatus: version.buildStatus,
    intent: version.intent,
    evidenceTypes: [...version.evidenceTypes],
    useWhen: version.useWhen,
    avoidWhen: version.avoidWhen,
    carries: version.carries,
    family: version.family,
    slots: version.slots.map((s) => ({ ...s })),
    variants: [...version.variants],
    beats: version.beats.map((b) => ({ ...b })),
    sample: version.sample
      ? {
          narrationText: version.sample.narrationText,
          variant: version.sample.variant,
          fills: version.sample.fills.map((f) => ({ ...f, refs: [...f.refs] })),
          anchors: version.sample.anchors.map((a) => ({ ...a })),
        }
      : null,
    reviewRun: version.reviewRun
      ? {
          passed: version.reviewRun.passed,
          rounds: version.reviewRun.rounds.map((r) => ({
            ...r,
            checks: r.checks.map((c) => ({ ...c })),
          })),
        }
      : null,
    notes: version.notes,
    activeRunId: version.activeRunId,
    retryCount: version.retryCount,
    failedTask: version.failedTask,
    failedError: version.failedError,
    createdAt: version.createdAt.toISOString(),
    updatedAt: version.updatedAt.toISOString(),
  };
}

function toMoveDetailDto(move: PlaybookMove, versions: readonly PlaybookMoveVersion[]): MoveDetail {
  const sorted = [...versions].sort((a, b) => b.versionNumber - a.versionNumber);
  const active = selectActiveVersion(sorted);
  return {
    id: move.id,
    key: move.key,
    name: move.name,
    activeVersionId: active?.id ?? null,
    versions: sorted.map(toMoveVersionDetailDto),
    createdAt: move.createdAt.toISOString(),
    updatedAt: move.updatedAt.toISOString(),
  };
}

function toMoveUseDto(use: PlaybookMoveUse): MoveUse {
  return {
    id: use.id,
    moveVersionId: use.moveVersionId,
    cutRef: use.cutRef,
    episodeId: use.episodeId,
    variant: use.variant,
    fills: use.fills.map((f) => ({ ...f, refs: [...f.refs] })),
    anchors: use.anchors.map((a) => ({ ...a })),
    createdAt: use.createdAt.toISOString(),
    updatedAt: use.updatedAt.toISOString(),
  };
}

const DEFAULT_MAX_CHARS: Record<MaterialKind, number> = {
  figure: 24,
  phrase: 60,
  headline: 90,
  'filing-excerpt': 220,
  series: 120,
};

const SLOT_BASE_NAMES: readonly string[] = ['primary', 'secondary', 'detail', 'caption', 'extra'];

function buildInitialSlotsFromNeed(materialKinds: readonly MaterialKind[]): MoveSlot[] {
  const uniqueKinds: MaterialKind[] = [];
  for (const kind of materialKinds) {
    if (!uniqueKinds.includes(kind)) {
      uniqueKinds.push(kind);
    }
  }
  const kinds: MaterialKind[] = uniqueKinds.length > 0 ? uniqueKinds : ['phrase'];
  return kinds.map((material, index) => ({
    name: SLOT_BASE_NAMES[index] ?? `slot_${index + 1}`,
    material,
    maxChars: DEFAULT_MAX_CHARS[material],
    required: index === 0,
  }));
}

function buildInitialBeatsFromNeed(materialKinds: readonly MaterialKind[]): MoveBeat[] {
  const anchor = materialKinds.includes('figure') ? 'number-spoken' : 'subject-word';
  return [
    { name: 'enter', anchor, timing: 'moderate', holdSec: 1.5 },
    { name: 'settle', anchor: 'none', timing: 'fast', holdSec: 1.0 },
  ];
}

function isStreamClosingEvent(event: AgentEvent): boolean {
  return isTerminalEvent(event) || event.type === 'awaiting_approval';
}

function buildStartInput(
  version: PlaybookMoveVersion,
  mode: 'create' | 'revise',
  ownerNotes: string | null,
  maxRounds: number,
): PlaybookMoveStartInput {
  return {
    versionId: version.id,
    mode,
    ownerNotes: ownerNotes ?? undefined,
    checklist: [...MOVE_DEFAULT_CHECKLIST],
    maxRounds,
    initialSpec: {
      intent: version.intent,
      evidenceTypes: [...version.evidenceTypes],
      useWhen: version.useWhen,
      avoidWhen: version.avoidWhen,
      carries: version.carries,
      family: version.family,
      slots: version.slots.map((s) => ({ ...s })),
      variants: [...version.variants],
      beats: version.beats.map((b) => ({ ...b })),
    },
  };
}

export class PlaybookService {
  constructor(private readonly deps: PlaybookServiceDeps) {}

  /** The owner's review rounds for a run that is about to start. */
  private async reviewRounds(): Promise<number> {
    const settings = await this.deps.productionSettingsRepository.getSettings();
    return settings.playbookMoveReviewRounds;
  }

  async listMoves(): Promise<ListMovesOutput> {
    const moves = await this.deps.playbookRepository.listMovesWithVersions();
    return moveCards(moves);
  }

  async createMove(input: CreateMoveInput): Promise<CreateMoveOutput> {
    const now = this.deps.clock.now();
    const move: PlaybookMove = {
      id: this.deps.entityIdGenerator.nextId(),
      key: input.key,
      name: input.name,
      createdAt: now,
      updatedAt: now,
    };

    const version: PlaybookMoveVersion = {
      id: this.deps.entityIdGenerator.nextId(),
      moveId: move.id,
      versionNumber: 1,
      status: 'proposed',
      buildStatus: 'idle',
      intent: input.intent,
      evidenceTypes: [...input.evidenceTypes],
      useWhen: input.useWhen ?? '',
      avoidWhen: input.avoidWhen ?? '',
      carries: input.carries ?? 'graphic',
      family: input.family ?? 'document',
      slots: input.slots.map((s) => ({ ...s })),
      variants: [...input.variants],
      beats: input.beats.map((b) => ({ ...b })),
      sample: null,
      reviewRun: null,
      notes: null,
      activeRunId: null,
      retryCount: 0,
      failedTask: null,
      failedError: null,
      createdAt: now,
      updatedAt: now,
    };

    if (input.startBuild) {
      const runId = this.deps.idGenerator.nextRunId();
      const traceId = this.deps.idGenerator.nextTraceId();
      const startInput = buildStartInput(version, 'create', null, await this.reviewRounds());

      const result = await this.deps.playbookRepository.createMoveWithVersion(
        move,
        version,
        now,
        { runId, traceId, startInput },
      );

      let enqueued = false;
      let firstErrorMessage: string | null = null;

      try {
        await this.deps.playbookJobQueue.enqueuePlaybookMoveStart({
          runId,
          moveId: move.id,
          versionId: version.id,
          key: move.key,
          name: move.name,
          versionNumber: 1,
          mode: 'create',
          sceneNeed: null,
          initialSpec: startInput.initialSpec,
          ownerNotes: startInput.ownerNotes,
          checklist: [...startInput.checklist],
          maxRounds: startInput.maxRounds,
          traceId,
        });
        enqueued = true;
      } catch (error) {
        firstErrorMessage = error instanceof Error ? error.message : String(error);
        // Record the failure now; the finally block retries it with the same reason if this
        // attempt fails (REQ-playbook-017 M3, REQ-playbook-019 M3).
        await this.publishCommittedFailure({
          versionId: version.id,
          runId,
          failedTask: 'playbook.move.draft',
          traceId,
          firstErrorMessage,
        });
        throw error;
      } finally {
        if (!enqueued && firstErrorMessage !== null) {
          await this.publishCommittedFailure({
            versionId: version.id,
            runId,
            failedTask: 'playbook.move.draft',
            traceId,
            firstErrorMessage,
          });
        }
      }

      await this.deps.eventBus.publishEvent({
        runId,
        seq: 1,
        traceId,
        ts: now.toISOString(),
        type: 'queued',
      });

      return {
        move: toMoveDetailDto(move, [result.version]),
        runId,
      };
    }

    await this.deps.playbookRepository.createMoveWithVersion(move, version, now);

    return {
      move: toMoveDetailDto(move, [version]),
      runId: null,
    };
  }

  async getMove(input: GetMoveInput): Promise<MoveDetail> {
    const found = await this.deps.playbookRepository.findMoveById(input.moveId);
    if (!found) {
      throw new MoveNotFoundError(input.moveId);
    }
    return toMoveDetailDto(found.move, found.versions);
  }

  async resolveSceneNeed(input: SceneNeedInput): Promise<ResolveSceneNeedOutput> {
    const moves = await this.deps.playbookRepository.listMovesWithVersions();
    const cards = moveCards(moves);
    const matches = matchMoveCards(cards, input);

    if (matches.length > 0) {
      const top = matches[0]!;
      return {
        outcome: 'pulled',
        matchedMove: top,
        matchedVersionId: top.versionId,
        suggestedVariant: top.variants[0] ?? 'default',
        candidates: matches,
      };
    }

    const existingKeys = new Set(moves.map((m) => m.move.key));
    const { key, name } = deriveGeneralMoveIdentity(input, existingKeys);
    const now = this.deps.clock.now();

    const move: PlaybookMove = {
      id: this.deps.entityIdGenerator.nextId(),
      key,
      name,
      createdAt: now,
      updatedAt: now,
    };

    const version: PlaybookMoveVersion = {
      id: this.deps.entityIdGenerator.nextId(),
      moveId: move.id,
      versionNumber: 1,
      status: 'proposed',
      buildStatus: 'idle',
      // The created version's intent is the scene need's own intent: it is the one-sentence
      // viewer takeaway the need asked for (REQ-playbook-006 M2, design.md → Scene Need).
      intent: input.intent,
      evidenceTypes: [input.evidence],
      useWhen: `When a beat needs ${input.evidence} evidence with ${input.feel} pacing.`,
      avoidWhen: 'When multiple competing visuals share the same beat.',
      carries: input.materialKinds.includes('headline') ? 'text' : 'graphic',
      family: input.materialKinds.includes('filing-excerpt') ? 'document' : 'illustration',
      slots: buildInitialSlotsFromNeed(input.materialKinds),
      variants: ['default', 'compact'],
      beats: buildInitialBeatsFromNeed(input.materialKinds),
      sample: null,
      reviewRun: null,
      notes: `Created from scene need (${input.evidence} / ${input.feel}).`,
      activeRunId: null,
      retryCount: 0,
      failedTask: null,
      failedError: null,
      createdAt: now,
      updatedAt: now,
    };

    const runId = this.deps.idGenerator.nextRunId();
    const traceId = this.deps.idGenerator.nextTraceId();
    const startInput = buildStartInput(version, 'create', version.notes, await this.reviewRounds());

    const result = await this.deps.playbookRepository.createMoveWithVersion(
      move,
      version,
      now,
      { runId, traceId, startInput },
    );

    let enqueued = false;
    let firstErrorMessage: string | null = null;

    try {
      await this.deps.playbookJobQueue.enqueuePlaybookMoveStart({
        runId,
        moveId: move.id,
        versionId: version.id,
        key: move.key,
        name: move.name,
        versionNumber: 1,
        mode: 'create',
        sceneNeed: input,
        initialSpec: startInput.initialSpec,
        ownerNotes: startInput.ownerNotes,
        checklist: [...startInput.checklist],
        maxRounds: startInput.maxRounds,
        traceId,
      });
      enqueued = true;
    } catch (error) {
      firstErrorMessage = error instanceof Error ? error.message : String(error);
      await this.publishCommittedFailure({
        versionId: version.id,
        runId,
        failedTask: 'playbook.move.draft',
        traceId,
        firstErrorMessage,
      });
      throw error;
    } finally {
      if (!enqueued && firstErrorMessage !== null) {
        await this.publishCommittedFailure({
          versionId: version.id,
          runId,
          failedTask: 'playbook.move.draft',
          traceId,
          firstErrorMessage,
        });
      }
    }

    await this.deps.eventBus.publishEvent({
      runId,
      seq: 1,
      traceId,
      ts: now.toISOString(),
      type: 'queued',
    });

    return {
      outcome: 'created',
      runId,
      move: toMoveDetailDto(move, [result.version]),
      version: toMoveVersionDetailDto(result.version),
    };
  }

  async buildVersion(input: BuildMoveVersionInput): Promise<BuildMoveVersionOutput> {
    const version = await this.requireVersion(input.versionId);
    assertCanBuildVersion(version);
    const found = await this.requireMove(version.moveId);

    const runId = this.deps.idGenerator.nextRunId();
    const traceId = this.deps.idGenerator.nextTraceId();
    const now = this.deps.clock.now();
    const startInput = buildStartInput(
      version,
      'create',
      input.notes ?? null,
      await this.reviewRounds(),
    );

    const result = await this.deps.playbookRepository.beginBuildVersion(
      version.id,
      { runId, traceId, notes: input.notes, startInput },
      now,
    );

    let enqueued = false;
    let firstErrorMessage: string | null = null;

    try {
      await this.deps.playbookJobQueue.enqueuePlaybookMoveStart({
        runId,
        moveId: found.move.id,
        versionId: version.id,
        key: found.move.key,
        name: found.move.name,
        versionNumber: version.versionNumber,
        mode: 'create',
        sceneNeed: null,
        initialSpec: startInput.initialSpec,
        ownerNotes: startInput.ownerNotes,
        checklist: [...startInput.checklist],
        maxRounds: startInput.maxRounds,
        traceId,
      });
      enqueued = true;
    } catch (error) {
      firstErrorMessage = error instanceof Error ? error.message : String(error);
      await this.publishCommittedFailure({
        versionId: version.id,
        runId,
        failedTask: 'playbook.move.draft',
        traceId,
        firstErrorMessage,
      });
      throw error;
    } finally {
      if (!enqueued && firstErrorMessage !== null) {
        await this.publishCommittedFailure({
          versionId: version.id,
          runId,
          failedTask: 'playbook.move.draft',
          traceId,
          firstErrorMessage,
        });
      }
    }

    await this.deps.eventBus.publishEvent({
      runId,
      seq: 1,
      traceId,
      ts: now.toISOString(),
      type: 'queued',
    });

    return {
      runId,
      version: toMoveVersionDetailDto(result.version),
    };
  }

  async approveVersion(input: ApproveMoveVersionInput): Promise<ApproveMoveVersionOutput> {
    const version = await this.requireVersion(input.versionId);
    assertCanApproveVersion(version);

    const now = this.deps.clock.now();

    const result = await this.deps.playbookRepository.approveVersion(version.id, now);

    if (result.runId) {
      // Approving a paused version: enqueue resume job
      try {
        await this.deps.playbookJobQueue.enqueuePlaybookMoveResume({
          runId: result.runId,
          moveId: version.moveId,
          versionId: version.id,
          approved: true,
          note: input.note,
          threadId: result.threadId ?? result.runId,
        });
      } catch (error) {
        // The resume was never queued: back to ready on the paused run. Nothing was written to
        // the run, so no failed event may be published (REQ-playbook-017 M3).
        await this.deps.playbookRepository.revertApprove(version.id, result.runId, now);
        throw error;
      }

      return {
        ok: true,
        runId: result.runId,
        status: result.version.status,
      };
    }

    // Seeded version approved directly
    return {
      ok: true,
      runId: null,
      status: 'approved',
    };
  }

  async rejectVersion(input: RejectMoveVersionInput): Promise<RejectMoveVersionOutput> {
    const version = await this.requireVersion(input.versionId);
    assertCanRejectVersion(version);

    const now = this.deps.clock.now();

    const result = await this.deps.playbookRepository.rejectVersion(version.id, { note: input.note }, now);

    if (result.cancelledEvent) {
      await this.deps.eventBus.publishControl({
        action: 'cancel',
        runId: result.cancelledEvent.runId,
        reason: input.note ?? 'Move version rejected by owner',
      });
      await this.deps.eventBus.publishEvent({
        runId: result.cancelledEvent.runId,
        seq: result.cancelledEvent.seq,
        traceId: 'trace',
        ts: now.toISOString(),
        type: 'cancelled',
        reason: input.note ?? 'Move version rejected by owner',
      });
    }

    return {
      ok: true,
      version: toMoveVersionDetailDto(result.version),
    };
  }

  async reviseMove(input: ReviseMoveInput): Promise<ReviseMoveOutput> {
    const found = await this.requireMove(input.moveId);
    const trimmedNotes = input.notes.trim();
    if (trimmedNotes.length === 0) {
      throw new InvalidPlaybookInputError('Revision notes are required');
    }

    assertCanReviseMove(found.versions);

    const sorted = [...found.versions].sort((a, b) => b.versionNumber - a.versionNumber);
    const base = selectActiveVersion(sorted) ?? sorted[0]!;
    const nextVersionNumber = sorted[0]!.versionNumber + 1;
    const now = this.deps.clock.now();

    const newVersion: PlaybookMoveVersion = {
      id: this.deps.entityIdGenerator.nextId(),
      moveId: found.move.id,
      versionNumber: nextVersionNumber,
      status: 'proposed',
      buildStatus: 'idle', // Will be set to 'building' by beginReviseMove
      intent: base.intent,
      evidenceTypes: [...base.evidenceTypes],
      useWhen: base.useWhen,
      avoidWhen: base.avoidWhen,
      carries: base.carries,
      family: base.family,
      slots: base.slots.map((s) => ({ ...s })),
      variants: [...base.variants],
      beats: base.beats.map((b) => ({ ...b })),
      sample: null,
      reviewRun: null,
      notes: trimmedNotes,
      activeRunId: null, // Will be set by beginReviseMove
      retryCount: 0,
      failedTask: null,
      failedError: null,
      createdAt: now,
      updatedAt: now,
    };

    const runId = this.deps.idGenerator.nextRunId();
    const traceId = this.deps.idGenerator.nextTraceId();
    const startInput = buildStartInput(
      newVersion,
      'revise',
      trimmedNotes,
      await this.reviewRounds(),
    );

    const result = await this.deps.playbookRepository.beginReviseMove(
      found.move.id,
      { versionId: newVersion.id, runId, traceId, notes: trimmedNotes, startInput },
      now,
    );

    let enqueued = false;
    let firstErrorMessage: string | null = null;

    try {
      await this.deps.playbookJobQueue.enqueuePlaybookMoveStart({
        runId,
        moveId: found.move.id,
        versionId: newVersion.id,
        key: found.move.key,
        name: found.move.name,
        versionNumber: nextVersionNumber,
        mode: 'revise',
        sceneNeed: null,
        initialSpec: startInput.initialSpec,
        ownerNotes: startInput.ownerNotes,
        checklist: [...startInput.checklist],
        maxRounds: startInput.maxRounds,
        traceId,
      });
      enqueued = true;
    } catch (error) {
      firstErrorMessage = error instanceof Error ? error.message : String(error);
      await this.publishCommittedFailure({
        versionId: newVersion.id,
        runId,
        failedTask: 'playbook.move.draft',
        traceId,
        firstErrorMessage,
      });
      throw error;
    } finally {
      if (!enqueued && firstErrorMessage !== null) {
        await this.publishCommittedFailure({
          versionId: newVersion.id,
          runId,
          failedTask: 'playbook.move.draft',
          traceId,
          firstErrorMessage,
        });
      }
    }

    await this.deps.eventBus.publishEvent({
      runId,
      seq: 1,
      traceId,
      ts: now.toISOString(),
      type: 'queued',
    });

    return {
      runId,
      version: toMoveVersionDetailDto(result.version),
    };
  }

  async retryMoveBuild(input: RetryMoveBuildInput): Promise<RetryMoveBuildOutput> {
    const version = await this.requireVersion(input.versionId);
    const { failedTask } = assertCanRetryMoveBuild(version);

    const runId = this.deps.idGenerator.nextRunId();
    const traceId = this.deps.idGenerator.nextTraceId();
    const now = this.deps.clock.now();

    // The retry's start input is inherited from the failed attempt's committed seq-1 queued
    // event inside the run-creating transaction (REQ-playbook-019 M2); this copy is only the
    // fallback the repository uses when that event is gone.
    const fallbackStartInput = buildStartInput(
      version,
      'create',
      version.notes,
      await this.reviewRounds(),
    );

    const result = await this.deps.playbookRepository.beginRetryMoveBuild(
      version.id,
      { runId, traceId, startInput: fallbackStartInput },
      now,
    );

    let enqueued = false;
    let firstErrorMessage: string | null = null;

    try {
      await this.deps.playbookJobQueue.enqueuePlaybookMoveRetry({
        runId,
        moveId: version.moveId,
        versionId: version.id,
        failedTask,
        retryCount: result.retryCount,
        threadId: result.threadId,
        startInput: {
          ...result.startInput,
          checklist: [...result.startInput.checklist],
        },
        traceId,
      });
      enqueued = true;
    } catch (error) {
      firstErrorMessage = error instanceof Error ? error.message : String(error);
      await this.publishCommittedFailure({
        versionId: version.id,
        runId,
        failedTask,
        traceId,
        firstErrorMessage,
      });
      throw error;
    } finally {
      if (!enqueued && firstErrorMessage !== null) {
        await this.publishCommittedFailure({
          versionId: version.id,
          runId,
          failedTask,
          traceId,
          firstErrorMessage,
        });
      }
    }

    // Publish exactly the event the run-creating transaction committed (its real seq).
    await this.deps.eventBus.publishEvent({
      ...result.queuedEvent,
      traceId,
      ts: now.toISOString(),
    });

    return { runId, failedTask };
  }

  async *streamMoveEvents(
    input: MoveEventsInput,
    signal?: AbortSignal,
  ): AsyncGenerator<AgentEvent, void, void> {
    const version = await this.requireVersion(input.versionId);
    const runId = version.activeRunId;
    if (!runId) {
      return;
    }

    const buffer: AgentEvent[] = [];
    let notify: (() => void) | null = null;
    let aborted = signal?.aborted ?? false;

    const wake = () => {
      const fn = notify;
      notify = null;
      fn?.();
    };

    const onAbort = () => {
      aborted = true;
      wake();
    };

    signal?.addEventListener('abort', onAbort, { once: true });

    // Subscribe before replaying from Postgres so no live events are missed.
    const unsubscribe = await this.deps.eventBus.subscribeRunEvents(runId, (event) => {
      buffer.push(event);
      wake();
    });

    try {
      let lastYieldedSeq = input.afterSeq ?? 0;

      const replayed = await this.deps.runRepository.listEventsAfter(runId, input.afterSeq);
      const refreshed = await this.deps.runRepository.findById(runId);
      const isActiveRun =
        version.buildStatus === 'building' ||
        (refreshed !== null && !isTerminalStatus(refreshed.status));

      for (let idx = 0; idx < replayed.length; idx += 1) {
        const event = replayed[idx]!;
        if (aborted) return;
        if (event.seq <= lastYieldedSeq) continue;
        lastYieldedSeq = event.seq;
        yield event;
        const isLastReplayed = idx === replayed.length - 1;
        if (isStreamClosingEvent(event) && isLastReplayed && !isActiveRun) {
          return;
        }
      }

      if (
        !isActiveRun &&
        refreshed &&
        isTerminalStatus(refreshed.status) &&
        !buffer.some((ev) => ev.seq > lastYieldedSeq)
      ) {
        return;
      }

      while (!aborted) {
        while (buffer.length > 0) {
          const event = buffer.shift()!;
          if (event.seq <= lastYieldedSeq) continue;
          lastYieldedSeq = event.seq;
          yield event;
          if (isStreamClosingEvent(event)) return;
        }

        if (aborted) return;

        await new Promise<void>((resolve) => {
          notify = resolve;
        });
      }
    } finally {
      signal?.removeEventListener('abort', onAbort);
      await unsubscribe();
    }
  }

  async createMoveUse(input: CreateMoveUseInput): Promise<MoveUse> {
    const version = await this.requireVersion(input.moveVersionId);
    validateMoveUse(version, input);

    const now = this.deps.clock.now();
    const use: PlaybookMoveUse = {
      id: this.deps.entityIdGenerator.nextId(),
      moveVersionId: version.id,
      cutRef: input.cutRef,
      episodeId: input.episodeId ?? null,
      variant: input.variant,
      fills: input.fills.map((f) => ({ ...f, refs: [...f.refs] })),
      anchors: input.anchors.map((a) => ({ ...a })),
      createdAt: now,
      updatedAt: now,
    };

    await this.deps.playbookRepository.createMoveUse(use);
    return toMoveUseDto(use);
  }

  async listMoveUses(input: ListMoveUsesInput): Promise<ListMoveUsesOutput> {
    await this.requireVersion(input.versionId);
    const uses = await this.deps.playbookRepository.listMoveUsesByVersion(input.versionId);
    return uses.map(toMoveUseDto);
  }

  private async requireMove(moveId: string) {
    const found = await this.deps.playbookRepository.findMoveById(moveId);
    if (!found) {
      throw new MoveNotFoundError(moveId);
    }
    return found;
  }

  private async requireVersion(versionId: string): Promise<PlaybookMoveVersion> {
    const version = await this.deps.playbookRepository.findVersionById(versionId);
    if (!version) {
      throw new MoveVersionNotFoundError(versionId);
    }
    return version;
  }

  /**
   * Records a failed enqueue by closing the queued run (`failQueuedRun`) and publishing exactly
   * the terminal `failed` event that transaction committed — never a fabricated one, and never
   * one when the compare-and-set found the run was superseded by a concurrent owner action
   * (REQ-playbook-017 M3, REQ-playbook-019 M3, N3).
   */
  private async publishCommittedFailure(input: {
    versionId: string;
    runId: string;
    failedTask: string;
    traceId: string;
    firstErrorMessage: string;
  }): Promise<void> {
    const failedError = `Could not queue the job: ${input.firstErrorMessage}`;
    try {
      const committed = await this.deps.playbookRepository.failQueuedRun(
        input.versionId,
        input.runId,
        input.failedTask,
        failedError,
        this.deps.clock.now(),
      );
      if (!committed) {
        return;
      }
      try {
        await this.deps.eventBus.publishEvent({
          runId: committed.runId,
          seq: committed.seq,
          traceId: input.traceId,
          ts: this.deps.clock.now().toISOString(),
          type: 'failed',
          error: failedError,
          failedTask: input.failedTask,
        });
      } catch {
        // Best-effort publish; the event is already committed.
      }
    } catch {
      // Leave the original enqueue error to be thrown; the caller retries in `finally`.
    }
  }
}
