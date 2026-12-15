import type { SeriesDetail } from '@aio/contract';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { TID, UI } from '../../../../shared/ui';
import { createFakeSeriesServer } from '../../../../test/fake-series-server';
import {
  createControlledEventStream,
  createMockApiClient,
  makeDefaultChannelDetail,
  makeDefaultSeriesDetail,
} from '../../../../test/mock-api';
import {
  FAILED_REVIEW,
  PASSED_REVIEW,
  PLAN,
  PROPOSED,
  TARGET_AUDIENCE,
  activity,
  byId,
  drafting,
  editSeriesModal,
  episodeRows,
  ev,
  findById,
  materialized,
  page,
  queryActivity,
  queryAnyById,
  queryById,
  renderSeriesDetail,
  reworkModal,
  sleep,
  statusPill,
  toastRegion,
} from '../../../../test/series-detail-fixtures';

/**
 * Live progress, failure naming, Retry, Rework, pending locks and re-reads on the Studio desk
 * series detail page (`REQ-series-015`, `REQ-series-ui-005.S3`). Every behaviour of the former
 * old-UI tests is kept; the controls are the new registered identities (`Approve plan`, `Edit
 * series` modal, `Rework plan` modal, inline `Delete series…` icon, `series-activity` zone).
 */

type Client = Parameters<typeof createMockApiClient>[0];

function clientFor(series: SeriesDetail | (() => SeriesDetail), extra: Client = {}) {
  return createMockApiClient({
    channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
    seriesGet: async () => (typeof series === 'function' ? series() : series),
    ...extra,
  });
}

const failedTask = (overrides: Partial<SeriesDetail> = {}) =>
  makeDefaultSeriesDetail({
    planStatus: 'failed',
    activeRunId: 'run_1',
    failedTask: 'series.plan.review',
    failedError: 'Model timeout',
    ...overrides,
  });

