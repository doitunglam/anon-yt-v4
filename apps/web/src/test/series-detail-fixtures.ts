import { screen, within, type BoundFunctions, type queries } from '@testing-library/react';
import type { AgentEvent, FieldDefinition, SeriesDetail } from '@aio/contract';
import { createElement } from 'react';
import { SeriesDetailPage } from '../features/series-detail';
import { TID, UI } from '../shared/ui/lib/test-ids';
import type { createMockApiClient } from './mock-api';
import { makeDefaultSeriesDetail } from './mock-api';
import { renderWithProviders } from './render';

/**
 * Shared data and locators for the Series detail page tests (`REQ-series-014`, `REQ-series-015`,
 * `REQ-series-ui-002..010`). The page renders through the full app provider stack
 * (`renderWithProviders`: MantineProvider, Notifications, React Query, ApiProvider, ToastProvider),
 * and every locator reads a registered identity from `UI` / `TID` (`specs/changes/series/ui-ids.md`).
 */

type Client = ReturnType<typeof createMockApiClient>['client'];
type Scope = BoundFunctions<typeof queries>;
interface Identity {
  role: string;
  name: string;
}

/** Renders the detail page for `ser_1` on `ch_1` (or the given ids) with the full provider stack. */
export function renderSeriesDetail(client: Client, ids = { channelId: 'ch_1', seriesId: 'ser_1' }) {
  return renderWithProviders(
    createElement(SeriesDetailPage, { channelId: ids.channelId, seriesId: ids.seriesId }),
    { client },
  );
}

export const byId = (scope: Scope, id: Identity) =>
  scope.getByRole(id.role as never, { name: id.name });
export const queryById = (scope: Scope, id: Identity) =>
  scope.queryByRole(id.role as never, { name: id.name });
export const findById = (scope: Scope, id: Identity) =>
  scope.findByRole(id.role as never, { name: id.name });
/** Includes elements a modal hides from the accessibility tree, for pending-lock sweeps. */
export const queryAnyById = (scope: Scope, id: Identity) =>
  scope.queryAllByRole(id.role as never, { name: id.name, hidden: true });

export const page = () => screen as Scope;
export const activity = () => within(screen.getByTestId(TID.seriesActivity));
export const queryActivity = () => screen.queryByTestId(TID.seriesActivity);
export const planSection = () => within(byId(page(), UI.seriesPlanSection));
export const checklistSection = () => within(byId(page(), UI.seriesChecklistSection));
export const episodesSection = () => within(byId(page(), UI.plannedEpisodesSection));
export const statusPill = () => screen.getByTestId(TID.entityStatusBadge);
export const editSeriesModal = () => within(byId(page(), UI.editSeriesModal));
export const reworkModal = () => within(byId(page(), UI.reworkPlanModal));
export const toastRegion = () => screen.getByRole(UI.toastRegion.role, { name: '' });

/** The checklist rows of the shown series, in order. */
export const checklistRows = () => checklistSection().queryAllByTestId(TID.checklistRow);
/** The proposed-slate idea rows, in order. */
export const ideaRows = () =>
  within(byId(page(), UI.proposedSlate)).queryAllByTestId(TID.proposedIdeaRow);
/** The materialized planned-episode rows, in order. */
export const episodeRows = () => episodesSection().queryAllByTestId(TID.episodeRow);

export function seriesField(
  key: string,
  label: string,
  overrides: Partial<FieldDefinition> = {},
): FieldDefinition {
  return {
    key,
    label,
    level: 'series',
    kind: 'text',
    filledBy: 'owner',
    instruction: `What ${label.toLowerCase()} means for this series`,
    givenTo: ['ot_series_plan'],
    removed: false,
    ...overrides,
  };
}

export const PLAN: NonNullable<SeriesDetail['plan']> = {
  premise: 'Public companies hide debt in operating leases.',
  promise: 'Spot real leverage in any 10-K in 5 minutes.',
  episodes: [
    {
      order: 1,
      title: 'The Lease Illusion',
      question: 'How do operating leases distort debt ratios?',
      pitch: 'Walk through a retail 10-K footnote.',
      demand: 'High',
      surprise: 'Double debt',
      cost: 'Low',
    },
    {
      order: 2,
      title: 'Pension Time Bombs',
      question: 'When do pension deficits eat cash flow?',
      pitch: 'Compare discount rate assumptions.',
      demand: 'Medium',
      surprise: 'Hidden deficits',
      cost: 'Low',
    },
    {
      order: 3,
      title: 'Supply Chain Factoring',
      question: 'Is reverse factoring just hidden debt?',
      pitch: 'Trace accounts payable spikes.',
      demand: 'High',
      surprise: 'Liquidity cliff',
      cost: 'Medium',
    },
  ],
};

export const PASSING_CHECKS = [
  { criterion: 'Premise is specific', passed: true, note: 'Names the footnote' },
  { criterion: 'Promise is measurable', passed: true, note: 'Five minutes per 10-K' },
  { criterion: 'Episodes build on each other', passed: true, note: 'Leases, then pensions' },
  { criterion: 'Each episode has a question', passed: true, note: 'Three questions' },
];

export const PASSED_REVIEW: NonNullable<SeriesDetail['reviewRun']> = {
  passed: true,
  rounds: [{ round: 1, allPassed: true, checks: PASSING_CHECKS }],
};

export const FAILED_REVIEW: NonNullable<SeriesDetail['reviewRun']> = {
  passed: false,
  rounds: [
    {
      round: 3,
      allPassed: false,
      checks: [
        {
          criterion: 'Every episode has a distinct question',
          passed: false,
          note: 'Episodes 2 and 3 overlap',
        },
      ],
    },
  ],
};

/** The plan's ideas as the episodes the server materializes on approval. */
export function materialized(plan = PLAN): SeriesDetail['episodes'] {
  return plan.episodes.map((ep) => ({
    id: `ep_${ep.order}`,
    seriesId: 'ser_1',
    channelId: 'ch_1',
    ...ep,
    status: 'planned' as const,
    createdAt: '2026-11-29T10:00:07Z',
    updatedAt: '2026-11-29T10:00:07Z',
  }));
}

export const TARGET_AUDIENCE = seriesField('target_audience', 'Target audience');
export const HOOK_STYLE = seriesField('hook_style', 'Hook style', { filledBy: 'ai' });

export const PROPOSED: SeriesDetail = makeDefaultSeriesDetail({
  id: 'ser_1',
  channelId: 'ch_1',
  title: 'Hidden Balance Sheets',
  planStatus: 'proposed',
  activeRunId: 'run_1',
  plan: PLAN,
  reviewRun: PASSED_REVIEW,
  fieldDefinitions: [TARGET_AUDIENCE, HOOK_STYLE],
  fieldValues: { target_audience: 'Retail investors', hook_style: 'Cold open on a number' },
});

export const APPROVED: SeriesDetail = {
  ...PROPOSED,
  planStatus: 'approved',
  episodes: materialized(),
};

export const drafting = (runId = 'run_1', overrides: Partial<SeriesDetail> = {}): SeriesDetail =>
  makeDefaultSeriesDetail({
    id: 'ser_1',
    planStatus: 'drafting',
    activeRunId: runId,
    ...overrides,
  });

/** One streamed event of `runId`. */
export function ev(
  seq: number,
  type: string,
  extra: Record<string, unknown> = {},
  runId = 'run_1',
): AgentEvent {
  return {
    runId,
    seq,
    type,
    traceId: 't1',
    ts: `2026-11-30T10:00:${String(seq).padStart(2, '0')}Z`,
    ...extra,
  } as AgentEvent;
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
