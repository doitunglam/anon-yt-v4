import type { MoveDetail, MoveUse } from '@aio/contract';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiProvider } from '../../../../shared/api';
import { TID, ToastProvider, UI, theme } from '../../../../shared/ui';
import {
  createControlledEventStream,
  createMockApiClient,
  makeDefaultMoveDetail,
  makeDefaultMoveUse,
  makeDefaultMoveVersionDetail,
} from '../../../../test/mock-api';
import { makeStressPlaybookFixtures } from '../../../../test/playbook-fixtures';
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

/** `DR2`: below `sm` the editor is a bottom sheet, as tall as its content. */
function expectBottomSheet(dialog: HTMLElement): void {
  const sheet = dialog.closest('[data-size]');
  expect(sheet).toHaveAttribute('data-size', 'auto');
  expect(sheet).toHaveStyle({ '--drawer-align': 'flex-end' });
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

  it('[REQ-playbook-014.S3] lists Move Uses and submits a new MoveUse via the Add move use modal', async () => {
    const user = userEvent.setup();
    const uses: MoveUse[] = [];

    const { client, spies } = createMockApiClient({
      playbookGetMove: async () => makeDefaultMoveDetail(),
      playbookListMoveUses: async () => [...uses],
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

    const usesSection = await screen.findByRole(UI.moveUsesSection.role, {
      name: UI.moveUsesSection.name,
    });
    expect(within(usesSection).getByText(/No cut uses it yet/i)).toBeInTheDocument();
    await user.click(
      within(usesSection).getByRole(UI.addMoveUseButton.role, { name: UI.addMoveUseButton.name }),
    );
    const dialog = await screen.findByRole(UI.addMoveUseModal.role, {
      name: UI.addMoveUseModal.name,
    });
    await user.type(
      within(dialog).getByRole(UI.moveUseCutRefInput.role, { name: UI.moveUseCutRefInput.name }),
      'cut_09',
    );
    await user.click(
      within(dialog).getByRole(UI.saveMoveUseButton.role, { name: UI.saveMoveUseButton.name }),
    );

    await waitFor(() => {
      expect(spies.playbookCreateMoveUse).toHaveBeenCalledTimes(1);
    });
    expect(await within(usesSection).findByText('cut_09')).toBeInTheDocument();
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
    expect(await screen.findByRole('button', { name: 'Confirm reject' })).toBeInTheDocument();
    await act(async () => {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    });
    expect(spies.playbookRejectVersion).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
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
    const dialog = await screen.findByRole('dialog', { name: 'Add move use' });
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
    const dialog = await screen.findByRole('dialog', { name: 'Revise move' });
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

  it('[REQ-playbook-ui-003.S4] hides Approve, Reject, and Build version on approved and rejected versions', async () => {
    const user = userEvent.setup();
    const { client } = createMockApiClient({
      playbookGetMove: async () =>
        makeDefaultMoveDetail({
          activeVersionId: 'mv_1',
          versions: [
            makeDefaultMoveVersionDetail({
              id: 'mv_2',
              versionNumber: 2,
              status: 'rejected',
              buildStatus: 'idle',
            }),
            makeDefaultMoveVersionDetail({
              id: 'mv_1',
              versionNumber: 1,
              status: 'approved',
              buildStatus: 'ready',
            }),
          ],
        }),
      playbookListMoveUses: async () => [],
    });

    renderPlaybookDetail('move_1', client);
    await screen.findByRole('heading', { name: 'Number Lands' });
    expect(
      screen.queryByRole(UI.approveMoveButton.role, { name: UI.approveMoveButton.name }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole(UI.rejectMoveButton.role, { name: UI.rejectMoveButton.name }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole(UI.buildVersionButton.role, { name: UI.buildVersionButton.name }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole(UI.reviseMoveButton.role, { name: UI.reviseMoveButton.name }),
    ).toBeEnabled();

    await user.click(
      screen.getByRole(UI.moveVersionSelect.role, { name: UI.moveVersionSelect.name }),
    );
    await user.click(screen.getByRole('option', { name: 'v2 (Rejected)' }));
    expect(
      screen.queryByRole(UI.approveMoveButton.role, { name: UI.approveMoveButton.name }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole(UI.rejectMoveButton.role, { name: UI.rejectMoveButton.name }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole(UI.buildVersionButton.role, { name: UI.buildVersionButton.name }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole(UI.reviseMoveButton.role, { name: UI.reviseMoveButton.name }),
    ).toBeEnabled();
  });

  it('[REQ-playbook-ui-004.S2] links Review checklist anchor to #move-checklist when ready', async () => {
    const { client } = createMockApiClient({
      playbookGetMove: async () =>
        makeDefaultMoveDetail({
          versions: [
            makeDefaultMoveVersionDetail({
              status: 'proposed',
              buildStatus: 'ready',
              reviewRun: { passed: true, rounds: [{ round: 1, allPassed: true, checks: [] }] },
            }),
          ],
        }),
      playbookListMoveUses: async () => [],
    });

    renderPlaybookDetail('move_1', client);
    const activity = await screen.findByRole(UI.moveActivitySection.role, {
      name: UI.moveActivitySection.name,
    });
    expect(
      within(activity).getByRole(UI.reviewChecklistLink.role, {
        name: UI.reviewChecklistLink.name,
      }),
    ).toHaveAttribute('href', '#move-checklist');
  });

  it('[REQ-playbook-ui-006.S1] renders flat Slots and Beats rows with bounded Show more / Show less without counts', async () => {
    const user = userEvent.setup();
    const stress = makeStressPlaybookFixtures();
    const { client } = createMockApiClient({
      playbookGetMove: async () => stress.move,
      playbookListMoveUses: async () => [],
    });

    renderPlaybookDetail('move_stress', client);
    const spec = await screen.findByRole(UI.moveSpecSection.role, {
      name: UI.moveSpecSection.name,
    });
    expect(within(spec).getAllByTestId(TID.moveSlotRow).length).toBeGreaterThan(0);
    expect(within(spec).getAllByTestId(TID.moveBeatRow).length).toBeGreaterThan(0);

    const showMoreButtons = within(spec).getAllByRole(UI.showMoreButton.role, {
      name: UI.showMoreButton.name,
    });
    expect(showMoreButtons.length).toBeGreaterThan(0);
    for (const btn of showMoreButtons) {
      expect(btn).toHaveTextContent(/^Show more$/);
    }
    await user.click(showMoreButtons[0]!);
    expect(within(spec).getAllByTestId(TID.moveSlotRow)).toHaveLength(6);
  });

  it('[REQ-playbook-ui-006.S2] [REQ-playbook-ui-006.S4] renders the scoped Move checklist with every criterion and note in full and no expand control', async () => {
    const user = userEvent.setup();
    const stress = makeStressPlaybookFixtures();
    const { client } = createMockApiClient({
      playbookGetMove: async () => stress.move,
      playbookListMoveUses: async () => [],
    });

    renderPlaybookDetail('move_stress', client);
    const checklist = await screen.findByRole(UI.moveChecklistSection.role, {
      name: UI.moveChecklistSection.name,
    });
    const rows = within(checklist).getAllByTestId(TID.moveChecklistRow);
    expect(rows.length).toBeGreaterThan(0);

    const version = stress.move.versions.find((v) => v.id === stress.move.activeVersionId)!;
    const check = version.reviewRun!.rounds.at(-1)!.checks[0]!;
    expect(within(rows[0]!).getByText(check.criterion)).not.toHaveAttribute('data-truncate');
    expect(within(rows[0]!).getByText(check.note)).not.toHaveAttribute('data-truncate');
    for (const row of rows) expect(within(row).queryByRole('button')).not.toBeInTheDocument();

    // Switch to v1 (reviewRun: null) -> shows No review run yet
    await user.click(
      screen.getByRole(UI.moveVersionSelect.role, { name: UI.moveVersionSelect.name }),
    );
    await user.click(screen.getByRole('option', { name: 'v1 (Proposed)' }));
    expect(await within(checklist).findByText('No review run yet')).toBeInTheDocument();
  });

  it('[REQ-playbook-ui-006.S3] renders flat Move uses rows without nested cards and hides Add move use on rejected', async () => {
    const user = userEvent.setup();
    const stress = makeStressPlaybookFixtures();
    const { client } = createMockApiClient({
      playbookGetMove: async () => stress.move,
      playbookListMoveUses: async ({ versionId }) => stress.usesByVersion[versionId] ?? [],
    });

    renderPlaybookDetail('move_stress', client);
    const uses = await screen.findByRole(UI.moveUsesSection.role, {
      name: UI.moveUsesSection.name,
    });
    const rows = await within(uses).findAllByTestId(TID.moveUseRow);
    expect(within(rows[0]!).getByTestId(TID.moveRowCaret)).toHaveAttribute('aria-hidden', 'true');
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0]!.closest('[data-with-border]')).toBeNull();
    expect(
      within(uses).getByRole(UI.addMoveUseButton.role, { name: UI.addMoveUseButton.name }),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole(UI.moveVersionSelect.role, { name: UI.moveVersionSelect.name }),
    );
    await user.click(screen.getByRole('option', { name: 'v3 (Rejected)' }));
    expect(
      within(uses).queryByRole(UI.addMoveUseButton.role, { name: UI.addMoveUseButton.name }),
    ).not.toBeInTheDocument();
  });

  it('[REQ-playbook-ui-007.S1] Revise move modal submits, closes, toasts Revision started, and selects new version', async () => {
    const user = userEvent.setup();
    let move = makeDefaultMoveDetail({
      id: 'move_1',
      activeVersionId: 'mv_1',
      versions: [
        makeDefaultMoveVersionDetail({
          id: 'mv_1',
          versionNumber: 1,
          status: 'approved',
          buildStatus: 'ready',
        }),
      ],
    });
    const { client, spies } = createMockApiClient({
      playbookGetMove: async () => move,
      playbookListMoveUses: async () => [],
      playbookReviseMove: async () => {
        const v2 = makeDefaultMoveVersionDetail({
          id: 'mv_2',
          versionNumber: 2,
          status: 'proposed',
          buildStatus: 'building',
          activeRunId: 'run_pb_2',
        });
        move = { ...move, activeVersionId: 'mv_2', versions: [v2, ...move.versions] };
        return { version: v2, runId: 'run_pb_2' };
      },
    });

    renderPlaybookDetail('move_1', client);
    await user.click(
      await screen.findByRole(UI.reviseMoveButton.role, { name: UI.reviseMoveButton.name }),
    );
    const dialog = await screen.findByRole(UI.reviseMoveModal.role, {
      name: UI.reviseMoveModal.name,
    });
    await user.type(
      within(dialog).getByRole(UI.reviseNotesInput.role, { name: UI.reviseNotesInput.name }),
      'Add a compact variant',
    );
    await user.click(
      within(dialog).getByRole(UI.startRevisionButton.role, { name: UI.startRevisionButton.name }),
    );

    await waitFor(() => expect(spies.playbookReviseMove).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(
        screen.queryByRole(UI.reviseMoveModal.role, { name: UI.reviseMoveModal.name }),
      ).not.toBeInTheDocument(),
    );
    expect(
      within(screen.getByRole(UI.toastRegion.role, { name: '' })).getByText('Revision started'),
    ).toBeInTheDocument();
    expect(
      screen.getByRole(UI.reviseMoveButton.role, { name: UI.reviseMoveButton.name }),
    ).toBeDisabled();
  });

  it('[REQ-playbook-ui-009.S1] info triggers open only on click/Enter and return focus on Escape', async () => {
    const user = userEvent.setup();
    const { client } = createMockApiClient({
      playbookGetMove: async () => makeDefaultMoveDetail(),
      playbookListMoveUses: async () => [],
    });

    renderPlaybookDetail('move_1', client);
    const previewInfo = await screen.findByRole(UI.movePreviewInfoButton.role, {
      name: UI.movePreviewInfoButton.name,
    });
    await user.hover(previewInfo);
    expect(screen.queryByTestId(TID.infoTipPopover)).not.toBeInTheDocument();

    previewInfo.focus();
    await user.keyboard('{Enter}');
    expect(await screen.findByTestId(TID.infoTipPopover)).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId(TID.infoTipPopover)).not.toBeInTheDocument());
    expect(previewInfo).toHaveFocus();
  });

  it('[REQ-playbook-ui-010.S2] renders distinct loading, NOT_FOUND, and load error states', async () => {
    const { client: loadingClient } = createMockApiClient({
      playbookGetMove: () => new Promise(() => {}),
      playbookListMoveUses: async () => [],
    });
    const { unmount: unmountLoading } = renderPlaybookDetail('move_1', loadingClient);
    expect(screen.getByTestId(TID.playbookDetailLoading)).toBeInTheDocument();
    unmountLoading();

    const { client: notFoundClient } = createMockApiClient({
      playbookGetMove: async () => {
        const err = new Error('Move not found');
        Object.assign(err, { code: 'NOT_FOUND' });
        throw err;
      },
      playbookListMoveUses: async () => [],
    });
    const { unmount: unmountNotFound } = renderPlaybookDetail('missing', notFoundClient);
    expect(await screen.findByTestId(TID.playbookNotFoundAlert)).toBeInTheDocument();
    expect(
      screen.getByRole(UI.backToPlaybookLink.role, { name: UI.backToPlaybookLink.name }),
    ).toHaveAttribute('href', '/playbook');
    unmountNotFound();

    const { client: errorClient } = createMockApiClient({
      playbookGetMove: async () => {
        throw new Error('Service unavailable');
      },
      playbookListMoveUses: async () => [],
    });
    renderPlaybookDetail('move_1', errorClient);
    const errorAlert = await screen.findByTestId(TID.playbookLoadErrorAlert);
    expect(within(errorAlert).getByText(/Service unavailable/i)).toBeInTheDocument();
  });

  it('[REQ-playbook-ui-010.S3] renders no row menus, reorder controls, or review switches on Playbook detail', async () => {
    const { client, spies } = createMockApiClient({
      playbookGetMove: async () => makeDefaultMoveDetail(),
      playbookListMoveUses: async () => [makeDefaultMoveUse()],
    });

    renderPlaybookDetail('move_1', client);
    await screen.findByRole('heading', { name: 'Number Lands' });
    expect(screen.queryByRole('switch', { name: /Pause/i })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Move up|Move down|Reorder/i }),
    ).not.toBeInTheDocument();
    expect(spies.playbookApproveVersion).not.toHaveBeenCalled();
    expect(spies.playbookReviseMove).not.toHaveBeenCalled();
    expect(spies.playbookCreateMoveUse).not.toHaveBeenCalled();
  });

  it('[REQ-playbook-ui-003.S5] profile header renders full 120-char name and metadata without truncating the heading', async () => {
    const stress = makeStressPlaybookFixtures();
    const activeUses = stress.usesByVersion[stress.move.activeVersionId!] ?? [];
    const { client } = createMockApiClient({
      playbookGetMove: async () => stress.move,
      playbookListMoveUses: async () => activeUses,
    });

    renderPlaybookDetail(stress.move.id, client);
    const heading = await screen.findByRole('heading', { level: 1, name: stress.move.name });
    expect(heading).toHaveTextContent(stress.move.name);
    expect(heading).not.toHaveAttribute('data-truncate');
    expect(screen.getByTestId(TID.entityStatusBadge)).toBeInTheDocument();
    expect(screen.getAllByTestId(TID.categoryText).length).toBeGreaterThan(0);
  });

  it('[REQ-playbook-ui-007.S4] Revise move and Add move use drawers are bottom sheets on mobile', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query: string) =>
        ({
          matches: /max-width/.test(query),
          media: query,
          onchange: null,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        }) as MediaQueryList,
    );
    const user = userEvent.setup();
    const { client } = createMockApiClient({
      playbookGetMove: async () =>
        makeDefaultMoveDetail({
          versions: [
            makeDefaultMoveVersionDetail({
              id: 'mv_1',
              versionNumber: 1,
              status: 'approved',
              buildStatus: 'ready',
              activeRunId: null,
            }),
          ],
          activeVersionId: 'mv_1',
        }),
      playbookListMoveUses: async () => [],
    });

    renderPlaybookDetail('move_1', client);
    await user.click(
      await screen.findByRole(UI.reviseMoveButton.role, { name: UI.reviseMoveButton.name }),
    );
    const reviseDialog = await screen.findByRole(UI.reviseMoveModal.role, {
      name: UI.reviseMoveModal.name,
    });
    expectBottomSheet(reviseDialog);
    // The sheet slides in, so it is visible once the entrance has run.
    await waitFor(() =>
      expect(
        within(reviseDialog).getByRole(UI.startRevisionButton.role, {
          name: UI.startRevisionButton.name,
        }),
      ).toBeVisible(),
    );
    await user.click(
      within(reviseDialog).getByRole(UI.cancelModalButton.role, {
        name: UI.cancelModalButton.name,
      }),
    );

    await user.click(
      await screen.findByRole(UI.addMoveUseButton.role, { name: UI.addMoveUseButton.name }),
    );
    const useDialog = await screen.findByRole(UI.addMoveUseModal.role, {
      name: UI.addMoveUseModal.name,
    });
    expectBottomSheet(useDialog);
    // The sheet slides in, so it is visible once the entrance has run.
    await waitFor(() =>
      expect(
        within(useDialog).getByRole(UI.saveMoveUseButton.role, {
          name: UI.saveMoveUseButton.name,
        }),
      ).toBeVisible(),
    );
  });

  it('[REQ-playbook-ui-008.S1] renders Studio desk token forms and Phosphor icons across profile, spec, checklist, and uses', async () => {
    const move = makeDefaultMoveDetail({
      key: 'number-lands',
      versions: [
        makeDefaultMoveVersionDetail({
          id: 'mv_1',
          versionNumber: 1,
          status: 'proposed',
          buildStatus: 'ready',
          activeRunId: null,
          reviewRun: {
            passed: true,
            rounds: [
              {
                round: 1,
                allPassed: true,
                checks: [{ criterion: 'Clear contrast', passed: true, note: 'Passed contrast' }],
              },
            ],
          },
        }),
      ],
      activeVersionId: 'mv_1',
    });
    const { client } = createMockApiClient({
      playbookGetMove: async () => move,
      playbookListMoveUses: async () => [makeDefaultMoveUse()],
    });

    renderPlaybookDetail('move_1', client);
    await screen.findByRole('heading', { level: 1, name: 'Number Lands' });
    expect(screen.getByTestId(TID.entityStatusBadge)).toHaveTextContent('Proposed');
    expect(screen.getByTestId(TID.moveBuildStatusBadge)).toHaveTextContent('Ready');
    expect(screen.getAllByTestId(TID.categoryText).length).toBeGreaterThan(0);
    expect(screen.getByText('number-lands').tagName).toBe('CODE');
    expect(
      within(screen.getByTestId(TID.moveChecklistRow)).getByRole(UI.checkPassedIcon.role, {
        name: UI.checkPassedIcon.name,
      }),
    ).toBeInTheDocument();
    const moveUseRow = await screen.findByTestId(TID.moveUseRow);
    expect(within(moveUseRow).getByText('compact').tagName).toBe('CODE');
    expect(
      screen.getByRole(UI.moveStatusInfoButton.role, { name: UI.moveStatusInfoButton.name }),
    ).toBeInTheDocument();
  });

  it('[REQ-playbook-ui-008.S2] long slot, beat, and move-use names truncate with data-truncate="end"', async () => {
    const stress = makeStressPlaybookFixtures();
    const activeVersion = stress.move.versions.find((v) => v.id === stress.move.activeVersionId)!;
    const activeUses = stress.usesByVersion[stress.move.activeVersionId!] ?? [];
    const { client } = createMockApiClient({
      playbookGetMove: async () => stress.move,
      playbookListMoveUses: async () => activeUses,
    });

    renderPlaybookDetail(stress.move.id, client);
    await screen.findByRole('heading', { level: 1, name: stress.move.name });

    const firstSlot = activeVersion.slots[0]!;
    const firstBeat = activeVersion.beats[0]!;
    const firstUse = activeUses[0]!;

    expect(
      within(screen.getAllByTestId(TID.moveSlotRow)[0]!).getByText(firstSlot.name),
    ).toHaveAttribute('data-truncate', 'end');
    expect(
      within(screen.getAllByTestId(TID.moveBeatRow)[0]!).getByText(firstBeat.name),
    ).toHaveAttribute('data-truncate', 'end');
    const moveUseRows = await screen.findAllByTestId(TID.moveUseRow);
    expect(within(moveUseRows[0]!).getByText(firstUse.cutRef)).toHaveAttribute(
      'data-truncate',
      'end',
    );
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});
