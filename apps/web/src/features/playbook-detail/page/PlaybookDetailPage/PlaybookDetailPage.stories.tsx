import { expect, screen, userEvent, waitFor, within } from 'storybook/test';
import type { AgentEvent, MoveDetail, MoveUse, MoveVersionDetail } from '@aio/contract';
import { expectHeldForCapture, holdToastForCapture } from '../../../../../.storybook/capture';
import preview from '../../../../../.storybook/preview';
import { TID, UI } from '../../../../shared/ui';
import {
  createControlledEventStream,
  createMockApiClient,
  makeDefaultMoveDetail,
  makeDefaultMoveUse,
  makeDefaultMoveVersionDetail,
} from '../../../../test/mock-api';
import { makeStressPlaybookFixtures } from '../../../../test/playbook-fixtures';
import { PlaybookDetailPage } from './PlaybookDetailPage';

/**
 * UI layer (docs/testing-guide.md §6) for REQ-playbook-014: one story per detail-page state
 * (loading, load error, every build status, live SSE, failure, version switch, pending action,
 * toasts, Move Uses), each with a `play` interaction test that runs headless through the
 * Storybook Vitest addon.
 *
 * Live states render from a controlled event stream the `play` function pushes into — the page's
 * own `playbook.moveEvents` subscription — instead of a mocked-away stream, so reconnects,
 * `afterSeq` and cross-`runId` filtering are exercised on the page's real code path.
 */

/** The passing checklist a `ready` proposed version carries. */
const PASSING_REVIEW: NonNullable<MoveVersionDetail['reviewRun']> = {
  passed: true,
  rounds: [
    {
      round: 1,
      allPassed: true,
      checks: [
        {
          criterion:
            'Move name, intent, and slots are general and contain no episode, company, or specific number',
          passed: true,
          note: 'General and reusable',
        },
        { criterion: 'Every slot declares a material kind', passed: true, note: '' },
      ],
    },
  ],
};

/** A `proposed` + `idle` `v1`: no review run yet, so Build Version and Reject are offered. */
const IDLE_V1: MoveVersionDetail = makeDefaultMoveVersionDetail({
  id: 'mv_1',
  versionNumber: 1,
  status: 'proposed',
  buildStatus: 'idle',
  sample: null,
  reviewRun: null,
  activeRunId: null,
});

/** A `proposed` + `building` `v1` on `run_pb_1`. */
const BUILDING_V1: MoveVersionDetail = makeDefaultMoveVersionDetail({
  id: 'mv_1',
  versionNumber: 1,
  status: 'proposed',
  buildStatus: 'building',
  sample: null,
  reviewRun: null,
  activeRunId: 'run_pb_1',
});

/** A `proposed` + `ready` `v1` whose checklist passed: Approve and Reject are offered. */
const READY_V1: MoveVersionDetail = makeDefaultMoveVersionDetail({
  id: 'mv_1',
  versionNumber: 1,
  status: 'proposed',
  buildStatus: 'ready',
  reviewRun: PASSING_REVIEW,
  activeRunId: 'run_pb_1',
});

/** An `approved` + `ready` `v1`: read-only actions, Revise Move still offered. */
const APPROVED_V1: MoveVersionDetail = makeDefaultMoveVersionDetail({
  id: 'mv_1',
  versionNumber: 1,
  status: 'approved',
  buildStatus: 'ready',
  reviewRun: PASSING_REVIEW,
});

/** A `proposed` + `failed` `v1` whose `playbook.move.review` step failed transiently. */
const FAILED_TRANSIENT_V1: MoveVersionDetail = makeDefaultMoveVersionDetail({
  id: 'mv_1',
  versionNumber: 1,
  status: 'proposed',
  buildStatus: 'failed',
  sample: null,
  reviewRun: null,
  activeRunId: 'run_pb_1',
  failedTask: 'playbook.move.review',
  failedError: 'Model timeout',
  retryCount: 1,
});

/** A `proposed` + `failed` `v1` after three failing review rounds: checklist exhausted. */
const FAILED_CHECKLIST_V1: MoveVersionDetail = makeDefaultMoveVersionDetail({
  id: 'mv_1',
  versionNumber: 1,
  status: 'proposed',
  buildStatus: 'failed',
  sample: null,
  activeRunId: 'run_pb_1',
  failedTask: 'playbook.move.review',
  failedError: 'Checklist did not pass after 3 review rounds',
  reviewRun: {
    passed: false,
    rounds: [
      {
        round: 1,
        allPassed: false,
        checks: [{ criterion: 'Move name contains no specific number', passed: false, note: '' }],
      },
      {
        round: 2,
        allPassed: false,
        checks: [{ criterion: 'Move name contains no specific number', passed: false, note: '' }],
      },
      {
        round: 3,
        allPassed: false,
        checks: [
          {
            criterion: 'Move name contains no specific number',
            passed: false,
            note: 'Still names a specific quarter',
          },
        ],
      },
    ],
  },
});

/** Two recorded uses pinned to `v1`. */
const USES_V1: MoveUse[] = [
  makeDefaultMoveUse({ id: 'mu_1', moveVersionId: 'mv_1', cutRef: 'cut_01', variant: 'compact' }),
  makeDefaultMoveUse({ id: 'mu_2', moveVersionId: 'mv_1', cutRef: 'cut_09', variant: 'default' }),
];

/** A `MoveDetail` holding exactly the versions a story is about. */
function move(versions: MoveVersionDetail[], overrides: Partial<MoveDetail> = {}): MoveDetail {
  return makeDefaultMoveDetail({
    id: 'move_1',
    key: 'number-lands',
    name: 'Number Lands',
    activeVersionId: versions[0]?.id ?? null,
    versions,
    ...overrides,
  });
}

/** An `AgentEvent` with the base fields filled in. */
function ev(
  runId: string,
  seq: number,
  type: string,
  extra: Record<string, unknown> = {},
): AgentEvent {
  return {
    runId,
    seq,
    type,
    traceId: 't_story',
    ts: `2026-11-30T10:00:0${seq % 10}Z`,
    ...extra,
  } as AgentEvent;
}

/**
 * A per-mount at-least-once event log for one run: `push` records an event and delivers it to the
 * page's open subscription, `finish` closes that subscription the way a dropped SSE connection
 * does, and the next subscription replays every event with `seq > afterSeq`, exactly like the API
 * (REQ-playbook-014 M6).
 */
interface LiveRun {
  push: (event: AgentEvent) => void;
  /** Closes the open subscription without a terminal event, so the page must reconnect. */
  drop: () => void;
  /** Number of `playbook.moveEvents` subscriptions opened so far. */
  opened: number;
  /** The input each subscription was opened with, in order. */
  inputs: unknown[];
}

