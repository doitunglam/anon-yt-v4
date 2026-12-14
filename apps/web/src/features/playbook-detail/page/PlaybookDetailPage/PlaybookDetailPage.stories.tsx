import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test';
import type { AgentEvent, MoveDetail, MoveUse, MoveVersionDetail } from '@aio/contract';
import preview from '../../../../../.storybook/preview';
import { TID, UI } from '../../../../shared/ui';
import {
  createControlledEventStream,
  createMockApiClient,
  makeDefaultMoveDetail,
  makeDefaultMoveUse,
  makeDefaultMoveVersionDetail,
} from '../../../../test/mock-api';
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
  args: { moveId: 'move_1', onBackToPlaybook: fn() },
});

/** [REQ-playbook-014.S1] The move read is still in flight: only the loading copy renders. */
export const Loading = meta.story({
  name: '[REQ-playbook-014.S1] Loading',
  parameters: {
    apiClient: () => createMockApiClient({ playbookGetMove: () => new Promise(() => {}) }).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByText('Loading move…')).toBeInTheDocument();
    await expect(canvas.queryByRole('heading', { level: 1 })).toBeNull();
    await expect(canvas.queryByRole('button', { name: 'Build Version' })).toBeNull();
  },
});

/**
 * [REQ-playbook-014.S1] The move read failed: the not-found copy replaces the page and Back to
 * Playbook reports the navigation.
 */
export const NotFoundLoadError = meta.story({
  name: '[REQ-playbook-014.S1] Not found load error',
  parameters: {
    apiClient: () =>
      createMockApiClient({ playbookGetMove: async () => Promise.reject(new Error('NOT_FOUND')) })
        .client,
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(await canvas.findByText('Move not found.')).toBeInTheDocument();
    await expect(canvas.queryByRole('heading', { level: 1 })).toBeNull();
    await userEvent.click(canvas.getByRole('button', { name: 'Back to Playbook' }));
    await expect(args.onBackToPlaybook).toHaveBeenCalledTimes(1);
  },
});

/**
 * [REQ-playbook-014.S1] A `proposed` + `idle` version before its first build: Build Version and
 * Reject are offered, Approve and Retry are not, and no review run is recorded.
 */
