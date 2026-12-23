import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { expect, userEvent, within } from 'storybook/test';
import preview from '../../../../.storybook/preview';
import { routeTree } from '../../../routeTree.gen';
import { createFakeChannelServer } from '../../../test/fake-channel-server';
import {
  makeDefaultChannelDetail,
  makeDefaultMoveCard,
} from '../../../test/mock-api';
import { makeDefaultEpisodeDetail } from '../../../test/video-fixtures';

const first = makeDefaultChannelDetail({ id: 'ch_1', name: 'First channel' });
const second = makeDefaultChannelDetail({ id: 'ch_2', name: 'Second channel' });
function Shell({ path = '/channels' }: { path?: string }) {
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  return <RouterProvider router={router} />;
}
const meta = preview.meta({ title: 'Features/Shell/Series navigation', component: Shell });

async function openMobileNavigation(canvas: ReturnType<typeof within>) {
  await canvas.findAllByRole('banner');
  const burger = canvas.queryByRole('button', { name: 'Toggle navigation' });
  if (burger) await userEvent.click(burger);
}

export const NoChannel = meta.story({
  name: '[REQ-series-ui-001.S3] No channel',
  parameters: { apiClient: () => createFakeChannelServer([]).client },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await openMobileNavigation(canvas);
    const link = await canvas.findByRole('link', { name: 'Series' });
    await expect(link).toHaveAttribute('aria-disabled', 'true');
    link.focus();
    await expect(await within(document.body).findByRole('tooltip')).toHaveTextContent(
      'Select a channel first',
    );
  },
});

export const SelectedChannel = meta.story({
  name: '[REQ-series-ui-001.S4] Selected channel',
  parameters: { apiClient: () => createFakeChannelServer([first, second]).client },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole('combobox', { name: 'Channel' }));
    await userEvent.click(await within(document.body).findByRole('option', { name: first.name }));
    await openMobileNavigation(canvas);
    await expect(canvas.getByRole('link', { name: 'Series' })).toHaveAttribute(
      'href',
      '/channels/ch_1/series',
    );
  },
});

export const ChannelSwitch = meta.story({
  name: '[REQ-series-ui-001.S5] Switch channel from series',
  args: { path: '/channels/ch_1/series' },
  parameters: { apiClient: () => createFakeChannelServer([first, second]).client },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole('combobox', { name: 'Channel' }));
    await userEvent.click(await within(document.body).findByRole('option', { name: second.name }));
    await openMobileNavigation(canvas);
    await expect(canvas.getByRole('link', { name: 'Series' })).toHaveAttribute(
      'href',
      '/channels/ch_2/series',
    );
    await expect(await canvas.findByRole('heading', { name: 'Series', level: 1 })).toBeVisible();
  },
});