/**
 * Mounts the detail page over a client whose `playbook.moveEvents` streams `runId`: the stored
 * events replay on open, later `push`es arrive live, and `drop` closes the stream early so the
 * page reconnects with `afterSeq`. `stored` seeds the log before the page mounts.
 *
 * The holder is created on each mount so a re-render or a second story never shares a log; `play`
 * reads the holder of the mount that rendered the story.
 */
function liveServer(
  initial: MoveDetail,
  runId: string,
  stored: AgentEvent[] = [],
  extra?: Parameters<typeof createMockApiClient>[0],
) {
  type Mount = { live: LiveRun; spies: ReturnType<typeof createMockApiClient>['spies'] };
  const holder: { current: Mount | null } = { current: null };

  return {
    parameters: {
      apiClient: () => {
        const log: AgentEvent[] = [...stored];
        let open: ReturnType<typeof createControlledEventStream> | null = null;
        const inputs: unknown[] = [];

        const live: LiveRun = {
          push(event) {
            log.push(event);
            open?.push(event);
          },
          drop() {
            open?.finish();
            open = null;
          },
          get opened() {
            return inputs.length;
          },
          inputs,
        };

        const { client, spies } = createMockApiClient({
          playbookGetMove: async () => initial,
          playbookListMoveUses: async () => [],
          playbookMoveEvents: async (input, options) => {
            inputs.push(input);
            const afterSeq = (input as { afterSeq?: number }).afterSeq ?? 0;
            const stream = createControlledEventStream();
            open = stream;
            options?.signal?.addEventListener('abort', () => {
              stream.finish();
            });
            for (const event of log) {
              if (event.runId === runId && event.seq > afterSeq) stream.push(event);
            }
            return stream.iterable;
          },
          ...extra,
        });
        holder.current = { live, spies };
        return client;
      },
    },
    live: (): LiveRun => {
      if (!holder.current) throw new Error('The story live server was not mounted.');
      return holder.current.live;
    },
    spies: (): ReturnType<typeof createMockApiClient>['spies'] => {
      if (!holder.current) throw new Error('The story live server was not mounted.');
      return holder.current.spies;
    },
  };
}

const meta = preview.meta({
  title: 'Features/PlaybookDetailPage',
  component: PlaybookDetailPage,
  args: { moveId: 'move_1' },
});

/** [REQ-playbook-014.S1] The move read is still in flight: only the loading copy renders. */
export const Loading = meta.story({
  name: '[REQ-playbook-014.S1] Loading',
  parameters: {
    apiClient: () => createMockApiClient({ playbookGetMove: () => new Promise(() => {}) }).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByTestId(TID.playbookDetailLoading)).toBeInTheDocument();
    await expect(canvas.queryByRole('heading', { level: 1 })).toBeNull();
    await expect(
      canvas.queryByRole(UI.buildVersionButton.role, { name: UI.buildVersionButton.name }),
    ).toBeNull();
  },
});

/**
 * [REQ-playbook-014.S1] [REQ-playbook-ui-010.S2] The move read failed with NOT_FOUND:
 * the not-found alert renders with an Open playbook link.
 */
export const NotFoundLoadError = meta.story({
  name: '[REQ-playbook-014.S1] Not found load error',
  parameters: {
    apiClient: () =>
      createMockApiClient({
        playbookGetMove: async () => {
          const err = new Error('NOT_FOUND');
          Object.assign(err, { code: 'NOT_FOUND' });
          return Promise.reject(err);
        },
      }).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(await canvas.findByTestId(TID.playbookNotFoundAlert)).toBeInTheDocument();
    await expect(canvas.queryByRole('heading', { level: 1 })).toBeNull();
    await expect(
      canvas.getByRole(UI.backToPlaybookLink.role, { name: UI.backToPlaybookLink.name }),
    ).toHaveAttribute('href', '/playbook');
  },
});

/**
 * [REQ-playbook-ui-010.S2] A transient load error shows a specific Alert naming the server reason.
 */
export const LoadErrorAlert = meta.story({
  name: '[REQ-playbook-ui-010.S2] Load error alert',
  parameters: {
    apiClient: () =>
      createMockApiClient({
        playbookGetMove: async () => Promise.reject(new Error('Service unavailable')),
      }).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const alert = await canvas.findByTestId(TID.playbookLoadErrorAlert);
    await expect(within(alert).getByText(/Service unavailable/i)).toBeInTheDocument();
  },
});

/**
 * [REQ-playbook-014.S1] A `proposed` + `idle` version before its first build: Build Version and
 * Reject are offered, Approve and Retry are not, and no review run is recorded.
 */
export const ProposedIdleWithBuild = meta.story({
  name: '[REQ-playbook-014.S1] [REQ-playbook-ui-003.S1] [REQ-playbook-ui-004.S1] Proposed idle with build',
  parameters: {
    apiClient: () =>
      createMockApiClient({
        playbookGetMove: async () => move([IDLE_V1]),
        playbookListMoveUses: async () => [],
      }).client,
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the header names the move and its proposed idle state', async () => {
      await expect(
        await canvas.findByRole('heading', { level: 1, name: 'Number Lands' }),
      ).toBeInTheDocument();
      await expect(canvas.getByText('Proposed')).toBeInTheDocument();
      await expect(canvas.getByText('Idle')).toBeInTheDocument();
    });

    await step('Build version and Reject are offered; Approve and Retry are not', async () => {
      await expect(
        canvas.getByRole(UI.buildVersionButton.role, { name: UI.buildVersionButton.name }),
      ).toBeEnabled();
      await expect(
        canvas.getByRole(UI.rejectMoveButton.role, { name: UI.rejectMoveButton.name }),
      ).toBeEnabled();
      await expect(
        canvas.queryByRole(UI.approveMoveButton.role, { name: UI.approveMoveButton.name }),
      ).toBeNull();
      await expect(
        canvas.queryByRole(UI.retryMoveButton.role, { name: UI.retryMoveButton.name }),
      ).toBeNull();
    });

    await step('no review run is recorded and the uses list is empty', async () => {
      await expect(canvas.getByText(/No review run yet/i)).toBeInTheDocument();
      await expect(canvas.getByText(/No cut uses it yet/i)).toBeInTheDocument();
      await expect(
        canvas.queryByRole(UI.moveActivitySection.role, { name: UI.moveActivitySection.name }),
      ).toBeNull();
    });
  },
});

/**
 * [REQ-playbook-014.S1][REQ-playbook-014.S4] A `proposed` + `building` version whose live steps
 * stream in order; Revise Move is disabled because a version is building.
 */
const buildingServer = liveServer(move([BUILDING_V1]), 'run_pb_1', [
  ev('run_pb_1', 1, 'queued'),
  ev('run_pb_1', 2, 'step', { node: 'playbook.move.draft', detail: 'Round 1' }),
]);

