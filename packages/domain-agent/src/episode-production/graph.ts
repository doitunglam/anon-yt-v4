import type { OutputKindId } from '@aio/contract';
import type { RunnableConfig } from '@langchain/core/runnables';
import {
  Annotation,
  END,
  START,
  StateGraph,
  interrupt,
  type BaseCheckpointSaver,
  type Command,
} from '@langchain/langgraph';
import { throwIfAborted } from '../ports.js';
import { defaultChecklistForKind } from './checklists.js';
import {
  EPISODE_KIND_TOPOLOGY,
  EPISODE_PRODUCTION_GRAPH_VERSION,
  EPISODE_STEP_IDS,
  EPISODE_STEP_KINDS,
  OUT_OF_SCOPE_KINDS,
  SupersededError,
  type Chapter,
  type CutDraft,
  type EpisodeGateRequest,
  type EpisodeGraphStateValue,
  type EpisodeOutsideNeedRequest,
  type EpisodeProductionObserver,
  type EpisodeProductionPersistencePort,
  type EpisodeStepId,
  type EpisodeWriterModelPort,
  type Narration,
  type PlaybookPort,
  type ReviewRoundData,
  type ReviewRunData,
  type TtsPort,
  type VideoRendererPort,
} from './ports.js';
import {
  measureCutRenders,
  measureScript,
  measureShotList,
  measureVideo,
  narrationDurationSec,
} from './measures.js';

const NOT_BUILT_NOTE = 'Not built in Stage 4';

export interface EpisodeProductionGraphInput extends EpisodeGraphStateValue {
  /** The step whose owner gate the owner already approved; a retry must not re-hold it. */
  approvedGateStep?: EpisodeStepId | null;
}

const EpisodeAnnotation = Annotation.Root({
  episodeId: Annotation<string>({ reducer: (_p, n) => n, default: () => '' }),
  seriesId: Annotation<string>({ reducer: (_p, n) => n, default: () => '' }),
  channelId: Annotation<string>({ reducer: (_p, n) => n, default: () => '' }),
  runId: Annotation<string>({ reducer: (_p, n) => n, default: () => '' }),
  fromStep: Annotation<EpisodeStepId>({ reducer: (_p, n) => n, default: () => 'investigation' }),
  notes: Annotation<string | null>({ reducer: (_p, n) => n, default: () => null }),
  episodeIdea: Annotation<EpisodeGraphStateValue['episodeIdea']>({
    reducer: (_p, n) => n,
    default: () => ({ title: '', question: '', pitch: '' }),
  }),
  channelBrief: Annotation<string>({ reducer: (_p, n) => n, default: () => '' }),
  outputs: Annotation<EpisodeGraphStateValue['outputs']>({
    reducer: (_p, n) => n,
    default: () => [],
  }),
  maxRounds: Annotation<number>({ reducer: (_p, n) => n, default: () => 3 }),
  produced: Annotation<Record<string, unknown>>({ reducer: (_p, n) => n, default: () => ({}) }),
  outcome: Annotation<EpisodeGraphStateValue['outcome']>({
    reducer: (_p, n) => n,
    default: () => 'pending',
  }),
  approvedGateStep: Annotation<EpisodeStepId | null>({
    reducer: (_p, n) => n,
    default: () => null,
  }),
});

type Internal = typeof EpisodeAnnotation.State;

/** The input a caller supplies; `step`/`outputIndex` are graph-internal progress defaults. */
export type EpisodeProductionInvokeInput = Omit<
  EpisodeGraphStateValue,
  'step' | 'outputIndex' | 'approvedGateStep'
> & {
  approvedGateStep?: EpisodeStepId | null;
};

export interface CompiledEpisodeProductionGraph {
  invoke(
    input: EpisodeProductionInvokeInput | Command | { durableApproval?: boolean } | null,
    config: {
      configurable: { thread_id: string; checkpoint_id?: string };
      signal?: AbortSignal;
    },
  ): Promise<EpisodeGraphStateValue>;
  /**
   * The checkpoint a retry of `failedTask` re-enters: the newest one whose next step is the node
   * that runs that task, so the retry redoes exactly the failed kind and nothing before it
   * (REQ-video-008 M2, N1). `null` when the thread never reached the task.
   */
  findReentryCheckpoint(threadId: string, failedTask: string): Promise<string | null>;
}

export interface BuildEpisodeProductionGraphOptions {
  modelPort: EpisodeWriterModelPort;
  ttsPort: TtsPort;
  playbookPort: PlaybookPort;
  rendererPort: VideoRendererPort;
  persistencePort?: EpisodeProductionPersistencePort;
  observer?: EpisodeProductionObserver;
  /** Persists one `step` event per canonical task (REQ-video-007 M2). */
  publishStep?: (input: { runId: string; taskName: string }) => Promise<void>;
}