export const PlaybookWithoutChannel = meta.story({
  name: '[REQ-playbook-ui-001.S1] [REQ-playbook-ui-010.S1] Playbook enabled without channel',
  args: { path: '/playbook' },
  parameters: {
    apiClient: () => {
      const server = createFakeChannelServer([]);
      return {
        ...server.client,
        playbook: {
          ...server.client.playbook,
          listMoves: async () => [makeDefaultMoveCard({ name: 'Number Lands' })],
        },
      };
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole('heading', { name: 'Playbook', level: 1 }),
    ).toBeVisible();
    await openMobileNavigation(canvas);
    const playbookLink = canvas.getByRole('link', { name: 'Playbook' });
    await expect(playbookLink).toHaveAttribute('aria-current', 'page');
    await expect(playbookLink).not.toHaveAttribute('aria-disabled', 'true');
    await expect(canvas.getByRole('link', { name: 'Series' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await expect(
      document.documentElement.scrollWidth <= window.innerWidth,
    ).toBe(true);
  },
});

export const PlaybookChannelSwitcher = meta.story({
  name: '[REQ-playbook-ui-001.S2] Header channel switcher on Playbook',
  tags: ['no-visual'],
  args: { path: '/playbook' },
  parameters: {
    apiClient: () => {
      window.localStorage.clear();
      const server = createFakeChannelServer([first, second]);
      return {
        ...server.client,
        playbook: {
          ...server.client.playbook,
          listMoves: async () => [
            makeDefaultMoveCard({ moveId: 'm1', name: 'Number Lands' }),
            makeDefaultMoveCard({ moveId: 'm2', key: 'mechanism-flow', name: 'Mechanism Flow' }),
          ],
        },
      };
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText('Number Lands')).toBeVisible();
    await expect(canvas.getByText('Mechanism Flow')).toBeVisible();
    await userEvent.click(await canvas.findByRole('combobox', { name: 'Channel' }));
    await userEvent.click(await within(document.body).findByRole('option', { name: first.name }));
    await expect(canvas.getByRole('link', { name: 'Series' })).toHaveAttribute(
      'href',
      '/channels/ch_1/series',
    );
  },
});

export const SettingsWithoutChannel = meta.story({
  name: '[REQ-video-ui-001.S1] Settings enabled without channel and switcher navigates',
  args: { path: '/settings' },
  parameters: {
    apiClient: () => {
      window.localStorage.clear();
      const server = createFakeChannelServer([first, second]);
      return {
        ...server.client,
        production: {
          getSettings: async () => ({
            episodesInProduction: 2,
            seriesPlanReviewRounds: 3,
            playbookMoveReviewRounds: 3,
            episodeReviewRounds: 3,
          }),
          updateSettings: async (input: object) => ({
            episodesInProduction: 2,
            seriesPlanReviewRounds: 3,
            playbookMoveReviewRounds: 3,
            episodeReviewRounds: 3,
            ...input,
          }),
        },
      };
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
    await openMobileNavigation(canvas);
    const settingsLink = canvas.getByRole('link', { name: 'Settings' });
    await expect(settingsLink).toHaveAttribute('aria-current', 'page');
    await expect(settingsLink).not.toHaveAttribute('aria-disabled', 'true');
    await expect(canvas.getByRole('link', { name: 'Series' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await expect(canvasElement.querySelector('header h1')).toBeNull();
    await expect(canvas.queryByText('/', { exact: true })).toBeNull();
    await userEvent.click(await canvas.findByRole('combobox', { name: 'Channel' }));
    await userEvent.click(await within(document.body).findByRole('option', { name: first.name }));
    await expect(canvas.getByRole('link', { name: 'Series' })).toHaveAttribute(
      'href',
      '/channels/ch_1/series',
    );
  },
});

export const EpisodeChannelSync = meta.story({
  name: '[REQ-video-ui-001.S2] Episode detail syncs header channel switcher and Series nav',
  tags: ['no-visual'],
  args: { path: '/episodes/ep_1' },
  parameters: {
    apiClient: () => {
      window.localStorage.clear();
      const server = createFakeChannelServer([first, second]);
      const ep = makeDefaultEpisodeDetail({
        id: 'ep_1',
        channelId: first.id,
        seriesId: 'ser_1',
        title: 'Why Debt Matters',
        status: 'planned',
        activeRunId: null,
      });
      return {
        ...server.client,
        episodes: {
          get: async () => ep,
          composition: async () => null,
          events: async function* () {},
          produce: async () => ({ runId: 'run_1' }),
          approveOutput: async () => ep,
          rework: async () => ({ runId: 'run_2' }),
          retry: async () => ({ runId: 'run_3' }),
          cancel: async () => ep,
        },
      };
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole('heading', { name: 'Why Debt Matters', level: 1 }),
    ).toBeVisible();
    await expect(await canvas.findByRole('combobox', { name: 'Channel' })).toHaveValue(first.name);
    await openMobileNavigation(canvas);
    await expect(canvas.getByRole('link', { name: 'Series' })).toHaveAttribute(
      'href',
      '/channels/ch_1/series',
    );
    await expect(canvas.queryByText('/', { exact: true })).toBeNull();
    await userEvent.click(await canvas.findByRole('combobox', { name: 'Channel' }));
    await userEvent.click(await within(document.body).findByRole('option', { name: second.name }));
    await expect(canvas.getByRole('link', { name: 'Series' })).toHaveAttribute(
      'href',
      '/channels/ch_2/series',
    );
  },
});