export const BuildingLiveSteps = meta.story({
  name: '[REQ-playbook-014.S1][REQ-playbook-014.S4][REQ-playbook-ui-004.S1] Building live steps',
  parameters: buildingServer.parameters,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the replayed steps render in seq order', async () => {
      const activity = await canvas.findByRole(UI.moveActivitySection.role, {
        name: UI.moveActivitySection.name,
      });
      await expect(await within(activity).findByText(/playbook\.move\.draft/i)).toBeInTheDocument();
      const steps = within(activity).getAllByTestId(TID.moveActivityStep);
      await expect(steps).toHaveLength(2);
    });

    await step('a live step appended by the worker renders after the replayed ones', async () => {
      buildingServer.live().push(ev('run_pb_1', 3, 'step', { node: 'playbook.move.measure' }));
      await expect(await canvas.findByText('playbook.move.measure')).toBeInTheDocument();
    });

    await step(
      'Revise move is disabled while a version is building and Approve is absent',
      async () => {
        await expect(
          canvas.getByRole(UI.reviseMoveButton.role, { name: UI.reviseMoveButton.name }),
        ).toBeDisabled();
        await expect(
          canvas.queryByRole(UI.approveMoveButton.role, { name: UI.approveMoveButton.name }),
        ).toBeNull();
      },
    );
  },
});

/**
 * [REQ-playbook-014.S5] A dropped stream reconnects with `afterSeq` and shows the reconnecting
 * badge while no stream is open.
 *
 * The first subscription replays `seq: 1–2` and is dropped by `play`; the page re-subscribes with
 * `afterSeq: 2` and that reconnect stays open, so the screenshot is the badge a person sees
 * between streams.
 */
const reconnectServer = liveServer(move([BUILDING_V1]), 'run_pb_1', [
  ev('run_pb_1', 1, 'queued'),
  ev('run_pb_1', 2, 'step', { node: 'playbook.move.draft' }),
]);

export const ReconnectingBanner = meta.story({
  name: '[REQ-playbook-014.S5] [REQ-playbook-ui-004.S4] Reconnecting banner',
  parameters: reconnectServer.parameters,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the first stream delivered both stored steps', async () => {
      await expect(await canvas.findByText('playbook.move.draft')).toBeInTheDocument();
      await expect(reconnectServer.live().opened).toBe(1);
    });

    await step('dropping the stream shows the Reconnecting to live updates… message', async () => {
      reconnectServer.live().drop();
      await expect(await canvas.findByText(/Reconnecting to live updates/i)).toBeInTheDocument();
      await waitFor(() => expect(reconnectServer.live().opened).toBe(2));
    });

    await step('the reconnect resumes after the last rendered seq', async () => {
      await expect(reconnectServer.live().inputs[1]).toEqual({ versionId: 'mv_1', afterSeq: 2 });
      await expect(canvas.getAllByText('playbook.move.draft')).toHaveLength(1);
    });
  },
});

/**
 * [REQ-playbook-014.S1][REQ-playbook-014.S3] A `proposed` + `ready` version with a passing
 * checklist: Approve and Reject are offered and no cut uses it yet.
 */
export const PopulatedProposedReady = meta.story({
  name: '[REQ-playbook-014.S1][REQ-playbook-014.S3][REQ-playbook-ui-004.S2][REQ-playbook-ui-008.S1] Populated proposed ready',
  parameters: {
    apiClient: () =>
      createMockApiClient({
        playbookGetMove: async () => move([READY_V1]),
        playbookListMoveUses: async () => [],
      }).client,
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the header shows Proposed and Ready', async () => {
      await expect(
        await canvas.findByRole('heading', { level: 1, name: 'Number Lands' }),
      ).toBeInTheDocument();
      await expect(canvas.getByText('Proposed')).toBeInTheDocument();
      await expect(canvas.getByText('Ready')).toBeInTheDocument();
    });

    await step('the checklist shows its passing items and Passed pill', async () => {
      const checklist = canvas.getByRole(UI.moveChecklistSection.role, {
        name: UI.moveChecklistSection.name,
      });
      await expect(within(checklist).getByText('Passed')).toBeInTheDocument();
      await expect(within(checklist).getAllByTestId(TID.moveChecklistRow)).toHaveLength(2);
      await expect(
        within(checklist).getAllByRole(UI.checkPassedIcon.role, { name: UI.checkPassedIcon.name }),
      ).toHaveLength(2);
      await expect(
        within(checklist).queryByRole(UI.checkFailedIcon.role, { name: UI.checkFailedIcon.name }),
      ).toBeNull();
    });

    await step('Approve is offered and no cut uses it yet', async () => {
      await expect(canvas.getByRole('button', { name: 'Approve' })).toBeEnabled();
      await expect(canvas.getByRole('button', { name: 'Reject' })).toBeEnabled();
      await expect(canvas.getByText('No cut uses it yet')).toBeInTheDocument();
      await expect(
        canvas.getByRole(UI.reviewChecklistLink.role, { name: UI.reviewChecklistLink.name }),
      ).toHaveAttribute('href', '#move-checklist');
      await expect(canvas.getByTestId(TID.entityStatusBadge)).toHaveTextContent('Proposed');
      await expect(canvas.getByTestId(TID.moveBuildStatusBadge)).toHaveTextContent('Ready');
    });
  },
});

/**
 * [REQ-playbook-014.S1][REQ-playbook-014.S3] An `approved` + `ready` version with two recorded
 * uses: the uses list renders, Revise Move is enabled and the approval controls are gone.
 */
export const PopulatedApprovedWithUses = meta.story({
  name: '[REQ-playbook-014.S1][REQ-playbook-014.S3][REQ-playbook-ui-006.S3] Populated approved with uses',
  parameters: {
    apiClient: () =>
      createMockApiClient({
        playbookGetMove: async () => move([APPROVED_V1]),
        playbookListMoveUses: async () => USES_V1,
      }).client,
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the header shows Approved without a build status pill (P3-R3)', async () => {
      await expect(
        await canvas.findByRole('heading', { level: 1, name: 'Number Lands' }),
      ).toBeInTheDocument();
      await expect(canvas.getByTestId(TID.entityStatusBadge)).toHaveTextContent('Approved');
      await expect(canvas.queryByTestId(TID.moveBuildStatusBadge)).toBeNull();
    });

    await step('both recorded uses render with their cut ref and variant', async () => {
      const usesSection = canvas.getByRole(UI.moveUsesSection.role, {
        name: UI.moveUsesSection.name,
      });
      await expect(within(usesSection).getByText('cut_01')).toBeInTheDocument();
      await expect(within(usesSection).getByText('cut_09')).toBeInTheDocument();
      await expect(within(usesSection).queryByText(/No cut uses it yet/i)).toBeNull();
      const uses = within(usesSection).getAllByTestId(TID.moveUseRow);
      await expect(uses).toHaveLength(2);
    });

    await step('Revise move is enabled and the approval controls are gone', async () => {
      await expect(
        canvas.getByRole(UI.reviseMoveButton.role, { name: UI.reviseMoveButton.name }),
      ).toBeEnabled();
      for (const name of ['Approve', 'Reject', 'Build version', 'Retry']) {
        await expect(canvas.queryByRole('button', { name })).toBeNull();
      }
    });
  },
});

