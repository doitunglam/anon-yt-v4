import type { MoveBeat, MoveSlot, MoveSlotFill } from '@aio/contract';

export interface BeatTimingFrame {
  name: string;
  startFrame: number;
  transitionFrames: number;
  holdFrames: number;
  endFrame: number;
}

export interface MovePreviewCompositionProps {
  moveName: string;
  variant: string;
  carries: 'graphic' | 'text';
  family: 'document' | 'illustration';
  slots: MoveSlot[];
  beats: MoveBeat[];
  fills: MoveSlotFill[];
  narrationText?: string;
}

export function computeBeatTimeline(_beats: MoveBeat[], _fps?: number): BeatTimingFrame[] {
  throw new Error('NotImplemented');
}

export function computeTotalDurationInFrames(_beats: MoveBeat[], _fps?: number): number {
  throw new Error('NotImplemented');
}

export function MovePreviewComposition(_props: MovePreviewCompositionProps) {
  return <div>NotImplemented</div>;
}
