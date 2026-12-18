import { MantineProvider } from '@mantine/core';
import { MovePreviewComposition } from '@aio/video';
import { Player } from '@remotion/player';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { TID, UI, theme } from '../../../../shared/ui';
import { makeDefaultEpisodeComposition } from '../../../../test/video-fixtures';
import { EpisodePlayer } from './EpisodePlayer';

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
});