/**
 * [REQ-playbook-014.S4] A `rejected` + `idle` version is read-only: no Approve, Reject or Build,
 * and the Move Use form is hidden.
 */
export const RejectedVersionReadOnly = meta.story({
  name: '[REQ-playbook-014.S4] Rejected version read only',
  parameters: {
    apiClient: () =>
      createMockApiClient({
        playbookGetMove: async () =>
          move([
            makeDefaultMoveVersionDetail({
              id: 'mv_1',
              versionNumber: 1,
              status: 'rejected',
              buildStatus: 'idle',
              sample: null,
              reviewRun: null,
              activeRunId: 'run_pb_1',
            }),
          ]),
        playbookListMoveUses: async () => [],
      }).client,
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the header reads Rejected without a build status pill', async () => {
      await expect(
        await canvas.findByRole('heading', { level: 1, name: 'Number Lands' }),
      ).toBeInTheDocument();
      await expect(canvas.getByTestId(TID.entityStatusBadge)).toHaveTextContent('Rejected');
      await expect(canvas.queryByTestId(TID.moveBuildStatusBadge)).toBeNull();
    });

    await step('no action control is offered', async () => {
      for (const name of ['Approve', 'Reject', 'Build version', 'Retry']) {
        await expect(canvas.queryByRole('button', { name })).toBeNull();
      }
    });

    await step('the Add move use button is hidden on rejected versions', async () => {
      await expect(canvas.getByText(/No cut uses it yet/i)).toBeInTheDocument();
      await expect(
        canvas.queryByRole(UI.addMoveUseButton.role, { name: UI.addMoveUseButton.name }),
      ).toBeNull();
    });
  },
});

/**
 * [REQ-playbook-014.S2] A transient `playbook.move.review` failure: the banner names the task and
 * error, and Retry calls `playbook.retryMoveBuild` with a pending toast.
 */
export const FailedTransientWithRetry = meta.story({
  name: '[REQ-playbook-014.S2] [REQ-playbook-ui-004.S3] Failed transient with retry',
  parameters: {
    apiClient: () =>
      createMockApiClient({
        playbookGetMove: async () => move([FAILED_TRANSIENT_V1]),
        playbookListMoveUses: async () => [],
        playbookRetryMoveBuild: () => new Promise(() => {}),
      }).client,
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the activity zone names the failed task and its error', async () => {
      const activity = await canvas.findByRole(UI.moveActivitySection.role, {
        name: UI.moveActivitySection.name,
      });
      await expect(within(activity).getByText('Build failed')).toBeInTheDocument();
      await expect(within(activity).getByTestId(TID.moveFailedTaskCode)).toHaveTextContent(
        'playbook.move.review',
      );
      await expect(within(activity).getByText('Model timeout')).toBeInTheDocument();
    });

    await step('Retry is offered and calls retryMoveBuild with a pending toast', async () => {
      await userEvent.click(await canvas.findByRole('button', { name: 'Retry' }));
      await expect(await canvas.findByRole('button', { name: 'Retry' })).toBeDisabled();
      const status = await screen.findByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
      await expect(within(status).getByText('Retrying failed task…')).toBeInTheDocument();
      await expect(canvas.queryByRole('button', { name: 'Approve' })).toBeNull();
    });
  },
});

/**
 * [REQ-playbook-014.S2] A checklist-exhausted failure: the failing round with its note, the
 * Revise guidance, and no Retry or Approve.
 */
export const FailedChecklistExhausted = meta.story({
  name: '[REQ-playbook-014.S2] [REQ-playbook-ui-004.S2] [REQ-playbook-ui-004.S3] Failed checklist exhausted',
  parameters: {
    apiClient: () =>
      createMockApiClient({
        playbookGetMove: async () => move([FAILED_CHECKLIST_V1]),
        playbookListMoveUses: async () => [],
      }).client,
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('every failing round renders with its failed check, newest first', async () => {
      const checklist = await canvas.findByRole(UI.moveChecklistSection.role, {
        name: UI.moveChecklistSection.name,
      });
      await expect(within(checklist).getByText('Failed')).toBeInTheDocument();
      const rows = within(checklist).getAllByTestId(TID.moveChecklistRow);
      await expect(rows).toHaveLength(3);
      await expect(within(rows[0]!).getByText('Round 3')).toBeInTheDocument();
      await expect(within(rows[2]!).getByText('Round 1')).toBeInTheDocument();
      await expect(
        within(checklist).getAllByRole(UI.checkFailedIcon.role, { name: UI.checkFailedIcon.name }),
      ).toHaveLength(3);
      await expect(
        within(checklist).queryByRole(UI.checkPassedIcon.role, { name: UI.checkPassedIcon.name }),
      ).toBeNull();
      await expect(
        within(rows[0]!).getByText(/Still names a specific quarter/),
      ).toBeInTheDocument();
    });

    await step(
      'the activity zone points at Revise move and View failed checks, hiding Retry and Approve',
      async () => {
        const activity = canvas.getByRole(UI.moveActivitySection.role, {
          name: UI.moveActivitySection.name,
        });
        await expect(
          within(activity).getByRole(UI.viewFailedChecksLink.role, {
            name: UI.viewFailedChecksLink.name,
          }),
        ).toHaveAttribute('href', '#move-checklist');
        await expect(canvas.queryByRole('button', { name: 'Retry' })).toBeNull();
        await expect(canvas.queryByRole('button', { name: 'Approve' })).toBeNull();
        await expect(
          within(activity).getByRole(UI.reviseMoveButton.role, { name: UI.reviseMoveButton.name }),
        ).toBeInTheDocument();
      },
    );
  },
});

/**
 * [REQ-playbook-014.S4] Two versions: `v2` is building with live steps, `v1` is approved.
 * Switching to `v1` clears `v2`'s live steps immediately.
 */
const versionSwitchServer = liveServer(
  move([
    makeDefaultMoveVersionDetail({
      id: 'mv_2',
      versionNumber: 2,
      status: 'proposed',
      buildStatus: 'building',
      sample: null,
      reviewRun: null,
      activeRunId: 'run_pb_2',
    }),
    APPROVED_V1,
  ]),
  'run_pb_2',
  [ev('run_pb_2', 1, 'step', { node: 'playbook.move.draft' })],
);