/** A pure map from the snapshot plan's output types to the per-step output inputs. */
export function selectOutputs(
  plan: EpisodeProductionGraphInput['outputPlan'],
): EpisodeGraphStateValue['outputs'] {
  return plan.types
    .filter((type) => (EPISODE_STEP_IDS as readonly string[]).includes(type.step))
    .map((type) => ({
      outputTypeId: type.id,
      kind: type.kind,
      name: type.name,
      step: type.step as EpisodeStepId,
      approver: type.approver,
      checklist: type.checklist,
    }));
}

/** The task the next kind in a step would run, used to name a pre-task failure (M3). */
export function nextTaskForStep(
  step: EpisodeStepId,
  plan: EpisodeProductionGraphInput['outputPlan'],
): string {
  const first = plan.types.find((t) => t.step === step);
  return `episode.${step}.${first?.kind ?? 'script'}`;
}

function topologyIndex(kind: string): number {
  for (const order of Object.values(EPISODE_KIND_TOPOLOGY)) {
    const index = order.indexOf(kind as OutputKindId);
    if (index !== -1) return index;
  }
  return 999;
}

function findProduced(produced: Record<string, unknown>, kind: string): unknown {
  for (const [key, value] of Object.entries(produced)) {
    if (key.startsWith(`${kind}:`)) return value;
  }
  return undefined;
}

export class ChecklistExhausted extends Error {
  constructor(
    readonly failedTask: string,
    message: string,
  ) {
    super(message);
    this.name = 'ChecklistExhausted';
  }
}

export class FailedMove extends Error {
  constructor(readonly moveKey: string) {
    super(`Playbook move ${moveKey} was rejected or failed to build`);
    this.name = 'FailedMove';
  }
  get failedTask(): string {
    return 'episode.material.moves';
  }
}

/**
 * Each cut's frame range in the episode timeline: chapters play back to back, so a cut of chapter
 * `n` starts after every earlier chapter's narration (REQ-video-016 M1).
 */
export function cutFrameRanges(
  narration: Narration[],
  cuts: CutDraft[],
): Map<string, { startFrame: number; durationFrames: number }> {
  const chapterStart = new Map<number, number>();
  let cursor = 0;
  for (const chapter of [...narration].sort((a, b) => a.chapterOrder - b.chapterOrder)) {
    chapterStart.set(chapter.chapterOrder, cursor);
    cursor += Math.round(chapter.durationSec * 30);
  }
  const frames = new Map<string, { startFrame: number; durationFrames: number }>();
  const ordered = [...cuts].sort((a, b) => a.chapterOrder - b.chapterOrder || a.order - b.order);
  const starts = ordered.map((cut) => {
    const offset = chapterStart.get(cut.chapterOrder) ?? 0;
    return offset + Math.round(cut.startSec * 30);
  });
  // Cuts tile the timeline without a gap or overlap: a cut runs until the next one starts, and
  // the last one until the narration ends (measureCutRenders refuses anything else; the pause
  // after a chapter's final sentence belongs to that cut).
  const totalFrames = cursor;
  for (let index = 0; index < ordered.length; index += 1) {
    const startFrame = starts[index]!;
    const nextStart = starts[index + 1] ?? totalFrames;
    frames.set(ordered[index]!.id ?? '', {
      startFrame,
      durationFrames: Math.max(1, nextStart - startFrame),
    });
  }
  return frames;
}

/**
 * The word anchors a cut's `MoveUse` carries (REQ-video-015 M1): the shot list's own anchors, plus
 * one anchor inside the cut for every beat of the pulled version that anchors to a spoken word but
 * that the scene need did not cover. The Playbook refuses a version whose anchored beat has no
 * anchor (`REQ-playbook-004 M2`), and a shot list does not write an anchor for every beat of every
 * move it might pull, so without this a pulled move with an anchored beat could never compose.
 * A `number-spoken` beat lands on the first spoken number in the cut when there is one, otherwise
 * on the cut's first word; every other anchor kind lands on the cut's first word, which is always
 * inside `[wordStart, wordEnd]` (REQ-video-014 M2).
 */
export function moveUseAnchors(
  cut: CutDraft | undefined,
  beats: readonly { name: string; anchor: string }[],
): Array<{ beat: string; wordIndex: number }> {
  const wordStart = cut?.wordStart ?? 0;
  const wordEnd = cut?.wordEnd ?? wordStart;
  const anchors = new Map<string, number>();
  for (const anchor of cut?.sceneNeed?.anchors ?? []) {
    if (beats.some((beat) => beat.name === anchor.beat)) {
      anchors.set(anchor.beat, anchor.wordIndex);
    }
  }
  const words = (cut?.narration ?? '').split(/\s+/u).filter(Boolean);
  for (const beat of beats) {
    if (beat.anchor === 'none' || anchors.has(beat.name)) continue;
    const numberIndex =
      beat.anchor === 'number-spoken'
        ? words.findIndex((word) =>
            /^(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|trillion|percent|dollars?|point)$/iu.test(
              word.replace(/[^\p{L}]+/gu, ''),
            ),
          )
        : -1;
    const offset = numberIndex >= 0 ? numberIndex : 0;
    anchors.set(beat.name, Math.min(wordEnd, wordStart + offset));
  }
  return [...anchors].map(([beat, wordIndex]) => ({ beat, wordIndex }));
}

