import type { MoveUse } from '@aio/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ApiProvider } from '../../shared/api';
import { ToastProvider } from '../../shared/ui/ToastProvider';
import {
  createMockApiClient,
  makeDefaultMoveDetail,
  makeDefaultMoveUse,
} from '../../test/mock-api';
import { PlaybookDetailPage } from './PlaybookDetailPage';

// ROOT-FIX playbook round 2 red test for D10:
// PlaybookDetailPage.handleAddMoveUse must invalidate ['playbook', 'uses', ...] so a newly
// recorded MoveUse appears in the Move Uses list from a fresh server response without reload.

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
    <div data-testid="remotion-player" data-fps={fps} data-duration-in-frames={durationInFrames}>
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

function renderPlaybookDetail(
  moveId: string,
  client: ReturnType<typeof createMockApiClient>['client'],
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <ApiProvider client={client}>
        <ToastProvider>
          <PlaybookDetailPage moveId={moveId} />
        </ToastProvider>
      </ApiProvider>
    </QueryClientProvider>,
  );
}

describe('PlaybookDetailPage round-2 root-fix red test (D10)', () => {
  it('[REQ-playbook-014.S3] (D10) recording a MoveUse invalidates playbook uses query and renders the new cutRef without reload', async () => {
    const user = userEvent.setup();
    const uses: MoveUse[] = [];

    const { client, spies } = createMockApiClient({
      playbookGetMove: async () => makeDefaultMoveDetail(),
      // Return a fresh array snapshot each call (like a real HTTP/JSON API), never mutating the cached array
      playbookListMoveUses: async () => [...uses],
      playbookCreateMoveUse: async (input) => {
        const created = makeDefaultMoveUse({
          id: 'mu_r2_42',
          moveVersionId: input.moveVersionId,
          cutRef: input.cutRef,
          variant: input.variant,
          fills: input.fills,
          anchors: input.anchors,
        });
        uses.push(created);
        return created;
      },
    });

    renderPlaybookDetail('move_1', client);

    const usesSection = await screen.findByRole('region', { name: /Move Uses/i });
    expect(within(usesSection).getByText(/No cut uses it yet/i)).toBeInTheDocument();
    expect(spies.playbookListMoveUses).toHaveBeenCalledTimes(1);

    await user.type(within(usesSection).getByLabelText(/Cut Ref/i), 'cut_42');
    await user.click(within(usesSection).getByRole('button', { name: /Add Move Use/i }));

    await waitFor(() => {
      expect(spies.playbookCreateMoveUse).toHaveBeenCalledTimes(1);
    });

    // Must invalidate ['playbook', 'uses', ...] so listMoveUses is refetched and cut_42 renders in the list
    await waitFor(() => {
      expect(spies.playbookListMoveUses.mock.calls.length).toBeGreaterThanOrEqual(2);
    });
    expect(await within(usesSection).findByText('cut_42')).toBeInTheDocument();
  });
});
