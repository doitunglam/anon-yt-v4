import { describe, expect, it } from 'vitest';
import { buildEpisodeCompositionProps } from './composition-props.js';

const MOVE_VERSION = {
  slots: [{ name: 'value', material: 'figure' as const, maxChars: 24, required: true }],
  variants: ['default'],
  beats: [{ name: 'land', anchor: 'number-spoken' as const, timing: 'moderate' as const, holdSec: 1 }],
};

describe('buildEpisodeCompositionProps', () => {
  it('[REQ-video-016.S1] computes deterministic 30fps frame ranges from cuts and narration', () => {
    const props = buildEpisodeCompositionProps({
      chapters: [
        {
          order: 1,
          audioRef: '/media/episodes/ep_1/ch_1.wav',
          durationSec: 2.2,
          words: [
            { text: 'Debt', startSec: 0, endSec: 0.4 },
            { text: 'rose', startSec: 0.4, endSec: 0.8 },
          ],
        },
      ],
      cuts: [
        {
          cutId: 'cut_1',
          chapterOrder: 1,
          order: 1,
          startSec: 0,
          endSec: 1.2,
          version: MOVE_VERSION,
          use: {
            variant: 'default',
            fills: [{ slot: 'value', kind: 'figure', text: '$639B', refs: [] }],
            anchors: [{ beat: 'land', wordIndex: 0 }],
          },
        },
        {
          cutId: 'cut_2',
          chapterOrder: 1,
          order: 2,
          startSec: 1.2,
          endSec: 2.2,
          version: MOVE_VERSION,
          use: {
            variant: 'default',
            fills: [{ slot: 'value', kind: 'figure', text: '$3.4B', refs: [] }],
            anchors: [{ beat: 'land', wordIndex: 1 }],
          },
        },
      ],
    });

    expect(props).not.toBeNull();
    expect(props!.fps).toBe(30);
    expect(props!.durationInFrames).toBe(66);
    expect(props!.cuts.map((c) => [c.cutId, c.startFrame, c.durationFrames])).toEqual([
      ['cut_1', 0, 36],
      ['cut_2', 36, 30],
    ]);
    expect(props!.chapters[0]).toEqual({
      order: 1,
      audioRef: '/media/episodes/ep_1/ch_1.wav',
      startFrame: 0,
      words: [
        { text: 'Debt', startFrame: 0 },
        { text: 'rose', startFrame: 12 },
      ],
    });
  });

  it('[REQ-video-016.S1] returns null when cutRenders is null or cuts are empty', () => {
    const base = {
      chapters: [],
      cuts: [],
    };
    expect(buildEpisodeCompositionProps({ ...base, cutRenders: null })).toBeNull();
    expect(buildEpisodeCompositionProps(base)).toBeNull();
  });
});