export const ProposedIdleWithBuild = meta.story({
  name: '[REQ-playbook-014.S1] Proposed idle with build',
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

    await step('Build Version and Reject are offered; Approve and Retry are not', async () => {
      await expect(canvas.getByRole('button', { name: 'Build Version' })).toBeEnabled();
      await expect(canvas.getByRole('button', { name: 'Reject' })).toBeEnabled();
      await expect(canvas.queryByRole('button', { name: 'Approve' })).toBeNull();
      await expect(canvas.queryByRole('button', { name: 'Retry' })).toBeNull();
    });

    await step('no review run is recorded and the uses list is empty', async () => {
      await expect(canvas.getByText('No review run recorded yet.')).toBeInTheDocument();
      await expect(canvas.getByText('No cut uses it yet.')).toBeInTheDocument();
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
  name: '[REQ-playbook-014.S1][REQ-playbook-014.S4] Building live steps',
  parameters: buildingServer.parameters,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the replayed steps render in seq order', async () => {
      await expect(await canvas.findByText('Live Steps')).toBeInTheDocument();
      await expect(await canvas.findByText('#1')).toBeInTheDocument();
      await expect(canvas.getByText('queued')).toBeInTheDocument();
      await expect(await canvas.findByText('playbook.move.draft — Round 1')).toBeInTheDocument();
      const steps = canvas.getByRole('region', { name: 'Live Build Steps' }).querySelectorAll('li');
      await expect(steps).toHaveLength(2);
      await expect(steps[0]).toHaveTextContent('#1');
      await expect(steps[1]).toHaveTextContent('#2');
    });

    await step('a live step appended by the worker renders after the replayed ones', async () => {
      buildingServer.live().push(ev('run_pb_1', 3, 'step', { node: 'playbook.move.measure' }));
      await expect(await canvas.findByText('playbook.move.measure')).toBeInTheDocument();
    });

    await step(
      'Revise Move is disabled while a version is building and Approve is absent',
      async () => {
        await expect(canvas.getByRole('button', { name: 'Revise Move' })).toBeDisabled();
        await expect(canvas.queryByRole('button', { name: 'Approve' })).toBeNull();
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
  name: '[REQ-playbook-014.S5] Reconnecting banner',
  parameters: reconnectServer.parameters,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the first stream delivered both stored steps', async () => {
      await expect(await canvas.findByText('playbook.move.draft')).toBeInTheDocument();
      await expect(reconnectServer.live().opened).toBe(1);
    });

    await step('dropping the stream shows the Reconnecting… badge', async () => {
      reconnectServer.live().drop();
      await expect(await canvas.findByText('Reconnecting…')).toBeInTheDocument();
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
  name: '[REQ-playbook-014.S1][REQ-playbook-014.S3] Populated proposed ready',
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

    await step('the checklist shows its passing items and Passed badge', async () => {
      await expect(canvas.getByText('Passed')).toBeInTheDocument();
      await expect(canvas.getByText('Round 1 (All passed)')).toBeInTheDocument();
      await expect(canvas.getAllByText('✓')).toHaveLength(2);
      await expect(canvas.queryByText('✗')).toBeNull();
    });

    await step('Approve is offered and no cut uses it yet', async () => {
      await expect(canvas.getByRole('button', { name: 'Approve' })).toBeEnabled();
      await expect(canvas.getByRole('button', { name: 'Reject' })).toBeEnabled();
      await expect(canvas.getByText('No cut uses it yet.')).toBeInTheDocument();
    });
  },
});

/**
 * [REQ-playbook-014.S1][REQ-playbook-014.S3] An `approved` + `ready` version with two recorded
 * uses: the uses list renders, Revise Move is enabled and the approval controls are gone.
 */
export const PopulatedApprovedWithUses = meta.story({
  name: '[REQ-playbook-014.S1][REQ-playbook-014.S3] Populated approved with uses',
  parameters: {
    apiClient: () =>
      createMockApiClient({
        playbookGetMove: async () => move([APPROVED_V1]),
        playbookListMoveUses: async () => USES_V1,
      }).client,
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the header shows Approved and Ready', async () => {
      await expect(
        await canvas.findByRole('heading', { level: 1, name: 'Number Lands' }),
      ).toBeInTheDocument();
      await expect(canvas.getByText('Approved')).toBeInTheDocument();
      await expect(canvas.getByText('Ready')).toBeInTheDocument();
    });

    await step('both recorded uses render with their cut ref and variant', async () => {
      await expect(canvas.getByText('Move Uses (v1)')).toBeInTheDocument();
      await expect(canvas.getByText('cut_01')).toBeInTheDocument();
      await expect(canvas.getByText('cut_09')).toBeInTheDocument();
      await expect(canvas.queryByText('No cut uses it yet.')).toBeNull();
      const uses = canvas.getByRole('region', { name: 'Move Uses' }).querySelectorAll('li');
      await expect(uses).toHaveLength(2);
    });

    await step('Revise Move is enabled and the approval controls are gone', async () => {
      await expect(canvas.getByRole('button', { name: 'Revise Move' })).toBeEnabled();
      for (const name of ['Approve', 'Reject', 'Build Version', 'Retry']) {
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

    await step('the header reads Rejected and Idle', async () => {
      await expect(
        await canvas.findByRole('heading', { level: 1, name: 'Number Lands' }),
      ).toBeInTheDocument();
      await expect(canvas.getByText('Rejected')).toBeInTheDocument();
      await expect(canvas.getByText('Idle')).toBeInTheDocument();
    });

    await step('no action control is offered', async () => {
      for (const name of ['Approve', 'Reject', 'Build Version', 'Retry']) {
        await expect(canvas.queryByRole('button', { name })).toBeNull();
      }
    });

    await step('the Move Use creation form is hidden', async () => {
      await expect(canvas.getByText('No cut uses it yet.')).toBeInTheDocument();
      await expect(canvas.queryByLabelText('Cut Ref')).toBeNull();
      await expect(canvas.queryByRole('button', { name: 'Add Move Use' })).toBeNull();
    });
  },
});

/**
 * [REQ-playbook-014.S2] A transient `playbook.move.review` failure: the banner names the task and
 * error, and Retry calls `playbook.retryMoveBuild` with a pending toast.
 */
export const FailedTransientWithRetry = meta.story({
  name: '[REQ-playbook-014.S2] Failed transient with retry',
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

    await step('the failure banner names the failed task and its error', async () => {
      await expect(await canvas.findByText('Build Failed')).toBeInTheDocument();
      await expect(canvas.getByText('playbook.move.review')).toBeInTheDocument();
      await expect(canvas.getByText('Model timeout')).toBeInTheDocument();
    });

    await step('Retry is offered and calls retryMoveBuild with a pending toast', async () => {
      await userEvent.click(await canvas.findByRole('button', { name: 'Retry' }));
      await expect(await canvas.findByRole('button', { name: 'Retry' })).toBeDisabled();
      const status = await screen.findByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
      await expect(within(status).getByText('Retrying failed step…')).toBeInTheDocument();
      await expect(canvas.queryByRole('button', { name: 'Approve' })).toBeNull();
    });
  },
});

/**
 * [REQ-playbook-014.S2] A checklist-exhausted failure: the failing round with its note, the
 * Revise guidance, and no Retry or Approve.
 */
export const FailedChecklistExhausted = meta.story({
  name: '[REQ-playbook-014.S2] Failed checklist exhausted',
  parameters: {
    apiClient: () =>
      createMockApiClient({
        playbookGetMove: async () => move([FAILED_CHECKLIST_V1]),
        playbookListMoveUses: async () => [],
      }).client,
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('every failing round renders with its crossed item', async () => {
      await expect(await canvas.findByText('Not Passed')).toBeInTheDocument();
      await expect(canvas.getByText('Round 1 (Needs revision)')).toBeInTheDocument();
      await expect(canvas.getByText('Round 3 (Needs revision)')).toBeInTheDocument();
      await expect(canvas.getAllByText('✗')).toHaveLength(3);
      await expect(canvas.queryByText('✓')).toBeNull();
      await expect(canvas.getByText(/Still names a specific quarter/)).toBeInTheDocument();
    });

    await step('the banner points at Revise Move and hides Retry and Approve', async () => {
      await expect(
        canvas.getByText(
          'Checklist exhausted after review rounds. Revise this move with notes below to create a new version.',
        ),
      ).toBeInTheDocument();
      await expect(canvas.queryByRole('button', { name: 'Retry' })).toBeNull();
      await expect(canvas.queryByRole('button', { name: 'Approve' })).toBeNull();
      await expect(canvas.getByRole('button', { name: 'Revise Move' })).toBeInTheDocument();
    });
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
  name: '[REQ-playbook-014.S4] Version switcher multiple versions',
  tags: ['no-visual'],
  parameters: versionSwitchServer.parameters,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('v2 is building and its live steps render', async () => {
      await expect(await canvas.findByText('Number Lands')).toBeInTheDocument();
      await expect(canvas.getByText('Building')).toBeInTheDocument();
      await expect(await canvas.findByText('playbook.move.draft')).toBeInTheDocument();
    });

    await step('switching to v1 clears the stale live steps', async () => {
      await userEvent.click(canvas.getByRole('button', { name: 'v1' }));
      await waitFor(() => expect(canvas.queryByText('playbook.move.draft')).toBeNull());
      await expect(canvas.queryByRole('region', { name: 'Live Build Steps' })).toBeNull();
    });

    await step('v1 shows its own approved checklist and no use yet', async () => {
      await expect(await canvas.findByText('Approved')).toBeInTheDocument();
      await expect(canvas.getByText('Round 1 (All passed)')).toBeInTheDocument();
      await expect(canvas.getByText('No cut uses it yet.')).toBeInTheDocument();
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
  name: '[REQ-playbook-014.S4] Action pending disabled',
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
      await expect(canvas.getByRole('button', { name: 'Approve' })).toBeDisabled();
      for (const name of ['Reject', 'Revise Move', 'Add Move Use']) {
        await expect(canvas.getByRole('button', { name })).toBeDisabled();
      }
    });
  },
});

/**
 * [REQ-playbook-014.S1] A confirmed approve whose follow-up read fails: the toast reports the
 * success and the failed refresh, and it is not an error toast.
 */
export const RefreshFailedAfterActionToast = meta.story({
  name: '[REQ-playbook-014.S1] Refresh failed after action toast',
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

    await step('the toast reports the success and the failed refresh, not an error', async () => {
      const status = await screen.findByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
      const toast = await within(status).findByText(
        'Approval submitted, but refresh failed: Network down',
      );
      await expect(toast).toBeInTheDocument();
      const errorToast = within(status)
        .queryAllByTestId(TID.toastItem)
        .find((item) => item.getAttribute('data-status') === 'error');
      await expect(errorToast ?? null).toBeNull();
    });
  },
});