describe('REQ-series-015 live progress and failures', () => {
  it('[REQ-series-015.S1] live steps render in the activity zone as they arrive, then the page updates to the proposed plan', async () => {
    const stream = createControlledEventStream();
    let current: SeriesDetail = drafting('run_live');
    const { client } = clientFor(() => current, {
      seriesPlanEvents: async () => stream.iterable,
    });
    renderSeriesDetail(client);
    await screen.findByRole('heading', { level: 1, name: current.title });

    stream.push(ev(1, 'step', { node: 'series.plan.draft' }, 'run_live'));
    const draft = await activity().findByText('series.plan.draft');
    expect(draft.tagName).toBe('CODE');
    stream.push(ev(2, 'step', { node: 'series.plan.review' }, 'run_live'));
    expect(await activity().findByText('series.plan.review')).toBeInTheDocument();

    current = PROPOSED;
    stream.push(ev(3, 'awaiting_approval', { prompt: 'Approve series plan' }, 'run_live'));
    stream.finish();

    expect(await findById(page(), UI.approvePlanButton)).toBeEnabled();
    expect(statusPill()).toHaveTextContent('Proposed');
  });

  it('[REQ-series-015.S2] a task failure shows the exact failedTask in Code and failedError, and Retry calls retryPlanTask with a toast', async () => {
    const user = userEvent.setup();
    const { client, spies } = clientFor(failedTask({ reviewRun: null }));
    renderSeriesDetail(client);

    const zone = await waitFor(() => activity());
    expect(zone.getByText('series.plan.review').tagName).toBe('CODE');
    expect(zone.getByText('Model timeout')).toBeInTheDocument();
    await user.click(byId(zone, UI.retryPlanButton));
    await waitFor(() =>
      expect(spies.seriesRetryPlanTask).toHaveBeenCalledWith({ seriesId: 'ser_1' }),
    );
    await waitFor(() => expect(toastRegion()).toHaveTextContent('Retry started'));
  });

  it('[REQ-series-015.S3] a checklist-exhausted failure offers Rework plan and View failed checks, never Retry, whatever the error text says', async () => {
    const { client } = clientFor(
      failedTask({
        failedError: 'Transient model timeout, please retry',
        reviewRun: FAILED_REVIEW,
      }),
    );
    renderSeriesDetail(client);

    const zone = await waitFor(() => activity());
    expect(queryById(page(), UI.retryPlanButton)).not.toBeInTheDocument();
    expect(byId(zone, UI.reworkPlanButton)).toBeInTheDocument();
    expect(byId(zone, UI.viewFailedChecksLink)).toHaveAttribute('href', '#series-checklist');
  });

  it('[REQ-series-007.S4] a task failure offers Retry even when an earlier review round failed', async () => {
    const user = userEvent.setup();
    const { client, spies } = clientFor(
      failedTask({
        activeRunId: 'run_2',
        failedTask: 'series.plan.draft',
        failedError: 'Transient model timeout',
        reviewRun: FAILED_REVIEW,
      }),
    );
    renderSeriesDetail(client);

    const zone = await waitFor(() => activity());
    expect(zone.getByText('series.plan.draft')).toBeInTheDocument();
    await user.click(byId(zone, UI.retryPlanButton));
    await waitFor(() =>
      expect(spies.seriesRetryPlanTask).toHaveBeenCalledWith({ seriesId: 'ser_1' }),
    );
  });

  it('[REQ-series-015.S4] after Retry the page follows the new run only', async () => {
    const user = userEvent.setup();
    const streams = [createControlledEventStream(), createControlledEventStream()];
    let current: SeriesDetail = drafting('run_1');
    let opened = 0;
    const { client, spies } = clientFor(() => current, {
      seriesPlanEvents: async () => streams[opened++]!.iterable,
      seriesRetryPlanTask: async () => {
        current = drafting('run_2');
        return { ok: true, runId: 'run_2', failedTask: 'series.plan.draft' };
      },
    });
    renderSeriesDetail(client);

    await waitFor(() => expect(spies.seriesPlanEvents).toHaveBeenCalledTimes(1));
    streams[0]!.push(ev(2, 'step', { node: 'series.plan.draft' }));
    expect(await activity().findByText('series.plan.draft')).toBeInTheDocument();
    current = failedTask({ failedTask: 'series.plan.draft' });
    streams[0]!.push(ev(3, 'failed', { error: 'Model timeout', failedTask: 'series.plan.draft' }));
    streams[0]!.finish();

    await user.click(await findById(page(), UI.retryPlanButton));
    await waitFor(() => expect(spies.seriesPlanEvents).toHaveBeenCalledTimes(2));
    expect(spies.seriesPlanEvents.mock.calls[1]![0]).toEqual({ seriesId: 'ser_1' });
    streams[1]!.push(ev(2, 'step', { node: 'series.plan.measure' }, 'run_2'));
    expect(await activity().findByText('series.plan.measure')).toBeInTheDocument();
    expect(activity().queryByText('series.plan.draft')).not.toBeInTheDocument();
  });

  it('[REQ-series-015.S5] [REQ-series-ui-005.S3] a dropped stream reconnects after the last seen event', async () => {
    const streams = [createControlledEventStream(), createControlledEventStream()];
    let opened = 0;
    const { client, spies } = clientFor(drafting(), {
      seriesPlanEvents: async () => streams[Math.min(opened++, 1)]!.iterable,
    });
    renderSeriesDetail(client);

    await waitFor(() => expect(spies.seriesPlanEvents).toHaveBeenCalledTimes(1));
    streams[0]!.push(ev(1, 'queued'));
    streams[0]!.push(ev(2, 'running', { workerId: 'w1' }));
    streams[0]!.push(ev(3, 'step', { node: 'series.plan.draft' }));
    expect(await activity().findByText('series.plan.draft')).toBeInTheDocument();
    streams[0]!.finish();

    await waitFor(() => expect(spies.seriesPlanEvents).toHaveBeenCalledTimes(2));
    expect(spies.seriesPlanEvents.mock.calls[1]![0]).toEqual({ seriesId: 'ser_1', afterSeq: 3 });
    streams[1]!.push(ev(4, 'step', { node: 'series.plan.review' }));
    expect(await activity().findByText('series.plan.review')).toBeInTheDocument();
    expect(activity().getAllByText('series.plan.draft')).toHaveLength(1);
    expect(activity().getAllByText('series.plan.review')).toHaveLength(1);
  });

  it('[REQ-series-015.S6] Rework plan is offered while drafting; Start rework sends the notes, closes the modal and follows the new run', async () => {
    const user = userEvent.setup();
    let current: SeriesDetail = drafting('run_1');
    const { client, spies } = clientFor(() => current, {
      seriesPlanEvents: async () => createControlledEventStream().iterable,
      seriesReworkPlan: async () => {
        current = drafting('run_2');
        return { runId: 'run_2', series: current };
      },
    });
    renderSeriesDetail(client);

    await user.click(await findById(page(), UI.reworkPlanButton));
    await user.type(byId(reworkModal(), UI.reworkNotesInput), 'Different angle');
    await user.click(byId(reworkModal(), UI.startReworkButton));

    await waitFor(() =>
      expect(spies.seriesReworkPlan).toHaveBeenCalledWith({
        seriesId: 'ser_1',
        notes: 'Different angle',
      }),
    );
    await waitFor(() => expect(queryById(page(), UI.reworkPlanModal)).not.toBeInTheDocument());
    await waitFor(() => expect(spies.seriesPlanEvents).toHaveBeenCalledTimes(2));
    expect(spies.seriesPlanEvents.mock.calls[1]![0]).toEqual({ seriesId: 'ser_1' });
  });
});

