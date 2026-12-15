import { EpisodeComposition, type EpisodeCompositionProps } from '@aio/video';
import { Player } from '@remotion/player';

export interface EpisodePlayerProps {
  props: Record<string, unknown>;
  initialFrame?: number;
}

/**
 * Plays the fixed `EpisodeComposition` inside `@remotion/player` from the exact props
 * `episodes.composition` returned (REQ-video-016 M2). No agent-written TSX is evaluated.
 */
export function EpisodePlayer({ props, initialFrame }: EpisodePlayerProps) {
  const composition = props as unknown as EpisodeCompositionProps;
  const fps = Number(composition.fps ?? 30);
  const durationInFrames = Math.max(1, Number(composition.durationInFrames ?? fps));

  return (
    <div className="panel" data-testid="episode-player">
      <div className="panel__header">
        <h2 className="panel__title">Episode preview</h2>
      </div>
      <Player
        component={EpisodeComposition}
        inputProps={composition}
        durationInFrames={durationInFrames}
        fps={fps}
        compositionWidth={Number(composition.width ?? 640)}
        compositionHeight={Number(composition.height ?? 360)}
        initialFrame={initialFrame}
        style={{ width: '100%' }}
        controls
      />
    </div>
  );
}
