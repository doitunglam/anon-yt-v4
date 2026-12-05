import { expect, userEvent, within } from 'storybook/test';
import type { SeriesSummary } from '@aio/contract';
import preview from '../../../../../.storybook/preview';
import { createMockApiClient, makeDefaultSeriesSummary } from '../../../../test/mock-api';
import { SeriesListPage } from './SeriesListPage';

const meta = preview.meta({
  title: 'Features/SeriesList/Page',
  component: SeriesListPage,
  args: { channelId: 'ch_1' },
});
const series = (id: string, planStatus: SeriesSummary['planStatus']) =>
  makeDefaultSeriesSummary({ id, channelId: 'ch_1', title: `Series ${id}`, planStatus });

export const Loading = meta.story({
  name: '[REQ-series-ui-001.S1] Loading',
  parameters: {
    apiClient: () => createMockApiClient({ seriesList: () => new Promise(() => {}) }).client,
  },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText('Loading series…')).toBeInTheDocument();
  },
});
export const Empty = meta.story({
  name: '[REQ-series-ui-001.S1] Empty',
  parameters: { apiClient: () => createMockApiClient({ seriesList: async () => [] }).client },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText('No series yet', { exact: true })).toBeInTheDocument();
    await expect(canvas.getByRole('button', { name: 'New series' })).toBeEnabled();
  },
});
export const LoadError = meta.story({
  name: '[REQ-series-ui-001.S1] Error',
  parameters: {
    apiClient: () =>
      createMockApiClient({
        seriesList: async () => {
          throw new Error('Unavailable');
        },
      }).client,
  },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole('alert')).toHaveTextContent(
      'Could not load series',
    );
  },
});
export const Statuses = meta.story({
  name: '[REQ-series-ui-003.S1] Statuses and disclosure',
  parameters: {
    apiClient: () =>
      createMockApiClient({
        seriesList: async () => [
          series('1', 'none'),
          series('2', 'drafting'),
          series('3', 'proposed'),
          series('4', 'approved'),
          series('5', 'failed'),
        ],
      }).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText('No plan')).toBeInTheDocument();
    await userEvent.click(canvas.getByRole('button', { name: 'Show more' }));
    for (const label of ['Drafting', 'Proposed', 'Approved', 'Failed'])
      await expect(canvas.getByText(label)).toBeInTheDocument();
    await expect(canvas.getByRole('button', { name: 'Show less' })).toBeVisible();
  },
});
export const NewSeries = meta.story({
  name: '[REQ-series-ui-001.S2] New series dialog',
  parameters: { apiClient: () => createMockApiClient({ seriesList: async () => [] }).client },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole('button', { name: 'New series' }));
    const dialog = await within(document.body).findByRole('dialog', { name: 'New series' });
    await expect(within(dialog).getByLabelText(/Series title/i)).toBeVisible();
    await expect(within(dialog).getByRole('button', { name: 'Create series' })).toBeVisible();
  },
});

export const RefusedDraft = meta.story({
  name: '[REQ-series-013.S2] [REQ-series-ui-001.S6] Refused draft',
  parameters: {
    apiClient: () =>
      createMockApiClient({
        seriesList: async () => [],
        seriesCreate: async () => {
          throw new Error('Title already exists');
        },
      }).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole('button', { name: 'New series' }));
    const dialog = await within(document.body).findByRole('dialog', { name: 'New series' });
    const title = within(dialog).getByLabelText(/Series title/i);
    await userEvent.type(title, 'Duplicate');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create series' }));
    await expect(await within(document.body).findByText(/Title already exists/)).toBeVisible();
    await expect(title).toHaveValue('Duplicate');
  },
});

export const PendingCreate = meta.story({
  name: '[REQ-series-ui-001.S2] Pending create',
  parameters: {
    apiClient: () =>
      createMockApiClient({ seriesList: async () => [], seriesCreate: () => new Promise(() => {}) })
        .client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole('button', { name: 'New series' }));
    const dialog = await within(document.body).findByRole('dialog', { name: 'New series' });
    await userEvent.type(within(dialog).getByLabelText(/Series title/i), 'Pending');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create series' }));
    await expect(within(dialog).getByRole('button', { name: /Creat/ })).toBeDisabled();
  },
});
