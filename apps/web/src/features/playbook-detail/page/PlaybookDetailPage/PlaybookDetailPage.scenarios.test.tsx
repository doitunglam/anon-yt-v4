import type { MoveDetail, MoveUse } from '@aio/contract';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ApiProvider } from '../../../../shared/api';
import { TID, ToastProvider, UI, theme } from '../../../../shared/ui';
import {
  createControlledEventStream,
  createMockApiClient,
  makeDefaultMoveDetail,
  makeDefaultMoveUse,
  makeDefaultMoveVersionDetail,
} from '../../../../test/mock-api';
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
    <MantineProvider theme={theme}>
      <QueryClientProvider client={queryClient}>
        <ApiProvider client={client}>
          <ToastProvider>
            <PlaybookDetailPage moveId={moveId} />
          </ToastProvider>
        </ApiProvider>
      </QueryClientProvider>
    </MantineProvider>,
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
    await user.click(
      screen.getByRole(UI.moveVersionSelect.role, { name: UI.moveVersionSelect.name }),
    );
    await user.click(screen.getByRole('option', { name: 'v1 (Proposed)' }));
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
      expect(screen.queryByText(/Foreign event/i)).not.toBeInTheDocument();
      expect(spies.playbookGetMove.mock.calls.length).toBeGreaterThan(getCallsBefore);
    });
    stream2.finish();
  });

  it('[REQ-playbook-ui-004.S4] shows reconnecting indicator on drop, drops duplicate seq, and ignores foreign runId', async () => {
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
        if (streamCalls === 1) return stream1.iterable;
        if (streamCalls === 2) throw new Error('Stream dropped');
        return stream2.iterable;
      },
    });

    renderPlaybookDetail('move_1', client);
    await waitFor(() => expect(spies.playbookMoveEvents).toHaveBeenCalledTimes(1));

    stream1.push({
      type: 'step',
      runId: 'run_pb_1',
      seq: 1,
      traceId: 't1',
      ts: '2026-11-29T10:00:01Z',
      node: 'playbook.move.draft',
      detail: 'Drafting move',
    });
    expect(await screen.findByText(/playbook\.move\.draft/i)).toBeInTheDocument();
    stream1.finish();

    expect(
      await screen.findByText(/Reconnecting to live updates/i, {}, { timeout: 3000 }),
    ).toBeInTheDocument();

    await waitFor(() => expect(spies.playbookMoveEvents).toHaveBeenCalledTimes(3), {
      timeout: 5000,
    });
    expect(spies.playbookMoveEvents.mock.calls[2]?.[0]).toEqual({
      versionId: 'mv_1',
      afterSeq: 1,
    });

    // Duplicate seq 1 must not render a second step
    stream2.push({
      type: 'step',
      runId: 'run_pb_1',
      seq: 1,
      traceId: 't1',
      ts: '2026-11-29T10:00:01Z',
      node: 'playbook.move.draft',
      detail: 'Drafting move',
    });
    stream2.push({
      type: 'step',
      runId: 'run_pb_1',
      seq: 2,
      traceId: 't1',
      ts: '2026-11-29T10:00:02Z',
      node: 'playbook.move.measure',
      detail: 'Measuring timing',
    });
    expect(await screen.findByText(/playbook\.move\.measure/i)).toBeInTheDocument();
    expect(screen.getAllByTestId(TID.moveActivityStep)).toHaveLength(2);
    stream2.finish();
  });

  it('[REQ-playbook-ui-004.S5] async Approve survives replayed awaiting_approval without premature Approved', async () => {
    const user = userEvent.setup();
    const stream = createControlledEventStream();

    let current: MoveDetail = makeDefaultMoveDetail({
      id: 'move_1',
      name: 'Number Lands',
      versions: [
        makeDefaultMoveVersionDetail({
          id: 'mv_1',
          versionNumber: 1,
          status: 'proposed',
          buildStatus: 'ready',
          activeRunId: 'run_pb_1',
          reviewRun: { passed: true, rounds: [{ round: 1, allPassed: true, checks: [] }] },
        }),
      ],
    });

    const { client, spies } = createMockApiClient({
      playbookGetMove: async () => current,
      playbookListMoveUses: async () => [],
      playbookApproveVersion: async () => {
        current = {
          ...current,
          versions: [{ ...current.versions[0]!, status: 'proposed', buildStatus: 'building' }],
        };
        return { ok: true, runId: 'run_pb_1', status: 'proposed' };
      },
      playbookMoveEvents: async () => stream.iterable,
    });

    renderPlaybookDetail('move_1', client);
    await user.click(
      await screen.findByRole(UI.approveMoveButton.role, { name: UI.approveMoveButton.name }),
    );
    await waitFor(() => expect(spies.playbookMoveEvents).toHaveBeenCalled());

    expect(screen.getByTestId(TID.entityStatusBadge)).toHaveTextContent('Proposed');

    // Replayed awaiting_approval while still building must not freeze live updates
    stream.push({
      type: 'awaiting_approval',
      runId: 'run_pb_1',
      seq: 3,
      traceId: 't1',
      ts: '2026-11-29T10:00:03Z',
      prompt: 'Approve playbook move version',
    });
    stream.push({
      type: 'resumed',
      runId: 'run_pb_1',
      seq: 4,
      traceId: 't1',
      ts: '2026-11-29T10:00:04Z',
      approved: true,
    });
    stream.push({
      type: 'step',
      runId: 'run_pb_1',
      seq: 5,
      traceId: 't1',
      ts: '2026-11-29T10:00:05Z',
      node: 'playbook.move.finalize',
      detail: 'Finalizing',
    });
    expect(await screen.findByText(/playbook\.move\.finalize/i)).toBeInTheDocument();

    current = {
      ...current,
      versions: [{ ...current.versions[0]!, status: 'approved', buildStatus: 'ready' }],
    };
    stream.push({
      type: 'completed',
      runId: 'run_pb_1',
      seq: 6,
      traceId: 't1',
      ts: '2026-11-29T10:00:06Z',
    });
    stream.finish();

    await waitFor(() => {
      expect(screen.getByTestId(TID.entityStatusBadge)).toHaveTextContent('Approved');
    });
    expect(screen.queryByTestId(TID.moveActivity)).not.toBeInTheDocument();
  });

  it('[REQ-playbook-ui-004.S6] global pending lock disables every move action control while mutation is in flight', async () => {
    const user = userEvent.setup();
    let resolveApprove!: () => void;

    const { client, spies } = createMockApiClient({
      playbookGetMove: async () =>
        makeDefaultMoveDetail({
          versions: [
            makeDefaultMoveVersionDetail({
              id: 'mv_1',
              status: 'proposed',
              buildStatus: 'ready',
              reviewRun: { passed: true, rounds: [{ round: 1, allPassed: true, checks: [] }] },
            }),
          ],
        }),
      playbookListMoveUses: async () => [],
      playbookApproveVersion: async () => {
        await new Promise<void>((res) => {
          resolveApprove = res;
        });
        return { ok: true, runId: 'run_pb_1', status: 'proposed' };
      },
    });

    renderPlaybookDetail('move_1', client);
    const approveBtn = await screen.findByRole(UI.approveMoveButton.role, {
      name: UI.approveMoveButton.name,
    });
    await user.click(approveBtn);

    expect(approveBtn).toBeDisabled();
    expect(
      screen.getByRole(UI.rejectMoveButton.role, { name: UI.rejectMoveButton.name }),
    ).toBeDisabled();
    expect(
      screen.getByRole(UI.reviseMoveButton.role, { name: UI.reviseMoveButton.name }),
    ).toBeDisabled();
    expect(
      screen.getByRole(UI.addMoveUseButton.role, { name: UI.addMoveUseButton.name }),
    ).toBeDisabled();

    await user.click(
      screen.getByRole(UI.rejectMoveButton.role, { name: UI.rejectMoveButton.name }),
    );
    expect(spies.playbookRejectVersion).not.toHaveBeenCalled();

    resolveApprove();
  });

  it('[REQ-playbook-ui-004.S7] confirmed action separates follow-up refresh failure from action success toast', async () => {
    const user = userEvent.setup();
    let getCount = 0;

    const { client } = createMockApiClient({
      playbookGetMove: async () => {
        getCount += 1;
        if (getCount > 1) {
          throw new Error('Network down');
        }
        return makeDefaultMoveDetail({
          versions: [
            makeDefaultMoveVersionDetail({
              id: 'mv_1',
              status: 'proposed',
              buildStatus: 'ready',
              reviewRun: { passed: true, rounds: [{ round: 1, allPassed: true, checks: [] }] },
            }),
          ],
        });
      },
      playbookListMoveUses: async () => [],
      playbookApproveVersion: async () => ({ ok: true, runId: 'run_pb_1', status: 'proposed' }),
    });

    renderPlaybookDetail('move_1', client);
    await user.click(
      await screen.findByRole(UI.approveMoveButton.role, { name: UI.approveMoveButton.name }),
    );

    const toast = screen.getByRole(UI.toastRegion.role, { name: '' });
    await waitFor(() => {
      expect(within(toast).getByText('Approval submitted')).toBeInTheDocument();
      expect(within(toast).getByText(/Refresh failed:.*Network down/i)).toBeInTheDocument();
    });
  });
});

// ROOT-FIX playbook round 2 red test for D10:
// PlaybookDetailPage.handleAddMoveUse must invalidate ['playbook', 'uses', ...] so a newly
// recorded MoveUse appears in the Move Uses list from a fresh server response without reload.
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

    const usesSection = await screen.findByRole(UI.moveUsesSection.role, {
      name: UI.moveUsesSection.name,
    });
    expect(within(usesSection).getByText(/No cut uses it yet/i)).toBeInTheDocument();
    expect(spies.playbookListMoveUses).toHaveBeenCalledTimes(1);

    await user.click(
      within(usesSection).getByRole(UI.addMoveUseButton.role, { name: UI.addMoveUseButton.name }),
    );
    const dialog = await screen.findByRole(UI.addMoveUseModal.role, {
      name: UI.addMoveUseModal.name,
    });
    await user.type(
      within(dialog).getByRole(UI.moveUseCutRefInput.role, { name: UI.moveUseCutRefInput.name }),
      'cut_42',
    );
    await user.click(
      within(dialog).getByRole(UI.saveMoveUseButton.role, { name: UI.saveMoveUseButton.name }),
    );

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
