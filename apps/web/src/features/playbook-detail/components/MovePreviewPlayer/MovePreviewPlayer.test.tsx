import { PLAYBOOK_DEFAULTS } from '@aio/contract';
import { MantineProvider } from '@mantine/core';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { UI, theme } from '../../../../shared/ui';
import { makeDefaultMoveUse, makeDefaultMoveVersionDetail } from '../../../../test/mock-api';
import { computeBeatTimeline, computeTotalDurationInFrames } from './MovePreviewComposition';
import { MovePreviewPlayer } from './MovePreviewPlayer';

vi.mock('@remotion/player', () => ({
  Player: ({
    component: Component,
    inputProps,
    fps,
    durationInFrames,
  }: {
    component: React.ComponentType<Record<string, unknown>>;
    inputProps: Record<string, unknown>;
    fps: number;
    durationInFrames: number;
  }) => (
    <div
      data-testid="remotion-player"
      data-fps={fps}
      data-duration-in-frames={durationInFrames}
      data-variant={String(inputProps.variant ?? '')}
    >
      <Component {...inputProps} />
    </div>
  ),
}));

vi.mock('remotion', () => ({
  AbsoluteFill: ({
    children,
    style,
  }: {
    children?: React.ReactNode;
    style?: React.CSSProperties;
  }) => <div style={style}>{children}</div>,
  useCurrentFrame: () => 0,
  useVideoConfig: () => ({ fps: 30, durationInFrames: 90, width: 1280, height: 720 }),
}));

function renderPlayer(ui: React.ReactElement) {
  return render(<MantineProvider theme={theme}>{ui}</MantineProvider>);
}

describe('MovePreviewPlayer & MovePreviewComposition', () => {
  it('[REQ-playbook-015.S1] computes deterministic 30fps beat frames from PLAYBOOK_DEFAULTS.timing and holdSec', () => {
    const beats = [
      { name: 'land', anchor: 'number-spoken' as const, timing: 'moderate' as const, holdSec: 1.5 },
      { name: 'settle', anchor: 'none' as const, timing: 'fast' as const, holdSec: 0.8 },
    ];

    const timeline = computeBeatTimeline(beats, PLAYBOOK_DEFAULTS.fps);
    // moderate = 0.6s -> 18 frames; hold 1.5s -> 45 frames; total 63 frames
    // fast = 0.3s -> 9 frames; hold 0.8s -> 24 frames; total 33 frames
    expect(timeline).toEqual([
      { name: 'land', startFrame: 0, transitionFrames: 18, holdFrames: 45, endFrame: 63 },
      { name: 'settle', startFrame: 63, transitionFrames: 9, holdFrames: 24, endFrame: 96 },
    ]);
    expect(computeTotalDurationInFrames(beats, PLAYBOOK_DEFAULTS.fps)).toBe(96);
  });

  it('[REQ-playbook-015.S2] [REQ-playbook-ui-005.S1] [REQ-playbook-ui-005.S2] renders Mantine Select controls, data-beat markers, no inline explainer, and resets on version switch', async () => {
    const user = userEvent.setup();
    const v1 = makeDefaultMoveVersionDetail({ id: 'mv_1', versionNumber: 1 });
    const v2 = makeDefaultMoveVersionDetail({
      id: 'mv_2',
      versionNumber: 2,
      variants: ['default', 'compact'],
      sample: {
        narrationText: 'Version two sample narration.',
        variant: 'default',
        fills: [
          { slot: 'value', kind: 'figure', text: '$12.4B', refs: ['F3'] },
          { slot: 'label', kind: 'phrase', text: 'Operating Cash Flow', refs: [] },
        ],
        anchors: [{ beat: 'land', wordIndex: 2 }],
      },
    });
    const moveUse = makeDefaultMoveUse({
      id: 'mu_1',
      moveVersionId: 'mv_1',
      cutRef: 'cut_01',
      variant: 'compact',
      fills: [
        { slot: 'value', kind: 'figure', text: '$9.8M', refs: ['F2'] },
        { slot: 'label', kind: 'phrase', text: 'Net Margin', refs: [] },
      ],
    });

    const { container, rerender } = renderPlayer(
      <MovePreviewPlayer moveName="Number Lands" version={v1} uses={[moveUse]} />,
    );

    const player = screen.getByTestId('remotion-player');
    expect(player).toHaveAttribute('data-fps', '30');
    expect(player).toHaveAttribute('data-duration-in-frames', '96');
    expect(player).toHaveAttribute('data-variant', 'default');
    expect(screen.getByText('$4.2B')).toBeInTheDocument();
    expect(container.querySelector('[data-beat="land"]')).toBeInTheDocument();
    expect(container.querySelector('[data-beat="settle"]')).toBeInTheDocument();

    // REQ-playbook-ui-005.S1: no inline frame-count explainer paragraph; info lives in (i) button
    expect(screen.queryByText(/Data-driven composition at 30 fps/i)).not.toBeInTheDocument();
    expect(
      screen.getByRole(UI.movePreviewInfoButton.role, { name: UI.movePreviewInfoButton.name }),
    ).toBeInTheDocument();

    // Switch Variant via Mantine Select combobox
    const variantSelect = screen.getByRole(UI.previewVariantSelect.role, {
      name: UI.previewVariantSelect.name,
    });
    await user.click(variantSelect);
    await user.click(screen.getByRole('option', { name: 'compact' }));
    expect(screen.getByTestId('remotion-player')).toHaveAttribute('data-variant', 'compact');

    // Switch Preview source via Mantine Select combobox
    const sourceSelect = screen.getByRole(UI.previewSourceSelect.role, {
      name: UI.previewSourceSelect.name,
    });
    await user.click(sourceSelect);
    await user.click(screen.getByRole('option', { name: /cut_01/i }));
    expect(screen.getByText('$9.8M')).toBeInTheDocument();

    // Switch version -> resets Preview source to Version sample
    rerender(
      <MantineProvider theme={theme}>
        <MovePreviewPlayer moveName="Number Lands" version={v2} uses={[]} />
      </MantineProvider>,
    );
    expect(screen.getByText('$12.4B')).toBeInTheDocument();
    expect(screen.getByTestId('remotion-player')).toHaveAttribute('data-variant', 'default');
  });

  it('[REQ-playbook-ui-005.S3] renders placeholder slots cleanly when sample is null', () => {
    const version = makeDefaultMoveVersionDetail({
      status: 'proposed',
      buildStatus: 'idle',
      sample: null,
    });

    const { container } = renderPlayer(
      <MovePreviewPlayer moveName="Number Lands" version={version} uses={[]} />,
    );

    expect(screen.getByTestId('remotion-player')).toBeInTheDocument();
    expect(container.querySelector('[data-beat="land"]')).toBeInTheDocument();
    expect(screen.getByText(/value/i)).toBeInTheDocument();
  });
});
