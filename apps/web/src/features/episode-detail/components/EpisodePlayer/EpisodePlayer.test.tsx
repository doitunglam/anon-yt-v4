import { MantineProvider } from '@mantine/core';
import { MovePreviewComposition } from '@aio/video';
import { Player } from '@remotion/player';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { useCurrentFrame } from 'remotion';
import { describe, expect, it, vi } from 'vitest';
import { TID, UI, theme } from '../../../../shared/ui';
import { makeDefaultEpisodeComposition } from '../../../../test/video-fixtures';
import { EpisodePlayer } from './EpisodePlayer';

// The real `<Audio>` leaves nothing readable in jsdom, so this stand-in reports which source is
// mounted and the frame it sees, which is what decides when a voice is heard.
vi.mock('remotion', async (importOriginal) => ({
  ...(await importOriginal<typeof import('remotion')>()),
  Audio: ({ src }: { src: string }) => (
    <span data-testid="chapter-audio" data-src={src} data-frame={useCurrentFrame()} />
  ),
}));

function renderWithMantine(ui: ReactNode) {
  return render(<MantineProvider theme={theme}>{ui}</MantineProvider>);
}

const MULTI_CUT_PROPS = {
  ...makeDefaultEpisodeComposition({ durationInFrames: 66 }),
  width: 640,
  height: 360,
  cuts: [
    {
      cutId: 'cut_1',
      startFrame: 0,
      durationFrames: 36,
      version: {
        slots: [{ name: 'value', material: 'figure' as const, maxChars: 24, required: true }],
        variants: ['default'],
        beats: [{ name: 'land', anchor: 'number-spoken' as const, timing: 'moderate' as const, holdSec: 1 }],
      },
      use: {
        variant: 'default',
        fills: [{ slot: 'value', kind: 'figure', text: '$639B', refs: [] }],
        anchors: [{ beat: 'land', wordIndex: 1 }],
      },
    },
    {
      cutId: 'cut_2',
      startFrame: 36,
      durationFrames: 30,
      version: {
        slots: [{ name: 'value', material: 'figure' as const, maxChars: 24, required: true }],
        variants: ['default'],
        beats: [{ name: 'land', anchor: 'number-spoken' as const, timing: 'moderate' as const, holdSec: 1 }],
      },
      use: {
        variant: 'default',
        fills: [{ slot: 'value', kind: 'figure', text: '$3.4B', refs: [] }],
        anchors: [{ beat: 'land', wordIndex: 3 }],
      },
    },
  ],
};

