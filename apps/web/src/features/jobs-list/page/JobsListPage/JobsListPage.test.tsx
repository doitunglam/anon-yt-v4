import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { focusManager } from '@tanstack/react-query';
import type { Job } from '@aio/contract';
import { createMockApiClient } from '../../../../test/mock-api';
import { renderWithProviders } from '../../../../test/render';
import { JobsListPage } from './JobsListPage';

const job = (runId: string, status: Job['status'], extra: Partial<Job> = {}): Job => ({
  runId,
  status,
  prompt: `Prompt ${runId}`,
  createdAt: '2026-11-29T09:00:00Z',
  updatedAt: '2026-11-29T09:05:00Z',
  ...extra,
});

function renderPage(jobs: Job[] | (() => Promise<Job[]>)) {
  const onOpen = vi.fn();
  const { client, spies } = createMockApiClient({
    jobsList: typeof jobs === 'function' ? jobs : async () => jobs,
  });
  renderWithProviders(<JobsListPage onOpen={onOpen} />, { client });
  return { onOpen, spies };
}

const region = (name: string) => screen.getByRole('region', { name });
const titles = (name: string) =>
  within(region(name))
    .getAllByRole('article')
    .map((row) => row.getAttribute('aria-label'));

describe('JobsListPage', () => {
  afterEach(() => {
    vi.useRealTimers();
    focusManager.setFocused(undefined);
  });

  it('groups runs into Needs you, Running and Finished, in that order, without a New job box', async () => {
    renderPage([
      job('done', 'completed'),
      job('run', 'running'),
      job('wait', 'awaiting_approval'),
      job('stopped', 'cancelled', { updatedAt: '2026-11-30T09:00:00Z' }),
      job('queue', 'queued'),
      job('bad', 'failed'),
    ]);

    await screen.findByRole('region', { name: 'Needs you' });
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'Needs you',
      'Running',
      'Finished',
    ]);
    expect(titles('Needs you')).toEqual(['Prompt wait', 'Prompt bad']);
    expect(titles('Running')).toEqual(['Prompt run', 'Prompt queue']);
    expect(titles('Finished')).toEqual(['Prompt stopped', 'Prompt done']);
    expect(screen.getByRole('heading', { level: 1, name: 'Jobs' })).toBeVisible();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /refresh|start job/i })).not.toBeInTheDocument();
  });

  it('shows a failed run that was replaced under Finished, still as Failed', async () => {
    // The newer run is not in this list: the server says the run was replaced.
    renderPage([job('old', 'failed', { replaced: true })]);

    const finished = await screen.findByRole('region', { name: 'Finished' });
    expect(within(finished).getByRole('article')).toHaveTextContent('Failed');
    expect(within(region('Needs you')).getByText('Nothing needs you')).toBeVisible();
  });

  it('says what each run is for, with channel, series, status and age, and no run id', async () => {
    renderPage([
      job('0f8fad5b-d9cb-469f-a165-70867728950e', 'running', {
        kind: 'episode',
        episodeId: 'ep_1',
        episodeTitle: 'Why rates rise',
        channelName: 'Money Desk',
        seriesTitle: 'Rates explained',
        updatedAt: new Date(Date.now() - 3 * 60_000).toISOString(),
      }),
    ]);

    const row = await screen.findByRole('article', { name: 'Episode production: Why rates rise' });
    expect(row).toHaveTextContent('Money Desk · Rates explained');
    expect(row).toHaveTextContent('Running');
    expect(row).toHaveTextContent('3 minutes ago');
    expect(document.body).not.toHaveTextContent('0f8fad5b');
  });

  it('hides empty groups but keeps Needs you', async () => {
    renderPage([job('done', 'completed')]);

    await screen.findByRole('region', { name: 'Finished' });
    expect(within(region('Needs you')).getByText('Nothing needs you')).toBeVisible();
    expect(screen.queryByRole('region', { name: 'Running' })).not.toBeInTheDocument();
  });

  it.each<[string, Partial<Job>, string, string]>([
    [
      'an episode',
      { kind: 'episode', episodeId: 'ep_1', episodeTitle: 'E' },
      'Open episode',
      '/episodes/ep_1',
    ],
    [
      'a series plan',
      { kind: 'series_plan', channelId: 'ch_1', seriesId: 'ser_1', seriesTitle: 'S' },
      'Open series',
      '/channels/ch_1/series/ser_1',
    ],
    [
      'a playbook move',
      { kind: 'playbook-move', moveId: 'mv_1', moveName: 'M' },
      'Open move',
      '/playbook/mv_1',
    ],
    ['a plain job', {}, 'Open job', '/jobs/r1'],
    [
      'a deleted episode',
      { kind: 'episode', episodeId: 'ep_1', episodeTitle: null },
      'Open job',
      '/jobs/r1',
    ],
  ])('gives %s that needs you one button to the page to act on', async (_, extra, name, href) => {
    const user = userEvent.setup();
    const { onOpen } = renderPage([job('r1', 'awaiting_approval', extra)]);

    const row = await screen.findByRole('article');
    expect(within(row).queryByRole('link')).not.toBeInTheDocument();
    expect(within(row).getAllByRole('button')).toHaveLength(1);
    await user.click(within(row).getByRole('button', { name }));
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(href);
  });

  it('opens the job page from any other row', async () => {
    const user = userEvent.setup();
    const { onOpen } = renderPage([
      job('r 1', 'completed', { kind: 'episode', episodeId: 'ep_1', episodeTitle: 'E' }),
    ]);

    const link = await screen.findByRole('link', { name: 'Episode production: E' });
    expect(link).toHaveAttribute('href', '/jobs/r%201');
    await user.click(link);
    expect(onOpen).toHaveBeenCalledExactlyOnceWith('/jobs/r%201');
  });

  it('shows finished runs 20 at a time', async () => {
    const user = userEvent.setup();
    renderPage(Array.from({ length: 45 }, (_, index) => job(`r${index}`, 'completed')));

    await screen.findByRole('region', { name: 'Finished' });
    expect(titles('Finished')).toHaveLength(20);
    await user.click(screen.getByRole('button', { name: 'Show more' }));
    expect(titles('Finished')).toHaveLength(40);
    await user.click(screen.getByRole('button', { name: 'Show more' }));
    expect(titles('Finished')).toHaveLength(45);
    expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument();
  });

  it('says there are no jobs and links to Channels', async () => {
    const user = userEvent.setup();
    const { onOpen } = renderPage([]);

    expect(await screen.findByText('No jobs yet')).toBeVisible();
    expect(screen.queryByRole('region', { name: 'Needs you' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Go to Channels' }));
    expect(onOpen).toHaveBeenCalledExactlyOnceWith('/channels');
  });

  it('shows a loading state', () => {
    renderPage(() => new Promise<Job[]>(() => {}));

    expect(screen.getByRole('status', { name: 'Loading jobs…' })).toBeInTheDocument();
  });

  it('says why the jobs could not be loaded', async () => {
    renderPage(async () => {
      throw new Error('API is down');
    });

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load jobs: API is down');
  });

  it('updates by itself while something is running and the tab is visible, then stops', async () => {
    vi.useFakeTimers();
    let status: Job['status'] = 'running';
    const { spies } = renderPage(async () => [job('r1', status)]);
    const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

    await tick(0);
    expect(region('Running')).toBeInTheDocument();
    await tick(4_000);
    expect(spies.jobsList).toHaveBeenCalledTimes(2);

    act(() => focusManager.setFocused(false));
    await tick(20_000);
    expect(spies.jobsList).toHaveBeenCalledTimes(2);

    status = 'completed';
    act(() => focusManager.setFocused(true));
    await tick(4_000);
    expect(region('Finished')).toBeInTheDocument();
    const settled = spies.jobsList.mock.calls.length;
    await tick(20_000);
    expect(spies.jobsList).toHaveBeenCalledTimes(settled);
  });
});
