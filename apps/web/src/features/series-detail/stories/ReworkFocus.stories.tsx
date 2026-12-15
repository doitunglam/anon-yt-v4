import type { SeriesDetail } from '@aio/contract';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import preview from '../../../../.storybook/preview';
import { TID, UI } from '../../../shared/ui';
import {
  createControlledEventStream,
  createMockApiClient,
  makeDefaultChannelDetail,
} from '../../../test/mock-api';
import {
  APPROVED,
  PLAN,
  byId,
  drafting,
  findById,
  materialized,
  queryById,
} from '../../../test/series-detail-fixtures';
import { SeriesDetailPage } from '../page/SeriesDetailPage';

function reworkClient() {
  return () => {
    let current: SeriesDetail = APPROVED;
    return createMockApiClient({
      channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
      seriesGet: async () => current,
      seriesPlanEvents: async () => createControlledEventStream().iterable,
      seriesReworkPlan: async () => {
        current = drafting('run_2', { plan: PLAN, episodes: materialized() });
        return { runId: 'run_2', series: current };
      },
    }).client;
  };
}

/** Past the dialog's focus-return window (a 10 ms timeout) and the page's next frames. */
async function settleFocusMoves(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 50));
  for (let frame = 0; frame < 2; frame++) {
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
}

const portal = () => within(document.body);

async function openRework(canvasElement: HTMLElement) {
  const canvas = within(canvasElement);
  const trigger = await findById(canvas, UI.reworkPlanButton);
  await userEvent.click(trigger);
  const modal = within(await findById(portal(), UI.reworkPlanModal));
  return { canvas, trigger, modal };
}

const meta = preview.meta({
  title: 'Features/SeriesDetailPage/Rework focus',
  component: SeriesDetailPage,
  args: { channelId: 'ch_1', seriesId: 'ser_1' },
  tags: ['no-visual'],
});

export const StartedFocusesActivity = meta.story({
  name: '[REQ-series-ui-006.S2] [UIC-E2] Started rework leaves focus on the new work',
  parameters: { apiClient: reworkClient() },
  play: async ({ canvasElement }) => {
    const { canvas, modal } = await openRework(canvasElement);
    await userEvent.type(byId(modal, UI.reworkNotesInput), 'Sharper angle');
    await userEvent.click(byId(modal, UI.startReworkButton));
    await waitFor(() => expect(queryById(portal(), UI.reworkPlanModal)).toBeNull());
    const zone = await canvas.findByTestId(TID.seriesActivity);
    await settleFocusMoves();
    await expect(zone, 'focus after a started rework').toHaveFocus();
  },
});

export const CancelReturnsFocus = meta.story({
  name: '[REQ-series-ui-006.S2] [UIC-E1] Cancel and Escape return focus to Rework plan',
  parameters: { apiClient: reworkClient() },
  play: async ({ canvasElement }) => {
    const first = await openRework(canvasElement);
    await userEvent.click(first.modal.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(queryById(portal(), UI.reworkPlanModal)).toBeNull());
    await settleFocusMoves();
    await expect(first.trigger, 'focus after Cancel').toHaveFocus();

    const second = await openRework(canvasElement);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(queryById(portal(), UI.reworkPlanModal)).toBeNull());
    await settleFocusMoves();
    await expect(second.trigger, 'focus after Escape').toHaveFocus();
  },
});
