import type { AgentEvent, SeriesDetail } from '@aio/contract';
import { expect, screen, userEvent, waitFor, within } from 'storybook/test';
import { expectHeldForCapture, holdToastForCapture } from '../../../../../.storybook/capture';
import preview from '../../../../../.storybook/preview';
import { TID, UI } from '../../../../shared/ui';
import { createFakeSeriesServer } from '../../../../test/fake-series-server';
import {
  createControlledEventStream,
  createMockApiClient,
  makeDefaultChannelDetail,
  makeDefaultSeriesDetail,
} from '../../../../test/mock-api';
import { expectStoryRowRhythm } from '../../../../test/story-row-rhythm';
import { isMobileViewport } from '../../../../visual/viewport';
import {
  APPROVED,
  FAILED_REVIEW,
  PLAN,
  PROPOSED,
  TARGET_AUDIENCE,
  drafting,
  ev,
  materialized,
  seriesField,
} from '../../../../test/series-detail-fixtures';
import { SeriesDetailPage } from './SeriesDetailPage';

/**
 * UI layer (docs/testing-guide.md §6) for the Studio desk series detail page: one story per state
 * of the detail state table (`specs/changes/series/test-list.md`), each with a `play` test.
 * Live states render from the replaying fake series server, so the activity zone shows the page's
 * own subscription. Stories without `no-visual` are captured by the visual layer; their baselines
 * need the owner's deliberate approval (never approved by this suite).
 */

type Canvas = ReturnType<typeof within>;
interface Identity {
  role: string;
  name: string;
}
const byId = (scope: Canvas, id: Identity) => scope.getByRole(id.role as never, { name: id.name });
const findById = (scope: Canvas, id: Identity) =>
  scope.findByRole(id.role as never, { name: id.name });
const queryById = (scope: Canvas, id: Identity) =>
  scope.queryByRole(id.role as never, { name: id.name });
const portal = () => within(document.body);
const toastRegion = () => screen.getByRole(UI.toastRegion.role, { name: '' });

const validChannel = () => makeDefaultChannelDetail({ id: 'ch_1', name: 'Anon Analyst' });
type ClientOverrides = Parameters<typeof createMockApiClient>[0];

/** A client over a fresh replay server, so `series.planEvents` streams like the API does. */
function replayClient(
  initial: SeriesDetail,
  stored: Record<string, Array<Record<string, unknown>>> = {},
  extra: ClientOverrides = {},
) {
  return () => {
    const server = createFakeSeriesServer(initial, stored as never);
    return createMockApiClient({
      channelsGet: async () => validChannel(),
      seriesGet: () => server.get(),
      seriesApprovePlan: () => server.approvePlan(),
      seriesPlanEvents: (input, options) => server.planEvents(input, options),
      ...extra,
    }).client;
  };
}

/** A plain mock client: `series` is served by `series.get`, `extra` overrides any call. */
function mockClient(series: SeriesDetail | (() => SeriesDetail), extra: ClientOverrides = {}) {
  return () =>
    createMockApiClient({
      channelsGet: async () => validChannel(),
      seriesGet: async () => (typeof series === 'function' ? series() : series),
      seriesPlanEvents: async () => createControlledEventStream().iterable,
      ...extra,
    }).client;
}

const NONE = makeDefaultSeriesDetail({
  planStatus: 'none',
  fieldDefinitions: [TARGET_AUDIENCE],
  fieldValues: {},
});
const FAILED_TASK = makeDefaultSeriesDetail({
  planStatus: 'failed',
  activeRunId: 'run_1',
  failedTask: 'series.plan.review',
  failedError: 'Model timeout',
  fieldDefinitions: [TARGET_AUDIENCE],
  fieldValues: { target_audience: 'Retail investors' },
});
const FAILED_CHECKLIST = makeDefaultSeriesDetail({
  planStatus: 'failed',
  activeRunId: 'run_2',
  plan: PLAN,
  failedTask: 'series.plan.review',
  failedError: 'Checklist did not pass after 3 rounds',
  reviewRun: FAILED_REVIEW,
});
const LIVE_EVENTS = [
  { type: 'queued' },
  { type: 'running', workerId: 'w1' },
  { type: 'step', node: 'series.plan.draft', detail: 'Round 1' },
  { type: 'step', node: 'series.plan.review', detail: 'Round 1' },
];
const LONG_TITLE = 'Hidden balance sheets of the largest retailers and what their leases say '
  .repeat(2)
  .trim();
