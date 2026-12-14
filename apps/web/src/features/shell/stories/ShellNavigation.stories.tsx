import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { expect, userEvent, within } from 'storybook/test';
import preview from '../../../../.storybook/preview';
import { routeTree } from '../../../routeTree.gen';
import { createFakeChannelServer } from '../../../test/fake-channel-server';
import { makeDefaultChannelDetail } from '../../../test/mock-api';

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
