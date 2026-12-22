import type { SeriesDetail } from '@aio/contract';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TID, UI } from '../../../../shared/ui';
import {
  createControlledEventStream,
  createMockApiClient,
  makeDefaultChannelDetail,
  makeDefaultSeriesDetail,
} from '../../../../test/mock-api';
import {
  APPROVED,
  FAILED_REVIEW,
  PASSED_REVIEW,
  PASSING_CHECKS,
  PLAN,
  PROPOSED,
  TARGET_AUDIENCE,
  activity,
  byId,
  checklistRows,
  checklistSection,
  drafting,
  editSeriesModal,
  episodeRows,
  episodesSection,
  ev,
  findById,
  ideaRows,
  materialized,
  page,
  planSection,
  queryActivity,
  queryById,
  renderSeriesDetail,
  reworkModal,
  seriesField,
  statusPill,
  toastRegion,
} from '../../../../test/series-detail-fixtures';
import { apiRefusal } from '../../../../test/api-error';

/**
 * Series detail page on the Studio desk template (`REQ-series-014`, `REQ-series-ui-002..010`).
 * Live-stream, pending-lock and re-read behaviour (`REQ-series-015`) lives in
 * `SeriesDetailPage.scenarios.test.tsx`.
 */

const channel = () => makeDefaultChannelDetail({ id: 'ch_1' });

function clientWith(series: SeriesDetail, extra: Parameters<typeof createMockApiClient>[0] = {}) {
  return createMockApiClient({
    channelsGet: async () => channel(),
    seriesGet: async () => series,
    ...extra,
  });
}

const waitForDetail = (title = PROPOSED.title) =>
  screen.findByRole('heading', { level: 1, name: title });

/** A confirmed save closes the editor (`DR8`). */
const waitForEditorClosed = () =>
  waitFor(() => expect(queryById(page(), UI.editSeriesModal)).not.toBeInTheDocument());

/** `DR2`: below `sm` the editor is a bottom sheet, as tall as its content. */
function expectBottomSheet(dialog: HTMLElement): void {
  const sheet = dialog.closest('[data-size]');
  expect(sheet).toHaveAttribute('data-size', 'auto');
  expect(sheet).toHaveStyle({ '--drawer-align': 'flex-end' });
}

describe('REQ-series-014 series detail', () => {
  it('[REQ-series-014.S1] [REQ-series-ui-006.S1] shows the profile fields, the proposed plan and slate, only its own checklist, and empty planned episodes', async () => {
    const { client } = clientWith(PROPOSED);
    renderSeriesDetail(client);
    await waitForDetail();

    // Profile header: series-level fields read-only at the top, one h1.
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    const facts = screen.getAllByTestId(TID.profileFieldItem);
    expect(facts.map((fact) => fact.textContent)).toEqual([
      expect.stringContaining('Retail investors'),
      expect.stringContaining('Cold open on a number'),
    ]);
    expect(statusPill()).toHaveTextContent('Proposed');

    // Series plan: premise, viewer promise and the three proposed ideas in order.
    expect(planSection().getByText(PLAN.premise)).toBeInTheDocument();
    expect(planSection().getByText(PLAN.promise)).toBeInTheDocument();
    expect(ideaRows().map((row) => row.textContent)).toEqual(
      PLAN.episodes.map((idea) => expect.stringContaining(idea.title)),
    );

    // Checklist: the four ticked checks of this series, each with its note.
    const rows = checklistRows();
    expect(rows).toHaveLength(PASSING_CHECKS.length);
    rows.forEach((row, index) => {
      expect(row).toHaveTextContent(PASSING_CHECKS[index]!.criterion);
      expect(row).toHaveTextContent(PASSING_CHECKS[index]!.note);
      expect(byId(within(row), UI.checkPassedIcon)).toBeInTheDocument();
    });

    // Nothing is materialized before approval.
    expect(episodesSection().getByText('No planned episodes yet')).toBeInTheDocument();
    expect(episodeRows()).toHaveLength(0);

    expect(byId(page(), UI.approvePlanButton)).toBeEnabled();
    expect(byId(page(), UI.reworkPlanButton)).toBeEnabled();
  });

  it('[REQ-series-014.S2] [REQ-series-ui-006.S4] an unpassed checklist shows the unticked check with its note and offers no Approve plan', async () => {
    const failed = makeDefaultSeriesDetail({
      planStatus: 'failed',
      activeRunId: 'run_1',
      plan: PLAN,
      failedTask: 'series.plan.review',
      failedError: 'Checklist did not pass',
      reviewRun: FAILED_REVIEW,
    });
    const { client } = clientWith(failed);
    renderSeriesDetail(client);
    await waitForDetail(failed.title);

    const [row] = checklistRows();
    expect(checklistRows()).toHaveLength(1);
    expect(row).toHaveTextContent('Every episode has a distinct question');
    expect(row).toHaveTextContent('Episodes 2 and 3 overlap');
    expect(byId(within(row!), UI.checkFailedIcon)).toBeInTheDocument();
    expect(queryById(page(), UI.approvePlanButton)).not.toBeInTheDocument();
    expect(episodeRows()).toHaveLength(0);
  });

  it('[REQ-series-014.S2] a proposed plan whose checklist did not pass offers no Approve plan', async () => {
    const unpassed = { ...PROPOSED, reviewRun: FAILED_REVIEW };
    const { client } = clientWith(unpassed);
    renderSeriesDetail(client);
    await waitForDetail();

    expect(statusPill()).toHaveTextContent('Proposed');
    expect(queryById(page(), UI.approvePlanButton)).not.toBeInTheDocument();
    expect(byId(page(), UI.reworkPlanButton)).toBeInTheDocument();
  });

  it('[REQ-series-014.S3] [REQ-series-ui-006.S3] approve shows Drafting with live activity and no episodes until the server reports them', async () => {
    const user = userEvent.setup();
    const stream = createControlledEventStream();
    let current: SeriesDetail = PROPOSED;
    const { client, spies } = clientWith(PROPOSED, {
      seriesGet: async () => current,
      seriesApprovePlan: async () => {
        current = { ...PROPOSED, planStatus: 'drafting', episodes: [] };
        return { ok: true, runId: 'run_1' };
      },
      seriesPlanEvents: async () => stream.iterable,
    });
    renderSeriesDetail(client);

    await user.click(await findById(page(), UI.approvePlanButton));
    await waitFor(() =>
      expect(spies.seriesApprovePlan).toHaveBeenCalledWith({ seriesId: 'ser_1' }),
    );
    await waitFor(() => expect(statusPill()).toHaveTextContent('Drafting'));
    expect(queryById(page(), UI.approvePlanButton)).not.toBeInTheDocument();
    expect(queryActivity()).toBeInTheDocument();
    expect(episodeRows()).toHaveLength(0);
    expect(screen.queryByText('Approved')).not.toBeInTheDocument();

    stream.push(ev(6, 'step', { node: 'series.plan.materialize' }));
    expect(await activity().findByText('series.plan.materialize')).toBeInTheDocument();
    expect(episodeRows()).toHaveLength(0);

    current = APPROVED;
    stream.push(ev(7, 'completed', { output: 'Series plan approved with 3 planned episodes' }));
    stream.finish();

    await waitFor(() => expect(episodeRows()).toHaveLength(3));
    expect(statusPill()).toHaveTextContent('Approved');
    expect(queryActivity()).not.toBeInTheDocument();
    expect(byId(page(), UI.reworkPlanButton)).toBeInTheDocument();
    for (const id of [UI.approvePlanButton, UI.generatePlanButton, UI.retryPlanButton]) {
      expect(queryById(page(), id)).not.toBeInTheDocument();
    }
  });

  it('[REQ-series-014.S4] a series with no plan offers Generate plan, Edit series and the inline delete icon only', async () => {
    const user = userEvent.setup();
    const { client, spies } = clientWith(makeDefaultSeriesDetail({ planStatus: 'none' }));
    renderSeriesDetail(client);

    const generate = await findById(page(), UI.generatePlanButton);
    expect(byId(page(), UI.editSeriesButton)).toBeEnabled();
    expect(byId(page(), UI.deleteSeriesButton)).toBeEnabled();
    expect(statusPill()).toHaveTextContent('No plan');
    for (const id of [UI.approvePlanButton, UI.reworkPlanButton, UI.retryPlanButton]) {
      expect(queryById(page(), id)).not.toBeInTheDocument();
    }
    expect(spies.seriesPlanEvents).not.toHaveBeenCalled();
    await user.click(generate);
    await waitFor(() => expect(spies.seriesStartPlan).toHaveBeenCalledWith({ seriesId: 'ser_1' }));
  });

  it('[REQ-series-014.S4] on a channel whose plan is refused, Generate plan is disabled with the refusal and a link to the production plan', async () => {
    const { client, spies } = createMockApiClient({
      channelsGet: async () =>
        makeDefaultChannelDetail({
          id: 'ch_2',
          planValidation: { valid: false, refusal: 'No outputs', problems: [] },
        }),
      seriesGet: async () =>
        makeDefaultSeriesDetail({ id: 'ser_2', channelId: 'ch_2', planStatus: 'none' }),
    });
    renderSeriesDetail(client, { channelId: 'ch_2', seriesId: 'ser_2' });

    expect(
      await screen.findByText('Channel output plan is not ready: No outputs'),
    ).toBeInTheDocument();
    expect(byId(page(), UI.generatePlanButton)).toBeDisabled();
    expect(byId(page(), UI.channelPlanLink)).toHaveAttribute(
      'href',
      '/channels/ch_2#production-plan',
    );
    fireEvent.click(byId(page(), UI.generatePlanButton));
    expect(spies.seriesStartPlan).not.toHaveBeenCalled();
  });
});

