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
  approvedGateStep: Annotation<EpisodeStepId | null>({ reducer: (_p, n) => n, default: () => null }),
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
    config: { configurable: { thread_id: string }; signal?: AbortSignal },
  ): Promise<EpisodeGraphStateValue>;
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
export function nextTaskForStep(step: EpisodeStepId, plan: EpisodeProductionGraphInput['outputPlan']): string {
  const first = plan.types.find((t) => t.step === step);
  return `episode.${step}.${first?.kind ?? 'script'}`;
}

function stepIndexOf(step: EpisodeStepId): number {
  return EPISODE_STEP_IDS.indexOf(step);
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
          ? (measureScript(content as { chapters: Chapter[] }) as unknown as Record<string, unknown>)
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
      throw new ChecklistExhausted(taskName, `Checklist did not pass after ${state.maxRounds} rounds`);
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

  // --- one step ------------------------------------------------------------

  const makeStepNode = (step: EpisodeStepId) => {
    return async (state: Internal, config?: RunnableConfig) => {
      throwIfAborted(config?.signal);
      await write(
        persistence?.markStepRunning({ episodeId: state.episodeId, runId: state.runId, step }),
      );
      const produced: Record<string, unknown> = {};
      for (const output of outputsFor(state, step)) {
        throwIfAborted(config?.signal);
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
          continue;
        }

        if (output.kind === 'voice-over') {
          const script = findProduced(
            { ...state.produced, ...produced },
            'script',
          ) as { chapters?: Chapter[] } | undefined;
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
          continue;
        }

        if (output.kind === 'shot-list') {
          const voiceOver = findProduced(
            { ...state.produced, ...produced },
            'voice-over',
          ) as { chapters?: Narration[] } | undefined;
          const cuts = buildCutsFromNarration(voiceOver?.chapters ?? [], state.episodeIdea);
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
          await write(
            persistence?.saveCuts({ episodeId: state.episodeId, runId: state.runId, cuts }),
          );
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
          continue;
        }

        if (output.kind === 'moves' || output.kind === 'cut-renders') {
          // The material step's move resolution and cut render audit run after every other kind
          // of the step; see `materialNode`/`resolveMaterial`.
          continue;
        }

        if (output.kind === 'video') {
          const voiceOver = findProduced(
            { ...state.produced, ...produced },
            'voice-over',
          ) as { chapters?: Narration[] } | undefined;
          const narration = voiceOver?.chapters ?? [];
          const totalDuration = narrationDurationSec(narration);
          const props = {
            fps: 30,
            width: 640,
            height: 360,
            durationInFrames: Math.round(totalDuration * 30),
            chapters: narration.map((c) => ({
              order: c.chapterOrder,
              audioRef: c.audioRef,
              startFrame: 0,
              words: c.words.map((w) => ({
                text: w.text,
                startFrame: Math.round(w.startSec * 30),
              })),
            })),
            cuts: [],
          };
          const draft = await options.rendererPort.renderDraft(
            props,
            `/media/episodes/${state.episodeId}/draft.mp4`,
          );
          const audit = measureVideo({
            narrationDurationSec: totalDuration,
            draftDurationSec: draft.durationSec,
            cuts: [],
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
          continue;
        }

        const result = await produceKind(state, step, output, config);
        produced[`${output.kind}:${output.outputTypeId}`] = result.content;
      }

      return { produced: { ...state.produced, ...produced } };
    };
  };

  // --- material: moves then cut renders ------------------------------------

  const materialNode = async (state: Internal, config?: RunnableConfig) => {
    throwIfAborted(config?.signal);
    await write(
      persistence?.markStepRunning({
        episodeId: state.episodeId,
        runId: state.runId,
        step: 'material',
      }),
    );

    const shotList = findProduced(state.produced, 'shot-list') as { cutIds?: string[] } | undefined;
    const shotCuts = (findProduced(state.produced, 'cuts') as CutDraft[] | undefined) ?? [];
    const cutIds = shotList?.cutIds ?? [];
    const cutById = new Map(shotCuts.map((c) => [c.id ?? '', c]));

    const waiting: Array<{ cutId: string; moveVersionId: string }> = [];
    const moveUses: Array<Record<string, unknown>> = [];
    for (const cutId of cutIds) {
      throwIfAborted(config?.signal);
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
        waiting.push({ cutId, moveVersionId: resolved.move.moveVersionId });
        continue;
      }
      const use = await options.playbookPort.createMoveUse({
        moveVersionId: resolved.move.moveVersionId,
        cutRef: cutId,
        episodeId: state.episodeId,
        variant: 'default',
        fills: [],
        anchors: cut?.sceneNeed?.anchors ?? [],
      });
      await write(
        persistence?.updateCutMove({
          episodeId: state.episodeId,
          runId: state.runId,
          cutId,
          moveVersionId: resolved.move.moveVersionId,
          moveUseId: use.id,
          status: 'composed',
        }),
      );
      moveUses.push({
        cutId,
        outcome: resolved.outcome,
        moveId: resolved.move.moveId,
        moveVersionId: resolved.move.moveVersionId,
        moveUseId: use.id,
      });
    }

    if (waiting.length > 0) {
      return { outcome: 'outside' as const, produced: { ...state.produced, waiting } };
    }

    const movesOutput = state.outputs.find((o) => o.step === 'material' && o.kind === 'moves');
    if (movesOutput) {
      await options.publishStep?.({
        runId: state.runId,
        taskName: 'episode.material.moves',
      });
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

    const cutRenderOutput = state.outputs.find(
      (o) => o.step === 'material' && o.kind === 'cut-renders',
    );
    if (cutRenderOutput) {
      await options.publishStep?.({
        runId: state.runId,
        taskName: 'episode.material.cut-renders',
      });
      const renders = cutIds.map((cutId, index) => {
        const cut = cutById.get(cutId);
        const startSec = cut?.startSec ?? index * 2;
        const endSec = cut?.endSec ?? startSec + 2;
        return {
          cutId,
          startFrame: Math.round(startSec * 30),
          durationFrames: Math.max(1, Math.round((endSec - startSec) * 30)),
        };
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

    return { produced: { ...state.produced, moveUses } };
  };

  // --- gate nodes ----------------------------------------------------------

  const makeGateNode = (step: EpisodeStepId) => {
    return async (state: Internal, config?: RunnableConfig) => {
      throwIfAborted(config?.signal);
      if (state.approvedGateStep === step) {
        return { outcome: 'pending' as const };
      }
      const ownerOutputs = outputsFor(state, step).filter(
        (o) => o.approver === 'owner' && !OUT_OF_SCOPE_KINDS.includes(o.kind),
      );
      if (ownerOutputs.length === 0) {
        return { outcome: 'pending' as const };
      }
      const request: EpisodeGateRequest = {
        kind: 'gate',
        step,
        prompt: `Approve the ${step} outputs for "${state.episodeIdea.title}"`,
      };
      const decision = interrupt(request) as { approved?: boolean } | undefined;
      return { outcome: decision?.approved ? ('pending' as const) : ('held' as const) };
    };
  };

  const outsideNode = async (state: Internal) => {
    const waiting =
      (findProduced(state.produced, 'waiting') as
        | Array<{ cutId: string; moveVersionId: string }>
        | undefined) ?? [];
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

  const stepNodes = EPISODE_STEP_IDS.map((step) =>
    step === 'material' ? ('material' as const) : step,
  );

  const graph = new StateGraph(EpisodeAnnotation) as unknown as {
    addNode(name: string, fn: (state: Internal, config?: RunnableConfig) => Promise<object>): void;
    addConditionalEdges(
      source: string,
      router: (state: Internal) => string | typeof END,
    ): void;
    compile(options: { checkpointer: BaseCheckpointSaver }): {
      invoke(input: unknown, config: unknown): Promise<unknown>;
    };
  };
  for (const step of EPISODE_STEP_IDS) {
    if (step === 'material') graph.addNode('material', materialNode);
    else graph.addNode(step, makeStepNode(step));
  }
  for (const step of EPISODE_STEP_IDS) graph.addNode(`${step}_gate`, makeGateNode(step));
  graph.addNode('outside_need', outsideNode);
  graph.addNode('finish', finishNode);

  graph.addConditionalEdges(START, (state: Internal) => {
    const from = stepIndexOf(state.fromStep);
    if (from <= 0) return 'investigation';
    if (from === 1) return 'script';
    if (from === 2) return 'material';
    return 'assembly';
  });

  for (const step of EPISODE_STEP_IDS) {
    graph.addConditionalEdges(step, (state: Internal) => {
      if (state.outcome === 'outside') return 'outside_need';
      const ownerOutputs = outputsFor(state, step).filter(
        (o) => o.approver === 'owner' && !OUT_OF_SCOPE_KINDS.includes(o.kind),
      );
      if (ownerOutputs.length > 0) return `${step}_gate`;
      return nextStepOf(step);
    });
    graph.addConditionalEdges(`${step}_gate`, (state: Internal) =>
      state.outcome === 'held' ? END : nextStepOf(step),
    );
  }
  void stepNodes;

  graph.addConditionalEdges('outside_need', () => END);
  graph.addConditionalEdges('finish', () => END);

  const compiled = graph.compile({ checkpointer });

  return {
    async invoke(input, config) {
      const result = (await compiled.invoke(input as never, config)) as Internal;
      return result as unknown as EpisodeGraphStateValue;
    },
  };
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
        id: `${idea.title}:${chapter.chapterOrder}:${chapterCutOrder}`,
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