/**
 * [REQ-playbook-014.S4] An approve the server refuses because the version was rejected
 * elsewhere: the persistent error toast shows and the page re-reads to the server's Rejected state.
 */
export const ActionConflictErrorToast = meta.story({
  name: '[REQ-playbook-014.S4] Action conflict error toast',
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

    await step('the owner fills the cut ref and submits', async () => {
      await expect(await canvas.findByText('No cut uses it yet.')).toBeInTheDocument();
      await userEvent.type(canvas.getByLabelText('Cut Ref'), 'cut_09');
      await userEvent.click(canvas.getByRole('button', { name: 'Add Move Use' }));
    });

    await step('the success toast confirms the recorded use', async () => {
      const status = await screen.findByRole(UI.toastRegion.role, { name: UI.toastRegion.name });
      await expect(
        await within(status).findByText('Recorded move use for cut_09'),
      ).toBeInTheDocument();
      const errorToast = within(status)
        .queryAllByTestId(TID.toastItem)
        .find((item) => item.getAttribute('data-status') === 'error');
      await expect(errorToast ?? null).toBeNull();
    });

    await step('cut_09 appears in the list without a reload and the form clears', async () => {
      await expect(await canvas.findByText('cut_09')).toBeInTheDocument();
      await expect(canvas.queryByText('No cut uses it yet.')).toBeNull();
      await expect(canvas.getByLabelText('Cut Ref')).toHaveValue('');
    });
  },
});