describe('REQ-series-ui-002 profile and delete', () => {
  it('[REQ-series-ui-002.S1] one h1 and the profile show the identity, status, topic and active fields only', async () => {
    const removed = seriesField('old_note', 'Old note', { removed: true });
    const episodeLevel = seriesField('episode_hook', 'Episode hook', { level: 'episode' });
    const series = {
      ...PROPOSED,
      fieldDefinitions: [TARGET_AUDIENCE, removed, episodeLevel],
      fieldValues: {
        target_audience: 'Retail investors',
        old_note: 'Gone',
        episode_hook: 'Per ep',
      },
    };
    const { client } = clientWith(series);
    renderSeriesDetail(client);

    expect(await findById(page(), UI.seriesDetailHeading(PROPOSED.title))).toHaveProperty(
      'tagName',
      'H1',
    );
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(byId(page(), UI.seriesPlanHeading)).toBeInTheDocument();
    expect(byId(page(), UI.plannedEpisodesHeading)).toBeInTheDocument();
    expect(screen.getByText(series.topic)).toBeInTheDocument();
    const facts = screen.getAllByTestId(TID.profileFieldItem);
    expect(facts).toHaveLength(1);
    expect(facts[0]).toHaveTextContent('Target audience');
    expect(screen.queryByText('Gone')).not.toBeInTheDocument();
    expect(screen.queryByText('Per ep')).not.toBeInTheDocument();
  });

  it('[REQ-series-ui-002.S2] Add value opens Edit series focused on that field, and its info control opens the description on click', async () => {
    const user = userEvent.setup();
    const series = { ...PROPOSED, fieldValues: { hook_style: 'Cold open on a number' } };
    const { client } = clientWith(series);
    renderSeriesDetail(client);
    await waitForDetail();

    await user.click(byId(page(), UI.profileFieldInfoButton('Target audience')));
    expect(await screen.findByTestId(TID.infoTipPopover)).toHaveTextContent(
      TARGET_AUDIENCE.instruction,
    );
    await user.keyboard('{Escape}');

    await user.click(byId(page(), UI.addFieldValueButton('Target audience')));
    const modal = editSeriesModal();
    await waitFor(() =>
      expect(byId(modal, UI.attributeValueInput('Target audience'))).toHaveFocus(),
    );
  });

  it('[REQ-series-ui-002.S3] the inline delete icon confirms in place; Cancel sends nothing, Confirm delete sends one delete', async () => {
    const user = userEvent.setup();
    const { client, spies } = clientWith(PROPOSED);
    renderSeriesDetail(client);
    await waitForDetail();

    await user.click(byId(page(), UI.deleteSeriesButton));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(byId(page(), UI.confirmDeleteButton)).toBeInTheDocument();
    await user.click(byId(page(), UI.cancelDeleteButton));
    expect(queryById(page(), UI.confirmDeleteButton)).not.toBeInTheDocument();
    expect(spies.seriesDelete).not.toHaveBeenCalled();

    await user.click(byId(page(), UI.deleteSeriesButton));
    await user.click(byId(page(), UI.confirmDeleteButton));
    await waitFor(() => expect(spies.seriesDelete).toHaveBeenCalledTimes(1));
    expect(spies.seriesDelete).toHaveBeenCalledWith({ seriesId: 'ser_1' });
    await waitFor(() => expect(toastRegion()).toHaveTextContent('Series deleted'));
  });
});

describe('REQ-series-ui-003 status and actors', () => {
  it('[REQ-series-ui-003.S1] [REQ-series-ui-008.S1] each plan status reads its dot pill label and none reads No plan', async () => {
    const labels = [
      ['none', 'No plan'],
      ['drafting', 'Drafting'],
      ['proposed', 'Proposed'],
      ['approved', 'Approved'],
      ['failed', 'Failed'],
    ] as const;
    for (const [planStatus, label] of labels) {
      const series = makeDefaultSeriesDetail({
        planStatus,
        activeRunId: planStatus === 'none' ? null : 'run_1',
        failedTask: planStatus === 'failed' ? 'series.plan.draft' : null,
        failedError: planStatus === 'failed' ? 'Model timeout' : null,
      });
      const { client } = clientWith(series, {
        seriesPlanEvents: async () => createControlledEventStream().iterable,
      });
      const view = renderSeriesDetail(client);
      await waitForDetail(series.title);

      expect({ planStatus, shown: statusPill().textContent }).toEqual({
        planStatus,
        shown: expect.stringContaining(label),
      });
      expect(screen.queryByText('None')).not.toBeInTheDocument();
      view.unmount();
    }
  });

  it('[REQ-series-ui-003.S2] the failure explanation opens on click, never on hover, and Escape returns focus', async () => {
    const user = userEvent.setup();
    const failed = makeDefaultSeriesDetail({
      planStatus: 'failed',
      activeRunId: 'run_1',
      failedTask: 'series.plan.draft',
      failedError: 'Model timeout',
    });
    const { client } = clientWith(failed);
    renderSeriesDetail(client);
    await waitForDetail(failed.title);

    const info = byId(page(), UI.seriesStatusInfoButton);
    await user.hover(info);
    expect(screen.queryByTestId(TID.statusRefusalPopover)).not.toBeInTheDocument();
    await user.click(info);
    expect(await screen.findByTestId(TID.statusRefusalPopover)).toHaveTextContent('Model timeout');
    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.queryByTestId(TID.statusRefusalPopover)).not.toBeInTheDocument(),
    );
    expect(info).toHaveFocus();
  });

  it('[REQ-series-ui-003.S3] [REQ-series-ui-004.S4] [REQ-series-ui-008.S1] field markers are icon-only You and Agent, and the owner can edit an ai field', async () => {
    const user = userEvent.setup();
    const { client, spies } = clientWith(PROPOSED);
    renderSeriesDetail(client);
    await waitForDetail();

    await user.click(byId(page(), UI.editSeriesButton));
    const modal = editSeriesModal();
    const rows = modal.getAllByTestId(TID.seriesFieldRow);
    const ownerRow = rows.find((row) => row.textContent?.includes('Target audience'))!;
    const aiRow = rows.find((row) => row.textContent?.includes('Hook style'))!;
    expect(byId(within(ownerRow), UI.actorYouIcon)).toBeInTheDocument();
    expect(byId(within(aiRow), UI.actorAgentIcon)).toBeInTheDocument();
    for (const row of [ownerRow, aiRow]) {
      expect(row.textContent).not.toMatch(/\b(You|Agent)\b/);
    }

    const aiInput = byId(modal, UI.attributeValueInput('Hook style'));
    expect(aiInput).not.toHaveAttribute('readonly');
    await user.clear(aiInput);
    await user.type(aiInput, 'Question first');
    await user.click(byId(modal, UI.saveSeriesChangesButton));
    await waitFor(() =>
      expect(spies.channelsSetFieldValues).toHaveBeenCalledWith({
        channelId: 'ch_1',
        level: 'series',
        entityId: 'ser_1',
        values: { hook_style: 'Question first' },
      }),
    );
    // The row keeps its Agent marker after the owner's write.
    await waitForEditorClosed();
    await user.click(byId(page(), UI.editSeriesButton));
    const savedRow = editSeriesModal()
      .getAllByTestId(TID.seriesFieldRow)
      .find((row) => row.textContent?.includes('Hook style'))!;
    expect(byId(within(savedRow), UI.actorAgentIcon)).toBeInTheDocument();
  });
});

