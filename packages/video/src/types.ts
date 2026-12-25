import type { MoveBeat, MoveSlot, MoveSlotFill } from '@aio/contract';

export const PLAYBOOK_DEFAULTS = {
  fps: 30,
  timing: { fast: 0.3, moderate: 0.6, slow: 1.2 },
} as const;

export interface BeatTimingFrame {
  name: string;
  startFrame: number;
  transitionFrames: number;
  holdFrames: number;
  endFrame: number;
}

/**
 * The beat timeline shared by the move preview and the episode composition. A beat named in
 * `startByBeat` starts on that frame; every other beat follows the one before it.
 */
export function computeBeatTimeline(
  beats: MoveBeat[],
  fps: number = PLAYBOOK_DEFAULTS.fps,
  startByBeat?: ReadonlyMap<string, number>,
): BeatTimingFrame[] {
  const timeline: BeatTimingFrame[] = [];
  let cursor = 0;
  for (const beat of beats) {
    const transitionSec = PLAYBOOK_DEFAULTS.timing[beat.timing];
    const transitionFrames = Math.round(transitionSec * fps);
    const holdFrames = Math.round(beat.holdSec * fps);
    const startFrame = startByBeat?.get(beat.name) ?? cursor;
    const endFrame = startFrame + transitionFrames + holdFrames;
    timeline.push({ name: beat.name, startFrame, transitionFrames, holdFrames, endFrame });
    cursor = endFrame;
  }
  return timeline;
}

export function computeTotalDurationInFrames(
  beats: MoveBeat[],
  fps: number = PLAYBOOK_DEFAULTS.fps,
): number {
  const timeline = computeBeatTimeline(beats, fps);
  const last = timeline[timeline.length - 1];
  return last ? Math.max(1, last.endFrame) : fps;
}

export interface MovePreviewCompositionProps extends Record<string, unknown> {
  moveName: string;
  variant: string;
  carries: 'graphic' | 'text';
  family: 'document' | 'illustration';
  slots: MoveSlot[];
  beats: MoveBeat[];
  fills: MoveSlotFill[];
  narrationText?: string;
}

export interface EpisodeCompositionCut {
  cutId: string;
  startFrame: number;
  durationFrames: number;
  version: { slots: MoveSlot[]; variants: string[]; beats: MoveBeat[] };
  use: {
    variant: string;
    fills: MoveSlotFill[];
    anchors: Array<{ beat: string; wordIndex: number }>;
  };
}

export interface EpisodeCompositionChapter {
  order: number;
  audioRef: string | null;
  startFrame: number;
  words: Array<{ text: string; startFrame: number }>;
}

export interface EpisodeCompositionProps extends Record<string, unknown> {
  fps: 30;
  width: number;
  height: number;
  durationInFrames: number;
  chapters: EpisodeCompositionChapter[];
  cuts: EpisodeCompositionCut[];
}