export const VersionSwitcherMultipleVersions = meta.story({
  name: '[REQ-playbook-014.S4] [REQ-playbook-ui-003.S2] Version switcher multiple versions',
  parameters: versionSwitchServer.parameters,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('v2 is building and its live steps render', async () => {
      await expect(await canvas.findByText('Number Lands')).toBeInTheDocument();
      await expect(canvas.getByText('Building')).toBeInTheDocument();
      await expect(await canvas.findByText('playbook.move.draft')).toBeInTheDocument();
    });

    await step('switching to v1 clears the stale live steps', async () => {
      await userEvent.click(
        canvas.getByRole(UI.moveVersionSelect.role, { name: UI.moveVersionSelect.name }),
      );
      await userEvent.click(within(document.body).getByRole('option', { name: 'v1 (Approved)' }));
      await waitFor(() => expect(canvas.queryByText('playbook.move.draft')).toBeNull());
      await expect(
        canvas.queryByRole(UI.moveActivitySection.role, { name: UI.moveActivitySection.name }),
      ).toBeNull();
    });

    await step('v1 shows its own approved checklist and no use yet', async () => {
      await expect(await canvas.findByText('Approved')).toBeInTheDocument();
      const checklist = canvas.getByRole(UI.moveChecklistSection.role, {
        name: UI.moveChecklistSection.name,
      });
      await expect(within(checklist).getAllByText('Round 1')).toHaveLength(2);
      await expect(canvas.getByText('No cut uses it yet')).toBeInTheDocument();
      await expect(
        canvas.getByRole(UI.moveVersionSelect.role, { name: UI.moveVersionSelect.name }),
      ).toHaveFocus();
      await expect(canvas.queryByRole('button', { name: 'Approve' })).toBeNull();
    });
  },
});

/**
 * [REQ-playbook-014.S4] Approve held at the server: every action control is disabled while it is
 * in flight and clicking it again sends nothing more.
 */
const pendingServer = liveServer(move([READY_V1]), 'run_pb_1', [], {
  playbookApproveVersion: () => new Promise(() => {}),
});

export const ActionPendingDisabled = meta.story({
  name: '[REQ-playbook-014.S4] [REQ-playbook-ui-004.S6] Action pending disabled',
  parameters: pendingServer.parameters,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the owner clicks Approve twice while it is held pending', async () => {
      const approve = await canvas.findByRole('button', { name: 'Approve' });
      await userEvent.click(approve);
      await expect(approve).toBeDisabled();
      await userEvent.click(approve);
    });

    await step('the approve call reached the server exactly once', async () => {
      await expect(pendingServer.spies().playbookApproveVersion).toHaveBeenCalledTimes(1);
    });

    await step('every action control is disabled while the mutation is in flight', async () => {
      await expect(
        canvas.getByRole(UI.approveMoveButton.role, { name: UI.approveMoveButton.name }),
      ).toBeDisabled();
      for (const id of [UI.rejectMoveButton, UI.reviseMoveButton, UI.addMoveUseButton]) {
        await expect(canvas.getByRole(id.role, { name: id.name })).toBeDisabled();
      }
    });
  },
});

/**
 * [REQ-playbook-014.S1] [REQ-playbook-ui-004.S7] A confirmed approve whose follow-up read fails:
 * the success toast stays a success, and the failed refresh is its own specific error
 * (`REQ-playbook-ui-004.M9`, `N6`).
 */
export const RefreshFailedAfterActionToast = meta.story({
  name: '[REQ-playbook-014.S1] [REQ-playbook-ui-004.S7] Refresh failed after action toast',
  parameters: {
    apiClient: () => {
      let approved = false;
      return createMockApiClient({
        playbookGetMove: async () => {
          if (approved) throw new Error('Network down');
          return move([READY_V1]);
        },
        playbookListMoveUses: async () => [],
        playbookApproveVersion: async () => {
          approved = true;
          return { ok: true, runId: 'run_pb_1', status: 'proposed' as const };
        },
      }).client;
    },
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the owner approves and the follow-up read fails', async () => {
      await userEvent.click(await canvas.findByRole('button', { name: 'Approve' }));
    });

    await step('the success toast stays a success beside a separate refresh error', async () => {
      const status = await screen.findByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
      const success = await within(status).findByText('Approval submitted');
      await expect(success.closest(`[data-testid="${TID.toastItem}"]`)).toHaveAttribute(
        'data-status',
        'success',
      );
      const refresh = await within(status).findByText('Refresh failed: Network down');
      await expect(refresh.closest(`[data-testid="${TID.toastItem}"]`)).toHaveAttribute(
        'data-status',
        'error',
      );
    });

    // Both toasts are what the capture shows, so the success one is held past its auto-close.
    const progressLine = () => screen.queryByTestId(TID.toastAutoCloseProgress);
    await holdToastForCapture(progressLine);
    expectHeldForCapture(progressLine);
    await expect(screen.getByText('Approval submitted')).toBeVisible();
  },
});

/**
 * [REQ-playbook-014.S4] An approve the server refuses because the version was rejected
 * elsewhere: the persistent error toast shows and the page re-reads to the server's Rejected state.
 */
export const ActionConflictErrorToast = meta.story({
  name: '[REQ-playbook-014.S4] [REQ-playbook-ui-004.S7] Action conflict error toast',
  parameters: {
    apiClient: () => {
      let rejected = false;
      return createMockApiClient({
        playbookGetMove: async () =>
          rejected
            ? move([
                makeDefaultMoveVersionDetail({
                  id: 'mv_1',
                  versionNumber: 1,
                  status: 'rejected',
                  buildStatus: 'idle',
                  sample: null,
                  reviewRun: null,
                  activeRunId: 'run_pb_1',
                }),
              ])
            : move([READY_V1]),
        playbookListMoveUses: async () => [],
        playbookApproveVersion: async () => {
          rejected = true;
          throw new Error('CONFLICT: version was rejected');
        },
      }).client;
    },
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the owner approves a version the server already rejected', async () => {
      await userEvent.click(await canvas.findByRole('button', { name: 'Approve' }));
    });

    await step('the error toast carries the server reason and stays', async () => {
      const status = await screen.findByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
      await expect(
        await within(status).findByText(
          'Failed to approve move version: CONFLICT: version was rejected',
        ),
      ).toBeInTheDocument();
      const errorToast = within(status)
        .queryAllByTestId(TID.toastItem)
        .find((item) => item.getAttribute('data-status') === 'error');
      await expect(errorToast ?? null).not.toBeNull();
    });

    await step('the page refreshed to the server Rejected state and removed Approve', async () => {
      await expect(await canvas.findByText('Rejected')).toBeInTheDocument();
      await expect(canvas.queryByRole('button', { name: 'Approve' })).toBeNull();
      await expect(canvas.queryByText('Ready')).toBeNull();
    });
  },
});

