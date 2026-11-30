import type { EpisodeCompositionProps, EpisodeCompositionCut } from './types.js';

/**
 * Builds the exact `EpisodeCompositionProps` shared by the web player (`episodes.composition`)
 * and the draft renderer — one implementation, no drift (REQ-video-016 M1).
 *
 * Frames come at 30 fps: `startFrame = round(startSec × 30)` and
 * `durationFrames = round((endSec − startSec) × 30)`, chapters back to back.
 */
export function buildEpisodeCompositionProps(input: {
  width?: number;
  height?: number;
  chapters: Array<{
    order: number;
    audioRef: string | null;
    durationSec: number;
    words: Array<{ text: string; startSec: number; endSec: number }>;
  }>;
  cuts: Array<{
    cutId: string;
    chapterOrder: number;
    order: number;
    startSec: number;
    endSec: number;
    version: EpisodeCompositionCut['version'];
    use: EpisodeCompositionCut['use'];
  }>;
  /** When the cut-renders output has not run yet (or is `null`), no composition exists. */
  cutRenders?: Array<{ cutId: string; startFrame: number; durationFrames: number }> | null;
}): EpisodeCompositionProps | null {
  if (input.cutRenders === null) return null;
  // The player and the render share this pure builder: without a `cut-renders` output the frames
  // come straight from the cuts' own timings, and an empty cut list has no composition.
  const renders =
    input.cutRenders ??
    [...input.cuts]
      .sort((a, b) => a.chapterOrder - b.chapterOrder || a.order - b.order)
      .map((cut) => ({
        cutId: cut.cutId,
        startFrame: Math.round(cut.startSec * 30),
        durationFrames: Math.max(1, Math.round((cut.endSec - cut.startSec) * 30)),
      }));
  if (renders.length === 0) return null;

  const fps = 30;
  const chapterStart = new Map<number, number>();
  let chapterCursor = 0;
  const chapters = input.chapters.map((chapter) => {
    const words = chapter.words.map((w) => ({
      text: w.text,
      startFrame: Math.round(w.startSec * fps),
    }));
    const entry = {
      order: chapter.order,
      audioRef: chapter.audioRef,
      startFrame: chapterCursor,
      words,
    };
    chapterStart.set(chapter.order, chapterCursor);
    chapterCursor += Math.round(chapter.durationSec * fps);
    return entry;
  });
  void chapterStart;

  const cutById = new Map(input.cuts.map((c) => [c.cutId, c]));
  const cuts: EpisodeCompositionCut[] = [];
  let durationInFrames = 0;
  for (const render of renders) {
    const cut = cutById.get(render.cutId);
    if (!cut) continue;
    cuts.push({
      cutId: render.cutId,
      startFrame: render.startFrame,
      durationFrames: render.durationFrames,
      version: cut.version,
      use: cut.use,
    });
    durationInFrames = Math.max(durationInFrames, render.startFrame + render.durationFrames);
  }

  return {
    fps: 30,
    width: input.width ?? 640,
    height: input.height ?? 360,
    durationInFrames,
    chapters,
    cuts,
  };
}