const STRESS = {
  ...PROPOSED,
  title: LONG_TITLE.slice(0, 120).trim(),
  fieldDefinitions: [
    TARGET_AUDIENCE,
    seriesField('source_url', 'Primary source URL'),
    seriesField('hook_style', 'Hook style', { filledBy: 'ai' }),
    seriesField('episode_hook', 'Episode hook', { level: 'episode' }),
  ],
  fieldValues: {
    target_audience: 'Retail investors who read annual reports on their phone',
    source_url: `https://example.com/${'filings'.repeat(36)}`,
  },
};

const meta = preview.meta({
  title: 'Features/SeriesDetailPage',
  component: SeriesDetailPage,
  args: { channelId: 'ch_1', seriesId: 'ser_1' },
});

const heading = (canvas: Canvas, title = PROPOSED.title) =>
  canvas.findByRole('heading', { level: 1, name: title });

export const Loading = meta.story({
  name: '[REQ-series-ui-010.S2] Loading',
  parameters: { apiClient: mockClient(PROPOSED, { seriesGet: () => new Promise(() => {}) }) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByTestId(TID.seriesDetailLoading)).toBeInTheDocument();
    await expect(canvas.queryByRole('heading', { level: 1 })).toBeNull();
    await expect(queryById(canvas, UI.deleteSeriesButton)).toBeNull();
  },
});