/**
 * [REQ-playbook-014.S3] The owner records `cut_09`: the success toast confirms it and the use
 * appears in the list without a reload.
 *
 * Interaction-only (`no-visual`): its visual surface is the populated uses list plus a success
 * toast, already captured by `PopulatedApprovedWithUses` and `Shared/ToastProvider`.
 */
export const MoveUseSubmitSuccess = meta.story({
  name: '[REQ-playbook-014.S3] Move use submit success',
  tags: ['no-visual'],
  parameters: {
    apiClient: () => {
      const uses: MoveUse[] = [];
      return createMockApiClient({
        playbookGetMove: async () => move([APPROVED_V1]),
        playbookListMoveUses: async () => [...uses],
        playbookCreateMoveUse: async (input) => {
          const created = makeDefaultMoveUse({
            id: `mu_${uses.length + 1}`,
            moveVersionId: input.moveVersionId,
            cutRef: input.cutRef,
            variant: input.variant,
            fills: input.fills,
            anchors: input.anchors,
          });
          uses.push(created);
          return created;
        },
      }).client;
    },
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the owner opens Add move use modal, fills the cut ref, and submits', async () => {
      await expect(await canvas.findByText(/No cut uses it yet/i)).toBeInTheDocument();
      await userEvent.click(
        canvas.getByRole(UI.addMoveUseButton.role, { name: UI.addMoveUseButton.name }),
      );
      const dialog = screen.getByRole(UI.addMoveUseModal.role, { name: UI.addMoveUseModal.name });
      await userEvent.type(
        within(dialog).getByRole(UI.moveUseCutRefInput.role, { name: UI.moveUseCutRefInput.name }),
        'cut_09',
      );
      await userEvent.click(
        within(dialog).getByRole(UI.saveMoveUseButton.role, { name: UI.saveMoveUseButton.name }),
      );
    });

    await step('the success toast confirms the recorded use', async () => {
      const status = await screen.findByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
      await expect(await within(status).findByText('Move use created')).toBeInTheDocument();
      const errorToast = within(status)
        .queryAllByTestId(TID.toastItem)
        .find((item) => item.getAttribute('data-status') === 'error');
      await expect(errorToast ?? null).toBeNull();
    });

    await step('cut_09 appears in the list and the modal closes', async () => {
      await expect(await canvas.findByText('cut_09')).toBeInTheDocument();
      await expect(canvas.queryByText(/No cut uses it yet/i)).toBeNull();
      await expect(
        screen.queryByRole(UI.addMoveUseModal.role, { name: UI.addMoveUseModal.name }),
      ).toBeNull();
    });
  },
});

/**
 * [REQ-playbook-ui-003.S3] Reject confirms in place (Confirm reject + Cancel), never in a Modal.
 */
export const RejectInPlaceConfirm = meta.story({
  name: '[REQ-playbook-ui-003.S3] Reject in-place confirm',
  parameters: {
    apiClient: () =>
      createMockApiClient({
        playbookGetMove: async () => move([READY_V1]),
        playbookListMoveUses: async () => [],
      }).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole(UI.rejectMoveButton.role, { name: UI.rejectMoveButton.name }),
    );
    await expect(screen.queryByRole('dialog')).toBeNull();
    await expect(
      canvas.getByRole(UI.confirmRejectButton.role, { name: UI.confirmRejectButton.name }),
    ).toBeInTheDocument();
    await expect(
      canvas.getByRole(UI.cancelRejectButton.role, { name: UI.cancelRejectButton.name }),
    ).toBeInTheDocument();
  },
});

/**
 * [REQ-playbook-ui-007.S1] Revise move opens in EditorModal.
 */
export const ReviseMoveModalOpen = meta.story({
  name: '[REQ-playbook-ui-007.S1] Revise move modal',
  parameters: {
    apiClient: () =>
      createMockApiClient({
        playbookGetMove: async () => move([APPROVED_V1]),
        playbookListMoveUses: async () => [],
      }).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole(UI.reviseMoveButton.role, { name: UI.reviseMoveButton.name }),
    );
    const dialog = screen.getByRole(UI.reviseMoveModal.role, { name: UI.reviseMoveModal.name });
    await expect(
      within(dialog).getByRole(UI.reviseNotesInput.role, { name: UI.reviseNotesInput.name }),
    ).toBeInTheDocument();
  },
});

/**
 * [REQ-playbook-ui-007.S2] Add move use opens in EditorModal.
 */
export const AddMoveUseModalOpen = meta.story({
  name: '[REQ-playbook-ui-007.S2] Add move use modal',
  parameters: {
    apiClient: () =>
      createMockApiClient({
        playbookGetMove: async () => move([APPROVED_V1]),
        playbookListMoveUses: async () => [],
      }).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole(UI.addMoveUseButton.role, { name: UI.addMoveUseButton.name }),
    );
    const dialog = screen.getByRole(UI.addMoveUseModal.role, { name: UI.addMoveUseModal.name });
    await expect(
      within(dialog).getByRole(UI.moveUseCutRefInput.role, { name: UI.moveUseCutRefInput.name }),
    ).toBeInTheDocument();
  },
});

/**
 * [REQ-playbook-ui-003.S5] [REQ-playbook-ui-008.S2] Stress profile with 120-char name, 500-char
 * intent, 6 slots, 6 beats, 3 review rounds, and 6 MoveUse rows.
 */
const stressFixtures = makeStressPlaybookFixtures();