describe('REQ-series-ui-004 Edit series', () => {
  it('[REQ-series-ui-004.S1] [REQ-series-ui-010.S6] saving basics and fields closes with Series saved, clean when reopened', async () => {
    const user = userEvent.setup();
    let current: SeriesDetail = PROPOSED;
    const { client, spies } = clientWith(PROPOSED, {
      seriesGet: async () => current,
      seriesUpdate: async (input) => {
        current = {
          ...current,
          title: input.title ?? current.title,
          topic: input.topic ?? current.topic,
        };
        return current;
      },
      channelsSetFieldValues: async (input) => {
        const values = { ...current.fieldValues };
        for (const [key, value] of Object.entries(input.values)) {
          if (value === null) delete values[key];
          else values[key] = value;
        }
        current = { ...current, fieldValues: values };
        return { channelId: 'ch_1', level: 'series', entityId: 'ser_1', values };
      },
    });
    renderSeriesDetail(client);
    await waitForDetail();

    await user.click(byId(page(), UI.editSeriesButton));
    const modal = editSeriesModal();
    expect(modal.getByText('No changes')).toBeInTheDocument();
    const title = byId(modal, UI.seriesTitleInput);
    await user.clear(title);
    await user.type(title, 'Hidden Leverage');
    const audience = byId(modal, UI.attributeValueInput('Target audience'));
    await user.clear(audience);
    await user.type(audience, 'Credit analysts');
    await user.click(byId(modal, UI.saveSeriesChangesButton));

    await waitFor(() => expect(toastRegion()).toHaveTextContent('Series saved'));
    expect(spies.seriesUpdate).toHaveBeenCalledTimes(1);
    expect(spies.seriesUpdate.mock.calls[0]![0]).toMatchObject({
      seriesId: 'ser_1',
      title: 'Hidden Leverage',
    });
    expect(spies.channelsSetFieldValues).toHaveBeenCalledTimes(1);
    await waitForEditorClosed();
    await user.click(byId(page(), UI.editSeriesButton));
    expect(editSeriesModal().getByText('No changes')).toBeInTheDocument();
    expect(byId(editSeriesModal(), UI.saveSeriesChangesButton)).toBeDisabled();
  });

  it('[REQ-series-ui-004.S1] saving only basics never writes the fields endpoint', async () => {
    const user = userEvent.setup();
    const { client, spies } = clientWith(PROPOSED);
    renderSeriesDetail(client);
    await waitForDetail();

    await user.click(byId(page(), UI.editSeriesButton));
    const topic = byId(editSeriesModal(), UI.seriesTopicInput);
    await user.clear(topic);
    await user.type(topic, 'Leases and pensions');
    await user.click(byId(editSeriesModal(), UI.saveSeriesChangesButton));

    await waitFor(() => expect(spies.seriesUpdate).toHaveBeenCalledTimes(1));
    expect(spies.channelsSetFieldValues).not.toHaveBeenCalled();
  });

  it('[REQ-series-ui-004.S2] dirty close asks first; a failed fields write after saved basics keeps the field draft and names the error', async () => {
    const user = userEvent.setup();
    let current: SeriesDetail = PROPOSED;
    const { client } = clientWith(PROPOSED, {
      seriesGet: async () => current,
      seriesUpdate: async (input) => {
        current = { ...current, title: input.title ?? current.title };
        return current;
      },
      channelsSetFieldValues: async () => {
        throw new Error('Field Target audience was removed');
      },
    });
    renderSeriesDetail(client);
    await waitForDetail();

    await user.click(byId(page(), UI.editSeriesButton));
    const modal = editSeriesModal();
    const title = byId(modal, UI.seriesTitleInput);
    await user.clear(title);
    await user.type(title, 'Hidden Leverage');
    const audience = byId(modal, UI.attributeValueInput('Target audience'));
    await user.clear(audience);
    await user.type(audience, 'Credit analysts');

    await user.keyboard('{Escape}');
    await user.click(await findById(modal, UI.keepEditingButton));
    expect(byId(modal, UI.attributeValueInput('Target audience'))).toHaveValue('Credit analysts');

    await user.click(byId(modal, UI.saveSeriesChangesButton));
    expect(await screen.findByText(/Field Target audience was removed/)).toBeInTheDocument();
    expect(byId(page(), UI.editSeriesModal)).toBeInTheDocument();
    expect(byId(editSeriesModal(), UI.attributeValueInput('Target audience'))).toHaveValue(
      'Credit analysts',
    );
    // Basics were saved: the server title is now the clean value, the profile follows it.
    expect(byId(editSeriesModal(), UI.seriesTitleInput)).toHaveValue('Hidden Leverage');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Hidden Leverage' }),
    ).toBeInTheDocument();
    expect(editSeriesModal().queryByText('No changes')).not.toBeInTheDocument();
  });

  it('[REQ-series-ui-004.S6] only series-level values are editable; episode-level fields wait for Stage 4', async () => {
    const user = userEvent.setup();
    const series = {
      ...PROPOSED,
      fieldDefinitions: [
        TARGET_AUDIENCE,
        seriesField('episode_hook', 'Episode hook', { level: 'episode' }),
      ],
    };
    const { client } = clientWith(series);
    renderSeriesDetail(client);
    await waitForDetail();

    await user.click(byId(page(), UI.editSeriesButton));
    const modal = editSeriesModal();
    expect(modal.getAllByTestId(TID.seriesFieldRow)).toHaveLength(1);
    expect(byId(modal, UI.attributeValueInput('Target audience'))).toBeInTheDocument();
    expect(queryById(modal, UI.attributeValueInput('Episode hook'))).not.toBeInTheDocument();
  });
});

