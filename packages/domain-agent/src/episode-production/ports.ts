import type { OutputKindId } from '@aio/contract';

export const EPISODE_PRODUCTION_GRAPH_VERSION = '1.0.0' as const;

export const EPISODE_STEP_IDS = ['investigation', 'script', 'material', 'assembly'] as const;
export type EpisodeStepId = (typeof EPISODE_STEP_IDS)[number];

/** The kinds each step builds, in plan order (design.md → Worker & Domain Agent). */
export const EPISODE_KIND_TOPOLOGY: Record<EpisodeStepId, readonly OutputKindId[]> = {
  investigation: ['fact-sheet', 'clippings'],
  script: ['script', 'document', 'voice-over', 'shot-list'],
  material: ['moves', 'cut-renders'],
  assembly: ['video', 'package', 'thumbnail', 'shorts'],
};

/**
 * The fixed node order of each step, one node per output kind (design.md decision 2): a kind the
 * plan does not include is a no-op node, so the graph stays static while the plan decides what is
 * produced, and a Retry re-enters at exactly the failed kind (REQ-video-008 M2, N1).
 */
export const EPISODE_STEP_KINDS: Record<EpisodeStepId, readonly OutputKindId[]> = {
  investigation: ['fact-sheet', 'clippings', 'document', 'fields'],
  script: ['script', 'voice-over', 'shot-list', 'document', 'fields'],
  material: ['moves', 'cut-renders', 'document'],
  assembly: ['video', 'package', 'thumbnail', 'shorts', 'document'],
};

/** Kinds Stage 4 does not build: persisted `skipped` with `note: 'Not built in Stage 4'`. */
export const OUT_OF_SCOPE_KINDS: readonly OutputKindId[] = [
  'clippings',
  'package',
  'thumbnail',
  'shorts',
  'fields',
];

/** The task name of one output kind inside a step (REQ-video-007 M2). */
export function episodeTaskName(step: EpisodeStepId, kind: string): string {
  return `episode.${step}.${kind}`;
}

/**
 * The canonical task a step falls back to when no `step` event names one (REQ-video-021 M2, N2):
 * its first built kind, never `episode.<step>.<step>`.
 */
export function firstKindOfStep(step: EpisodeStepId | null): string {
  const resolved: EpisodeStepId = step ?? 'investigation';
  const kind = EPISODE_KIND_TOPOLOGY[resolved][0] ?? 'fact-sheet';
  return episodeTaskName(resolved, kind);
}

export const EPISODE_OUTSIDE_WAIT_NOTE = 'Waiting for playbook moves';

export class SupersededError extends Error {
  constructor(episodeId: string) {
    super(`Episode production run for ${episodeId} was superseded`);
    this.name = 'SupersededError';
  }
}

export interface ChecklistItemResult {
  criterion: string;
  passed: boolean;
  note: string;
}

export interface ReviewRoundData {
  round: number;
  checks: ChecklistItemResult[];
  allPassed: boolean;
}

export interface ReviewRunData {
  passed: boolean;
  rounds: ReviewRoundData[];
}

export interface EpisodeIdea {
  title: string;
  question: string;
  pitch: string;
}

export interface Chapter {
  order: number;
  title: string;
  text: string;
  spokenText: string;
}

export interface Narration {
  chapterOrder: number;
  audioRef: string | null;
  durationSec: number;
  words: Array<{ text: string; startSec: number; endSec: number }>;
}

export interface CutDraft {
  chapterOrder: number;
  order: number;
  wordStart: number;
  wordEnd: number;
  startSec: number;
  endSec: number;
  narration: string;
  sceneNeed: {
    intent: string;
    feel?: string;
    evidence: 'source-proof' | 'mechanism' | 'magnitude' | 'consequence' | 'context';
    materialKinds?: string[];
    anchors?: Array<{ beat: string; wordIndex: number }>;
  };
  id?: string;
}

export interface EpisodeProductionOutputInput {
  outputTypeId: string;
  kind: OutputKindId;
  name: string;
  step: EpisodeStepId;
  approver: 'owner' | 'agent';
  checklist: string[];
}

export interface EpisodeProductionStartInput {
  episodeId: string;
  seriesId: string;
  channelId: string;
  fromStep: EpisodeStepId;
  notes?: string | null;
  episodeIdea: EpisodeIdea;
  channelBrief: string;
  outputPlan: {
    types: Array<{
      id: string;
      name: string;
      kind: OutputKindId;
      step: string;
      brief: string;
      checklist: string[];
      approver: 'owner' | 'agent';
    }>;
    salvage: 'ai' | 'manual';
  };
  maxRounds: number;
}

export interface EpisodeGraphStateValue {
  episodeId: string;
  seriesId: string;
  channelId: string;
  runId: string;
  fromStep: EpisodeStepId;
  notes?: string | null;
  episodeIdea: EpisodeIdea;
  channelBrief: string;
  outputPlan: {
    types: Array<{
      id: string;
      name: string;
      kind: OutputKindId;
      step: string;
      brief: string;
      checklist: string[];
      approver: 'owner' | 'agent';
    }>;
    salvage: 'ai' | 'manual';
  };
  outputs: EpisodeProductionOutputInput[];
  maxRounds: number;
  step: number;
  outputIndex: number;
  produced: Record<string, unknown>;
  outcome: 'pending' | 'done' | 'failed' | 'held' | 'outside' | 'superseded';
  approvedGateStep?: EpisodeStepId | null;
}

export interface DraftOutputInput {
  kind: OutputKindId;
  episodeIdea: EpisodeIdea;
  channelBrief: string;
  brief: string;
  checklist: string[];
  round: number;
  sourceText?: string;
  sources: Record<string, unknown>;
  notes?: string | null;
}

