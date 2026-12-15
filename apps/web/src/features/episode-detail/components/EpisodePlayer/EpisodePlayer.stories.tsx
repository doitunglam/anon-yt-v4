import { expect, within } from 'storybook/test';
import preview from '../../../../../.storybook/preview';
import { EpisodePlayer } from '../../components/EpisodePlayer';

/**
 * UI layer (docs/testing-guide.md §6) for REQ-video-016.S2: one story per player state (a multi-cut
 * 30 fps episode at frame 0, the same composition paused mid `cut_2` on its fill and beat marker,
 * and a minimal single-cut episode that falls back to 640×360).
 *
 * Every story mounts the real `@remotion/player` over the fixed `EpisodeComposition`, so the
 * assertions run against the DOM the browser actually paints — the composition is a component, not
 * agent-written code (REQ-video-016 N2).
 */

/** A move version with one required `figure` slot and one `land` beat anchored to the narration. */
const MOVE_VERSION = {
  slots: [{ name: 'value', material: 'figure' as const, maxChars: 24, required: true }],
  variants: ['default'],
  beats: [{ name: 'land', anchor: 'number-spoken', timing: 'moderate' as const, holdSec: 1.0 }],
};

/** A `cut_1` that fills the first 36 frames with `$639B`. */
const CUT_1 = {
  cutId: 'cut_1',
  startFrame: 0,
  durationFrames: 36,
  version: MOVE_VERSION,
  use: {
    variant: 'default',
    fills: [{ slot: 'value', kind: 'figure', text: '$639B', refs: [] }],
    anchors: [{ beat: 'land', wordIndex: 1 }],
  },
};

/** A `cut_2` at frame 36 that fills 30 frames with `$3.4B` and its `land` beat at word 3. */
const CUT_2 = {
  cutId: 'cut_2',
  startFrame: 36,
  durationFrames: 30,
  version: MOVE_VERSION,
  use: {
    variant: 'default',
    fills: [{ slot: 'value', kind: 'figure', text: '$3.4B', refs: [] }],
    anchors: [{ beat: 'land', wordIndex: 3 }],
  },
};

/** The 30 fps `EpisodeCompositionProps` the API returns for `ep_1` (66 frames over two cuts). */
const MULTI_CUT_PROPS: Record<string, unknown> = {
  fps: 30,
  width: 640,
  height: 360,
  durationInFrames: 66,
  chapters: [
    {
      order: 1,
      audioRef: null,
      startFrame: 0,
      words: [
        { text: 'Lehman', startFrame: 0 },
        { text: 'froze', startFrame: 12 },
        { text: 'overnight', startFrame: 24 },
      ],
    },
  ],
  cuts: [CUT_1, CUT_2],
};

/** A minimal one-cut, 30-frame episode with no explicit width/height, so the 640×360 fallback runs. */
const SINGLE_CUT_PROPS: Record<string, unknown> = {
  fps: 30,
  durationInFrames: 30,
  chapters: [{ order: 1, audioRef: null, startFrame: 0, words: [{ text: 'One', startFrame: 0 }] }],
  cuts: [
    {
      cutId: 'cut_1',
      startFrame: 0,
      durationFrames: 30,
      version: MOVE_VERSION,
      use: {
        variant: 'default',
        fills: [{ slot: 'value', kind: 'figure', text: '1 in 3', refs: [] }],
        anchors: [{ beat: 'land', wordIndex: 0 }],
      },
    },
  ],
};

/** The beats the composition paints, as its `data-beat` elements. */
function beats(canvasElement: HTMLElement): Element[] {
  return [...canvasElement.querySelectorAll('[data-beat]')];
}

const meta = preview.meta({
  title: 'Features/EpisodePlayer',
  component: EpisodePlayer,
  args: { props: MULTI_CUT_PROPS },
});

/**
 * [REQ-video-016.S2] A multi-cut 30 fps episode at frame 0: the panel heading, the player root and
 * the first cut's fill paint, and the second cut is not on screen yet.
 */
export const DefaultMultiCutEpisode = meta.story({
  name: '[REQ-video-016.S2] Default multi-cut episode',
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the preview panel mounts the Remotion player root', async () => {
      const panel = canvas.getByTestId('episode-player');
      await expect(
        within(panel).getByRole('heading', { name: 'Episode preview' }),
      ).toBeInTheDocument();
      await expect(panel.querySelector('.__remotion-player')).not.toBeNull();
    });

    await step('frame 0 paints cut_1 only, with its fill and its beat marker', async () => {
      await expect(await canvas.findByText('$639B')).toBeInTheDocument();
      await expect(canvas.queryByText('$3.4B')).toBeNull();
      await expect(beats(canvasElement)).toHaveLength(1);
      await expect(beats(canvasElement)[0]).toHaveAttribute('data-beat', 'land');
      await expect(canvas.getByText('cut cut_1 — default')).toBeInTheDocument();
    });
  },
});

/**
 * [REQ-video-016.S2] The same episode rendered at `initialFrame={50}`, inside `cut_2`
 * (`startFrame: 36`): its `$3.4B` fill and `data-beat="land"` marker are the painted ones.
 */
export const MidCutWithFillAndBeatMarker = meta.story({
  name: '[REQ-video-016.S2] Mid-cut with fill and beat marker',
  args: { props: MULTI_CUT_PROPS, initialFrame: 50 },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('cut_2 is the active sequence at frame 50', async () => {
      await expect(await canvas.findByText('$3.4B')).toBeInTheDocument();
      await expect(canvas.queryByText('$639B')).toBeNull();
      await expect(canvas.getByText('cut cut_2 — default')).toBeInTheDocument();
    });

    await step('the beat marker inside the fixed composition is the land beat', async () => {
      await expect(beats(canvasElement)).toHaveLength(1);
      await expect(beats(canvasElement)[0]).toHaveAttribute('data-beat', 'land');
      await expect(await canvas.findByText('land (0–48f)')).toBeInTheDocument();
    });
  },
});

/**
 * [REQ-video-016.S2] A minimal one-cut 30-frame composition with no width/height in its props: the
 * player falls back to 640×360, mounts cleanly and paints the cut's single fill.
 */
export const SingleCutMinimalProps = meta.story({
  name: '[REQ-video-016.S2] Single cut minimal props',
  args: { props: SINGLE_CUT_PROPS },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the player mounts and paints the only cut', async () => {
      const panel = canvas.getByTestId('episode-player');
      await expect(panel.querySelector('.__remotion-player')).not.toBeNull();
      await expect(await canvas.findByText('1 in 3')).toBeInTheDocument();
      await expect(canvas.getByText('cut cut_1 — default')).toBeInTheDocument();
    });

    await step('the 30-frame composition has exactly one beat marker', async () => {
      await expect(canvas.queryByRole('alert')).toBeNull();
      await expect(beats(canvasElement)).toHaveLength(1);
      await expect(canvas.getByText('land (0–48f)')).toBeInTheDocument();
    });
  },
});