describe('REQ-series-ui-005 activity', () => {
  it('[REQ-series-ui-005.S1] no activity zone while the first read is pending or for an idle series; a drafting series shows live progress', async () => {
    // While the first read is still pending the zone does not exist: a skeleton would flash on an
    // idle series and read as activity (`REQ-series-ui-005` M1, N1).
    let resolve!: (series: SeriesDetail) => void;
    const pending = new Promise<SeriesDetail>((settle) => (resolve = settle));
    const pendingView = renderSeriesDetail(
      clientWith(APPROVED, { seriesGet: () => pending }).client,
    );
    expect(screen.queryByTestId(TID.seriesDetailLoading)).toBeInTheDocument();
    expect(queryActivity()).not.toBeInTheDocument();
    resolve(APPROVED);
    await waitForDetail(APPROVED.title);
    expect(queryActivity()).not.toBeInTheDocument();
    pendingView.unmount();

    for (const idle of [makeDefaultSeriesDetail({ planStatus: 'none' }), APPROVED]) {
      const { client } = clientWith(idle);
      const view = renderSeriesDetail(client);
      await waitForDetail(idle.title);
      expect(queryActivity()).not.toBeInTheDocument();
      view.unmount();
    }

    const stream = createControlledEventStream();
    const { client } = clientWith(drafting(), { seriesPlanEvents: async () => stream.iterable });
    renderSeriesDetail(client);
    await waitForDetail();
    stream.push(ev(1, 'step', { node: 'series.plan.draft' }));
    expect(await activity().findByText('series.plan.draft')).toBeInTheDocument();
  });

  it('[REQ-series-ui-005.S2] a waiting plan links Review plan to the plan; a checklist failure links View failed checks to the checklist', async () => {
    const { client } = clientWith(PROPOSED);
    const view = renderSeriesDetail(client);
    await waitForDetail();
    expect(byId(activity(), UI.reviewPlanLink)).toHaveAttribute('href', '#series-plan');
    view.unmount();

    const exhausted = makeDefaultSeriesDetail({
      planStatus: 'failed',
      activeRunId: 'run_1',
      failedTask: 'series.plan.review',
      failedError: 'Some unrelated wording',
      reviewRun: FAILED_REVIEW,
    });
    const second = clientWith(exhausted);
    renderSeriesDetail(second.client);
    await waitForDetail(exhausted.title);
    expect(byId(activity(), UI.viewFailedChecksLink)).toHaveAttribute('href', '#series-checklist');
    expect(byId(activity(), UI.reworkPlanButton)).toBeInTheDocument();
    expect(queryById(activity(), UI.retryPlanButton)).not.toBeInTheDocument();
  });
});

describe('REQ-series-ui-006 plan, slate and rework', () => {
  it('[REQ-series-ui-006.S1] the Proposed slate collapses and expands by its toggle', async () => {
    const user = userEvent.setup();
    const { client } = clientWith(PROPOSED);
    renderSeriesDetail(client);
    await waitForDetail();

    const toggle = byId(planSection(), UI.proposedSlateToggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(ideaRows()).toHaveLength(3);
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await waitFor(() => expect(screen.queryByText(PLAN.episodes[0]!.question)).not.toBeVisible());
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
  });

  it('[REQ-series-ui-006.S2] [REQ-series-015.S6] [REQ-series-ui-010.S6] Rework plan closes on success with a page toast and focuses the resulting work', async () => {
    const user = userEvent.setup();
    let current: SeriesDetail = APPROVED;
    const { client, spies } = clientWith(APPROVED, {
      seriesGet: async () => current,
      seriesReworkPlan: async () => {
        current = drafting('run_2', { plan: PLAN, episodes: materialized() });
        return { runId: 'run_2', series: current };
      },
      seriesPlanEvents: async () => createControlledEventStream().iterable,
    });
    renderSeriesDetail(client);
    await waitForDetail();

    await user.click(byId(page(), UI.reworkPlanButton));
    const modal = reworkModal();
    // Empty notes are not a valid rework.
    await user.click(byId(modal, UI.startReworkButton));
    expect(spies.seriesReworkPlan).not.toHaveBeenCalled();

    await user.type(byId(modal, UI.reworkNotesInput), 'Sharper angle on pensions');
    await user.click(byId(modal, UI.startReworkButton));

    await waitFor(() =>
      expect(spies.seriesReworkPlan).toHaveBeenCalledWith({
        seriesId: 'ser_1',
        notes: 'Sharper angle on pensions',
      }),
    );
    await waitFor(() => expect(queryById(page(), UI.reworkPlanModal)).not.toBeInTheDocument());
    await waitFor(() => expect(toastRegion()).toHaveTextContent('Rework started'));
    await waitFor(() =>
      expect(screen.getByTestId(TID.seriesActivity)).toContainElement(
        document.activeElement as HTMLElement,
      ),
    );
  });

  it('[REQ-series-ui-006.S2] closing a dirty Rework plan asks first and keeps the notes', async () => {
    const user = userEvent.setup();
    const { client, spies } = clientWith(APPROVED);
    renderSeriesDetail(client);
    await waitForDetail();

    await user.click(byId(page(), UI.reworkPlanButton));
    await user.type(byId(reworkModal(), UI.reworkNotesInput), 'Keep me');
    await user.keyboard('{Escape}');
    await user.click(await findById(reworkModal(), UI.keepEditingButton));
    expect(byId(reworkModal(), UI.reworkNotesInput)).toHaveValue('Keep me');
    await user.keyboard('{Escape}');
    await user.click(await findById(reworkModal(), UI.discardChangesButton));
    await waitFor(() => expect(queryById(page(), UI.reworkPlanModal)).not.toBeInTheDocument());
    expect(spies.seriesReworkPlan).not.toHaveBeenCalled();
  });
});

describe('REQ-series-ui-007 checklist and planned episodes', () => {
  it('[REQ-series-ui-007.S1] only the latest round of this series shows, with Show more / Show less and no counts', async () => {
    const user = userEvent.setup();
    const many = Array.from({ length: 8 }, (_, index) => ({
      criterion: `Latest check ${index + 1}`,
      passed: true,
      note: `Note ${index + 1}`,
    }));
    const series = {
      ...PROPOSED,
      reviewRun: {
        passed: true,
        rounds: [
          {
            round: 1,
            allPassed: false,
            checks: [{ criterion: 'Old round check', passed: false, note: 'Old' }],
          },
          { round: 2, allPassed: true, checks: many },
        ],
      },
    };
    const { client } = clientWith(series);
    renderSeriesDetail(client);
    await waitForDetail();

    expect(checklistSection().queryByText('Old round check')).not.toBeInTheDocument();
    const more = byId(checklistSection(), UI.seriesShowMore);
    expect(more.textContent).not.toMatch(/\d/);
    await user.click(more);
    const less = await findById(checklistSection(), UI.seriesShowLess);
    expect(less.textContent).not.toMatch(/\d/);
    expect(
      checklistRows().map((row) => within(row).getByText(/^Latest check/).textContent),
    ).toEqual(many.map((check) => check.criterion));
  });

  it('[REQ-series-ui-007.S2] four planned episodes render as ordered flat rows with #n and a Planned pill', async () => {
    const four = {
      ...PLAN,
      episodes: [
        ...PLAN.episodes,
        {
          ...PLAN.episodes[0]!,
          order: 4,
          title: 'Covenant Cliffs',
          question: 'When do covenants bite?',
        },
      ],
    };
    const series = { ...APPROVED, plan: four, episodes: [...materialized(four)].reverse() };
    const { client } = clientWith(series);
    renderSeriesDetail(client);
    await waitForDetail();

    const rows = episodeRows();
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringMatching(/#1.*The Lease Illusion/),
      expect.stringMatching(/#2.*Pension Time Bombs/),
      expect.stringMatching(/#3.*Supply Chain Factoring/),
      expect.stringMatching(/#4.*Covenant Cliffs/),
    ]);
    for (const row of rows) {
      expect(within(row).getByText('Planned')).toBeInTheDocument();
      expect(within(row).queryAllByTestId(TID.episodeRow)).toHaveLength(0);
    }
  });
});

describe('REQ-series-ui-010 no row menus, reorder or review controls', () => {
  it('[REQ-series-ui-010.S3] the detail shows its rows and offers no actions menu, reorder grip, Move up / Move down or review switch', async () => {
    const { client } = clientWith(APPROVED);
    renderSeriesDetail(client);
    await waitForDetail();

    // The rows exist first, so the absence checks below cannot pass on an empty page.
    const rows = episodeRows();
    expect(rows).toHaveLength(3);
    expect(checklistRows().length).toBeGreaterThan(0);
    // An approved series shows no proposed slate: the ideas are its materialized episodes now.
    expect(
      planSection().queryByRole(UI.proposedSlate.role, { name: UI.proposedSlate.name }),
    ).toBeNull();

    for (const row of [...rows, ...checklistRows()]) {
      expect(within(row).queryByRole('button', { name: /^Reorder / })).not.toBeInTheDocument();
      expect(
        within(row).queryByRole('button', { name: /^Move (up|down)/ }),
      ).not.toBeInTheDocument();
      expect(
        within(row).queryByRole('button', { name: /^(More actions|Row actions)/ }),
      ).not.toBeInTheDocument();
      expect(within(row).queryByRole('menuitem')).not.toBeInTheDocument();
      expect(within(row).queryByRole('switch')).not.toBeInTheDocument();
    }
    expect(screen.queryByRole('button', { name: /^Reorder / })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Move (up|down)/ })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('switch', { name: /Pause after .+ for review/ }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });
});

describe('REQ-series-ui-009 explanations and copy', () => {
  it('[REQ-series-ui-009.S1] the series plan explanation opens on click or Enter, never on hover, and Escape returns focus', async () => {
    const user = userEvent.setup();
    const { client } = clientWith(PROPOSED);
    renderSeriesDetail(client);
    await waitForDetail();

    const info = byId(page(), UI.seriesInfo('the series plan'));
    await user.hover(info);
    expect(screen.queryByTestId(TID.infoTipPopover)).not.toBeInTheDocument();
    info.focus();
    await user.keyboard('{Enter}');
    expect(await screen.findByTestId(TID.infoTipPopover)).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId(TID.infoTipPopover)).not.toBeInTheDocument());
    expect(info).toHaveFocus();
  });

  it('[REQ-series-ui-009.S2] success toasts use concise copy without counts', async () => {
    const user = userEvent.setup();
    let current: SeriesDetail = PROPOSED;
    const { client } = clientWith(PROPOSED, {
      seriesGet: async () => current,
      seriesApprovePlan: async () => {
        current = { ...PROPOSED, planStatus: 'drafting' };
        return { ok: true, runId: 'run_1' };
      },
      seriesPlanEvents: async () => createControlledEventStream().iterable,
    });
    renderSeriesDetail(client);
    await user.click(await findById(page(), UI.approvePlanButton));

    await waitFor(() => expect(toastRegion()).toHaveTextContent('Plan approved'));
    const items = within(toastRegion()).getAllByTestId(TID.toastItem);
    for (const item of items) {
      expect(item.textContent).not.toMatch(/\d/);
    }
  });
});

describe('REQ-series-ui-010 loading, errors and focus', () => {
  it('[REQ-series-ui-010.S2] loading and a specific load error are distinct', async () => {
    let fail!: (error: Error) => void;
    const { client } = clientWith(PROPOSED, {
      seriesGet: () =>
        new Promise<SeriesDetail>((_, reject) => {
          fail = reject;
        }),
    });
    renderSeriesDetail(client);

    expect(await screen.findByTestId(TID.seriesDetailLoading)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    fail(new Error('Database unavailable'));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Could not load series: Database unavailable');
    expect(screen.queryByTestId(TID.seriesDetailLoading)).not.toBeInTheDocument();
  });

  it('[REQ-series-ui-010.S2] Escape closes Edit series and returns focus to its trigger', async () => {
    const user = userEvent.setup();
    const { client } = clientWith(PROPOSED);
    renderSeriesDetail(client);
    await waitForDetail();

    const trigger = byId(page(), UI.editSeriesButton);
    await user.click(trigger);
    expect(byId(page(), UI.editSeriesModal)).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(queryById(page(), UI.editSeriesModal)).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });
});

describe('REQ-series-014 checklist scope', () => {
  it('[REQ-series-014.S1] never shows a neighbour series checklist', async () => {
    const neighbour = makeDefaultSeriesDetail({
      id: 'ser_2',
      title: 'Neighbour',
      planStatus: 'proposed',
      reviewRun: {
        passed: true,
        rounds: [
          {
            round: 1,
            allPassed: true,
            checks: [{ criterion: 'Neighbour check', passed: true, note: '' }],
          },
        ],
      },
    });
    const { client, spies } = createMockApiClient({
      channelsGet: async () => channel(),
      seriesGet: async ({ seriesId }) => (seriesId === 'ser_2' ? neighbour : PROPOSED),
      seriesList: async () => [],
    });
    renderSeriesDetail(client);
    await waitForDetail();

    expect(spies.seriesGet.mock.calls.every(([input]) => input.seriesId === 'ser_1')).toBe(true);
    expect(checklistSection().queryByText('Neighbour check')).not.toBeInTheDocument();
    expect(checklistRows()).toHaveLength(PASSED_REVIEW.rounds[0]!.checks.length);
  });
});

/** A 120-character name: long enough to truncate in any row at any width. */
const LONG_NAME =
  'Operating lease liabilities hidden in the footnotes of every listed retailer annual report '
    .repeat(2)
    .slice(0, 120)
    .trim();
const LONG_NOTE =
  'Episodes two and three both ask how leverage hides off balance sheet; split them so one covers leases and the other pensions, and cite the footnote numbers in each pitch so the viewer can follow along in the filing.';

/** Answers every `max-width` media query as matching and every `min-width` one as not: a 320px phone. */
function emulatePhone() {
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
}

/** Makes every element report overflowing content, as a clamped long text does in a browser. */
function emulateOverflow() {
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(120);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    // `FadeClamp` decides overflow by comparing its two hidden mirrors: the natural one reports
    // the full text height, the clamped one the height its line clamp leaves (REQ-channel-027.S2).
    return this.getAttribute('data-measure') === 'natural' ? 120 : 40;
  });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(240);
}

