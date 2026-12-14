import type { MoveDetail, MoveUse } from '@aio/contract';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ApiProvider } from '../../../../shared/api';
import { TID, ToastProvider, theme } from '../../../../shared/ui';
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

describe('Playbook detail Studio desk interactions', () => {
  it('[REQ-playbook-ui-003.S1] shows separate lifecycle and proposed build status', async () => {
    const { client } = createMockApiClient({
      playbookGetMove: async () =>
        makeDefaultMoveDetail({
          name: 'Number Lands',
          versions: [makeDefaultMoveVersionDetail({ status: 'proposed', buildStatus: 'idle' })],
        }),
      playbookListMoveUses: async () => [],
    });
    renderPlaybookDetail('move_1', client);
    expect(
      await screen.findByRole('heading', { name: 'Number Lands', level: 1 }),
    ).toBeInTheDocument();
    expect(screen.getByTestId(TID.entityStatusBadge)).toHaveTextContent('Proposed');
    expect(screen.getByTestId(TID.moveBuildStatusBadge)).toHaveTextContent('Idle');
  });

  it('[REQ-playbook-ui-003.S2] orders versions newest first and scopes the checklist', async () => {
    const user = userEvent.setup();
    const { client } = createMockApiClient({
      playbookGetMove: async () =>
        makeDefaultMoveDetail({
          activeVersionId: 'mv_2',
          versions: [
            makeDefaultMoveVersionDetail({
              id: 'mv_2',
              versionNumber: 2,
              status: 'proposed',
              buildStatus: 'idle',
              reviewRun: null,
            }),
            makeDefaultMoveVersionDetail({
              id: 'mv_1',
              versionNumber: 1,
              status: 'approved',
              buildStatus: 'ready',
              reviewRun: {
                passed: true,
                rounds: [
                  {
                    round: 1,
                    allPassed: true,
                    checks: [
                      { criterion: 'Earlier version check', passed: true, note: 'Verified' },
                    ],
                  },
                ],
              },
            }),
          ],
        }),
      playbookListMoveUses: async () => [],
    });
    renderPlaybookDetail('move_1', client);
    const version = await screen.findByRole('combobox', { name: 'Version' });
    expect(screen.queryByText('Earlier version check')).not.toBeInTheDocument();
    await user.click(version);
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'v2 (Proposed)',
      'v1 (Approved)',
    ]);
    await user.click(screen.getByRole('option', { name: 'v1 (Approved)' }));
    expect(await screen.findByText('Earlier version check')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reject' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Build version' })).not.toBeInTheDocument();
  });

  it('[REQ-playbook-ui-003.S3] confirms rejection in place before sending a request', async () => {
    const user = userEvent.setup();
    const { client, spies } = createMockApiClient({
      playbookGetMove: async () =>
        makeDefaultMoveDetail({
          versions: [
            makeDefaultMoveVersionDetail({ id: 'mv_1', status: 'proposed', buildStatus: 'idle' }),
          ],
        }),
      playbookListMoveUses: async () => [],
    });
    renderPlaybookDetail('move_1', client);
    await user.click(await screen.findByRole('button', { name: 'Reject' }));
    expect(spies.playbookRejectVersion).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm reject' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(spies.playbookRejectVersion).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Reject' }));
    await user.click(screen.getByRole('button', { name: 'Confirm reject' }));
    await waitFor(() =>
      expect(spies.playbookRejectVersion).toHaveBeenCalledWith({ versionId: 'mv_1' }),
    );
  });

  it('[REQ-playbook-ui-004.S1] omits activity for an idle proposed version', async () => {
    const { client } = createMockApiClient({
      playbookGetMove: async () =>
        makeDefaultMoveDetail({
          versions: [makeDefaultMoveVersionDetail({ status: 'proposed', buildStatus: 'idle' })],
        }),
      playbookListMoveUses: async () => [],
    });
    renderPlaybookDetail('move_1', client);
    await screen.findByRole('heading', { name: 'Number Lands' });
    expect(screen.queryByRole('region', { name: 'Build activity' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Build version' })).toBeInTheDocument();
  });

  it('[REQ-playbook-ui-004.S3] derives exhausted review from review rounds despite misleading failure text', async () => {
    const { client } = createMockApiClient({
      playbookGetMove: async () =>
        makeDefaultMoveDetail({
          versions: [
            makeDefaultMoveVersionDetail({
              status: 'proposed',
              buildStatus: 'failed',
              failedTask: 'playbook.move.review',
              failedError: 'Model timeout',
              reviewRun: {
                passed: false,
                rounds: [1, 2, 3].map((round) => ({ round, allPassed: false, checks: [] })),
              },
            }),
          ],
        }),
      playbookListMoveUses: async () => [],
    });
    renderPlaybookDetail('move_1', client);
    const activity = await screen.findByRole('region', { name: 'Build activity' });
    expect(within(activity).getByText('playbook.move.review')).toBeInTheDocument();
    expect(within(activity).getByText('Model timeout')).toBeInTheDocument();
    expect(within(activity).queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    expect(within(activity).getByRole('link', { name: 'View failed checks' })).toHaveAttribute(
      'href',
      '#move-checklist',
    );
    expect(within(activity).getByRole('button', { name: 'Revise move' })).toBeInTheDocument();
  });

  it('[REQ-playbook-ui-007.S2] opens move use creation in a dialog with only the specified fields', async () => {
    const user = userEvent.setup();
    const { client, spies } = createMockApiClient({
      playbookGetMove: async () => makeDefaultMoveDetail(),
      playbookListMoveUses: async () => [],
    });
    renderPlaybookDetail('move_1', client);
    const uses = await screen.findByRole('region', { name: 'Move uses' });
    expect(within(uses).queryByRole('textbox', { name: 'Cut ref' })).not.toBeInTheDocument();
    await user.click(within(uses).getByRole('button', { name: 'Add move use' }));
    const dialog = screen.getByRole('dialog', { name: 'Add move use' });
    expect(within(dialog).getByRole('textbox', { name: 'Cut ref' })).toBeInTheDocument();
    expect(within(dialog).getByRole('combobox', { name: 'Variant' })).toBeInTheDocument();
    expect(spies.playbookCreateMoveUse).not.toHaveBeenCalled();
  });

  it('[REQ-playbook-ui-007.S3] keeps a dirty revision draft when Escape is cancelled', async () => {
    const user = userEvent.setup();
    const { client } = createMockApiClient({
      playbookGetMove: async () => makeDefaultMoveDetail(),
      playbookListMoveUses: async () => [],
    });
    renderPlaybookDetail('move_1', client);
    await user.click(await screen.findByRole('button', { name: 'Revise move' }));
    const dialog = screen.getByRole('dialog', { name: 'Revise move' });
    await user.type(
      within(dialog).getByRole('textbox', { name: 'Revision notes' }),
      'Add a compact variant',
    );
    await user.keyboard('{Escape}');
    await user.click(within(dialog).getByRole('button', { name: 'Keep editing' }));
    expect(within(dialog).getByRole('textbox', { name: 'Revision notes' })).toHaveValue(
      'Add a compact variant',
    );
  });
});
