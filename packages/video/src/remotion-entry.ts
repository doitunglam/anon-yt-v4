import type { EpisodeCompositionProps } from './types.js';

/**
 * The Remotion entry a renderer mounts. It is a plain, static composition spec: the worker passes
 * the exact props it audited, and no generated code runs (REQ-video-016 N2).
 */
export function buildRemotionEntry(props: EpisodeCompositionProps): {
  id: string;
  component: 'EpisodeComposition';
  fps: 30;
  width: number;
  height: number;
  durationInFrames: number;
  inputProps: EpisodeCompositionProps;
} {
  return {
    id: 'EpisodeComposition',
    component: 'EpisodeComposition',
    fps: 30,
    width: props.width,
    height: props.height,
    durationInFrames: props.durationInFrames,
    inputProps: props,
  };
}
