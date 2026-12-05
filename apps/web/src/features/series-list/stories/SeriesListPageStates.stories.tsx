import { expect, userEvent, within } from 'storybook/test';
import type { SeriesSummary } from '@aio/contract';
import preview from '../../../../.storybook/preview';
import { UI } from '../../../shared/ui';
import { createMockApiClient, makeDefaultSeriesSummary } from '../../../test/mock-api';
import { SeriesListPage } from '../page/SeriesListPage';

/**
 * Page-level visual states of the Series list (`docs/testing-guide.md` §6: page stories live in the
 * feature's `stories/` group), beyond the per-component stories beside the page.
 *
 * Every story is a real page over the stateful fake series API, so the visual layer captures the
 * page as the owner sees it: the stress list at the narrowest widths (row rhythm, ellipsis, no
 * second line) and the creation flow that closes the dialog and toasts.
 */
const meta = preview.meta({
  title: 'Features/SeriesList/Page states',
  component: SeriesListPage,
  args: { channelId: 'ch_1' },
});

const series = (index: number, title: string): SeriesSummary =>
  makeDefaultSeriesSummary({
    id: `ser_${index}`,
    channelId: 'ch_1',
    title,
    topic: 'How off-balance-sheet leases distort leverage ratios',
    planStatus: (['none', 'drafting', 'proposed', 'approved', 'failed'] as const)[index % 5]!,
  });

const STRESS_ROWS = [
  series(0, 'A short title'),
  series(2, `A very long series title ${'unbroken'.repeat(10)}`),
  series(3, 'A medium series title that still needs its ellipsis'),
  series(4, 'Fourth series behind Show more'),
];

export const StressRows = meta.story({
  name: '[REQ-series-ui-008.S1] [REQ-series-ui-008.S2] [REQ-series-ui-010.S1] Long titles stay one line',
  parameters: {
    apiClient: () => createMockApiClient({ seriesList: async () => STRESS_ROWS }).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole(UI.seriesListHeading.role, { name: UI.seriesListHeading.name }),
    ).toBeVisible();
    await expect(await canvas.findByText('No plan')).toBeVisible();
    // Each status is a dot pill that always carries its word (RULE-token-forms, ui-003.S1).
    const pills = await canvas.findAllByText(/^(No plan|Drafting|Proposed|Approved|Failed)$/);
    await expect(pills.length).toBeGreaterThan(0);
    await expect(canvasElement.querySelectorAll('[data-testid="series-row"]')).toHaveLength(3);
    await userEvent.click(canvas.getByRole('button', { name: 'Show more' }));
    await expect(canvasElement.querySelectorAll('[data-testid="series-row"]')).toHaveLength(4);
    await expect(canvas.getByRole('button', { name: 'Show less' })).toBeVisible();
  },
});

export const Created = meta.story({
  name: '[REQ-series-013.S1] [REQ-series-ui-001.S2] [REQ-series-ui-009.S2] [REQ-series-ui-010.S6] Create closes and toasts concise copy',
  parameters: {
    apiClient: () => createMockApiClient({ seriesList: async () => [] }).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole(UI.newSeriesButton.role, { name: UI.newSeriesButton.name }),
    );
    const dialog = await within(document.body).findByRole(UI.newSeriesModal.role, {
      name: UI.newSeriesModal.name,
    });
    await userEvent.type(within(dialog).getByLabelText(/Series title/i), 'Hidden Balance Sheets');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create series' }));
    await expect(within(document.body).queryByRole('dialog', { name: 'New series' })).toBeNull();
    const toast = await within(document.body).findByText('Series created');
    await expect(toast).toBeVisible();
    // The success is the one concise `<Thing> created` sentence: no count the owner did not ask for.
    await expect(toast.textContent).toBe('Series created');
  },
});