/**
 * The fixed-topology `episode-production` graph: investigation → script → material → assembly,
 * producing the snapshot plan's outputs kind by kind (design.md → Worker & Domain Agent,
 * REQ-video-003 M1, M2, N2).
 */
export function buildEpisodeProductionGraph(
  checkpointer: BaseCheckpointSaver,
  options: BuildEpisodeProductionGraphOptions,
): CompiledEpisodeProductionGraph {
  const persistence = options.persistencePort;

  const write = async (op?: Promise<void>): Promise<void> => {
    if (!op) return;
    try {
      await op;
    } catch (error) {
      if (error instanceof SupersededError) throw error;
      throw error;
    }
  };

  const outputsFor = (state: Internal, step: EpisodeStepId) =>
    [...state.outputs]
      .filter((o) => o.step === step)
      .sort((a, b) => topologyIndex(a.kind) - topologyIndex(b.kind));

  const approvedSources = (state: Internal): Record<string, unknown> => state.produced;

  // --- one kind ------------------------------------------------------------

  const produceKind = async (
    state: Internal,
    step: EpisodeStepId,
    output: EpisodeGraphStateValue['outputs'][number],
    config: RunnableConfig | undefined,
  ): Promise<{ status: 'approved' | 'proposed'; content: unknown }> => {
    const outputId = `${state.episodeId}:${output.outputTypeId}`;
    const taskName = `episode.${step}.${output.kind}`;
    const checklist =
      output.checklist.length > 0 ? output.checklist : defaultChecklistForKind(output.kind);

    await write(
      persistence?.saveOutput({
        episodeId: state.episodeId,
        runId: state.runId,
        outputId,
        outputTypeId: output.outputTypeId,
        step,
        kind: output.kind,
        name: output.name,
        approver: output.approver,
        status: 'drafting',
        checklist,
      }),
    );

    let content = await options.modelPort.draftOutput({
      kind: output.kind,
      episodeIdea: state.episodeIdea,
      channelBrief: state.channelBrief,
      brief: output.name,
      checklist,
      round: 1,
      sources: approvedSources(state),
      notes: state.notes,
    });

    const rounds: ReviewRoundData[] = [];
    let passed = false;
    for (let round = 1; round <= state.maxRounds; round += 1) {
      throwIfAborted(config?.signal);
      await options.observer?.onTaskStart?.({ taskName, step, round });
      const measures =
        output.kind === 'script'
          ? (measureScript(content as { chapters: Chapter[] }) as unknown as Record<
              string,
              unknown
            >)
          : undefined;
      const review = await options.modelPort.reviewOutput({
        kind: output.kind,
        round,
        checklist,
        content,
        measures,
      });
      const checks = review.checks;
      const allPassed = review.allPassed;
      rounds.push({ round, checks, allPassed });
      if (allPassed) {
        passed = true;
        await options.observer?.onTaskComplete?.({ taskName, step, round });
        break;
      }
      await options.observer?.onTaskComplete?.({ taskName, step, round });
      if (round < state.maxRounds) {
        content = await options.modelPort.reviseOutput({
          kind: output.kind,
          round,
          checklist,
          content,
          failedChecks: checks.filter((c) => !c.passed),
          measures,
        });
      }
    }

    if (!passed) {
      const reviewRun: ReviewRunData = { passed: false, rounds };
      await write(
        persistence?.saveOutput({
          episodeId: state.episodeId,
          runId: state.runId,
          outputId,
          outputTypeId: output.outputTypeId,
          step,
          kind: output.kind,
          name: output.name,
          approver: output.approver,
          status: 'failed',
          content,
          reviewRun,
          checklist,
        }),
      );
      throw new ChecklistExhausted(
        taskName,
        `Checklist did not pass after ${state.maxRounds} round${state.maxRounds === 1 ? '' : 's'}`,
      );
    }

    const reviewRun: ReviewRunData = { passed: true, rounds };
    const status: 'approved' | 'proposed' = output.approver === 'agent' ? 'approved' : 'proposed';
    await write(
      persistence?.saveOutput({
        episodeId: state.episodeId,
        runId: state.runId,
        outputId,
        outputTypeId: output.outputTypeId,
        step,
        kind: output.kind,
        name: output.name,
        approver: output.approver,
        status,
        content,
        reviewRun,
        checklist,
        approvedBy: output.approver === 'agent' ? 'agent' : null,
      }),
    );
    return { status, content };
  };

  const narrator = async (state: Internal, chapters: Chapter[], signal?: AbortSignal) => {
    const narration: Narration[] = [];
    for (const chapter of chapters) {
      throwIfAborted(signal);
      const result = await options.ttsPort.synthesize({
        episodeId: state.episodeId,
        chapterOrder: chapter.order,
        spokenText: chapter.spokenText,
      });
      narration.push({
        chapterOrder: chapter.order,
        audioRef: result.audioRef,
        durationSec: result.durationSec,
        words: result.words,
      });
    }
    return narration;
  };

  // --- one kind node -------------------------------------------------------
  //
  // One node per output kind in a fixed order (design.md decision 2). A kind the plan does not
  // include is a no-op, so the graph topology never depends on the plan, and a Retry re-enters at
  // exactly the kind that failed without replaying the kinds that already succeeded
  // (REQ-video-008 M2, N1).

  const isFirstKindOfStep = (step: EpisodeStepId, kind: string): boolean =>
    (EPISODE_STEP_KINDS[step][0] as string | undefined) === kind;

  const markStepRunning = async (state: Internal, step: EpisodeStepId): Promise<void> => {
    await write(
      persistence?.markStepRunning({ episodeId: state.episodeId, runId: state.runId, step }),
    );
  };

  const produceOneKind = async (
    state: Internal,
    step: EpisodeStepId,
    output: EpisodeGraphStateValue['outputs'][number],
    config: RunnableConfig | undefined,
    produced: Record<string, unknown>,
  ): Promise<void> => {
    const taskName = `episode.${step}.${output.kind}`;
    await options.publishStep?.({ runId: state.runId, taskName });

    if (OUT_OF_SCOPE_KINDS.includes(output.kind)) {
      await write(
        persistence?.saveOutput({
          episodeId: state.episodeId,
          runId: state.runId,
          outputId: `${state.episodeId}:${output.outputTypeId}`,
          outputTypeId: output.outputTypeId,
          step,
          kind: output.kind,
          name: output.name,
          approver: output.approver,
          status: 'skipped',
          content: null,
          note: NOT_BUILT_NOTE,
        }),
      );
      return;
    }

    if (output.kind === 'voice-over') {
      const script = findProduced({ ...state.produced, ...produced }, 'script') as
        { chapters?: Chapter[] } | undefined;
      const narration = await narrator(state, script?.chapters ?? [], config?.signal);
      const content = { chapters: narration };
      await write(
        persistence?.saveOutput({
          episodeId: state.episodeId,
          runId: state.runId,
          outputId: `${state.episodeId}:${output.outputTypeId}`,
          outputTypeId: output.outputTypeId,
          step,
          kind: output.kind,
          name: output.name,
          approver: output.approver,
          status: output.approver === 'agent' ? 'approved' : 'proposed',
          content,
          approvedBy: output.approver === 'agent' ? 'agent' : null,
        }),
      );
      produced[`voice-over:${output.outputTypeId}`] = content;
      return;
    }

    if (output.kind === 'shot-list') {
      const voiceOver = findProduced({ ...state.produced, ...produced }, 'voice-over') as
        { chapters?: Narration[] } | undefined;
      const cuts = buildCutsFromNarration(
        voiceOver?.chapters ?? [],
        state.episodeIdea,
        state.episodeId,
      );
      const measure = measureShotList({
        chapters: (voiceOver?.chapters ?? []).map((c) => ({
          chapterOrder: c.chapterOrder,
          wordCount: c.words.length,
        })),
        cuts,
      });
      if (!measure.passed) {
        throw new ChecklistExhausted(taskName, measure.problems.join('; '));
      }
      await write(persistence?.saveCuts({ episodeId: state.episodeId, runId: state.runId, cuts }));
      const content = { cutIds: cuts.map((c) => c.id ?? '') };
      await write(
        persistence?.saveOutput({
          episodeId: state.episodeId,
          runId: state.runId,
          outputId: `${state.episodeId}:${output.outputTypeId}`,
          outputTypeId: output.outputTypeId,
          step,
          kind: output.kind,
          name: output.name,
          approver: output.approver,
          status: output.approver === 'agent' ? 'approved' : 'proposed',
          content,
          approvedBy: output.approver === 'agent' ? 'agent' : null,
        }),
      );
      produced[`shot-list:${output.outputTypeId}`] = content;
      // The cuts themselves stay in the graph state so `material` resolves each cut's scene
      // need and `assembly` renders exactly those cuts (REQ-video-015 M1, REQ-video-017 M1).
      produced[`cuts:${output.outputTypeId}`] = cuts;
      return;
    }

    if (output.kind === 'video') {
      const voiceOver = findProduced({ ...state.produced, ...produced }, 'voice-over') as
        { chapters?: Narration[] } | undefined;
      const narration = voiceOver?.chapters ?? [];
      const totalDuration = narrationDurationSec(narration);
      const shotCuts = (findProduced(state.produced, 'cuts') as CutDraft[] | undefined) ?? [];
      const moveUses =
        (findProduced(state.produced, 'moveUses') as Array<Record<string, unknown>> | undefined) ??
        [];
      const cutById = new Map(shotCuts.map((c) => [c.id ?? '', c]));
      const frameRanges = cutFrameRanges(narration, shotCuts);
      const versionCache = new Map<string, Awaited<ReturnType<PlaybookPort['getMove']>>>();
      const compositionCuts: Array<{
        cutId: string;
        startFrame: number;
        durationFrames: number;
        version: { slots: unknown[]; variants: string[]; beats: unknown[] };
        use: { variant: string; fills: unknown[]; anchors: unknown[] };
        moveUseId: string | null;
      }> = [];
      const shotCutIds =
        (findProduced(state.produced, 'shot-list') as { cutIds?: string[] } | undefined)?.cutIds ??
        [];
      for (const cutId of shotCutIds) {
        const cut = cutById.get(cutId);
        const use = moveUses.find((u) => u.cutId === cutId);
        if (!cut || !use) continue;
        const moveVersionId = String(use.moveVersionId ?? '');
        if (!versionCache.has(moveVersionId)) {
          versionCache.set(moveVersionId, await options.playbookPort.getMove(moveVersionId));
        }
        const version = versionCache.get(moveVersionId) ?? null;
        const range = frameRanges.get(cutId) ?? {
          startFrame: Math.round(cut.startSec * 30),
          durationFrames: Math.max(1, Math.round((cut.endSec - cut.startSec) * 30)),
        };
        const { startFrame, durationFrames } = range;
        compositionCuts.push({
          cutId,
          startFrame,
          durationFrames,
          version: {
            slots: version?.slots ?? [],
            variants: version?.variants ?? ['default'],
            beats: version?.beats ?? [],
          },
          use: {
            variant: String(use.variant ?? 'default'),
            fills: (use.fills as unknown[]) ?? [],
            anchors: (use.anchors as unknown[]) ?? [],
          },
          moveUseId: (use.moveUseId as string | null | undefined) ?? null,
        });
      }
      let chapterCursor = 0;
      const props = {
        fps: 30,
        width: 640,
        height: 360,
        // The composition lasts the whole narration (within one frame), while the cuts lay
        // out inside it from the voice-over timings (REQ-video-016 M1, REQ-video-017 M1).
        durationInFrames: Math.round(totalDuration * 30),
        chapters: narration.map((c) => {
          const entry = {
            order: c.chapterOrder,
            audioRef: c.audioRef,
            startFrame: chapterCursor,
            words: c.words.map((w) => ({
              text: w.text,
              startFrame: Math.round(w.startSec * 30),
            })),
          };
          chapterCursor += Math.round(c.durationSec * 30);
          return entry;
        }),
        cuts: compositionCuts.map(({ moveUseId: _moveUseId, ...cut }) => cut),
      };
      const draft = await options.rendererPort.renderDraft(
        props,
        `/media/episodes/${state.episodeId}/draft.mp4`,
      );
      const audit = measureVideo({
        narrationDurationSec: totalDuration,
        draftDurationSec: draft.durationSec,
        cuts: compositionCuts.map((c) => ({
          status: 'composed',
          moveUseId: c.moveUseId,
        })),
      });
      if (!audit.passed) {
        throw new ChecklistExhausted(taskName, audit.problems.join('; '));
      }
      const content = { draft };
      await write(
        persistence?.saveOutput({
          episodeId: state.episodeId,
          runId: state.runId,
          outputId: `${state.episodeId}:${output.outputTypeId}`,
          outputTypeId: output.outputTypeId,
          step,
          kind: output.kind,
          name: output.name,
          approver: output.approver,
          status: output.approver === 'agent' ? 'approved' : 'proposed',
          content,
          reviewRun: { passed: true, rounds: [] },
          approvedBy: output.approver === 'agent' ? 'agent' : null,
        }),
      );
      produced[`video:${output.outputTypeId}`] = content;
      return;
    }

    const result = await produceKind(state, step, output, config);
    produced[`${output.kind}:${output.outputTypeId}`] = result.content;
  };

  const makeKindNode = (step: EpisodeStepId, kind: OutputKindId) => {
    return async (state: Internal, config?: RunnableConfig) => {
      throwIfAborted(config?.signal);
      const outputs = outputsFor(state, step).filter((o) => o.kind === kind);
      // The step is marked running by its first kind node, which always runs (as a no-op when the
      // plan has none), so a step's state never depends on the plan (REQ-video-003 M2).
      if (isFirstKindOfStep(step, kind)) {
        await markStepRunning(state, step);
      }

      // `material`'s move resolution and cut render audit are the step's own work: they run from
      // their fixed nodes whatever the plan calls its outputs (REQ-video-015, REQ-video-017).
      if (step === 'material' && kind === 'moves') {
        return resolveMoves(state, config);
      }
      if (step === 'material' && kind === 'cut-renders') {
        return auditCutRenders(state, config);
      }
      if (outputs.length === 0) return {};

      const produced: Record<string, unknown> = {};
      for (const output of outputs) {
        throwIfAborted(config?.signal);
        await produceOneKind(state, step, output, config, produced);
      }
      return { produced: { ...state.produced, ...produced } };
    };
  };

  // --- material: moves then cut renders ------------------------------------

  const resolveMoves = async (state: Internal, config?: RunnableConfig) => {
    const movesOutputs = outputsFor(state, 'material').filter((o) => o.kind === 'moves');
    const shotList = findProduced(state.produced, 'shot-list') as { cutIds?: string[] } | undefined;
    const shotCuts = (findProduced(state.produced, 'cuts') as CutDraft[] | undefined) ?? [];
    const cutIds = shotList?.cutIds ?? [];
    const cutById = new Map(shotCuts.map((c) => [c.id ?? '', c]));
    if (cutIds.length === 0 && movesOutputs.length === 0) return {};

    // A recheck re-enters this node: cuts a previous execution already composed are not resolved
    // again, so no duplicate MoveUse is ever created (REQ-video-015 M1, N1).
    const moveUses: Array<Record<string, unknown>> = [
      ...((findProduced(state.produced, 'moveUses') as Array<Record<string, unknown>>) ?? []),
    ];
    const composed = new Set(moveUses.map((use) => String(use.cutId)));
    const pending: Array<{ cutId: string; moveVersionId: string }> = [];
    for (const cutId of cutIds) {
      throwIfAborted(config?.signal);
      if (composed.has(cutId)) continue;
      const cut = cutById.get(cutId);
      const resolved = await options.playbookPort.resolveSceneNeed({
        cutRef: cutId,
        intent: cut?.sceneNeed?.intent ?? 'visual proof',
        feel: cut?.sceneNeed?.feel,
        evidence: cut?.sceneNeed?.evidence ?? 'context',
        materialKinds: cut?.sceneNeed?.materialKinds,
        anchors: cut?.sceneNeed?.anchors,
      });
      if (resolved.move.status === 'rejected' || resolved.move.buildStatus === 'failed') {
        throw new FailedMove(resolved.move.key);
      }
      if (resolved.move.buildStatus !== 'ready') {
        // The cut cannot be pinned yet: it waits on the created move without holding a version.
        await write(
          persistence?.updateCutMove({
            episodeId: state.episodeId,
            runId: state.runId,
            cutId,
            moveVersionId: null,
            moveUseId: null,
            status: 'waiting-move',
          }),
        );
        pending.push({ cutId, moveVersionId: resolved.move.moveVersionId });
        continue;
      }
      const useAnchors = moveUseAnchors(cut, resolved.move.beats ?? []);
      const use = await options.playbookPort.createMoveUse({
        moveVersionId: resolved.move.moveVersionId,
        cutRef: cutId,
        episodeId: state.episodeId,
        variant: 'default',
        fills: [],
        anchors: useAnchors,
      });
      await write(
        persistence?.updateCutMove({
          episodeId: state.episodeId,
          runId: state.runId,
          cutId,
          moveVersionId: resolved.move.moveVersionId,
          moveUseId: use.id,
          status: 'composed',
          // A created version may live only in the Playbook's own store until its build commits,
          // so the pin carries the resolved identity and spec for the catalogue to have it before
          // the cut references it (REQ-video-015 M2).
          move: {
            moveId: resolved.move.moveId,
            key: resolved.move.key,
            status: resolved.move.status,
            buildStatus: resolved.move.buildStatus,
            slots: resolved.move.slots ?? [],
            variants: resolved.move.variants ?? ['default'],
            beats: resolved.move.beats ?? [],
          },
          moveUse: {
            variant: 'default',
            fills: [],
            anchors: useAnchors,
          },
        }),
      );
      moveUses.push({
        cutId,
        outcome: resolved.outcome,
        moveId: resolved.move.moveId,
        moveVersionId: resolved.move.moveVersionId,
        moveUseId: use.id,
        variant: 'default',
        fills: [],
        anchors: useAnchors,
      });
    }

    if (pending.length > 0) {
      // The build is the episode's own work: it keeps its slot and the step stays running; the
      // handler schedules the delayed recheck (REQ-video-015 M2, N2).
      return {
        outcome: 'outside' as const,
        produced: { ...state.produced, waiting: pending },
      };
    }

    const produced: Record<string, unknown> = { 'moveUses:all': moveUses, waiting: [] };
    for (const movesOutput of movesOutputs) {
      await options.publishStep?.({ runId: state.runId, taskName: 'episode.material.moves' });
      await write(
        persistence?.saveOutput({
          episodeId: state.episodeId,
          runId: state.runId,
          outputId: `${state.episodeId}:${movesOutput.outputTypeId}`,
          outputTypeId: movesOutput.outputTypeId,
          step: 'material',
          kind: 'moves',
          name: movesOutput.name,
          approver: movesOutput.approver,
          status: movesOutput.approver === 'agent' ? 'approved' : 'proposed',
          content: { cuts: moveUses },
          approvedBy: movesOutput.approver === 'agent' ? 'agent' : null,
        }),
      );
    }
    return { outcome: 'pending' as const, produced: { ...state.produced, ...produced } };
  };

  const auditCutRenders = async (state: Internal, config?: RunnableConfig) => {
    throwIfAborted(config?.signal);
    const shotList = findProduced(state.produced, 'shot-list') as { cutIds?: string[] } | undefined;
    const shotCuts = (findProduced(state.produced, 'cuts') as CutDraft[] | undefined) ?? [];
    const cutIds = shotList?.cutIds ?? [];
    const moveUses =
      (findProduced(state.produced, 'moveUses') as Array<Record<string, unknown>> | undefined) ??
      [];
    const narration =
      (findProduced(state.produced, 'voice-over') as { chapters?: Narration[] } | undefined)
        ?.chapters ?? [];
    const frameRanges = cutFrameRanges(narration, shotCuts);

    const renders = cutIds.map((cutId, index) => {
      const range = frameRanges.get(cutId);
      if (range) return { cutId, ...range };
      return { cutId, startFrame: index * 60, durationFrames: 60 };
    });
    const audit = measureCutRenders({
      renders,
      cuts: cutIds.map((cutId) => {
        const use = moveUses.find((m) => m.cutId === cutId);
        return {
          id: cutId,
          moveUseId: (use?.moveUseId as string | undefined) ?? null,
          status: use ? 'composed' : 'planned',
        };
      }),
    });
    if (!audit.passed) {
      throw new ChecklistExhausted('episode.material.cut-renders', audit.problems.join('; '));
    }
    for (const cutRenderOutput of outputsFor(state, 'material').filter(
      (o) => o.kind === 'cut-renders',
    )) {
      await options.publishStep?.({ runId: state.runId, taskName: 'episode.material.cut-renders' });
      await write(
        persistence?.saveOutput({
          episodeId: state.episodeId,
          runId: state.runId,
          outputId: `${state.episodeId}:${cutRenderOutput.outputTypeId}`,
          outputTypeId: cutRenderOutput.outputTypeId,
          step: 'material',
          kind: 'cut-renders',
          name: cutRenderOutput.name,
          approver: cutRenderOutput.approver,
          status: cutRenderOutput.approver === 'agent' ? 'approved' : 'proposed',
          content: { cuts: renders },
          approvedBy: cutRenderOutput.approver === 'agent' ? 'agent' : null,
        }),
      );
    }
    return {};
  };

  // --- gate nodes ----------------------------------------------------------

  /**
   * The step passed its gate, so its row reports `done` (design.md → EpisodeStep; the episode page
   * renders these rows, REQ-video-018 M1). Called on both paths that pass a gate — an owner release
   * that resumed here, and a step with no owner output that passes unattended.
   */
  const passGate = async (state: Internal, step: EpisodeStepId): Promise<void> => {
    await write(
      persistence?.markStepDone({ episodeId: state.episodeId, runId: state.runId, step }),
    );
  };

  const makeGateNode = (step: EpisodeStepId) => {
    return async (state: Internal, config?: RunnableConfig) => {
      throwIfAborted(config?.signal);
      if (state.approvedGateStep === step) {
        await passGate(state, step);
        return { outcome: 'pending' as const };
      }
      const ownerOutputs = outputsFor(state, step).filter(
        (o) => o.approver === 'owner' && !OUT_OF_SCOPE_KINDS.includes(o.kind),
      );
      if (ownerOutputs.length === 0) {
        await passGate(state, step);
        return { outcome: 'pending' as const };
      }
      const request: EpisodeGateRequest = {
        kind: 'gate',
        step,
        prompt: `Approve the ${step} outputs for "${state.episodeIdea.title}"`,
      };
      const decision = interrupt(request) as { approved?: boolean } | undefined;
      if (decision?.approved) {
        await passGate(state, step);
        return { outcome: 'pending' as const };
      }
      return { outcome: 'held' as const };
    };
  };

  const outsideNode = async (state: Internal) => {
    const waiting =
      (findProduced(state.produced, 'waiting') as
        Array<{ cutId: string; moveVersionId: string }> | undefined) ?? [];
    const request: EpisodeOutsideNeedRequest = {
      kind: 'outside',
      step: 'material',
      versionIds: waiting.map((w) => w.moveVersionId),
      count: waiting.length,
    };
    interrupt(request);
    return { outcome: 'outside' as const };
  };

  const finishNode = async (state: Internal) => {
    await write(persistence?.markDone({ episodeId: state.episodeId, runId: state.runId }));
    return { outcome: 'done' as const };
  };

  // --- wiring --------------------------------------------------------------

  const graph = new StateGraph(EpisodeAnnotation) as unknown as {
    addNode(name: string, fn: (state: Internal, config?: RunnableConfig) => Promise<object>): void;
    addConditionalEdges(source: string, router: (state: Internal) => string | typeof END): void;
    compile(options: { checkpointer: BaseCheckpointSaver }): {
      invoke(input: unknown, config: unknown): Promise<unknown>;
      getStateHistory(config: { configurable: { thread_id: string } }): AsyncIterable<{
        next: readonly string[];
        config: { configurable?: { checkpoint_id?: string } };
      }>;
    };
  };

  const kindNodesOf = (step: EpisodeStepId): string[] =>
    EPISODE_STEP_KINDS[step].map((kind) => episodeNodeName(step, kind));
  const firstNodeOfStep = (step: EpisodeStepId): string => kindNodesOf(step)[0]!;
  for (const step of EPISODE_STEP_IDS) {
    for (const kind of EPISODE_STEP_KINDS[step]) {
      graph.addNode(episodeNodeName(step, kind), makeKindNode(step, kind));
    }
  }
  for (const step of EPISODE_STEP_IDS) graph.addNode(`${step}_gate`, makeGateNode(step));
  graph.addNode('outside_need', outsideNode);
  graph.addNode('finish', finishNode);

  graph.addConditionalEdges(START, (state: Internal) => firstNodeOfStep(state.fromStep));

  const nextNodeAfterGate = (step: EpisodeStepId): string =>
    step === 'assembly' ? 'finish' : firstNodeOfStep(nextStepOf(step) as EpisodeStepId);

  for (const step of EPISODE_STEP_IDS) {
    const kinds = EPISODE_STEP_KINDS[step];
    for (const kind of kinds) {
      const node = episodeNodeName(step, kind);
      graph.addConditionalEdges(node, (state: Internal) => {
        // An outside need pauses `material` before its later kinds run (REQ-video-015 M2).
        if (state.outcome === 'outside') return 'outside_need';
        const index = kinds.indexOf(kind);
        if (index < kinds.length - 1) return episodeNodeName(step, kinds[index + 1]!);
        // Every step passes through its gate node, which marks the step `done` and only then
        // decides whether an owner output actually holds the run (design.md → EpisodeStep).
        return `${step}_gate`;
      });
    }
    graph.addConditionalEdges(`${step}_gate`, (state: Internal) =>
      state.outcome === 'held' ? END : nextNodeAfterGate(step),
    );
  }

  graph.addConditionalEdges('outside_need', () => firstNodeOfStep('material'));
  graph.addConditionalEdges('finish', () => END);

  const compiled = graph.compile({ checkpointer });

  return {
    async invoke(input, config) {
      const result = (await compiled.invoke(input as never, config)) as Internal;
      return result as unknown as EpisodeGraphStateValue;
    },
    async findReentryCheckpoint(threadId, failedTask) {
      const node = EPISODE_TASK_NODES[failedTask];
      if (!node) return null;
      for await (const snapshot of compiled.getStateHistory({
        configurable: { thread_id: threadId },
      })) {
        if (snapshot.next.includes(node)) {
          return snapshot.config.configurable?.checkpoint_id ?? null;
        }
      }
      return null;
    },
  };
}