export const StressDetail = meta.story({
  name: '[REQ-playbook-ui-003.S5] [REQ-playbook-ui-006.S1] [REQ-playbook-ui-006.S2] [REQ-playbook-ui-006.S4] [REQ-playbook-ui-008.S2] [REQ-playbook-ui-010.S4] Stress detail',
  parameters: {
    apiClient: () =>
      createMockApiClient({
        playbookGetMove: async () => stressFixtures.move,
        playbookListMoveUses: async ({ versionId }) =>
          stressFixtures.usesByVersion[versionId] ?? [],
      }).client,
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const heading = await canvas.findByRole('heading', {
      level: 1,
      name: stressFixtures.move.name,
    });
    await step('the long title remains accessible and bounded to two lines', async () => {
      const css = getComputedStyle(heading);
      await expect(heading).toHaveAttribute('title', stressFixtures.move.name);
      await expect(
        heading.getBoundingClientRect().height,
        'P3-R11 title lines',
      ).toBeLessThanOrEqual(parseFloat(css.lineHeight) * 2 + 1);
    });
    await step('the title and avatar have no text decoration', async () => {
      await expect(getComputedStyle(heading).textDecorationLine).toBe('none');
      await expect(getComputedStyle(canvas.getByText('QR')).textDecorationLine).toBe('none');
    });
    await step('revision is disabled while another version is building', async () => {
      await expect(
        canvas.getByRole(UI.reviseMoveButton.role, { name: UI.reviseMoveButton.name }),
      ).toBeDisabled();
    });

    await step(
      'bounded Slots and Beats lists toggle with Show more / Show less without counts',
      async () => {
        const spec = canvas.getByRole(UI.moveSpecSection.role, { name: UI.moveSpecSection.name });
        const showMoreButtons = within(spec).getAllByRole(UI.showMoreButton.role, {
          name: UI.showMoreButton.name,
        });
        await expect(showMoreButtons.length).toBeGreaterThanOrEqual(1);
        await userEvent.click(showMoreButtons[0]!);
        await expect(
          within(spec).getByRole(UI.showLessButton.role, { name: UI.showLessButton.name }),
        ).toBeInTheDocument();
      },
    );

    await step(
      'checks show in full with no control; move-use rows expand on activation without hover layers',
      async () => {
        const checklist = canvas.getByRole(UI.moveChecklistSection.role, {
          name: UI.moveChecklistSection.name,
        });
        const firstCheck = within(checklist).getAllByTestId(TID.moveChecklistRow)[0]!;
        await expect(within(firstCheck).queryByRole('button')).toBeNull();
        await userEvent.hover(firstCheck);
        await expect(screen.queryByTestId(TID.infoTipPopover)).toBeNull();

        const uses = canvas.getByRole(UI.moveUsesSection.role, { name: UI.moveUsesSection.name });
        const firstUseRow = within(uses).getAllByTestId(TID.moveUseRow)[0]!;
        const useToggle = within(firstUseRow).getByTestId(TID.moveRowToggle);
        await userEvent.click(useToggle);
        await expect(useToggle).toHaveAttribute('aria-expanded', 'true');
        await userEvent.click(useToggle);
        await expect(useToggle).toHaveAttribute('aria-expanded', 'false');
      },
    );

    await step('no inner scrollbars appear on detail sections or rows', async () => {
      for (const testId of [
        TID.moveSlotRow,
        TID.moveBeatRow,
        TID.moveChecklistRow,
        TID.moveUseRow,
      ]) {
        for (const row of canvas.getAllByTestId(testId)) {
          const style = getComputedStyle(row);
          await expect(style.overflowY === 'auto' || style.overflowY === 'scroll').toBe(false);
        }
      }
    });
  },
});

/**
 * [REQ-playbook-ui-003.S1] [REQ-playbook-ui-009.S1] The status explanation opens only on
 * activation: hovering `About move status` opens nothing, `Enter` opens one short sentence, and
 * `Escape` closes it and returns focus to the trigger.
 */
export const MoveStatusExplanation = meta.story({
  name: '[REQ-playbook-ui-003.S1] [REQ-playbook-ui-009.S1] Move status explanation',
  parameters: {
    apiClient: () =>
      createMockApiClient({
        playbookGetMove: async () => move([READY_V1]),
        playbookListMoveUses: async () => [],
      }).client,
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const trigger = await canvas.findByRole(UI.moveStatusInfoButton.role, {
      name: UI.moveStatusInfoButton.name,
    });

    await step('hovering the trigger opens nothing', async () => {
      await userEvent.hover(trigger);
      await expect(screen.queryByTestId(TID.infoTipPopover)).toBeNull();
    });

    await step('Enter opens the explanation and Escape returns focus', async () => {
      trigger.focus();
      await userEvent.keyboard('{Enter}');
      await expect(await screen.findByTestId(TID.infoTipPopover)).toBeInTheDocument();
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByTestId(TID.infoTipPopover)).toBeNull());
      await expect(trigger).toHaveFocus();
    });
  },
});

/** Approved and rejected versions both keep lifecycle actions unavailable. */
export const ReadOnlyVersionActions = meta.story({
  name: '[REQ-playbook-ui-003.S4] Approved and rejected version actions',
  parameters: {
    apiClient: () =>
      createMockApiClient({
        playbookGetMove: async () =>
          move(
            [
              APPROVED_V1,
              makeDefaultMoveVersionDetail({
                id: 'mv_2',
                versionNumber: 2,
                status: 'rejected',
                buildStatus: 'idle',
                activeRunId: null,
              }),
            ],
            { activeVersionId: 'mv_1' },
          ),
        playbookListMoveUses: async () => [],
      }).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByTestId(TID.entityStatusBadge)).toHaveTextContent('Approved');
    for (const name of ['Approve', 'Reject', 'Build version']) {
      await expect(canvas.queryByRole('button', { name })).toBeNull();
    }
    await expect(
      canvas.getByRole(UI.reviseMoveButton.role, { name: UI.reviseMoveButton.name }),
    ).toBeEnabled();
    await userEvent.click(
      canvas.getByRole(UI.moveVersionSelect.role, { name: UI.moveVersionSelect.name }),
    );
    await userEvent.click(screen.getByRole('option', { name: 'v2 (Rejected)' }));
    await expect(canvas.getByTestId(TID.entityStatusBadge)).toHaveTextContent('Rejected');
    for (const name of ['Approve', 'Reject', 'Build version']) {
      await expect(canvas.queryByRole('button', { name })).toBeNull();
    }
    await expect(
      canvas.getByRole(UI.reviseMoveButton.role, { name: UI.reviseMoveButton.name }),
    ).toBeEnabled();
  },
});

const asyncApproveServer = (() => {
  let phase: 'ready' | 'building' | 'approved' = 'ready';
  const server = liveServer(move([READY_V1]), 'run_pb_1', [], {
    playbookGetMove: async () => {
      if (phase === 'approved') return move([APPROVED_V1]);
      if (phase === 'building') {
        return move([
          makeDefaultMoveVersionDetail({
            id: 'mv_1',
            versionNumber: 1,
            status: 'proposed',
            buildStatus: 'building',
            activeRunId: 'run_pb_1',
            reviewRun: READY_V1.reviewRun,
          }),
        ]);
      }
      return move([READY_V1]);
    },
    playbookApproveVersion: async () => {
      phase = 'building';
      return { ok: true, runId: 'run_pb_1', status: 'proposed' as const };
    },
  });
  return {
    server,
    setApproved: () => {
      phase = 'approved';
    },
  };
})();

