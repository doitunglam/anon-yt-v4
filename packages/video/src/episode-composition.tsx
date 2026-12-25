import { useLayoutEffect, useRef } from 'react';
import { AbsoluteFill, Audio, Sequence, useCurrentFrame } from 'remotion';
import { MovePreviewComposition } from './move-preview.js';
import { trackPreviewPainted } from './preview-readiness.js';
import type {
  EpisodeCompositionChapter,
  EpisodeCompositionCut,
  EpisodeCompositionProps,
} from './types.js';

/**
 * The frame, counted from the cut's start, on which each anchored beat's word is spoken. Word
 * indexes and word frames count from the start of the cut's chapter: the latest one that has begun
 * when the cut starts.
 */
function anchoredBeatStarts(
  cut: EpisodeCompositionCut,
  chapters: EpisodeCompositionChapter[],
): Map<string, number> {
  const chapter = chapters.filter((c) => c.startFrame <= cut.startFrame).at(-1);
  const starts = new Map<string, number>();
  for (const anchor of cut.use.anchors) {
    const word = chapter?.words[anchor.wordIndex];
    if (chapter && word) {
      starts.set(anchor.beat, Math.max(0, chapter.startFrame + word.startFrame - cut.startFrame));
    }
  }
  return starts;
}

/**
 * The fixed episode composition: each cut in a `<Sequence>` wrapping `MovePreviewComposition`, each
 * chapter's `audioRef` in `<Audio>` inside that chapter's own `<Sequence>`. No agent-written code is ever evaluated (REQ-video-016 M2, N2).
 *
 * The root carries the readiness contract (`data-preview-composition`, `data-preview-content`, and
 * `data-preview-painted="true"` once the active frame's text and beat markers are visibly painted
 * and the player is not buffering), at frame `0` and at any `initialFrame` (`REQ-video-ui-007` M2).
 */
export function EpisodeComposition({ chapters, cuts }: EpisodeCompositionProps) {
  const frame = useCurrentFrame();
  const contentRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const content = contentRef.current;
    if (!content) return undefined;
    return trackPreviewPainted(content, true);
  }, [frame, chapters, cuts]);

  return (
    <AbsoluteFill
      ref={contentRef}
      data-preview-composition=""
      data-preview-content=""
      style={{ backgroundColor: '#0b1020' }}
    >
      {chapters.map((chapter, index) => {
        // A chapter's voice is heard until the next chapter starts; the last one runs to the end.
        const end = chapters[index + 1]?.startFrame ?? Infinity;
        if (chapter.audioRef === null || end <= chapter.startFrame) return null;
        return (
          <Sequence
            key={`audio-${chapter.order}`}
            from={chapter.startFrame}
            durationInFrames={end - chapter.startFrame}
            layout="none"
          >
            <Audio src={chapter.audioRef} />
          </Sequence>
        );
      })}
      {cuts.map((cut) => (
        <Sequence
          key={cut.cutId}
          from={cut.startFrame}
          durationInFrames={Math.max(1, cut.durationFrames)}
        >
          <MovePreviewComposition
            moveName={`cut ${cut.cutId}`}
            variant={cut.use.variant}
            carries="graphic"
            family="illustration"
            slots={cut.version.slots}
            beats={cut.version.beats}
            fills={cut.use.fills}
            beatStarts={anchoredBeatStarts(cut, chapters)}
            embedded
          />
        </Sequence>
      ))}
    </AbsoluteFill>
  );
}
