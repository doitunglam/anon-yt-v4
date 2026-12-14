import type { MoveDetail, MoveUse } from '@aio/contract';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ApiProvider } from '../../../../shared/api';
import { ToastProvider, studioTheme } from '../../../../shared/ui';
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
    <MantineProvider theme={studioTheme}>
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

describe('PlaybookDetailPage', () => {
  it('[REQ-playbook-014.S1] approves a ready proposed version asynchronously via building + SSE completion without instant approved mock', async () => {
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
          reviewRun: {
            passed: true,
            rounds: [
              {
                round: 1,
                allPassed: true,
                checks: [{ criterion: 'General naming', passed: true, note: 'OK' }],
              },
            ],
          },
        }),
      ],
    });

    const { client, spies } = createMockApiClient({
      playbookGetMove: async () => current,
      playbookListMoveUses: async () => [],
      playbookApproveVersion: async () => {
        // Real API transitions buildStatus to 'building' and enqueues resume; status is still 'proposed' until worker completes
        current = {
          ...current,
          versions: [
            {
              ...current.versions[0]!,
              status: 'proposed',
              buildStatus: 'building',
            },
          ],
        };
        return { ok: true, runId: 'run_pb_1', status: 'proposed' };
      },
      playbookMoveEvents: async () => stream.iterable,
    });

    renderPlaybookDetail('move_1', client);

    expect(await screen.findByText('Number Lands')).toBeInTheDocument();
    expect(screen.getByText(/General naming/i)).toBeInTheDocument();
    expect(screen.getByText(/No cut uses it yet/i)).toBeInTheDocument();

    const approveBtn = screen.getByRole('button', { name: /Approve/i });
    await user.click(approveBtn);

    await waitFor(() => {
      expect(spies.playbookApproveVersion).toHaveBeenCalledWith({ versionId: 'mv_1' });
    });

    // While worker is finalizing, Approve button is gone and SSE stream is subscribed
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /Approve/i })).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(spies.playbookMoveEvents).toHaveBeenCalled();
    });

    // Worker finishes finalize and emits completed over SSE
    current = {
      ...current,
      versions: [
        {
          ...current.versions[0]!,
          status: 'approved',
          buildStatus: 'ready',
        },
      ],
    };
    stream.push({
      type: 'resumed',
      runId: 'run_pb_1',
      seq: 5,
      traceId: 't1',
      ts: '2026-11-29T10:00:05Z',
      approved: true,
    });
    stream.push({
      type: 'completed',
      runId: 'run_pb_1',
      seq: 6,
      traceId: 't1',
      ts: '2026-11-29T10:00:06Z',
    });
    stream.finish();

    expect(await screen.findByText(/Approved/i)).toBeInTheDocument();
  });

  it('[REQ-playbook-014.S2] shows exact failedTask and Retry button on transient failure, and hides Retry on checklist-exhausted failure', async () => {
    const user = userEvent.setup();
    const transientDetail = makeDefaultMoveDetail({
      id: 'move_1',
      versions: [
        makeDefaultMoveVersionDetail({
          id: 'mv_1',
          status: 'proposed',
          buildStatus: 'failed',
          activeRunId: 'run_pb_fail',
          failedTask: 'playbook.move.review',
          failedError: 'Transient model timeout',
          reviewRun: null,
        }),
      ],
    });

    const { client: transientClient, spies } = createMockApiClient({
      playbookGetMove: async () => transientDetail,
      playbookListMoveUses: async () => [],
    });

    const { unmount } = renderPlaybookDetail('move_1', transientClient);

    expect(await screen.findByText(/playbook\.move\.review/i)).toBeInTheDocument();
    const retryBtn = screen.getByRole('button', { name: /Retry/i });
    await user.click(retryBtn);

    await waitFor(() => {
      expect(spies.playbookRetryMoveBuild).toHaveBeenCalledWith({ versionId: 'mv_1' });
    });

    unmount();

    // Now render checklist-exhausted failure: Retry button must be hidden
    const exhaustedDetail = makeDefaultMoveDetail({
      id: 'move_1',
      versions: [
        makeDefaultMoveVersionDetail({
          id: 'mv_1',
          status: 'proposed',
          buildStatus: 'failed',
          activeRunId: 'run_pb_exhausted',
          failedTask: 'playbook.move.review',
          failedError: 'Checklist failed after 3 rounds',
          reviewRun: {
            passed: false,
            rounds: [
              { round: 1, allPassed: false, checks: [] },
              { round: 2, allPassed: false, checks: [] },
              { round: 3, allPassed: false, checks: [] },
            ],
          },
        }),
      ],
    });

    const { client: exhaustedClient } = createMockApiClient({
      playbookGetMove: async () => exhaustedDetail,
      playbookListMoveUses: async () => [],
    });

    renderPlaybookDetail('move_1', exhaustedClient);
    expect(await screen.findByText(/Checklist failed after 3 rounds/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Retry/i })).not.toBeInTheDocument();
  });

  it('[REQ-playbook-014.S3] lists Move Uses and submits a new MoveUse via the form', async () => {
    const user = userEvent.setup();
    const uses: MoveUse[] = [];

    const { client, spies } = createMockApiClient({
      playbookGetMove: async () => makeDefaultMoveDetail(),
      playbookListMoveUses: async () => uses,
      playbookCreateMoveUse: async (input) => {
        const created = makeDefaultMoveUse({
          id: 'mu_created',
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

    expect(await screen.findByText(/No cut uses it yet/i)).toBeInTheDocument();
    const cutInput = screen.getByLabelText(/Cut Ref/i);
    await user.type(cutInput, 'cut_09');

    const addUseBtn = screen.getByRole('button', { name: /Add Move Use|Record Use/i });
    await user.click(addUseBtn);

    await waitFor(() => {
      expect(spies.playbookCreateMoveUse).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByText('cut_09')).toBeInTheDocument();
  });
});
