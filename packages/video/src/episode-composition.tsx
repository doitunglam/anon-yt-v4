import { useLayoutEffect, useRef } from 'react';
import { AbsoluteFill, Audio, Sequence, useCurrentFrame } from 'remotion';
import { MovePreviewComposition } from './move-preview.js';
import { trackPreviewPainted } from './preview-readiness.js';
import type { EpisodeCompositionProps } from './types.js';

/**
 * The fixed episode composition: each cut in a `<Sequence>` wrapping `MovePreviewComposition`, each
 * chapter's `audioRef` in `<Audio>`. No agent-written code is ever evaluated (REQ-video-016 M2, N2).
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
      {chapters
        .filter((chapter) => chapter.audioRef !== null)
        .map((chapter) => (
          <Audio key={`audio-${chapter.order}`} src={chapter.audioRef as string} />
        ))}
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
            embedded
          />
        </Sequence>
      ))}
    </AbsoluteFill>
  );
}