describe('REQ-series-015 pending actions', () => {
  it('[REQ-series-015.S7] a second click while the approve is pending sends nothing', async () => {
    const user = userEvent.setup();
    let resolveApprove!: () => void;
    const { client, spies } = clientFor(PROPOSED, {
      seriesApprovePlan: () =>
        new Promise((resolve) => {
          resolveApprove = () => resolve({ ok: true, runId: 'run_1' });
        }),
    });
    renderSeriesDetail(client);

    await user.click(await findById(page(), UI.approvePlanButton));
    await waitFor(() => expect(spies.seriesApprovePlan).toHaveBeenCalledTimes(1));

    const controls = [UI.approvePlanButton, UI.deleteSeriesButton, UI.editSeriesButton].map((id) =>
      byId(page(), id),
    );
    for (const control of controls) {
      expect(control).toBeDisabled();
      fireEvent.click(control);
    }
    expect(spies.seriesApprovePlan).toHaveBeenCalledTimes(1);
    expect(spies.seriesDelete).not.toHaveBeenCalled();
    expect(queryById(page(), UI.editSeriesModal)).not.toBeInTheDocument();
    resolveApprove();
  });

  it('[REQ-series-015.S8] a failed re-read after a confirmed approve keeps the success and reports the refresh separately', async () => {
    const user = userEvent.setup();
    let approved = false;
    const { client } = clientFor(PROPOSED, {
      seriesGet: async () => {
        if (approved) throw new Error('Network down');
        return PROPOSED;
      },
      seriesApprovePlan: async () => {
        approved = true;
        return { ok: true, runId: 'run_1' };
      },
    });
    renderSeriesDetail(client);
    await user.click(await findById(page(), UI.approvePlanButton));

    await waitFor(() => {
      const items = within(toastRegion()).getAllByTestId(TID.toastItem);
      const texts = items.map((item) => item.textContent ?? '');
      expect(
        texts.some((text) => text.includes('Plan approved') && !text.includes('Refresh')),
      ).toBe(true);
      expect(texts.some((text) => text.includes('Refresh failed: Network down'))).toBe(true);
    });
    expect(screen.queryByText(/Could not approve plan/i)).not.toBeInTheDocument();
  });

  describe('[REQ-series-015.S11] every action control is disabled while any action is pending', () => {
    const CONTROLS = {
      'edit series': UI.editSeriesButton,
      delete: UI.deleteSeriesButton,
      'confirm delete': UI.confirmDeleteButton,
      'save changes': UI.saveSeriesChangesButton,
      generate: UI.generatePlanButton,
      approve: UI.approvePlanButton,
      rework: UI.reworkPlanButton,
      'start rework': UI.startReworkButton,
      retry: UI.retryPlanButton,
    } as const;

    const never = () => new Promise<never>(() => {});
    type Spies = ReturnType<typeof createMockApiClient>['spies'];
    const actionSpies = (spies: Spies) => ({
      update: spies.seriesUpdate,
      fields: spies.channelsSetFieldValues,
      delete: spies.seriesDelete,
      start: spies.seriesStartPlan,
      approve: spies.seriesApprovePlan,
      rework: spies.seriesReworkPlan,
      retry: spies.seriesRetryPlanTask,
    });
    type Action = keyof ReturnType<typeof actionSpies>;
    type User = ReturnType<typeof userEvent.setup>;

    /** Starts `action` through its own UI path; the server never answers. */
    const TRIGGERS: Record<Action, (user: User) => Promise<void>> = {
      update: async (user) => {
        await user.click(byId(page(), UI.editSeriesButton));
        const title = byId(editSeriesModal(), UI.seriesTitleInput);
        await user.clear(title);
        await user.type(title, 'Retitled');
        await user.click(byId(editSeriesModal(), UI.saveSeriesChangesButton));
      },
      fields: async (user) => {
        await user.click(byId(page(), UI.editSeriesButton));
        const value = byId(editSeriesModal(), UI.attributeValueInput(TARGET_AUDIENCE.label));
        await user.clear(value);
        await user.type(value, 'Credit analysts');
        await user.click(byId(editSeriesModal(), UI.saveSeriesChangesButton));
      },
      delete: async (user) => {
        await user.click(byId(page(), UI.deleteSeriesButton));
        await user.click(byId(page(), UI.confirmDeleteButton));
      },
      start: async (user) => user.click(byId(page(), UI.generatePlanButton)),
      approve: async (user) => user.click(byId(page(), UI.approvePlanButton)),
      rework: async (user) => {
        await user.click(byId(page(), UI.reworkPlanButton));
        await user.type(byId(reworkModal(), UI.reworkNotesInput), 'Sharper angle');
        await user.click(byId(reworkModal(), UI.startReworkButton));
      },
      retry: async (user) => user.click(byId(page(), UI.retryPlanButton)),
    };

    async function checkPending(series: SeriesDetail, pending: Action, expectedShown: string[]) {
      const user = userEvent.setup();
      const { client, spies } = clientFor(series, {
        seriesUpdate: never,
        seriesDelete: never,
        seriesStartPlan: never,
        seriesApprovePlan: never,
        seriesReworkPlan: never,
        seriesRetryPlanTask: never,
        channelsSetFieldValues: never,
      });
      const view = renderSeriesDetail(client);
      await screen.findByRole('heading', { level: 1, name: series.title });
      await TRIGGERS[pending](user);
      await waitFor(() => expect(actionSpies(spies)[pending]).toHaveBeenCalledTimes(1));

      const shown: string[] = [];
      const enabled: string[] = [];
      for (const [name, id] of Object.entries(CONTROLS)) {
        const buttons = queryAnyById(page(), id);
        if (buttons.length === 0) continue;
        shown.push(name);
        for (const button of buttons) {
          if (name === 'save changes' && (pending === 'update' || pending === 'fields')) {
            expect(button).toHaveAttribute('aria-disabled', 'true');
            expect(button).toHaveAttribute('aria-busy', 'true');
          } else if (!(button as HTMLButtonElement).disabled) enabled.push(name);
        }
      }
      expect(shown).toEqual(expect.arrayContaining(expectedShown));
      expect({ pending, enabled }).toEqual({ pending, enabled: [] });

      const modal = queryById(page(), UI.editSeriesModal);
      if (modal && (pending === 'update' || pending === 'fields')) {
        const save = byId(editSeriesModal(), UI.saveSeriesChangesButton);
        await user.click(save);
        save.focus();
        await user.keyboard('{Enter}');
        expect(actionSpies(spies)[pending]).toHaveBeenCalledTimes(1);
      }
      if (modal) {
        for (const input of within(modal).getAllByRole('textbox')) {
          const field = input as HTMLInputElement;
          expect(field.readOnly || field.disabled, `${field.name} is read-only`).toBe(true);
        }
      }

      for (const id of Object.values(CONTROLS)) {
        for (const button of queryAnyById(page(), id)) fireEvent.click(button);
      }
      const calls = Object.fromEntries(
        Object.entries(actionSpies(spies)).map(([key, spy]) => [key, spy.mock.calls.length]),
      );
      expect(calls).toEqual({
        update: 0,
        fields: 0,
        delete: 0,
        start: 0,
        approve: 0,
        rework: 0,
        retry: 0,
        [pending]: 1,
      });
      view.unmount();
    }

    const FAILED = failedTask({
      failedTask: 'series.plan.draft',
      fieldDefinitions: [TARGET_AUDIENCE],
      fieldValues: { target_audience: 'Retail investors' },
    });
    const PAGE_CONTROLS = ['edit series', 'delete', 'generate', 'rework', 'retry'];

    it('[REQ-series-015.S11] case A: a task-failed series, each action pending in turn', async () => {
      await checkPending(FAILED, 'update', [...PAGE_CONTROLS, 'save changes']);
      await checkPending(FAILED, 'fields', [...PAGE_CONTROLS, 'save changes']);
      await checkPending(FAILED, 'delete', ['confirm delete', 'generate', 'rework', 'retry']);
      await checkPending(FAILED, 'start', PAGE_CONTROLS);
      await checkPending(FAILED, 'rework', [...PAGE_CONTROLS, 'start rework']);
      await checkPending(FAILED, 'retry', PAGE_CONTROLS);
    }, 30_000);

    it('[REQ-series-015.S11] case B: a proposed series while the approve is pending', async () => {
      await checkPending({ ...PROPOSED, fieldDefinitions: [TARGET_AUDIENCE] }, 'approve', [
        'edit series',
        'delete',
        'approve',
        'rework',
      ]);
    }, 15_000);
  });
});