describe('EpisodePlayer & @aio/video readiness contract', () => {
  it('[REQ-video-016.S2] [REQ-video-ui-007.S1] renders Episode preview region, data-preview-frame/buffering, click-only About episode preview, and painted EpisodeComposition at frame 0 and initialFrame 50', async () => {
    const user = userEvent.setup();
    const { container, rerender } = renderWithMantine(<EpisodePlayer props={MULTI_CUT_PROPS} />);

    // Named Episode preview region with click-only InfoTip and zero inline explainer
    const region = screen.getByRole(UI.episodePreviewSection.role, {
      name: UI.episodePreviewSection.name,
    });
    expect(region).toBeInTheDocument();
    const infoButton = screen.getByRole(UI.episodePreviewInfoButton.role, {
      name: UI.episodePreviewInfoButton.name,
    });
    expect(infoButton).toBeInTheDocument();
    expect(document.activeElement).toBe(document.body);

    // Frame readiness attributes
    const frame = screen.getByTestId(TID.episodePlayerFrame);
    expect(frame).toHaveAttribute('data-preview-frame');
    expect(frame).toHaveAttribute('data-preview-buffering', 'false');

    // EpisodeComposition paints frame 0 and sets data-preview-painted="true"
    await waitFor(() => {
      const composition = container.querySelector('[data-preview-composition]');
      expect(composition).not.toBeNull();
      expect(composition).toHaveAttribute('data-preview-content');
      expect(composition).toHaveAttribute('data-preview-painted', 'true');
    });
    expect(screen.getByText('$639B')).toBeInTheDocument();
    expect(container.querySelector('[data-beat="land"]')).not.toBeNull();

    // Hovering (i) opens nothing; click opens Popover; Escape closes and returns focus
    await user.hover(infoButton);
    expect(screen.queryByTestId(TID.infoTipPopover)).toBeNull();
    await user.click(infoButton);
    expect(await screen.findByTestId(TID.infoTipPopover)).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByTestId(TID.infoTipPopover)).toBeNull();
    });
    expect(document.activeElement).toBe(infoButton);

    // Non-zero initialFrame=50 renders cut_2 ($3.4B) and still sets data-preview-painted="true"
    rerender(
      <MantineProvider theme={theme}>
        <EpisodePlayer props={MULTI_CUT_PROPS} initialFrame={50} />
      </MantineProvider>,
    );
    await waitFor(() => {
      expect(screen.getByText('$3.4B')).toBeInTheDocument();
      const composition = container.querySelector('[data-preview-composition]');
      expect(composition).toHaveAttribute('data-preview-painted', 'true');
    });
    expect(container.querySelector('[data-beat="land"]')).not.toBeNull();
  });

  it('[REQ-video-ui-007.S1] MovePreviewComposition in @aio/video preserves data-preview-composition, data-preview-content, and data-preview-painted="true"', async () => {
    const { container } = renderWithMantine(
      <div data-preview-frame data-preview-buffering="false">
        <Player
          component={MovePreviewComposition}
          inputProps={{
            moveName: 'Number Lands',
            variant: 'default',
            carries: 'graphic',
            family: 'document',
            slots: [{ name: 'value', material: 'figure', maxChars: 24, required: true }],
            beats: [{ name: 'land', anchor: 'number-spoken', timing: 'moderate', holdSec: 1 }],
            fills: [{ slot: 'value', kind: 'figure', text: '$4.2B', refs: [] }],
          }}
          fps={30}
          durationInFrames={48}
          compositionWidth={1280}
          compositionHeight={720}
          spaceKeyToPlayOrPause={false}
          controls
        />
      </div>,
    );

    await waitFor(() => {
      const composition = container.querySelector('[data-preview-composition]');
      expect(composition).not.toBeNull();
      expect(composition).toHaveAttribute('data-preview-content');
      expect(composition).toHaveAttribute('data-preview-painted', 'true');
    });
    expect(container.querySelector('[data-beat="land"]')).not.toBeNull();
  });

  it("[REQ-video-016.S3] plays each chapter's audio from its own start frame until the next one starts", () => {
    const props = {
      ...MULTI_CUT_PROPS,
      chapters: [
        { order: 1, audioRef: '/media/ch_1.wav', startFrame: 0, words: [] },
        { order: 2, audioRef: '/media/ch_2.wav', startFrame: 36, words: [] },
      ],
    };
    const heardAt = (frame: number) => {
      const { unmount } = renderWithMantine(<EpisodePlayer props={props} initialFrame={frame} />);
      const heard = screen
        .queryAllByTestId('chapter-audio')
        .map((audio) => [audio.getAttribute('data-src'), Number(audio.getAttribute('data-frame'))]);
      unmount();
      return heard;
    };

    expect(heardAt(0)).toEqual([['/media/ch_1.wav', 0]]);
    expect(heardAt(35)).toEqual([['/media/ch_1.wav', 35]]);
    expect(heardAt(36)).toEqual([['/media/ch_2.wav', 0]]);
    expect(heardAt(50)).toEqual([['/media/ch_2.wav', 14]]);
  });

  it("[REQ-video-016.S4] shows only the cut's content, moved by each beat from its anchored word", () => {
    // The second chapter starts at frame 30; its word 1 is spoken 24 frames into the cut.
    const cut = MULTI_CUT_PROPS.cuts[0]!;
    const props = {
      ...MULTI_CUT_PROPS,
      durationInFrames: 90,
      chapters: [
        { order: 1, audioRef: null, startFrame: 0, words: [] },
        {
          order: 2,
          audioRef: null,
          startFrame: 30,
          words: [
            { text: 'Debt', startFrame: 0 },
            { text: 'doubled', startFrame: 24 },
          ],
        },
      ],
      cuts: [{ ...cut, startFrame: 30, durationFrames: 60 }],
    };
    const at = (frame: number) => {
      const { container, unmount } = renderWithMantine(
        <EpisodePlayer props={props} initialFrame={frame} />,
      );
      const composition = container.querySelector('[data-preview-composition]')!;
      const beat = composition.querySelector<HTMLElement>('[data-beat="land"]')!;
      const shown = { text: composition.textContent, opacity: Number(beat.style.opacity) };
      unmount();
      return shown;
    };

    // Only the fill: no cut id, variant, family, frame counter, beat name or frame range.
    expect(at(30)).toEqual({ text: '$639B', opacity: 0.4 });
    expect(at(54)).toEqual({ text: '$639B', opacity: 0.4 });
    expect(at(72)).toEqual({ text: '$639B', opacity: 1 });
  });
});
