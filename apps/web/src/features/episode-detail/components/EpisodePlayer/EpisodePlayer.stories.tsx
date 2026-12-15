import { expect, userEvent, waitFor, within } from 'storybook/test';
import preview from '../../../../../.storybook/preview';
import { TID, UI } from '../../../../shared/ui';
import { EpisodePlayer } from './EpisodePlayer';

/**
 * UI & Visual layer (docs/testing-guide.md §6) for REQ-video-016.S2 & REQ-video-ui-007.S1:
 * multi-cut 30 fps episode at frame 0, paused mid `cut_2` (`initialFrame={50}`) on its fill and
 * beat marker, and a minimal single-cut episode falling back to 640×360.
 *
 * Every story mounts the real `@remotion/player` over the fixed `EpisodeComposition`, verifying
 * `[data-preview-frame]`, `[data-preview-buffering="false"]`, `[data-preview-composition]`,
 * `[data-preview-painted="true"]`, `[data-beat]`, and click-only `(i)` `About episode preview`.
 */

const MOVE_VERSION = {
  slots: [{ name: 'value', material: 'figure' as const, maxChars: 24, required: true }],
  variants: ['default'],
  beats: [{ name: 'land', anchor: 'number-spoken' as const, timing: 'moderate' as const, holdSec: 1.0 }],
};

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

function beats(canvasElement: HTMLElement): Element[] {
  return [...canvasElement.querySelectorAll('[data-beat]')];
}

const meta = preview.meta({
  title: 'Features/EpisodePlayer',
  component: EpisodePlayer,
  args: { props: MULTI_CUT_PROPS },
});

/**
 * [REQ-video-016.S2][REQ-video-ui-007.S1] A multi-cut 30 fps episode at frame 0: named preview
 * region, readiness attributes, click-only `(i)` explanation, and cut_1 painted.
 */
export const DefaultMultiCutEpisode = meta.story({
  name: '[REQ-video-016.S2][REQ-video-ui-007.S1] Default multi-cut episode',
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the Episode preview region mounts with readiness attributes and info button', async () => {
      const region = canvas.getByRole(UI.episodePreviewSection.role, {
        name: UI.episodePreviewSection.name,
      });
      await expect(region).toBeInTheDocument();
      const frame = within(region).getByTestId(TID.episodePlayerFrame);
      await expect(frame).toHaveAttribute('data-preview-frame');
      await expect(frame).toHaveAttribute('data-preview-buffering', 'false');
      await expect(
        within(region).getByRole(UI.episodePreviewInfoButton.role, {
          name: UI.episodePreviewInfoButton.name,
        }),
      ).toBeInTheDocument();
    });

    await step('frame 0 paints cut_1 and sets data-preview-painted="true"', async () => {
      await expect(await canvas.findByText('$639B')).toBeInTheDocument();
      await expect(canvas.queryByText('$3.4B')).toBeNull();
      await expect(beats(canvasElement)).toHaveLength(1);
      await expect(beats(canvasElement)[0]).toHaveAttribute('data-beat', 'land');
      await expect(canvas.getByText('cut cut_1 — default')).toBeInTheDocument();
      await waitFor(() => {
        const composition = canvasElement.querySelector('[data-preview-composition]');
        expect(composition).not.toBeNull();
        expect(composition).toHaveAttribute('data-preview-content');
        expect(composition).toHaveAttribute('data-preview-painted', 'true');
      });
    });

    await step('About episode preview opens on click and closes on Escape', async () => {
      const infoBtn = canvas.getByRole(UI.episodePreviewInfoButton.role, {
        name: UI.episodePreviewInfoButton.name,
      });
      await userEvent.click(infoBtn);
      await expect(await within(document.body).findByTestId(TID.infoTipPopover)).toBeInTheDocument();
      await userEvent.keyboard('{Escape}');
      await waitFor(() => {
        expect(within(document.body).queryByTestId(TID.infoTipPopover)).toBeNull();
      });
    });
  },
});

/**
 * [REQ-video-016.S2][REQ-video-ui-007.S1] Rendered at `initialFrame={50}`, inside `cut_2`:
 * `$3.4B`, `data-beat="land"`, and `data-preview-painted="true"` all paint cleanly.
 */
export const MidCutWithFillAndBeatMarker = meta.story({
  name: '[REQ-video-016.S2][REQ-video-ui-007.S1] Mid-cut with fill and beat marker',
  args: { props: MULTI_CUT_PROPS, initialFrame: 50 },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('cut_2 is the active sequence at frame 50 with data-preview-painted="true"', async () => {
      await expect(await canvas.findByText('$3.4B')).toBeInTheDocument();
      await expect(canvas.queryByText('$639B')).toBeNull();
      await expect(canvas.getByText('cut cut_2 — default')).toBeInTheDocument();
      await waitFor(() => {
        const composition = canvasElement.querySelector('[data-preview-composition]');
        expect(composition).toHaveAttribute('data-preview-painted', 'true');
      });
    });

    await step('the beat marker inside the fixed composition is the land beat', async () => {
      await expect(beats(canvasElement)).toHaveLength(1);
      await expect(beats(canvasElement)[0]).toHaveAttribute('data-beat', 'land');
      await expect(await canvas.findByText('land (0–48f)')).toBeInTheDocument();
    });
  },
});

/**
 * [REQ-video-016.S2][REQ-video-ui-007.S1] A minimal one-cut 30-frame composition with no explicit
 * width/height falls back to 640×360, mounts cleanly, and sets `data-preview-painted="true"`.
 */
export const SingleCutMinimalProps = meta.story({
  name: '[REQ-video-016.S2][REQ-video-ui-007.S1] Single cut minimal props',
  args: { props: SINGLE_CUT_PROPS },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the player mounts with readiness attributes and paints the only cut', async () => {
      const frame = canvas.getByTestId(TID.episodePlayerFrame);
      await expect(frame).toHaveAttribute('data-preview-frame');
      await expect(frame).toHaveAttribute('data-preview-buffering', 'false');
      await expect(await canvas.findByText('1 in 3')).toBeInTheDocument();
      await expect(canvas.getByText('cut cut_1 — default')).toBeInTheDocument();
      await waitFor(() => {
        const composition = canvasElement.querySelector('[data-preview-composition]');
        expect(composition).toHaveAttribute('data-preview-painted', 'true');
      });
    });

    await step('the 30-frame composition has exactly one beat marker', async () => {
      await expect(canvas.queryByRole('alert')).toBeNull();
      await expect(beats(canvasElement)).toHaveLength(1);
      await expect(canvas.getByText('land (0–48f)')).toBeInTheDocument();
    });
  },
});