describe('REQ-series-015 approve replay', () => {
  // S9/S10 use a fake server whose stream really replays stored events (docs/spec-standard.md §3:
  // the replay of the pre-approve awaiting_approval is not mocked away).
  const PRE_PAUSE = [
    { type: 'queued' },
    { type: 'running', workerId: 'w1' },
    { type: 'step', node: 'series.plan.draft', detail: 'Round 1' },
    { type: 'step', node: 'series.plan.review', detail: 'Round 1' },
  ];
  const EPISODES = materialized({ ...PLAN, episodes: PLAN.episodes.slice(0, 2) });

  function serverClient(server: ReturnType<typeof createFakeSeriesServer>) {
    return createMockApiClient({
      channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
      seriesGet: () => server.get(),
      seriesApprovePlan: () => server.approvePlan(),
      seriesPlanEvents: (input, options) => server.planEvents(input, options),
    });
  }

  /** Worker side after approve: resume, materialize, then complete (series + event together). */
  async function finishAfterApprove(server: ReturnType<typeof createFakeSeriesServer>) {
    server.commit('run_1', { type: 'resumed', approved: true });
    server.commit('run_1', { type: 'step', node: 'series.plan.materialize', detail: 'Round 1' });
    expect(await activity().findByText('series.plan.materialize')).toBeInTheDocument();
    server.commit(
      'run_1',
      { type: 'completed', output: 'Series plan approved with 2 planned episodes' },
      { planStatus: 'approved', episodes: EPISODES },
    );
  }

  async function expectApproved() {
    await waitFor(() => expect(episodeRows()).toHaveLength(2), { timeout: 3000 });
    expect(statusPill()).toHaveTextContent('Approved');
    expect(queryActivity()).not.toBeInTheDocument();
  }

  it('[REQ-series-015.S9] after Approve the page resubscribes after the last seq it saw and reaches Approved', async () => {
    const user = userEvent.setup();
    const server = createFakeSeriesServer(
      makeDefaultSeriesDetail({ planStatus: 'drafting', activeRunId: 'run_1' }),
      { run_1: PRE_PAUSE },
      { duplicateLastBeforeAfterSeq: true },
    );
    const { client, spies } = serverClient(server);
    renderSeriesDetail(client);

    expect(await (await waitFor(() => activity())).findByText('series.plan.review')).toBeInTheDocument();
    server.commit(
      'run_1',
      { type: 'awaiting_approval', prompt: 'Approve series plan' },
      { planStatus: 'proposed', plan: PLAN, reviewRun: PASSED_REVIEW },
    );
    const approve = await findById(page(), UI.approvePlanButton);
    expect(server.events('run_1').at(-1)!.seq).toBe(5);

    await user.click(approve);
    await waitFor(() => expect(spies.seriesPlanEvents).toHaveBeenCalledTimes(2));
    expect(spies.seriesPlanEvents.mock.calls[1]![0]).toEqual({ seriesId: 'ser_1', afterSeq: 5 });
    await waitFor(() => expect(server.subscriptions()[1]?.replayDone).toBe(true));

    await finishAfterApprove(server);
    await expectApproved();
  });

  it('[REQ-series-015.S10] opened on a proposed plan, the replayed awaiting_approval does not freeze the page after Approve', async () => {
    const user = userEvent.setup();
    const server = createFakeSeriesServer(
      makeDefaultSeriesDetail({
        planStatus: 'proposed',
        activeRunId: 'run_1',
        plan: PLAN,
        reviewRun: PASSED_REVIEW,
      }),
      { run_1: [...PRE_PAUSE, { type: 'awaiting_approval', prompt: 'Approve series plan' }] },
    );
    const { client, spies } = serverClient(server);
    renderSeriesDetail(client);

    await user.click(await findById(page(), UI.approvePlanButton));
    await waitFor(() => expect(spies.seriesPlanEvents).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(server.subscriptions()[0]?.replayDone).toBe(true));
    await sleep(50);

    await finishAfterApprove(server);
    await expectApproved();
  });
});