/** The graph node that runs one canonical task, so a retry can find its re-entry checkpoint. */
export const EPISODE_TASK_NODES: Record<string, string> = Object.fromEntries(
  EPISODE_STEP_IDS.flatMap((step) =>
    EPISODE_STEP_KINDS[step].map((kind) => [
      `episode.${step}.${kind}`,
      episodeNodeName(step, kind),
    ]),
  ),
);

/** The fixed node name of one output kind of one step (stable across plans and releases). */
export function episodeNodeName(step: EpisodeStepId, kind: string): string {
  return `${step}_${kind.replace(/-/gu, '_')}`;
}

function nextStepOf(step: EpisodeStepId): string {
  if (step === 'investigation') return 'script';
  if (step === 'script') return 'material';
  if (step === 'material') return 'assembly';
  return 'finish';
}

/** Splits each chapter's narration into word-bounded cuts sized to move material. */
export function buildCutsFromNarration(
  chapters: Narration[],
  idea: { title: string; question: string; pitch: string },
  episodeId?: string,
): CutDraft[] {
  const cuts: CutDraft[] = [];
  const wordsPerCut = 60;
  for (const chapter of chapters) {
    const words = chapter.words;
    if (words.length === 0) continue;
    let chapterCutOrder = 0;
    for (let start = 0; start < words.length; start += wordsPerCut) {
      const end = Math.min(words.length - 1, start + wordsPerCut - 1);
      chapterCutOrder += 1;
      cuts.push({
        // The episode id keeps a cut id unique across episodes of the same series (and across
        // the chapters of one episode) so `cuts.id` never collides (REQ-video-014 M1).
        id: `${episodeId ?? idea.title}:${chapter.chapterOrder}:${chapterCutOrder}`,
        chapterOrder: chapter.chapterOrder,
        order: chapterCutOrder,
        wordStart: start,
        wordEnd: end,
        startSec: words[start]!.startSec,
        endSec: words[end]!.endSec,
        narration: words
          .slice(start, end + 1)
          .map((w) => w.text)
          .join(' '),
        sceneNeed: { intent: 'visual proof', evidence: 'magnitude' },
      });
    }
  }
  return cuts;
}

export { EPISODE_PRODUCTION_GRAPH_VERSION };