describe('REQ-series-ui-002/004/007/008/010 layout on the detail page', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('[REQ-series-ui-002.S4] a long title and the active fields stay whole and aligned in the profile', async () => {
    const series = { ...PROPOSED, title: LONG_NAME };
    const { client } = clientWith(series);
    renderSeriesDetail(client);

    const title = await waitForDetail(LONG_NAME);
    // The title is never cut by script or hidden behind a hover layer: it wraps in the h1.
    expect(title).toHaveTextContent(LONG_NAME);
    expect(title).not.toHaveAttribute('data-truncate');
    expect(queryById(page(), UI.fadeClampExpand(LONG_NAME))).not.toBeInTheDocument();
    // Each active field is one label/value pair of the profile list, in definition order.
    const facts = screen.getAllByTestId(TID.profileFieldItem);
    expect(facts.map((fact) => fact.textContent)).toEqual([
      expect.stringMatching(/Target audience.*Retail investors/),
      expect.stringMatching(/Hook style.*Cold open on a number/),
    ]);
  });

  it('[REQ-series-ui-004.S3] [REQ-series-ui-010.S1] on a phone Edit series is a bottom sheet and each long field stacks its name above its value', async () => {
    emulatePhone();
    const longField = seriesField('regulatory_risk', LONG_NAME);
    const series = {
      ...PROPOSED,
      fieldDefinitions: [TARGET_AUDIENCE, longField],
      fieldValues: { target_audience: 'Retail investors', regulatory_risk: LONG_NOTE },
    };
    const user = userEvent.setup();
    const { client } = clientWith(series);
    renderSeriesDetail(client);
    await waitForDetail();

    await user.click(byId(page(), UI.editSeriesButton));
    const dialog = await findById(page(), UI.editSeriesModal);
    expectBottomSheet(dialog);
    const rows = within(dialog).getAllByTestId(TID.seriesFieldRow);
    expect(rows).toHaveLength(2);
    const longRow = rows.find((row) => row.textContent?.includes(LONG_NAME))!;
    expect(longRow).toHaveAttribute('data-layout', 'stacked');
    expect(byId(within(longRow), UI.attributeValueInput(LONG_NAME))).toHaveValue(LONG_NOTE);
  });

  it('[REQ-series-ui-007.S3] a checklist note shows in full at rest and episode detail expands by click or Enter, with no hover layer', async () => {
    emulateOverflow();
    const user = userEvent.setup();
    const series: SeriesDetail = {
      ...APPROVED,
      reviewRun: {
        passed: true,
        rounds: [
          {
            round: 1,
            allPassed: true,
            checks: [{ criterion: 'Premise is specific', passed: true, note: LONG_NOTE }],
          },
        ],
      },
    };
    const { client } = clientWith(series);
    renderSeriesDetail(client);
    await waitForDetail();

    // A check is read, not operated: its whole note is there with no control (`RULE-checklist`).
    const checkRow = checklistRows()[0]!;
    expect(within(checkRow).getByText(LONG_NOTE)).toBeVisible();
    expect(within(checkRow).getByText(LONG_NOTE)).not.toHaveAttribute('data-truncate');
    expect(within(checkRow).queryByRole('button')).not.toBeInTheDocument();

    // A planned-episode row's one disclosure is its caret toggle (P4-R3: the title link, pill,
    // Produce and caret are siblings). Opening it shows the full pitch, with no second `Show all`
    // control inside the opened row and no hover layer (P2-R8).
    const episode = PLAN.episodes[0]!;
    const episodeToggle = within(episodeRows()[0]!).getByTestId(TID.rowToggle);
    expect(episodeToggle).toHaveAttribute('aria-expanded', 'false');
    episodeToggle.focus();
    await user.keyboard('{Enter}');
    expect(episodeToggle).toHaveAttribute('aria-expanded', 'true');
    expect(episodesSection().getByText(episode.pitch)).toBeVisible();
    expect(
      episodesSection().queryByRole(UI.fadeClampExpand(`details of ${episode.title}`).role, {
        name: UI.fadeClampExpand(`details of ${episode.title}`).name,
      }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole(UI.tooltipPopup.role)).not.toBeInTheDocument();
  });

  it('[REQ-series-015.M1] every live step event keeps its own row, so round 1 and round 2 both show', async () => {
    const stream = createControlledEventStream();
    const { client } = clientWith(drafting(), { seriesPlanEvents: async () => stream.iterable });
    renderSeriesDetail(client);
    await waitForDetail();

    stream.push(ev(1, 'step', { node: 'series.plan.draft' }));
    stream.push(ev(2, 'step', { node: 'series.plan.measure' }));
    stream.push(ev(3, 'step', { node: 'series.plan.review' }));
    stream.push(ev(4, 'step', { node: 'series.plan.revise' }));
    stream.push(ev(5, 'step', { node: 'series.plan.measure' }));
    stream.push(ev(6, 'step', { node: 'series.plan.review' }));

    await activity().findByText('series.plan.draft');
    await waitFor(() => expect(activity().getAllByText('series.plan.review')).toHaveLength(2));
    // One row per event, in seq order: the second round is real work, not a replay.
    expect(activity().getAllByText('series.plan.measure')).toHaveLength(2);
    expect(activity().getAllByText('series.plan.draft')).toHaveLength(1);

    // A replayed seq is the same event: it adds no row (N3).
    stream.push(ev(6, 'step', { node: 'series.plan.review' }));
    await waitFor(() => expect(activity().getAllByText('series.plan.review')).toHaveLength(2));
  });

  it('[REQ-series-ui-008.S1] a slate idea and a planned episode expand by click to their full text', async () => {
    const user = userEvent.setup();
    const proposed = clientWith(PROPOSED);
    const proposedView = renderSeriesDetail(proposed.client);
    await waitForDetail();

    const idea = ideaRows()[0]!;
    const ideaToggle = within(idea).getByTestId(TID.rowToggle);
    expect(ideaToggle).toHaveAttribute('aria-expanded', 'false');
    await user.click(ideaToggle);
    expect(ideaToggle).toHaveAttribute('aria-expanded', 'true');
    expect(within(idea).getByText(PLAN.episodes[0]!.question)).toBeVisible();
    proposedView.unmount();

    const approved = clientWith({ ...APPROVED, plan: PLAN, episodes: materialized(PLAN) });
    renderSeriesDetail(approved.client);
    await waitForDetail();
    // A planned-episode row's one disclosure is its caret toggle (P4-R3); `TID.episodeRow` is the
    // line itself, so the detail under it is never measured as part of the row.
    const episodeToggle = within(episodeRows()[0]!).getByTestId(TID.rowToggle);
    expect(episodeToggle).toHaveAttribute('aria-expanded', 'false');
    episodeToggle.focus();
    await user.keyboard('{Enter}');
    expect(episodeToggle).toHaveAttribute('aria-expanded', 'true');
  });

  it('[REQ-series-ui-008.S2] long idea and episode names truncate on one line while a check shows its whole criterion', async () => {
    const plan = {
      ...PLAN,
      episodes: PLAN.episodes.map((idea, index) =>
        index === 0 ? { ...idea, title: LONG_NAME } : idea,
      ),
    };
    const proposed: SeriesDetail = {
      ...PROPOSED,
      plan,
      reviewRun: {
        passed: true,
        rounds: [
          {
            round: 1,
            allPassed: true,
            checks: [{ criterion: LONG_NAME, passed: true, note: 'Names the footnote' }],
          },
        ],
      },
    };
    const { client } = clientWith(proposed);
    const view = renderSeriesDetail(client);
    await waitForDetail();

    const idea = ideaRows()[0]!;
    expect(within(idea).getByText(LONG_NAME)).toHaveAttribute('data-truncate', 'end');
    const check = checklistRows()[0]!;
    expect(within(check).getByText(LONG_NAME)).not.toHaveAttribute('data-truncate');
    expect(byId(within(check), UI.checkPassedIcon)).toBeInTheDocument();
    view.unmount();

    const approved: SeriesDetail = {
      ...proposed,
      planStatus: 'approved',
      episodes: materialized(plan),
    };
    const { client: approvedClient } = clientWith(approved);
    renderSeriesDetail(approvedClient);
    await waitForDetail();
    const episode = episodeRows()[0]!;
    expect(within(episode).getByText(LONG_NAME)).toHaveAttribute('data-truncate', 'end');
    expect(within(episode).getByText('Planned')).toBeInTheDocument();
  });

  it('[REQ-series-ui-008.S3] an Edit series value cell rests on one line and expands for editing on click or focus', async () => {
    const user = userEvent.setup();
    const series = {
      ...PROPOSED,
      fieldValues: { target_audience: LONG_NOTE, hook_style: 'Cold open on a number' },
    };
    const { client } = clientWith(series);
    renderSeriesDetail(client);
    await waitForDetail();

    await user.click(byId(page(), UI.editSeriesButton));
    const dialog = within(await findById(page(), UI.editSeriesModal));
    const [audienceRow, hookRow] = dialog.getAllByTestId(TID.seriesFieldRow);
    expect(audienceRow).toHaveAttribute('data-expanded', 'false');
    expect(hookRow).toHaveAttribute('data-expanded', 'false');
    const resting = within(audienceRow!).getByTestId(TID.attributeCellText);
    expect(resting).toHaveTextContent(LONG_NOTE);
    expect(resting).toHaveAttribute('data-field', 'value');

    await user.click(byId(within(audienceRow!), UI.attributeValueInput('Target audience')));
    expect(audienceRow).toHaveAttribute('data-expanded', 'true');
    await user.tab();
    expect(byId(within(hookRow!), UI.attributeValueInput('Hook style'))).toHaveFocus();
    expect(hookRow).toHaveAttribute('data-expanded', 'true');
    expect(audienceRow).toHaveAttribute('data-expanded', 'false');
  });
});

