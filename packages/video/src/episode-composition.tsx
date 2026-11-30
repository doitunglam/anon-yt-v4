import { AbsoluteFill, Audio, Sequence } from 'remotion';
import { MovePreviewComposition } from './move-preview.js';
import type { EpisodeCompositionProps } from './types.js';

/**
 * The fixed episode composition: each cut in a `<Sequence>` wrapping `MovePreviewComposition`, each
 * chapter's `audioRef` in `<Audio>`. No agent-written code is ever evaluated (REQ-video-016 M2, N2).
 */
export function EpisodeComposition({ chapters, cuts }: EpisodeCompositionProps) {
  return (
    <AbsoluteFill style={{ backgroundColor: '#0b1020' }}>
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
          />
        </Sequence>
      ))}
    </AbsoluteFill>
  );
}