/** Async Approve waits for server confirmation and survives replayed awaiting_approval. */
export const AsyncApproveSurvivesReplay = meta.story({
  name: '[REQ-playbook-ui-004.S5] Async approve survives replayed awaiting_approval',
  parameters: asyncApproveServer.server.parameters,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole(UI.approveMoveButton.role, { name: UI.approveMoveButton.name }),
    );
    await expect(await canvas.findByTestId(TID.moveBuildStatusBadge)).toHaveTextContent('Building');
    await expect(canvas.getByTestId(TID.entityStatusBadge)).toHaveTextContent('Proposed');

    asyncApproveServer.server.live().push(ev('run_pb_1', 1, 'awaiting_approval'));
    asyncApproveServer.server.live().push(ev('run_pb_1', 2, 'resumed'));
    asyncApproveServer.server
      .live()
      .push(ev('run_pb_1', 3, 'step', { node: 'playbook.move.finalize' }));
    await expect(await canvas.findByText('playbook.move.finalize')).toBeInTheDocument();

    asyncApproveServer.setApproved();
    asyncApproveServer.server.live().push(ev('run_pb_1', 4, 'completed'));
    await waitFor(() =>
      expect(canvas.getByTestId(TID.entityStatusBadge)).toHaveTextContent('Approved'),
    );
    await expect(
      canvas.queryByRole(UI.moveActivitySection.role, { name: UI.moveActivitySection.name }),
    ).toBeNull();
  },
});

/** Dirty close and server conflict preserve the draft in Revise move modal. */
export const ReviseMoveDirtyAndConflict = meta.story({
  name: '[REQ-playbook-ui-007.S3] Revise move dirty close and conflict',
  tags: ['visual-viewport'],
  parameters: {
    apiClient: () =>
      createMockApiClient({
        playbookGetMove: async () => move([APPROVED_V1]),
        playbookListMoveUses: async () => [],
        playbookReviseMove: async () => {
          throw new Error('CONFLICT: move is already revising');
        },
      }).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole(UI.reviseMoveButton.role, { name: UI.reviseMoveButton.name }),
    );
    const dialog = screen.getByRole(UI.reviseMoveModal.role, { name: UI.reviseMoveModal.name });
    const notes = within(dialog).getByRole(UI.reviseNotesInput.role, {
      name: UI.reviseNotesInput.name,
    });
    await userEvent.type(notes, 'Tighten pacing');
    await userEvent.keyboard('{Escape}');
    await userEvent.click(
      await within(dialog).findByRole(UI.keepEditingButton.role, {
        name: UI.keepEditingButton.name,
      }),
    );
    await expect(notes).toHaveValue('Tighten pacing');
    await userEvent.click(
      within(dialog).getByRole(UI.startRevisionButton.role, {
        name: UI.startRevisionButton.name,
      }),
    );
    await expect(await screen.findByText(/CONFLICT: move is already revising/i)).toBeVisible();
    await expect(notes).toHaveValue('Tighten pacing');
  },
});

/** Mobile modal renders full-screen with sticky footer. */
export const MobileModalFullScreen = meta.story({
  name: '[REQ-playbook-ui-007.S4] Mobile modal full-screen',
  tags: ['visual-viewport'],
  globals: { viewport: 'mobile1' },
  parameters: {
    apiClient: () =>
      createMockApiClient({
        playbookGetMove: async () => move([APPROVED_V1]),
        playbookListMoveUses: async () => [],
      }).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole(UI.reviseMoveButton.role, { name: UI.reviseMoveButton.name }),
    );
    const dialog = screen.getByRole(UI.reviseMoveModal.role, { name: UI.reviseMoveModal.name });
    await expect(
      within(dialog).getByRole(UI.startRevisionButton.role, { name: UI.startRevisionButton.name }),
    ).toBeVisible();
  },
});

/** Page toast docks top-left with concise copy and colour-only hover. */
export const PageToastAndConciseCopy = meta.story({
  name: '[REQ-playbook-ui-007.S5] [REQ-playbook-ui-009.S2] [REQ-playbook-ui-009.S3] Page toast and concise copy',
  parameters: {
    apiClient: () =>
      createMockApiClient({
        playbookGetMove: async () => move([APPROVED_V1]),
        playbookListMoveUses: async () => USES_V1,
        playbookCreateMoveUse: async ({ cutRef, variant }) =>
          makeDefaultMoveUse({ id: 'mu_new', cutRef, variant }),
      }).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const addBtn = await canvas.findByRole(UI.addMoveUseButton.role, {
      name: UI.addMoveUseButton.name,
    });
    await userEvent.hover(addBtn);
    await expect(getComputedStyle(addBtn).transform).toBe('none');
    await userEvent.click(addBtn);
    const dialog = screen.getByRole(UI.addMoveUseModal.role, { name: UI.addMoveUseModal.name });
    await userEvent.type(
      within(dialog).getByRole(UI.moveUseCutRefInput.role, { name: UI.moveUseCutRefInput.name }),
      'cut_99',
    );
    await userEvent.click(
      within(dialog).getByRole(UI.saveMoveUseButton.role, { name: UI.saveMoveUseButton.name }),
    );
    const toastRegion = await screen.findByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
    await expect(await within(toastRegion).findByText('Move use created')).toBeVisible();
  },
});

/** Dark colour scheme parity on Playbook detail. */
export const DarkSchemeDetail = meta.story({
  name: '[REQ-playbook-ui-008.S3] Dark colour scheme parity',
  globals: { colorScheme: 'dark' },
  parameters: {
    apiClient: () =>
      createMockApiClient({
        playbookGetMove: async () => move([READY_V1]),
        playbookListMoveUses: async () => USES_V1,
      }).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole('heading', { level: 1, name: 'Number Lands' }),
    ).toBeInTheDocument();
    await expect(document.documentElement.getAttribute('data-mantine-color-scheme')).toBe('dark');
  },
});

let releaseVersionUses: (() => void) | undefined;

/** Version selection keeps its focus while the selected version's uses load. */
export const VersionSwitchRetainsFocus = meta.story({
  name: '[REQ-playbook-ui-003.S6] Version switch retains focus during uses refresh',
  tags: ['no-visual'],
  parameters: {
    apiClient: () => {
      const refreshed = new Promise<MoveUse[]>((resolve) => {
        releaseVersionUses = () => resolve([makeDefaultMoveUse({ cutRef: 'focus_cut' })]);
      });
      return createMockApiClient({
        playbookGetMove: async () =>
          move([APPROVED_V1, makeDefaultMoveVersionDetail({ id: 'mv_2', versionNumber: 2 })], {
            activeVersionId: 'mv_1',
          }),
        playbookListMoveUses: async ({ versionId }) => (versionId === 'mv_2' ? refreshed : []),
      }).client;
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const select = await canvas.findByRole(UI.moveVersionSelect.role, {
      name: UI.moveVersionSelect.name,
    });
    await userEvent.click(select);
    await userEvent.click(screen.getByRole('option', { name: /v2/ }));
    await expect(select).toHaveFocus();
    releaseVersionUses?.();
    await expect(await canvas.findByText('focus_cut')).toBeVisible();
    await expect(select).toHaveFocus();
  },
});