/**
 * `Edit series` basics follow the same draft rule as its field rows (P2-R8, owner review 2026-12-09):
 * on any new server state a basic the owner changed stays exactly as typed, and only an untouched
 * one follows the server — whether the new state arrives from a live re-read or from a failed save's
 * mandatory re-read (`REQ-series-ui-004` M1, `.S1`, `.S2`).
 */
describe('REQ-series-ui-004 basics drafts follow the server', () => {
  const basics = () => {
    const modal = editSeriesModal();
    return {
      modal,
      title: byId(modal, UI.seriesTitleInput),
      topic: byId(modal, UI.seriesTopicInput),
      target: byId(modal, UI.seriesEpisodeTargetInput),
    };
  };

  it('[REQ-series-ui-004.S1] a live re-read keeps the title, topic and episode target exactly as typed', async () => {
    const user = userEvent.setup();
    const stream = createControlledEventStream();
    let current: SeriesDetail = drafting('run_1');
    const { client, spies } = clientWith(drafting('run_1'), {
      seriesGet: async () => current,
      seriesPlanEvents: async () => stream.iterable,
    });
    renderSeriesDetail(client);
    await waitForDetail(current.title);

    await user.click(byId(page(), UI.editSeriesButton));
    const { title, topic, target } = basics();
    await user.clear(title);
    await user.type(title, 'Lease Draft');
    await user.clear(topic);
    await user.type(topic, 'Operating leases and pension deficits');
    await user.clear(target);
    await user.type(target, '7');

    const readsBefore = spies.seriesGet.mock.calls.length;
    // The run finishes and the page follows it with a re-read: nothing the owner typed may move.
    current = {
      ...drafting('run_1'),
      planStatus: 'proposed',
      plan: PLAN,
      reviewRun: PASSED_REVIEW,
    };
    stream.push(ev(2, 'completed', { output: 'Series plan drafted' }));
    await waitFor(() => expect(spies.seriesGet.mock.calls.length).toBeGreaterThan(readsBefore));
    await waitFor(() => expect(statusPill()).toHaveTextContent('Proposed'));

    const after = basics();
    expect(after.title).toHaveValue('Lease Draft');
    expect(after.topic).toHaveValue('Operating leases and pension deficits');
    expect(after.target).toHaveValue('7');
    expect(after.modal.getByText('Changes not saved')).toBeInTheDocument();
  });

  it('[REQ-series-ui-004.S1] a rejected basics save keeps the draft, names the reason and leaves Save working', async () => {
    const user = userEvent.setup();
    let current: SeriesDetail = PROPOSED;
    let refusals = 1;
    const { client, spies } = clientWith(PROPOSED, {
      seriesGet: async () => current,
      seriesUpdate: async (input) => {
        if (refusals > 0) {
          refusals -= 1;
          // The refused save still re-read the series, which meanwhile took another owner's topic.
          current = { ...current, topic: 'Leases and pension deficits' };
          throw new Error('Title already exists');
        }
        current = { ...current, title: input.title ?? current.title };
        return current;
      },
    });
    renderSeriesDetail(client);
    await waitForDetail();

    await user.click(byId(page(), UI.editSeriesButton));
    const { title } = basics();
    await user.clear(title);
    await user.type(title, 'Hidden Leverage');
    await user.click(byId(editSeriesModal(), UI.saveSeriesChangesButton));

    expect(await screen.findByText(/Title already exists/)).toBeInTheDocument();
    // The failed save still re-read the series: the untouched topic follows the server, while the
    // owner's draft is exactly as typed, not the server's pre-save value behind `No changes`.
    await waitFor(() => expect(basics().topic).toHaveValue('Leases and pension deficits'));
    expect(basics().title).toHaveValue('Hidden Leverage');
    expect(basics().modal.getByText('Changes not saved')).toBeInTheDocument();

    await user.click(byId(editSeriesModal(), UI.saveSeriesChangesButton));
    await waitFor(() => expect(spies.seriesUpdate).toHaveBeenCalledTimes(2));
    expect(spies.seriesUpdate.mock.calls[1]![0]).toMatchObject({
      seriesId: 'ser_1',
      title: 'Hidden Leverage',
    });
    await waitForEditorClosed();
    await user.click(byId(page(), UI.editSeriesButton));
    expect(basics().modal.getByText('No changes')).toBeInTheDocument();
    expect(basics().title).toHaveValue('Hidden Leverage');
  });

  it('[REQ-series-ui-004.S1] an untouched basic follows the server while a changed one stays as typed', async () => {
    const user = userEvent.setup();
    const stream = createControlledEventStream();
    let current: SeriesDetail = drafting('run_1');
    const { client, spies } = clientWith(drafting('run_1'), {
      seriesGet: async () => current,
      seriesPlanEvents: async () => stream.iterable,
    });
    renderSeriesDetail(client);
    await waitForDetail(current.title);

    await user.click(byId(page(), UI.editSeriesButton));
    await user.clear(basics().title);
    await user.type(basics().title, 'Hidden Leverage');

    const readsBefore = spies.seriesGet.mock.calls.length;
    current = {
      ...drafting('run_1', {
        topic: 'Leases, pensions and covenants',
        episodeCount: 5,
      }),
      planStatus: 'proposed',
      plan: PLAN,
      reviewRun: PASSED_REVIEW,
    };
    stream.push(ev(2, 'completed', { output: 'Series plan drafted' }));
    await waitFor(() => expect(spies.seriesGet.mock.calls.length).toBeGreaterThan(readsBefore));
    await waitFor(() => expect(statusPill()).toHaveTextContent('Proposed'));

    const after = basics();
    expect(after.title).toHaveValue('Hidden Leverage');
    expect(after.topic).toHaveValue('Leases, pensions and covenants');
    expect(after.target).toHaveValue('5');
  });

  it('[REQ-series-ui-004.S1] a saved title with surrounding spaces reopens trimmed with No changes', async () => {
    const user = userEvent.setup();
    let current: SeriesDetail = PROPOSED;
    const { client, spies } = clientWith(PROPOSED, {
      seriesGet: async () => current,
      seriesUpdate: async (input) => {
        current = { ...current, title: input.title ?? current.title };
        return current;
      },
    });
    renderSeriesDetail(client);
    await waitForDetail();

    await user.click(byId(page(), UI.editSeriesButton));
    await user.clear(basics().title);
    await user.type(basics().title, '   Hidden Leverage   ');
    await user.click(byId(editSeriesModal(), UI.saveSeriesChangesButton));

    await waitFor(() => expect(toastRegion()).toHaveTextContent('Series saved'));
    expect(spies.seriesUpdate.mock.calls[0]![0]).toMatchObject({ title: 'Hidden Leverage' });
    // The server's answer is the trimmed title; the trailing spaces the owner typed are not a change.
    await waitForEditorClosed();
    await user.click(byId(page(), UI.editSeriesButton));
    expect(basics().title).toHaveValue('Hidden Leverage');
    expect(basics().modal.getByText('No changes')).toBeInTheDocument();
    expect(byId(editSeriesModal(), UI.saveSeriesChangesButton)).toBeDisabled();
  });

  it('[REQ-series-ui-004.S2] basics accepted but fields refused leave the basics clean and the field draft kept', async () => {
    const user = userEvent.setup();
    let current: SeriesDetail = PROPOSED;
    const { client } = clientWith(PROPOSED, {
      seriesGet: async () => current,
      seriesUpdate: async (input) => {
        current = { ...current, title: input.title ?? current.title };
        return current;
      },
      channelsSetFieldValues: async () => {
        throw new Error('Field Target audience was removed');
      },
    });
    renderSeriesDetail(client);
    await waitForDetail();

    await user.click(byId(page(), UI.editSeriesButton));
    await user.clear(basics().title);
    await user.type(basics().title, 'Hidden Leverage');
    const audience = byId(editSeriesModal(), UI.attributeValueInput('Target audience'));
    await user.clear(audience);
    await user.type(audience, 'Credit analysts');
    await user.click(byId(editSeriesModal(), UI.saveSeriesChangesButton));

    expect(await screen.findByText(/Field Target audience was removed/)).toBeInTheDocument();
    expect(basics().title).toHaveValue('Hidden Leverage');
    expect(byId(editSeriesModal(), UI.attributeValueInput('Target audience'))).toHaveValue(
      'Credit analysts',
    );

    // The accepted basics are clean: undoing the one refused field leaves nothing to save.
    const kept = byId(editSeriesModal(), UI.attributeValueInput('Target audience'));
    await user.clear(kept);
    await user.type(kept, 'Retail investors');
    await waitFor(() => expect(basics().modal.getByText('No changes')).toBeInTheDocument());
    expect(byId(editSeriesModal(), UI.saveSeriesChangesButton)).toBeDisabled();
  });

  it('[REQ-series-ui-006.S2] a live re-read keeps the Rework plan notes exactly as typed', async () => {
    const user = userEvent.setup();
    const stream = createControlledEventStream();
    let current: SeriesDetail = drafting('run_1');
    const { client, spies } = clientWith(drafting('run_1'), {
      seriesGet: async () => current,
      seriesPlanEvents: async () => stream.iterable,
    });
    renderSeriesDetail(client);
    await waitForDetail(current.title);

    await user.click(byId(page(), UI.reworkPlanButton));
    await user.type(byId(reworkModal(), UI.reworkNotesInput), 'Sharper angle on pensions');

    const readsBefore = spies.seriesGet.mock.calls.length;
    current = {
      ...drafting('run_1'),
      planStatus: 'proposed',
      plan: PLAN,
      reviewRun: PASSED_REVIEW,
    };
    stream.push(ev(2, 'completed', { output: 'Series plan drafted' }));
    await waitFor(() => expect(spies.seriesGet.mock.calls.length).toBeGreaterThan(readsBefore));
    await waitFor(() => expect(statusPill()).toHaveTextContent('Proposed'));

    expect(byId(reworkModal(), UI.reworkNotesInput)).toHaveValue('Sharper angle on pensions');
  });
});

