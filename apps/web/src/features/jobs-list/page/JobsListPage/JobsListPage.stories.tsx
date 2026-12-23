import { expect, userEvent, within } from 'storybook/test';
import type { Job } from '@aio/contract';
import preview from '../../../../../.storybook/preview';
import { createMockApiClient } from '../../../../test/mock-api';
import { JobsListPage } from './JobsListPage';

const meta = preview.meta({
  title: 'Features/JobsList/JobsListPage',
  component: JobsListPage,
  args: { onOpen: () => {} },
});

/** Ages are counted back from the load, so every capture reads the same words. */
const job = (runId: string, status: Job['status'], minutes: number, extra: Partial<Job>): Job => {
  const updatedAt = new Date(Date.now() - minutes * 60_000 - 5_000).toISOString();
  return { runId, status, createdAt: updatedAt, updatedAt, ...extra };
};

const episode = (episodeTitle: string): Partial<Job> => ({
  kind: 'episode',
  episodeId: 'ep_1',
  episodeTitle,
  channelName: 'Money Desk',
  seriesTitle: 'Rates explained',
});

const withJobs = (jobs: () => Promise<Job[]>) => () =>
  createMockApiClient({ jobsList: jobs }).client;

export const Groups = meta.story({
  parameters: {
    apiClient: withJobs(async () => [
      job('r1', 'awaiting_approval', 3, episode('Why rates rise')),
      job('r2', 'failed', 90, {
        kind: 'playbook-move',
        moveId: 'mv_1',
        moveName: 'Number lands',
      }),
      job('r3', 'running', 1, {
        kind: 'series_plan',
        channelId: 'ch_1',
        seriesId: 'ser_1',
        seriesTitle: `A very long series title ${'unbroken'.repeat(10)}`,
        channelName: 'Money Desk',
      }),
      job('r4', 'queued', 2, episode('What a yield curve says')),
      job('r5', 'completed', 180, episode('How a bond is priced')),
      job('r6', 'cancelled', 2880, { prompt: 'Summarize the architecture doc' }),
    ]),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const needsYou = await canvas.findByRole('region', { name: 'Needs you' });
    await expect(within(needsYou).getByRole('button', { name: 'Open episode' })).toBeVisible();
    await expect(within(needsYou).getByRole('button', { name: 'Open move' })).toBeVisible();
    await expect(canvas.getByRole('region', { name: 'Running' })).toBeVisible();
    await expect(canvas.getByRole('region', { name: 'Finished' })).toBeVisible();
  },
});

export const NothingNeedsYou = meta.story({
  parameters: {
    apiClient: withJobs(async () =>
      Array.from({ length: 21 }, (_, index) =>
        job(`r${index}`, 'completed', index + 2, episode(`Episode ${index + 1}`)),
      ),
    ),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText('Nothing needs you')).toBeVisible();
    await expect(canvas.getAllByRole('article')).toHaveLength(20);
    await userEvent.click(canvas.getByRole('button', { name: 'Show more' }));
    await expect(canvas.getAllByRole('article')).toHaveLength(21);
  },
});

export const Empty = meta.story({
  parameters: { apiClient: withJobs(async () => []) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText('No jobs yet')).toBeVisible();
    await expect(canvas.getByRole('link', { name: 'Go to Channels' })).toBeVisible();
  },
});

export const Loading = meta.story({
  parameters: { apiClient: withJobs(() => new Promise<Job[]>(() => {})) },
  play: async ({ canvasElement }) => {
    await expect(
      await within(canvasElement).findByRole('status', { name: 'Loading jobs…' }),
    ).toBeVisible();
  },
});

export const LoadError = meta.story({
  parameters: {
    apiClient: withJobs(async () => {
      throw new Error('API is down');
    }),
  },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole('alert')).toHaveTextContent(
      'Could not load jobs: API is down',
    );
  },
});
