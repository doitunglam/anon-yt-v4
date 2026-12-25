import { describe, expect, it } from 'vitest';
import { computeBeatTimeline, computeTotalDurationInFrames, PLAYBOOK_DEFAULTS } from './types.js';

describe('computeBeatTimeline & computeTotalDurationInFrames', () => {
  it('[REQ-video-016.S1] computes deterministic 30fps beat timings from PLAYBOOK_DEFAULTS', () => {
    const beats = [
      { name: 'enter', anchor: 'clause-start' as const, timing: 'fast' as const, holdSec: 0.5 },
      { name: 'land', anchor: 'number-spoken' as const, timing: 'moderate' as const, holdSec: 1.0 },
    ];
    const timeline = computeBeatTimeline(beats, PLAYBOOK_DEFAULTS.fps);
    expect(timeline).toEqual([
      { name: 'enter', startFrame: 0, transitionFrames: 9, holdFrames: 15, endFrame: 24 },
      { name: 'land', startFrame: 24, transitionFrames: 18, holdFrames: 30, endFrame: 72 },
    ]);
    expect(computeTotalDurationInFrames(beats, PLAYBOOK_DEFAULTS.fps)).toBe(72);
    expect(computeTotalDurationInFrames([], PLAYBOOK_DEFAULTS.fps)).toBe(30);
  });

  it('[REQ-video-016.S4] starts an anchored beat on its frame and lets the next unanchored beat follow', () => {
    const beats = [
      { name: 'enter', anchor: 'none' as const, timing: 'fast' as const, holdSec: 0.5 },
      { name: 'land', anchor: 'number-spoken' as const, timing: 'fast' as const, holdSec: 0.5 },
      { name: 'settle', anchor: 'none' as const, timing: 'fast' as const, holdSec: 0.5 },
    ];
    const timeline = computeBeatTimeline(beats, 30, new Map([['land', 40]]));
    expect(timeline.map((beat) => [beat.name, beat.startFrame, beat.endFrame])).toEqual([
      ['enter', 0, 24],
      ['land', 40, 64],
      ['settle', 64, 88],
    ]);
  });
});