/**
 * Row disclosure (`RULE-row-rhythm`, `RULE-token-forms`, P2-R8): every repeated row ends in one
 * fixed column holding a decorative caret, and the whole row stays its one `button`.
 */
describe('REQ-series-ui-007/008 row disclosure caret', () => {
  it('[REQ-series-ui-007.S3] [REQ-series-ui-008.S2] every expandable row shows one decorative caret inside its one disclosure button', async () => {
    const proposed = clientWith(PROPOSED);
    const proposedView = renderSeriesDetail(proposed.client);
    await waitForDetail();

    for (const row of [ideaRows()[0]!]) {
      expect(within(row).getAllByRole('button')).toHaveLength(1);
      const toggle = within(row).getByTestId(TID.rowToggle);
      expect(within(toggle).getByTestId(TID.rowCaret)).toHaveAttribute('aria-hidden', 'true');
    }
    proposedView.unmount();

    const approved = clientWith({ ...APPROVED, plan: PLAN, episodes: materialized(PLAN) });
    renderSeriesDetail(approved.client);
    await waitForDetail();

    // P4-R3: the planned-episode row's one disclosure button is its caret toggle.
    const episode = within(episodeRows()[0]!).getByTestId(TID.rowToggle);
    expect(episode).toHaveAttribute('aria-expanded', 'false');
    expect(within(episode).getByTestId(TID.rowCaret)).toBeVisible();
    expect(within(episode).getByTestId(TID.rowCaret)).toHaveAttribute('aria-hidden', 'true');
  });
});