export const LoadError = meta.story({
  name: '[REQ-series-ui-010.S2] Load error',
  parameters: {
    apiClient: mockClient(PROPOSED, {
      seriesGet: () => Promise.reject(new Error('API is unreachable')),
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole('alert')).toHaveTextContent(
      'Could not load series: API is unreachable',
    );
    for (const id of [UI.editSeriesButton, UI.deleteSeriesButton, UI.generatePlanButton]) {
      await expect(queryById(canvas, id)).toBeNull();
    }
  },
});

export const NonePlanValid = meta.story({
  name: '[REQ-series-014.S4] [REQ-series-ui-003.S1] [REQ-series-ui-005.S1] No plan on a valid channel',
  parameters: { apiClient: mockClient(NONE) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await heading(canvas, NONE.title);
    await expect(canvas.getByTestId(TID.entityStatusBadge)).toHaveTextContent('No plan');
    await expect(byId(canvas, UI.generatePlanButton)).toBeEnabled();
    await expect(byId(canvas, UI.editSeriesButton)).toBeEnabled();
    await expect(byId(canvas, UI.deleteSeriesButton)).toBeEnabled();
    for (const id of [UI.approvePlanButton, UI.reworkPlanButton, UI.retryPlanButton]) {
      await expect(queryById(canvas, id)).toBeNull();
    }
    await expect(canvas.queryByTestId(TID.seriesActivity)).toBeNull();
    await expect(byId(canvas, UI.addFieldValueButton(TARGET_AUDIENCE.label))).toBeInTheDocument();
  },
});

export const NoneChannelInvalid = meta.story({
  name: '[REQ-series-014.S4] No plan on a refused channel',
  parameters: {
    apiClient: mockClient(NONE, {
      channelsGet: async () =>
        makeDefaultChannelDetail({
          id: 'ch_1',
          planValidation: { valid: false, refusal: 'No outputs', problems: [] },
        }),
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByText('Channel output plan is not ready: No outputs'),
    ).toBeInTheDocument();
    await expect(byId(canvas, UI.generatePlanButton)).toBeDisabled();
    await expect(byId(canvas, UI.channelPlanLink)).toHaveAttribute(
      'href',
      '/channels/ch_1#production-plan',
    );
  },
});

/**
 * [REQ-series-014.S4] The refused-channel alert's `Open production plan` link is a 44px thumb target
 * on a 320px phone (`RULE-responsive`, ui-checklist B7). The play narrows the runner's iframe to
 * 320px (as the ToastProvider B7 step does) and restores it; BackstopJS opens the story at its own
 * capture width, so it is kept out of the visual set.
 */
export const NoneChannelInvalidPhoneLink = meta.story({
  name: '[REQ-series-014.S4] Refused channel plan link is a 44px target at 320',
  tags: ['no-visual'],
  parameters: {
    apiClient: mockClient(NONE, {
      channelsGet: async () =>
        makeDefaultChannelDetail({
          id: 'ch_1',
          planValidation: { valid: false, refusal: 'No outputs', problems: [] },
        }),
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByText('Channel output plan is not ready: No outputs'),
    ).toBeInTheDocument();
    const frame = window.frameElement as HTMLIFrameElement | null;
    if (!frame && window.innerWidth !== 320) return;
    const previous = frame ? { width: frame.style.width, height: frame.style.height } : null;
    if (frame) {
      frame.style.width = '320px';
      frame.style.height = '640px';
      await waitFor(() => expect(window.innerWidth).toBe(320));
    }
    try {
      await waitFor(() => {
        const box = byId(canvas, UI.channelPlanLink).getBoundingClientRect();
        expect(box.height, 'the link is at least 44px tall').toBeGreaterThanOrEqual(44);
        expect(box.width, 'the link is at least 44px wide').toBeGreaterThanOrEqual(44);
      });
    } finally {
      if (frame && previous) {
        frame.style.width = previous.width;
        frame.style.height = previous.height;
      }
    }
  },
});

export const DraftingLiveSteps = meta.story({
  name: '[REQ-series-015.S1] [REQ-series-015.S6] [REQ-series-ui-005.S1] Drafting live steps',
  parameters: { apiClient: replayClient(drafting(), { run_1: LIVE_EVENTS }) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await heading(canvas);
    const zone = within(await canvas.findByTestId(TID.seriesActivity));
    await expect(await zone.findByText('series.plan.review')).toBeInTheDocument();
    await expect(zone.getByText('series.plan.draft').tagName).toBe('CODE');
    await expect(canvas.getByTestId(TID.entityStatusBadge)).toHaveTextContent('Drafting');
    await expect(byId(canvas, UI.reworkPlanButton)).toBeEnabled();
    await expect(queryById(canvas, UI.approvePlanButton)).toBeNull();
  },
});

export const Reconnecting = meta.story({
  name: '[REQ-series-015.S5] [REQ-series-015.S12] [REQ-series-ui-005.S3] Reconnecting to live updates',
  parameters: {
    apiClient: mockClient(drafting(), {
      seriesPlanEvents: (() => {
        let opened = 0;
        return async () => {
          opened += 1;
          if (opened > 1) return new Promise<AsyncIterable<AgentEvent>>(() => {});
          const stream = createControlledEventStream();
          stream.push(ev(1, 'queued'));
          stream.push(ev(2, 'step', { node: 'series.plan.draft' }));
          stream.finish();
          return stream.iterable;
        };
      })(),
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const zone = within(await canvas.findByTestId(TID.seriesActivity));
    await expect(await zone.findByText('Reconnecting to live updates…')).toBeInTheDocument();
    await expect(zone.getAllByText('series.plan.draft')).toHaveLength(1);
  },
});

export const ProposedWithSlate = meta.story({
  name: '[REQ-series-014.S1] [REQ-series-ui-002.S1] [REQ-series-ui-006.S1] [REQ-series-ui-005.S2] [REQ-series-ui-008.S1] [REQ-series-ui-008.S2] [UIC-H7] Proposed plan with slate',
  parameters: { apiClient: mockClient(PROPOSED) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await heading(canvas);
    await expect(canvas.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    await expect(canvas.getAllByTestId(TID.profileFieldItem)).toHaveLength(2);
    await expect(canvas.getByTestId(TID.entityStatusBadge)).toHaveTextContent('Proposed');
    const plan = within(byId(canvas, UI.seriesPlanSection));
    await expect(plan.getByText(PLAN.premise)).toBeVisible();
    await expect(plan.getByText(PLAN.promise)).toBeVisible();
    const slate = within(byId(canvas, UI.proposedSlate));
    const ideas = slate.getAllByTestId(TID.proposedIdeaRow);
    await expect(ideas).toHaveLength(3);
    expectStoryRowRhythm(ideas, { label: 'Proposed slate ideas' });
    const checks = within(byId(canvas, UI.seriesChecklistSection)).getAllByTestId(TID.checklistRow);
    await expect(checks).toHaveLength(4);
    await expect(
      within(byId(canvas, UI.plannedEpisodesSection)).getByText('No planned episodes yet'),
    ).toBeVisible();
    const zone = within(canvas.getByTestId(TID.seriesActivity));
    await expect(byId(zone, UI.reviewPlanLink)).toHaveAttribute('href', '#series-plan');
    await expect(byId(canvas, UI.approvePlanButton)).toBeEnabled();
  },
});

export const SlateCollapsed = meta.story({
  name: '[REQ-series-ui-006.S1] Proposed slate collapsed',
  parameters: { apiClient: mockClient(PROPOSED) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await heading(canvas);
    const toggle = byId(within(byId(canvas, UI.seriesPlanSection)), UI.proposedSlateToggle);
    await userEvent.click(toggle);
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await waitFor(() => expect(canvas.queryByText(PLAN.episodes[0]!.question)).not.toBeVisible());
  },
});

export const ApprovedWithEpisodes = meta.story({
  name: '[REQ-series-014.S3] [REQ-series-ui-006.S3] [REQ-series-ui-007.S2] [UIC-H7] Approved with planned episodes',
  parameters: { apiClient: mockClient(APPROVED) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await heading(canvas);
    await expect(canvas.getByTestId(TID.entityStatusBadge)).toHaveTextContent('Approved');
    const rows = within(byId(canvas, UI.plannedEpisodesSection)).getAllByTestId(TID.episodeRow);
    await expect(rows.map((row) => row.textContent)).toEqual(
      PLAN.episodes.map((ep) => expect.stringContaining(`#${ep.order}`)),
    );
    // Below `md` the approved P4-R3 row is two lines, so one-line and equal-height rhythm apply
    // from `md` up (the PlannedEpisodesCard story's threshold); gaps are checked at every width.
    const inline = window.innerWidth >= 992;
    expectStoryRowRhythm(rows, {
      label: 'Planned episode rows',
      heights: inline,
      singleLine: inline,
    });
    await expect(canvas.queryByTestId(TID.seriesActivity)).toBeNull();
    await expect(byId(canvas, UI.reworkPlanButton)).toBeEnabled();
    for (const id of [UI.approvePlanButton, UI.generatePlanButton, UI.retryPlanButton]) {
      await expect(queryById(canvas, id)).toBeNull();
    }
  },
});

export const ChecklistShowMore = meta.story({
  name: '[REQ-series-ui-007.S1] Checklist bounded with Show more',
  parameters: {
    apiClient: mockClient({
      ...PROPOSED,
      reviewRun: {
        passed: true,
        rounds: [
          {
            round: 2,
            allPassed: true,
            checks: Array.from({ length: 8 }, (_, index) => ({
              criterion: `Check ${String.fromCharCode(65 + index)} holds`,
              passed: true,
              note: 'Holds',
            })),
          },
        ],
      },
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await heading(canvas);
    const checklist = within(byId(canvas, UI.seriesChecklistSection));
    const more = byId(checklist, UI.showMoreButton);
    await expect(more.textContent).not.toMatch(/\d/);
    await userEvent.click(more);
    await expect(await findById(checklist, UI.showLessButton)).toBeVisible();
    await expect(checklist.getByText('Check H holds')).toBeVisible();
  },
});

export const FailedTaskRetry = meta.story({
  name: '[REQ-series-015.S2] [REQ-series-ui-003.S1] Failed task with Retry',
  parameters: { apiClient: mockClient(FAILED_TASK) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const zone = within(await canvas.findByTestId(TID.seriesActivity));
    await expect(zone.getByText('series.plan.review').tagName).toBe('CODE');
    await expect(zone.getByText('Model timeout')).toBeVisible();
    await expect(byId(zone, UI.retryPlanButton)).toBeEnabled();
    await expect(canvas.getByTestId(TID.entityStatusBadge)).toHaveTextContent('Failed');
  },
});

export const FailedChecklistExhausted = meta.story({
  name: '[REQ-series-014.S2] [REQ-series-015.S3] [REQ-series-ui-006.S4] Failed checklist exhausted',
  parameters: { apiClient: mockClient(FAILED_CHECKLIST) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const zone = within(await canvas.findByTestId(TID.seriesActivity));
    await expect(queryById(canvas, UI.retryPlanButton)).toBeNull();
    await expect(queryById(canvas, UI.approvePlanButton)).toBeNull();
    await expect(byId(zone, UI.viewFailedChecksLink)).toHaveAttribute('href', '#series-checklist');
    const [row] = within(byId(canvas, UI.seriesChecklistSection)).getAllByTestId(TID.checklistRow);
    await expect(byId(within(row!), UI.checkFailedIcon)).toBeInTheDocument();
    await expect(row).toHaveTextContent('Episodes 2 and 3 overlap');
  },
});

export const FailureInfoOpen = meta.story({
  name: '[REQ-series-ui-003.S2] [REQ-series-ui-009.S1] Failure explanation opened by click',
  parameters: { apiClient: mockClient(FAILED_TASK) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const info = await findById(canvas, UI.seriesStatusInfoButton);
    await userEvent.hover(info);
    await expect(portal().queryByTestId(TID.statusRefusalPopover)).toBeNull();
    await userEvent.click(info);
    await expect(await portal().findByTestId(TID.statusRefusalPopover)).toHaveTextContent(
      'Model timeout',
    );
  },
});

export const DeleteConfirmInPlace = meta.story({
  name: '[REQ-series-ui-002.S3] Delete confirms in place',
  parameters: { apiClient: mockClient(PROPOSED) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await heading(canvas);
    await userEvent.click(byId(canvas, UI.deleteSeriesButton));
    await expect(byId(canvas, UI.confirmDeleteButton)).toBeVisible();
    await expect(byId(canvas, UI.cancelDeleteButton)).toBeVisible();
    await expect(portal().queryByRole('dialog')).toBeNull();
  },
});

export const EditSeriesClean = meta.story({
  name: '[REQ-series-ui-004.S1] [REQ-series-ui-003.S3] [REQ-series-ui-004.S4] [REQ-series-ui-004.S6] [REQ-series-ui-010.S1] Edit series open clean with stress data',
  tags: ['visual-viewport'],
  parameters: { apiClient: mockClient(STRESS) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await heading(canvas, STRESS.title);
    await userEvent.click(byId(canvas, UI.editSeriesButton));
    const modal = within(await findById(portal(), UI.editSeriesModal));
    await expect(modal.getByText('No changes')).toBeVisible();
    await expect(byId(modal, UI.saveSeriesChangesButton)).toBeDisabled();
    const rows = modal.getAllByTestId(TID.seriesFieldRow);
    await expect(rows).toHaveLength(3);
    await expect(modal.queryByRole('textbox', { name: 'Value of Episode hook' })).toBeNull();
    const ai = rows.find((row) => row.textContent?.includes('Hook style'))!;
    await expect(byId(within(ai), UI.actorAgentIcon)).toBeInTheDocument();
    await expect(byId(modal, UI.attributeValueInput('Hook style'))).not.toHaveAttribute('readonly');
    await expect(
      document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ).toBeLessThanOrEqual(0);
    expectStoryRowRhythm(rows, { label: 'Edit series field rows', ignoreExpandedRows: true });
  },
});

export const EditSeriesSaved = meta.story({
  name: '[REQ-series-ui-004.S1] [REQ-series-ui-009.S2] [REQ-series-ui-010.S6] Edit series saved closes',
  tags: ['visual-viewport'],
  parameters: {
    apiClient: (() => {
      let current: SeriesDetail = PROPOSED;
      return mockClient(() => current, {
        seriesUpdate: async (input) => {
          current = { ...current, title: input.title ?? current.title };
          return current;
        },
      });
    })(),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await heading(canvas);
    await userEvent.click(byId(canvas, UI.editSeriesButton));
    const modal = within(await findById(portal(), UI.editSeriesModal));
    const title = byId(modal, UI.seriesTitleInput);
    await userEvent.clear(title);
    await userEvent.type(title, 'Hidden Leverage');
    await userEvent.click(byId(modal, UI.saveSeriesChangesButton));
    await waitFor(() => expect(toastRegion()).toHaveTextContent('Series saved'));
    await waitFor(() =>
      expect(
        portal().queryByRole(UI.editSeriesModal.role, { name: UI.editSeriesModal.name }),
      ).toBeNull(),
    );
  },
});

export const EditSeriesDirtyClose = meta.story({
  name: '[REQ-series-ui-004.S2] Edit series dirty close asks first',
  tags: ['visual-viewport'],
  parameters: { apiClient: mockClient(PROPOSED) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await heading(canvas);
    await userEvent.click(byId(canvas, UI.editSeriesButton));
    const modal = within(await findById(portal(), UI.editSeriesModal));
    await userEvent.type(byId(modal, UI.seriesTopicInput), ' and pensions');
    await userEvent.keyboard('{Escape}');
    await expect(await findById(modal, UI.keepEditingButton)).toBeVisible();
    await expect(byId(modal, UI.discardChangesButton)).toBeVisible();
  },
});

export const ReworkDialogOpen = meta.story({
  name: '[REQ-series-ui-006.S2] Rework plan dialog with notes',
  tags: ['visual-viewport'],
  parameters: { apiClient: mockClient(APPROVED) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await heading(canvas);
    await userEvent.click(byId(canvas, UI.reworkPlanButton));
    const modal = within(await findById(portal(), UI.reworkPlanModal));
    await userEvent.type(byId(modal, UI.reworkNotesInput), 'Sharper angle on pensions');
    await expect(byId(modal, UI.startReworkButton)).toBeEnabled();
  },
});

export const ReworkStarted = meta.story({
  name: '[REQ-series-ui-006.S2] [REQ-series-015.S6] [REQ-series-ui-010.S6] Rework started closes with a page toast',
  parameters: {
    apiClient: (() => {
      let current: SeriesDetail = APPROVED;
      return mockClient(() => current, {
        seriesReworkPlan: async () => {
          current = drafting('run_2', { plan: PLAN, episodes: materialized() });
          return { runId: 'run_2', series: current };
        },
      });
    })(),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await heading(canvas);
    await userEvent.click(byId(canvas, UI.reworkPlanButton));
    const modal = within(await findById(portal(), UI.reworkPlanModal));
    await userEvent.type(byId(modal, UI.reworkNotesInput), 'Sharper angle');
    await userEvent.click(byId(modal, UI.startReworkButton));
    await waitFor(() => expect(queryById(portal(), UI.reworkPlanModal)).toBeNull());
    await waitFor(() => expect(toastRegion()).toHaveTextContent('Rework started'));
    await expect(await canvas.findByTestId(TID.seriesActivity)).toBeVisible();
  },
});

export const ApprovePending = meta.story({
  name: '[REQ-series-015.S7] [REQ-series-015.S11] Approve pending disables every action',
  parameters: {
    apiClient: mockClient(PROPOSED, { seriesApprovePlan: () => new Promise(() => {}) }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await findById(canvas, UI.approvePlanButton));
    for (const id of [
      UI.approvePlanButton,
      UI.reworkPlanButton,
      UI.editSeriesButton,
      UI.deleteSeriesButton,
    ]) {
      await waitFor(() => expect(byId(canvas, id)).toBeDisabled());
    }
  },
});

export const RefreshFailedAfterApprove = meta.story({
  name: '[REQ-series-015.S8] Refresh failed after a confirmed approve',
  parameters: {
    apiClient: (() => {
      let approved = false;
      return mockClient(PROPOSED, {
        seriesGet: async () => {
          if (approved) throw new Error('Network down');
          return PROPOSED;
        },
        seriesApprovePlan: async () => {
          approved = true;
          return { ok: true, runId: 'run_1' };
        },
      });
    })(),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await findById(canvas, UI.approvePlanButton));
    await waitFor(() => expect(toastRegion()).toHaveTextContent('Plan approved'));
    await waitFor(() => expect(toastRegion()).toHaveTextContent('Refresh failed: Network down'));
    // Both toasts are what the capture shows, so the success one is held past its auto-close.
    const progressLine = () => screen.queryByTestId(TID.toastAutoCloseProgress);
    await holdToastForCapture(progressLine);
    expectHeldForCapture(progressLine);
    await expect(toastRegion()).toHaveTextContent('Plan approved');
  },
});

export const ActionErrorReRead = meta.story({
  name: '[REQ-series-015.S16] Action error re-reads the server state',
  parameters: {
    apiClient: (() => {
      let current: SeriesDetail = NONE;
      return mockClient(() => current, {
        seriesStartPlan: async () => {
          current = {
            ...FAILED_TASK,
            failedTask: 'series.plan.draft',
            failedError: 'Could not queue the job: redis down',
          };
          throw new Error('redis down');
        },
      });
    })(),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await findById(canvas, UI.generatePlanButton));
    const zone = within(await canvas.findByTestId(TID.seriesActivity));
    await expect(await zone.findByText('Could not queue the job: redis down')).toBeVisible();
    await expect(byId(zone, UI.retryPlanButton)).toBeEnabled();
  },
});

export const StressProfile = meta.story({
  name: '[REQ-series-ui-002.S4] [REQ-series-ui-010.S1] Stress profile fits without overflow',
  parameters: { apiClient: mockClient(STRESS) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await heading(canvas, STRESS.title);
    await expect(canvas.getAllByTestId(TID.profileFieldItem)).toHaveLength(3);
    await expect(
      document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ).toBeLessThanOrEqual(0);
  },
});

export const AddValueFocusesEditor = meta.story({
  name: '[REQ-series-ui-002.S2] Add value opens Edit series on the field',
  tags: ['visual-viewport'],
  parameters: { apiClient: mockClient(NONE) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await heading(canvas, NONE.title);
    await userEvent.click(byId(canvas, UI.addFieldValueButton(TARGET_AUDIENCE.label)));
    const modal = within(await findById(portal(), UI.editSeriesModal));
    await waitFor(() =>
      expect(byId(modal, UI.attributeValueInput(TARGET_AUDIENCE.label))).toHaveFocus(),
    );
  },
});

export const RetryFollowsNewRun = meta.story({
  name: '[REQ-series-015.S4] Retry follows the new run',
  tags: ['no-visual'],
  parameters: {
    apiClient: (() => {
      let current: SeriesDetail = FAILED_TASK;
      return mockClient(() => current, {
        seriesRetryPlanTask: async () => {
          current = drafting('run_2');
          return { ok: true, runId: 'run_2', failedTask: 'series.plan.review' };
        },
        seriesPlanEvents: async () => {
          const stream = createControlledEventStream();
          stream.push(ev(1, 'step', { node: 'series.plan.measure' }, 'run_2'));
          return stream.iterable;
        },
      });
    })(),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const zone = within(await canvas.findByTestId(TID.seriesActivity));
    await userEvent.click(byId(zone, UI.retryPlanButton));
    await expect(
      await within(await canvas.findByTestId(TID.seriesActivity)).findByText('series.plan.measure'),
    ).toBeVisible();
    await expect(canvas.queryByText('Model timeout')).toBeNull();
  },
});

const VERY_LONG_NOTE =
  'Episodes two and three both ask how leverage hides off balance sheet; split them so one covers leases and the other pensions, and cite the footnote numbers in each pitch so the viewer can follow along in the filing. '
    .repeat(4)
    .trim();
const LONG_VALUES = {
  ...PROPOSED,
  fieldDefinitions: [TARGET_AUDIENCE, seriesField('source_url', 'Primary source URL')],
  fieldValues: {
    target_audience: VERY_LONG_NOTE,
    source_url: `https://example.com/${'filings'.repeat(36)}`,
  },
};

export const EditSeriesMobile = meta.story({
  name: '[REQ-series-ui-004.S3] [REQ-series-ui-010.S1] Edit series is full-screen at 320 and stacks long fields',
  tags: ['visual-viewport'],
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  parameters: { apiClient: mockClient(STRESS) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await heading(canvas, STRESS.title);
    await userEvent.click(byId(canvas, UI.editSeriesButton));
    const dialog = await findById(portal(), UI.editSeriesModal);
    await waitFor(() => {
      const rect = dialog.getBoundingClientRect();
      if (isMobileViewport()) {
        expect(rect.width).toBeGreaterThanOrEqual(window.innerWidth - 2);
        expect(rect.height).toBeGreaterThanOrEqual(window.innerHeight - 2);
      } else {
        expect(rect.width).toBeLessThan(window.innerWidth - 2);
        expect(rect.height).toBeLessThan(window.innerHeight - 2);
      }
    });
    const row = within(dialog)
      .getAllByTestId(TID.seriesFieldRow)
      .find((r) => r.textContent?.includes('Primary source URL'))!;
    await expect(row).toHaveAttribute('data-layout', isMobileViewport() ? 'stacked' : 'inline');
    const label = within(row).getByText('Primary source URL').getBoundingClientRect();
    const input = byId(
      within(row),
      UI.attributeValueInput('Primary source URL'),
    ).getBoundingClientRect();
    if (isMobileViewport()) {
      await expect(input.top).toBeGreaterThanOrEqual(label.bottom - 1);
    } else {
      await expect(input.left).toBeGreaterThanOrEqual(label.right - 1);
    }
    await expect(input.right).toBeLessThanOrEqual(window.innerWidth);
    await expect(
      document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ).toBeLessThanOrEqual(0);
  },
});

export const LongNoteShowsInFull = meta.story({
  name: '[REQ-series-ui-007.S3] A long checklist note shows in full with no hover layer',
  parameters: {
    apiClient: mockClient({
      ...PROPOSED,
      reviewRun: {
        passed: true,
        rounds: [
          {
            round: 1,
            allPassed: true,
            checks: [{ criterion: 'Premise is specific', passed: true, note: VERY_LONG_NOTE }],
          },
        ],
      },
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await heading(canvas);
    const checklist = within(byId(canvas, UI.seriesChecklistSection));
    // A check is read, not operated: the whole note, no control, no hover layer (`RULE-checklist`).
    const row = canvas.getAllByTestId(TID.checklistRow)[0]!;
    await expect(within(row).queryByRole('button')).toBeNull();
    await userEvent.hover(row);
    await expect(screen.queryByRole(UI.tooltipPopup.role)).toBeNull();
    const note = checklist.getByText(VERY_LONG_NOTE);
    await waitFor(() => expect(note.scrollHeight).toBeLessThanOrEqual(note.clientHeight + 1));
  },
});

export const AttributeCellsRestAndEdit = meta.story({
  name: '[REQ-series-ui-008.S3] Edit series value cells rest on one ellipsized line and wrap while editing',
  tags: ['visual-viewport'],
  parameters: { apiClient: mockClient(LONG_VALUES) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await heading(canvas);
    await userEvent.click(byId(canvas, UI.editSeriesButton));
    const dialog = within(await findById(portal(), UI.editSeriesModal));
    const [audience] = dialog.getAllByTestId(TID.seriesFieldRow);
    await expect(audience).toHaveAttribute('data-expanded', 'false');
    const resting = within(audience!).getByTestId(TID.attributeCellText);
    const style = getComputedStyle(resting);
    await expect({
      textOverflow: style.textOverflow,
      whiteSpace: style.whiteSpace,
      overflowX: style.overflowX,
      mask: style.maskImage,
    }).toEqual({
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
      overflowX: 'hidden',
      mask: 'none',
    });
    await expect(resting.scrollWidth).toBeGreaterThan(resting.clientWidth);

    const input = byId(within(audience!), UI.attributeValueInput('Target audience'));
    await userEvent.click(input);
    await expect(audience).toHaveAttribute('data-expanded', 'true');
    await expect(input).toHaveValue(VERY_LONG_NOTE);
    await expect(input.scrollHeight).toBeLessThanOrEqual(input.clientHeight + 1);
  },
});