describe('REQ-series-015 reconnects', () => {
  const RECONNECTING = 'Reconnecting to live updates…';

  it('[REQ-series-015.S12] a failed reconnect is retried with backoff and the page shows that it is reconnecting', async () => {
    const first = createControlledEventStream();
    const third = createControlledEventStream();
    let releaseThird!: () => void;
    const thirdOpened = new Promise<void>((resolve) => (releaseThird = resolve));
    let calls = 0;
    const { client, spies } = clientFor(drafting(), {
      seriesPlanEvents: async () => {
        calls += 1;
        if (calls === 1) return first.iterable;
        if (calls === 2) throw new Error('Network down');
        await thirdOpened;
        return third.iterable;
      },
    });
    renderSeriesDetail(client);

    await waitFor(() => expect(spies.seriesPlanEvents).toHaveBeenCalledTimes(1));
    first.push(ev(1, 'queued'));
    first.push(ev(2, 'running', { workerId: 'w1' }));
    first.push(ev(3, 'step', { node: 'series.plan.draft' }));
    expect(await activity().findByText('series.plan.draft')).toBeInTheDocument();
    first.finish();

    await waitFor(() => expect(spies.seriesPlanEvents).toHaveBeenCalledTimes(3), { timeout: 4000 });
    expect(spies.seriesPlanEvents.mock.calls[1]![0]).toEqual({ seriesId: 'ser_1', afterSeq: 3 });
    expect(spies.seriesPlanEvents.mock.calls[2]![0]).toEqual({ seriesId: 'ser_1', afterSeq: 3 });
    expect(activity().getByText(RECONNECTING)).toBeInTheDocument();

    releaseThird();
    third.push(ev(4, 'step', { node: 'series.plan.review' }));
    expect(await activity().findByText('series.plan.review')).toBeInTheDocument();
    expect(activity().getAllByText('series.plan.draft')).toHaveLength(1);
    expect(activity().getAllByText('series.plan.review')).toHaveLength(1);
    await waitFor(() => expect(activity().queryByText(RECONNECTING)).not.toBeInTheDocument());
  });

  it('[REQ-series-015.S13] a failed first subscribe is retried', async () => {
    const second = createControlledEventStream();
    let calls = 0;
    const { client, spies } = clientFor(drafting(), {
      seriesPlanEvents: async () => {
        calls += 1;
        if (calls === 1) throw new Error('Network down');
        return second.iterable;
      },
    });
    renderSeriesDetail(client);

    await waitFor(() => expect(spies.seriesPlanEvents).toHaveBeenCalledTimes(2), { timeout: 4000 });
    expect(spies.seriesPlanEvents.mock.calls[1]![0]).toEqual({ seriesId: 'ser_1' });
    second.push(ev(2, 'step', { node: 'series.plan.draft' }));
    expect(await activity().findByText('series.plan.draft')).toBeInTheDocument();
  });

  it('[REQ-series-015.S14] a reopened stream that closes with no event keeps reconnecting with backoff', async () => {
    const first = createControlledEventStream();
    const second = createControlledEventStream();
    const third = createControlledEventStream();
    let calls = 0;
    const { client, spies } = clientFor(drafting(), {
      seriesPlanEvents: async () => {
        calls += 1;
        return calls === 1 ? first.iterable : calls === 2 ? second.iterable : third.iterable;
      },
    });
    renderSeriesDetail(client);

    await waitFor(() => expect(spies.seriesPlanEvents).toHaveBeenCalledTimes(1));
    first.push(ev(1, 'queued'));
    first.push(ev(2, 'step', { node: 'series.plan.draft' }));
    expect(await activity().findByText('series.plan.draft')).toBeInTheDocument();
    first.finish();

    await waitFor(() => expect(spies.seriesPlanEvents).toHaveBeenCalledTimes(2), { timeout: 4000 });
    expect(spies.seriesPlanEvents.mock.calls[1]![0]).toEqual({ seriesId: 'ser_1', afterSeq: 2 });
    second.finish();

    await waitFor(() => expect(activity().getByText(RECONNECTING)).toBeInTheDocument(), {
      timeout: 4000,
    });
    await waitFor(() => expect(spies.seriesPlanEvents).toHaveBeenCalledTimes(3), { timeout: 6000 });
    expect(spies.seriesPlanEvents.mock.calls[2]![0]).toEqual({ seriesId: 'ser_1', afterSeq: 2 });

    third.push(ev(3, 'step', { node: 'series.plan.review' }));
    expect(await activity().findByText('series.plan.review')).toBeInTheDocument();
    expect(activity().getAllByText('series.plan.review')).toHaveLength(1);
    expect(activity().getAllByText('series.plan.draft')).toHaveLength(1);
    await waitFor(() => expect(activity().queryByText(RECONNECTING)).not.toBeInTheDocument());
  }, 20_000);

  it('[REQ-series-015.S14] case 2: every reconnected stream closes empty, and the page keeps reconnecting with backoff', async () => {
    const first = createControlledEventStream();
    let calls = 0;
    const { client, spies } = clientFor(drafting(), {
      seriesPlanEvents: async () => {
        calls += 1;
        if (calls === 1) return first.iterable;
        const empty = createControlledEventStream();
        empty.finish();
        return empty.iterable;
      },
    });
    renderSeriesDetail(client);

    await waitFor(() => expect(spies.seriesPlanEvents).toHaveBeenCalledTimes(1));
    first.push(ev(1, 'queued'));
    first.push(ev(2, 'step', { node: 'series.plan.draft' }));
    expect(await activity().findByText('series.plan.draft')).toBeInTheDocument();
    first.finish();

    await sleep(2500);
    const early = spies.seriesPlanEvents.mock.calls.length;
    expect(early, 'backs off: an empty stream does not reset the wait').toBeLessThanOrEqual(5);
    await waitFor(
      () => expect(spies.seriesPlanEvents.mock.calls.length).toBeGreaterThanOrEqual(5),
      { timeout: 8000 },
    );
    for (const call of spies.seriesPlanEvents.mock.calls.slice(1)) {
      expect(call[0]).toEqual({ seriesId: 'ser_1', afterSeq: 2 });
    }
    expect(queryActivity()).toBeInTheDocument();
  }, 20_000);

  it('[REQ-series-015.S15] [REQ-series-ui-005.S3] an event from another run is ignored and the page re-reads the series', async () => {
    const run1Stream = createControlledEventStream();
    const run2Stream = createControlledEventStream();
    let current: SeriesDetail = drafting('run_1');
    let calls = 0;
    const { client, spies } = clientFor(() => current, {
      seriesPlanEvents: async () => {
        calls += 1;
        return calls === 1 ? run1Stream.iterable : run2Stream.iterable;
      },
    });
    renderSeriesDetail(client);

    await waitFor(() => expect(spies.seriesPlanEvents).toHaveBeenCalledTimes(1));
    run1Stream.push(ev(1, 'queued'));
    run1Stream.push(ev(2, 'running', { workerId: 'w1' }));
    run1Stream.push(ev(3, 'step', { node: 'series.plan.draft' }));
    expect(await activity().findByText('series.plan.draft')).toBeInTheDocument();
    const readsBefore = spies.seriesGet.mock.calls.length;

    current = drafting('run_2');
    run1Stream.push(ev(6, 'step', { node: 'series.plan.revise' }, 'run_2'));
    await sleep(100);
    expect(
      screen.queryByText('series.plan.revise'),
      "run_2's step is never shown as run_1's progress",
    ).not.toBeInTheDocument();

    await waitFor(() => expect(spies.seriesGet.mock.calls.length).toBeGreaterThan(readsBefore), {
      timeout: 2000,
    });
    await waitFor(() => expect(spies.seriesPlanEvents).toHaveBeenCalledTimes(2), { timeout: 4000 });
    expect(spies.seriesPlanEvents.mock.calls[1]![0]).toEqual({ seriesId: 'ser_1' });

    run2Stream.push(ev(1, 'queued', {}, 'run_2'));
    run2Stream.push(ev(2, 'step', { node: 'series.plan.measure' }, 'run_2'));
    expect(await activity().findByText('series.plan.measure')).toBeInTheDocument();
    expect(screen.queryByText('series.plan.draft')).not.toBeInTheDocument();
    expect(screen.queryByText('series.plan.revise')).not.toBeInTheDocument();
  }, 15_000);
});