describe('DR8 editors close on success', () => {
  type User = ReturnType<typeof userEvent.setup>;
  const AUDIENCE = seriesField('target_audience', 'Target audience');

  /** A series the client reads back after its own writes; `refuse` makes one call fail. */
  function setup(initial: Partial<SeriesDetail> = {}) {
    let series = makeDefaultSeriesDetail({
      fieldDefinitions: [AUDIENCE],
      fieldValues: { target_audience: 'Retail investors' },
      ...initial,
    });
    const refuse: Partial<Record<'get' | 'update' | 'values', Error>> = {};
    let release: (() => void) | null = null;
    let held: Promise<void> | null = null;
    const take = (call: keyof typeof refuse) => {
      const error = refuse[call];
      delete refuse[call];
      if (error) throw error;
    };
    const { client } = createMockApiClient({
      channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
      seriesGet: async () => {
        take('get');
        return structuredClone(series);
      },
      seriesUpdate: async ({ seriesId: _, ...patch }) => {
        await held;
        take('update');
        series = { ...series, ...patch } as SeriesDetail;
        return structuredClone(series);
      },
      channelsSetFieldValues: async (input) => {
        take('values');
        series = { ...series, fieldValues: { ...series.fieldValues, ...input.values } as never };
        return { ...input, values: series.fieldValues as never };
      },
    });
    renderSeriesDetail(client);
    return {
      refuse,
      hold() {
        held = new Promise<void>((resolve) => {
          release = resolve;
        });
        return () => release?.();
      },
    };
  }

  const editButton = () => byId(page(), UI.editSeriesButton);
  const openEditor = async (user: User) => {
    await user.click(await findById(page(), UI.editSeriesButton));
    return editSeriesModal();
  };
  const retitle = async (user: User) => {
    const modal = await openEditor(user);
    const title = byId(modal, UI.seriesTitleInput);
    await user.clear(title);
    await user.type(title, 'Retitled');
    return { modal, title };
  };
  const save = (user: User) => user.click(byId(editSeriesModal(), UI.saveSeriesChangesButton));
  const expectClosed = () =>
    waitFor(() => expect(queryById(page(), UI.editSeriesModal)).not.toBeInTheDocument());
  const expectFocusOnEdit = () => waitFor(() => expect(editButton()).toHaveFocus());

  describe('[DR8] Edit series closes on success', () => {
    it('[DR8] [DR7] a save blocks closing, then closes with no discard question, a page toast and focus on the opener', async () => {
      const user = userEvent.setup();
      const server = setup();
      const { modal } = await retitle(user);
      const release = server.hold();
      await save(user);

      await user.keyboard('{Escape}');
      await user.click(modal.getByRole('button', { name: 'Close edit series' }));
      expect(queryById(page(), UI.editSeriesModal)).toBeInTheDocument();
      expect(queryById(page(), UI.discardChangesButton)).not.toBeInTheDocument();

      release();
      await expectClosed();
      expect(toastRegion()).toHaveTextContent('Series saved');
      await expectFocusOnEdit();

      // Reopened, it starts clean on the saved series.
      const reopened = await openEditor(user);
      expect(byId(reopened, UI.seriesTitleInput)).toHaveValue('Retitled');
      expect(screen.getByText('No changes')).toBeInTheDocument();
    });

    it('[DR8] an Add value link gone after the save hands focus to Edit series', async () => {
      const user = userEvent.setup();
      setup({ fieldValues: {} });
      const link = UI.addFieldValueButton(AUDIENCE.label);
      await user.click(await findById(page(), link));
      await user.type(byId(editSeriesModal(), UI.attributeValueInput(AUDIENCE.label)), 'Analysts');
      await save(user);
      await expectClosed();
      await waitFor(() => expect(queryById(page(), link)).not.toBeInTheDocument());
      await expectFocusOnEdit();
    });

    it.each([
      ['failure', new Error('Store refused')],
      ['conflict', apiRefusal('CONFLICT', 'Series changed elsewhere')],
    ])('[DR8] a %s keeps the editor open with the draft', async (_case, error) => {
      const user = userEvent.setup();
      const server = setup();
      const { title } = await retitle(user);
      server.refuse.update = error;
      await save(user);
      await waitFor(() => expect(document.body).toHaveTextContent(error.message));
      expect(title).toHaveValue('Retitled');
      expect(queryById(page(), UI.editSeriesModal)).toBeInTheDocument();
    });

    it('[DR8] basics saved and fields refused keeps the editor open with the field draft', async () => {
      const user = userEvent.setup();
      const server = setup();
      const { modal } = await retitle(user);
      const value = byId(modal, UI.attributeValueInput(AUDIENCE.label));
      await user.clear(value);
      await user.type(value, 'Analysts');
      server.refuse.values = apiRefusal('BAD_REQUEST', 'Value refused');
      await save(user);
      await waitFor(() => expect(document.body).toHaveTextContent('Value refused'));
      expect(value).toHaveValue('Analysts');
      expect(queryById(page(), UI.editSeriesModal)).toBeInTheDocument();
    });

    it('[DR8] saved but refresh failed closes', async () => {
      const user = userEvent.setup();
      const server = setup();
      await retitle(user);
      server.refuse.get = new Error('Read store down');
      await save(user);
      await expectClosed();
      expect(document.body).toHaveTextContent('Series saved');
      expect(document.body).toHaveTextContent('Refresh failed: Read store down');
    });
  });
});
