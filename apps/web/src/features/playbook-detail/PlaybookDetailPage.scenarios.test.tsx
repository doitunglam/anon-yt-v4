import type { MoveDetail } from '@aio/contract';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ApiProvider } from '../../shared/api';
import { ToastProvider } from '../../shared/ui/ToastProvider';
import {
  createControlledEventStream,
  createMockApiClient,
  makeDefaultMoveDetail,
  makeDefaultMoveVersionDetail,
} from '../../test/mock-api';
import { PlaybookDetailPage } from './PlaybookDetailPage';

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

describe('PlaybookDetailPage scenario coverage', () => {
  it('[REQ-playbook-014.S4] pending action prevents double-submit, action error refreshes server state, and version switch clears stale live events', async () => {
    const user = userEvent.setup();
    const stream = createControlledEventStream();

    let resolveApprove!: () => void;
    let rejectApprove!: (err: Error) => void;

    const v1Idle = makeDefaultMoveVersionDetail({
      id: 'mv_1',
      versionNumber: 1,
      status: 'proposed',
      buildStatus: 'idle',
      activeRunId: null,
    });
    const v2Building = makeDefaultMoveVersionDetail({
      id: 'mv_2',
      versionNumber: 2,
      status: 'proposed',
      buildStatus: 'building',
      activeRunId: 'run_pb_2',
    });

    let current: MoveDetail = makeDefaultMoveDetail({
      id: 'move_1',
      name: 'Number Lands',
      activeVersionId: 'mv_2',
      versions: [v2Building, v1Idle],
    });

    const { client, spies } = createMockApiClient({
      playbookGetMove: async () => current,
      playbookListMoveUses: async () => [],
      playbookMoveEvents: async () => stream.iterable,
      playbookApproveVersion: async () => {
        await new Promise<void>((res, rej) => {
          resolveApprove = res;
          rejectApprove = rej;
        });
        return { ok: true, runId: 'run_pb_1', status: 'proposed' };
      },
    });

    renderPlaybookDetail('move_1', client);
    expect(await screen.findByText('Number Lands')).toBeInTheDocument();

    // Push a live SSE step event while v2 is building
    await waitFor(() => {
      expect(spies.playbookMoveEvents).toHaveBeenCalled();
    });
    stream.push({
      type: 'step',
      runId: 'run_pb_2',
      seq: 2,
      traceId: 't1',
      ts: '2026-11-29T10:00:02Z',
      node: 'playbook.move.draft',
      detail: 'Round 1',
    });
    expect(await screen.findByText(/playbook\.move\.draft/i)).toBeInTheDocument();

    // Switch to v1 (idle): stale live events from v2 must be cleared!
    await user.click(screen.getByRole('button', { name: 'v1' }));
    await waitFor(() => {
      expect(screen.queryByText(/playbook\.move\.draft/i)).not.toBeInTheDocument();
    });

    // Now test double-submit prevention & CONFLICT refresh on a ready version
    current = makeDefaultMoveDetail({
      id: 'move_1',
      name: 'Number Lands',
      activeVersionId: 'mv_1',
      versions: [
        makeDefaultMoveVersionDetail({
          id: 'mv_1',
          versionNumber: 1,
          status: 'proposed',
          buildStatus: 'ready',
          activeRunId: 'run_pb_1',
          reviewRun: {
            passed: true,
            rounds: [{ round: 1, allPassed: true, checks: [] }],
          },
        }),
      ],
    });
    // Force refetch by clicking v1 again or re-mounting with ready state
    const { unmount } = renderPlaybookDetail('move_1', client);
    const approveButtons = await screen.findAllByRole('button', { name: /^Approve$/i });
    const approveBtn = approveButtons[approveButtons.length - 1]!;

    // Click Approve twice while pending -> only 1 call, button disabled
    await user.click(approveBtn);
    expect(approveBtn).toBeDisabled();
    await user.click(approveBtn);
    expect(spies.playbookApproveVersion).toHaveBeenCalledTimes(1);

    // Server had actually rejected mv_1 meanwhile; approve fails with CONFLICT
    current = makeDefaultMoveDetail({
      id: 'move_1',
      name: 'Number Lands',
      activeVersionId: null,
      versions: [
        makeDefaultMoveVersionDetail({
          id: 'mv_1',
          versionNumber: 1,
          status: 'rejected',
          buildStatus: 'idle',
          activeRunId: 'run_pb_1',
        }),
      ],
    });
    const getCallsBeforeError = spies.playbookGetMove.mock.calls.length;
    rejectApprove(new Error('CONFLICT: version was rejected'));

    // After action error, page must re-read playbook.getMove and display server's Rejected state
    await waitFor(() => {
      expect(spies.playbookGetMove.mock.calls.length).toBeGreaterThan(getCallsBeforeError);
    });
    expect(await screen.findByText('Rejected')).toBeInTheDocument();

    void resolveApprove;
    unmount();
  });

  it('[REQ-playbook-014.S5] dropped SSE stream reconnects from afterSeq and ignores events from another runId', async () => {
    const stream1 = createControlledEventStream();
    const stream2 = createControlledEventStream();
    let streamCalls = 0;

    const buildingMove = makeDefaultMoveDetail({
      id: 'move_1',
      name: 'Number Lands',
      activeVersionId: 'mv_1',
      versions: [
        makeDefaultMoveVersionDetail({
          id: 'mv_1',
          versionNumber: 1,
          status: 'proposed',
          buildStatus: 'building',
          activeRunId: 'run_pb_1',
        }),
      ],
    });

    const { client, spies } = createMockApiClient({
      playbookGetMove: async () => buildingMove,
      playbookListMoveUses: async () => [],
      playbookMoveEvents: async () => {
        streamCalls += 1;
        return streamCalls === 1 ? stream1.iterable : stream2.iterable;
      },
    });

    renderPlaybookDetail('move_1', client);
    await waitFor(() => expect(spies.playbookMoveEvents).toHaveBeenCalledTimes(1));

    // Deliver seq 2 on stream1, then drop stream1 before any terminal event
    stream1.push({
      type: 'step',
      runId: 'run_pb_1',
      seq: 2,
      traceId: 't1',
      ts: '2026-11-29T10:00:02Z',
      node: 'playbook.move.draft',
      detail: 'Round 1',
    });
    expect(await screen.findByText(/playbook\.move\.draft/i)).toBeInTheDocument();
    stream1.finish();

    // Must reconnect with afterSeq: 2
    await waitFor(
      () => {
        expect(spies.playbookMoveEvents).toHaveBeenCalledTimes(2);
      },
      { timeout: 3000 },
    );
    expect(spies.playbookMoveEvents.mock.calls[1]?.[0]).toEqual({
      versionId: 'mv_1',
      afterSeq: 2,
    });

    // Event from another runId must be ignored in live steps and trigger a getMove re-read
    const getCallsBefore = spies.playbookGetMove.mock.calls.length;
    stream2.push({
      type: 'step',
      runId: 'run_other',
      seq: 3,
      traceId: 't_other',
      ts: '2026-11-29T10:00:03Z',
      node: 'playbook.move.review',
      detail: 'Foreign event',
    });

    await waitFor(() => {
      expect(spies.playbookGetMove.mock.calls.length).toBeGreaterThan(getCallsBefore);
    });
    expect(screen.queryByText(/Foreign event/i)).not.toBeInTheDocument();
    stream2.finish();
  });
});
