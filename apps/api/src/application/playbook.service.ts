import type { AgentEvent } from '@aio/agent-events';
import {
  PLAYBOOK_DEFAULTS,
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
  PlaybookConflictError,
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
  PlaybookRepository,
  RunRepository,
} from '../domain/ports.js';
import { isTerminalEvent, isTerminalStatus, type Run } from '../domain/run.js';

export interface PlaybookServiceDeps {
  playbookRepository: PlaybookRepository;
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

export class PlaybookService {
  constructor(private readonly deps: PlaybookServiceDeps) {}

  async listMoves(): Promise<ListMovesOutput> {
    const moves = await this.deps.playbookRepository.listMovesWithVersions();
    return moveCards(moves);
  }

  async createMove(input: CreateMoveInput): Promise<CreateMoveOutput> {
    const existing = await this.deps.playbookRepository.findMoveByKey(input.key);
    if (existing) {
      throw new PlaybookConflictError(`Move with key "${input.key}" already exists`);
    }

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

    await this.deps.playbookRepository.createMoveWithVersion(move, version);

    if (input.startBuild) {
      const { runId, updatedVersion } = await this.enqueueBuildRun({
        move,
        version,
        mode: 'create',
      });
      return {
        move: toMoveDetailDto(move, [updatedVersion]),
        runId,
      };
    }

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
      intent: `Present ${input.evidence} visually with a ${input.feel} feel.`,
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

    await this.deps.playbookRepository.createMoveWithVersion(move, version);

    const { runId, updatedVersion } = await this.enqueueBuildRun({
      move,
      version,
      mode: 'create',
      sceneNeed: input,
    });

    return {
      outcome: 'created',
      runId,
      move: toMoveDetailDto(move, [updatedVersion]),
      version: toMoveVersionDetailDto(updatedVersion),
    };
  }

  async buildVersion(input: BuildMoveVersionInput): Promise<BuildMoveVersionOutput> {
    const version = await this.requireVersion(input.versionId);
    assertCanBuildVersion(version);
    const found = await this.requireMove(version.moveId);

    const { runId, updatedVersion } = await this.enqueueBuildRun({
      move: found.move,
      version,
      mode: 'create',
      ownerNotes: input.notes,
    });

    return {
      runId,
      version: toMoveVersionDetailDto(updatedVersion),
    };
  }

  async approveVersion(input: ApproveMoveVersionInput): Promise<ApproveMoveVersionOutput> {
    const version = await this.requireVersion(input.versionId);
    assertCanApproveVersion(version);

    const now = this.deps.clock.now();

    if (version.activeRunId) {
      const updated: PlaybookMoveVersion = {
        ...version,
        buildStatus: 'building',
        failedTask: null,
        failedError: null,
        updatedAt: now,
      };
      await this.deps.playbookRepository.updateVersion(updated);

      await this.deps.playbookJobQueue.enqueuePlaybookMoveResume({
        runId: version.activeRunId,
        moveId: version.moveId,
        versionId: version.id,
        approved: true,
        note: input.note,
      });

      return {
        ok: true,
        runId: version.activeRunId,
        status: updated.status,
      };
    }

    const updated: PlaybookMoveVersion = {
      ...version,
      status: 'approved',
      buildStatus: 'ready',
      failedTask: null,
      failedError: null,
      updatedAt: now,
    };
    await this.deps.playbookRepository.updateVersion(updated);

    return {
      ok: true,
      runId: null,
      status: 'approved',
    };
  }

  async rejectVersion(input: RejectMoveVersionInput): Promise<RejectMoveVersionOutput> {
    const version = await this.requireVersion(input.versionId);
    assertCanRejectVersion(version);

    if (
      version.activeRunId &&
      (version.buildStatus === 'building' || version.buildStatus === 'ready')
    ) {
      await this.deps.eventBus.publishControl({
        action: 'cancel',
        runId: version.activeRunId,
        reason: input.note ?? 'Move version rejected by owner',
      });
    }

    const updated: PlaybookMoveVersion = {
      ...version,
      status: 'rejected',
      buildStatus: 'idle',
      failedTask: null,
      failedError: null,
      notes: input.note ?? version.notes,
      updatedAt: this.deps.clock.now(),
    };

    await this.deps.playbookRepository.updateVersion(updated);

    return {
      ok: true,
      version: toMoveVersionDetailDto(updated),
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
      buildStatus: 'idle',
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
      activeRunId: null,
      retryCount: 0,
      failedTask: null,
      failedError: null,
      createdAt: now,
      updatedAt: now,
    };

    await this.deps.playbookRepository.createVersion(newVersion);

    const { runId, updatedVersion } = await this.enqueueBuildRun({
      move: found.move,
      version: newVersion,
      mode: 'revise',
      ownerNotes: trimmedNotes,
    });

    return {
      runId,
      version: toMoveVersionDetailDto(updatedVersion),
    };
  }

  async retryMoveBuild(input: RetryMoveBuildInput): Promise<RetryMoveBuildOutput> {
    const version = await this.requireVersion(input.versionId);
    const { runId, failedTask } = assertCanRetryMoveBuild(version);
    const nextRetryCount = version.retryCount + 1;

    const updated: PlaybookMoveVersion = {
      ...version,
      buildStatus: 'building',
      failedTask: null,
      failedError: null,
      retryCount: nextRetryCount,
      updatedAt: this.deps.clock.now(),
    };

    await this.deps.playbookRepository.updateVersion(updated);

    await this.deps.playbookJobQueue.enqueuePlaybookMoveRetry({
      runId,
      moveId: version.moveId,
      versionId: version.id,
      failedTask,
      retryCount: nextRetryCount,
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

  private async enqueueBuildRun(params: {
    move: PlaybookMove;
    version: PlaybookMoveVersion;
    mode: 'create' | 'revise';
    sceneNeed?: SceneNeedInput | null;
    ownerNotes?: string;
  }): Promise<{ runId: string; updatedVersion: PlaybookMoveVersion }> {
    const { move, version, mode, sceneNeed, ownerNotes } = params;
    const runId = this.deps.idGenerator.nextRunId();
    const traceId = this.deps.idGenerator.nextTraceId();
    const now = this.deps.clock.now();

    const run: Run = {
      id: runId,
      status: 'queued',
      prompt: `playbook-move:${move.key}:v${version.versionNumber}`,
      createdAt: now,
      updatedAt: now,
    };

    const queuedEvent: AgentEvent = {
      runId,
      seq: 1,
      traceId,
      ts: now.toISOString(),
      type: 'queued',
    };

    await this.deps.runRepository.createRunWithEvent(run, queuedEvent);

    const updatedVersion: PlaybookMoveVersion = {
      ...version,
      buildStatus: 'building',
      reviewRun: null,
      activeRunId: runId,
      failedTask: null,
      failedError: null,
      notes: ownerNotes ?? version.notes,
      updatedAt: now,
    };
    await this.deps.playbookRepository.updateVersion(updatedVersion);

    await this.deps.playbookJobQueue.enqueuePlaybookMoveStart({
      runId,
      moveId: move.id,
      versionId: version.id,
      key: move.key,
      name: move.name,
      versionNumber: version.versionNumber,
      mode,
      sceneNeed: sceneNeed ?? null,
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
      ownerNotes,
      checklist: [...MOVE_DEFAULT_CHECKLIST],
      maxRounds: PLAYBOOK_DEFAULTS.maxRounds,
      traceId,
    });

    await this.deps.eventBus.publishEvent(queuedEvent);

    return { runId, updatedVersion };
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
}