export interface ReviewOutcome {
  allPassed: boolean;
  checks: ChecklistItemResult[];
}

export interface EpisodeWriterModelPort {
  draftOutput(input: DraftOutputInput): Promise<Record<string, unknown>>;
  reviewOutput(input: {
    kind: OutputKindId;
    round: number;
    checklist: string[];
    content: Record<string, unknown>;
    measures?: Record<string, unknown>;
  }): Promise<ReviewOutcome>;
  reviseOutput(input: {
    kind: OutputKindId;
    round: number;
    checklist: string[];
    content: Record<string, unknown>;
    failedChecks: ChecklistItemResult[];
    measures?: Record<string, unknown>;
  }): Promise<Record<string, unknown>>;
}

export interface TtsPort {
  synthesize(input: {
    episodeId: string;
    chapterOrder: number;
    spokenText: string;
    voice?: string;
  }): Promise<{
    audioRef: string | null;
    durationSec: number;
    words: Array<{ text: string; startSec: number; endSec: number }>;
  }>;
}

export interface ResolvedMove {
  moveId: string;
  moveVersionId: string;
  key: string;
  buildStatus: 'idle' | 'building' | 'ready' | 'failed';
  status: 'proposed' | 'approved' | 'rejected';
  /**
   * The pinned version's renderable spec, when the port can supply it: the draft render draws
   * each cut from exactly this (REQ-video-016 M1, REQ-video-017 M1).
   */
  slots?: Array<{ name: string; material: string; maxChars: number | null; required: boolean }>;
  variants?: string[];
  beats?: Array<{ name: string; anchor: string; timing: string; holdSec: number }>;
}

export interface PlaybookPort {
  resolveSceneNeed(input: {
    cutRef: string;
    intent: string;
    feel?: string;
    evidence: string;
    materialKinds?: string[];
    anchors?: Array<{ beat: string; wordIndex: number }>;
  }): Promise<{ outcome: 'pulled' | 'created'; move: ResolvedMove }>;
  /** The pinned version's current state and spec, by version id (design.md decision 7). */
  getMove(versionId: string): Promise<ResolvedMove | null>;
  createMoveUse(input: {
    moveVersionId: string;
    cutRef: string;
    episodeId: string;
    variant: string;
    fills: Array<{ slot: string; kind: string; text: string; refs: string[] }>;
    anchors: Array<{ beat: string; wordIndex: number }>;
  }): Promise<{ id: string }>;
}

export interface VideoRendererPort {
  renderDraft(
    props: Record<string, unknown>,
    outPath: string,
  ): Promise<{ path: string; durationSec: number; renderedAt: string }>;
}

export interface EpisodeProductionPersistencePort {
  markStepRunning(input: { episodeId: string; runId: string; step: EpisodeStepId }): Promise<void>;
  /**
   * The step passed its gate (design.md → EpisodeStep: `running` → `done`), so a finished episode
   * shows every finished step as done instead of leaving the earlier ones running.
   */
  markStepDone(input: { episodeId: string; runId: string; step: EpisodeStepId }): Promise<void>;
  saveOutput(input: {
    episodeId: string;
    runId: string;
    outputId: string;
    outputTypeId: string;
    step: EpisodeStepId;
    kind: string;
    name: string;
    approver: 'owner' | 'agent';
    status: 'drafting' | 'proposed' | 'approved' | 'skipped' | 'failed' | 'outdated';
    content?: unknown;
    reviewRun?: ReviewRunData | null;
    checklist?: string[];
    approvedBy?: 'agent' | 'owner' | null;
    note?: string | null;
  }): Promise<void>;
  saveCuts(input: { episodeId: string; runId: string; cuts: CutDraft[] }): Promise<void>;
  /**
   * Pins a cut to a ready move version. The cut's foreign keys require the catalogue rows, so a
   * version a port created or recorded outside this database is made available first, in the same
   * transaction, idempotently and without ever changing a row that already exists
   * (REQ-video-015 M2, design.md → Data Model).
   */
  updateCutMove(input: {
    episodeId: string;
    runId: string;
    cutId: string;
    moveVersionId: string | null;
    moveUseId: string | null;
    status: 'planned' | 'waiting-move' | 'composed';
    /** The pinned version's catalogue identity and renderable spec. */
    move?: {
      moveId: string;
      key: string;
      status: string;
      buildStatus: string;
      intent?: string;
      evidenceTypes?: string[];
      slots?: unknown[];
      variants?: string[];
      beats?: unknown[];
    };
    /** The MoveUse this cut pins, recorded in the catalogue when it is not there yet. */
    moveUse?: {
      variant: string;
      fills: unknown[];
      anchors: unknown[];
    };
  }): Promise<void>;
  markHeld(input: { episodeId: string; runId: string; step: EpisodeStepId }): Promise<void>;
  markDone(input: { episodeId: string; runId: string }): Promise<void>;
  markFailed(input: {
    episodeId: string;
    runId: string;
    step: EpisodeStepId;
    failedTask: string;
    failedError: string;
    checklistExhausted: boolean;
  }): Promise<void>;
}

export interface EpisodeOutsideNeedRequest {
  kind: 'outside';
  step: EpisodeStepId;
  versionIds: string[];
  count: number;
}

export interface EpisodeGateRequest {
  kind: 'gate';
  step: EpisodeStepId;
  prompt: string;
}

export interface EpisodeProductionObserver {
  onTaskStart?(info: {
    taskName: string;
    step: EpisodeStepId;
    round: number;
  }): void | Promise<void>;
  onTaskComplete?(info: {
    taskName: string;
    step: EpisodeStepId;
    round: number;
  }): void | Promise<void>;
  onOutsideNeed?(request: EpisodeOutsideNeedRequest): Promise<void>;
}
