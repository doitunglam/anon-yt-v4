import { PLAYBOOK_DEFAULTS } from '@aio/contract';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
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

  it('[REQ-playbook-015.S2] renders MoveVersion in @remotion/player at 30fps with data-beat elements, variant switcher, and MoveUse source switcher', async () => {
    const user = userEvent.setup();
    const version = makeDefaultMoveVersionDetail();
    const moveUse = makeDefaultMoveUse({
      id: 'mu_1',
      cutRef: 'cut_01',
      variant: 'compact',
      fills: [
        { slot: 'value', kind: 'figure', text: '$9.8M', refs: ['F2'] },
        { slot: 'label', kind: 'phrase', text: 'Net Margin', refs: [] },
      ],
    });

    const { container } = render(
      <MovePreviewPlayer moveName="Number Lands" version={version} uses={[moveUse]} />,
    );

    const player = screen.getByTestId('remotion-player');
    expect(player).toHaveAttribute('data-fps', '30');
    expect(player).toHaveAttribute('data-duration-in-frames', '96');
    expect(player).toHaveAttribute('data-variant', 'default');
    expect(screen.getByText('$4.2B')).toBeInTheDocument();
    expect(container.querySelector('[data-beat="land"]')).toBeInTheDocument();
    expect(container.querySelector('[data-beat="settle"]')).toBeInTheDocument();

    // Switch variant selector to compact
    const variantSelect = screen.getByLabelText(/Variant/i);
    await user.selectOptions(variantSelect, 'compact');
    expect(screen.getByTestId('remotion-player')).toHaveAttribute('data-variant', 'compact');

    // Switch source selector to recorded MoveUse
    const sourceSelect = screen.getByLabelText(/Preview Source|Move Use/i);
    await user.selectOptions(sourceSelect, 'mu_1');
    expect(screen.getByText('$9.8M')).toBeInTheDocument();
  });
});