describe('REQ-series-015 re-read after an action error', () => {
  const QUEUE_FAILED = 'Could not queue the job: redis down';

  async function expectServerFailedState(
    readsBefore: number,
    spies: { seriesGet: { mock: { calls: unknown[] } } },
    task: string,
  ) {
    await waitFor(() =>
      expect(spies.seriesGet.mock.calls.length, 're-reads series after error').toBeGreaterThan(
        readsBefore,
      ),
    );
    const zone = await waitFor(() => activity());
    expect(await zone.findByText(QUEUE_FAILED)).toBeInTheDocument();
    expect(zone.getByText(task)).toBeInTheDocument();
    expect(byId(zone, UI.retryPlanButton)).toBeInTheDocument();
    expect(statusPill()).toHaveTextContent('Failed');
    await waitFor(() => expect(toastRegion()).toHaveTextContent('redis down'));
  }

  it('[REQ-series-015.S16] case A: startPlan rejects after the server moved to failed; the page re-reads and shows Failed with Retry', async () => {
    const user = userEvent.setup();
    let current: SeriesDetail = makeDefaultSeriesDetail({ planStatus: 'none' });
    const { client, spies } = clientFor(() => current, {
      seriesStartPlan: async () => {
        current = failedTask({ failedTask: 'series.plan.draft', failedError: QUEUE_FAILED });
        throw new Error('redis down');
      },
    });
    renderSeriesDetail(client);
    const generate = await findById(page(), UI.generatePlanButton);
    const readsBefore = spies.seriesGet.mock.calls.length;

    await user.click(generate);
    await waitFor(() => expect(spies.seriesStartPlan).toHaveBeenCalledTimes(1));
    await expectServerFailedState(readsBefore, spies, 'series.plan.draft');
  });

  it('[REQ-series-015.S16] case B: reworkPlan rejects after the server moved to failed; the page re-reads and shows Failed with Retry', async () => {
    const user = userEvent.setup();
    let current: SeriesDetail = { ...PROPOSED, planStatus: 'approved', episodes: materialized() };
    const { client, spies } = clientFor(() => current, {
      seriesReworkPlan: async () => {
        current = failedTask({
          plan: PLAN,
          reviewRun: null,
          activeRunId: 'run_2',
          failedTask: 'series.plan.draft',
          failedError: QUEUE_FAILED,
        });
        throw new Error('redis down');
      },
    });
    renderSeriesDetail(client);
    await user.click(await findById(page(), UI.reworkPlanButton));
    await user.type(byId(reworkModal(), UI.reworkNotesInput), 'Sharper angle');
    const readsBefore = spies.seriesGet.mock.calls.length;

    await user.click(byId(reworkModal(), UI.startReworkButton));
    await waitFor(() => expect(spies.seriesReworkPlan).toHaveBeenCalledTimes(1));
    await expectServerFailedState(readsBefore, spies, 'series.plan.draft');
  });

  it('[REQ-series-015.S16] case C: retryPlanTask rejects after the server failed a new run; the page re-reads and shows the new failure', async () => {
    const user = userEvent.setup();
    let current: SeriesDetail = failedTask();
    const { client, spies } = clientFor(() => current, {
      seriesRetryPlanTask: async () => {
        current = failedTask({ activeRunId: 'run_2', failedError: QUEUE_FAILED });
        throw new Error('redis down');
      },
    });
    renderSeriesDetail(client);
    expect(
      await (await waitFor(() => activity())).findByText('Model timeout'),
    ).toBeInTheDocument();
    const readsBefore = spies.seriesGet.mock.calls.length;

    await user.click(byId(activity(), UI.retryPlanButton));
    await waitFor(() => expect(spies.seriesRetryPlanTask).toHaveBeenCalledTimes(1));
    await expectServerFailedState(readsBefore, spies, 'series.plan.review');
    expect(activity().queryByText('Model timeout')).not.toBeInTheDocument();
  });

  it('[REQ-series-015.S16] case D: an action error followed by a failed re-read reports that the refresh failed', async () => {
    const user = userEvent.setup();
    let failGet = false;
    const { client, spies } = clientFor(makeDefaultSeriesDetail({ planStatus: 'none' }), {
      seriesGet: async () => {
        if (failGet) throw new Error('Network down');
        return makeDefaultSeriesDetail({ planStatus: 'none' });
      },
      seriesStartPlan: async () => {
        failGet = true;
        throw new Error('redis down');
      },
    });
    renderSeriesDetail(client);
    const generate = await findById(page(), UI.generatePlanButton);
    const readsBefore = spies.seriesGet.mock.calls.length;

    await user.click(generate);
    await waitFor(() => expect(spies.seriesStartPlan).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(spies.seriesGet.mock.calls.length).toBeGreaterThan(readsBefore));
    await waitFor(() => expect(toastRegion()).toHaveTextContent('Refresh failed: Network down'));
  });
});
