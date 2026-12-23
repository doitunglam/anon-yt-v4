import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { expect, userEvent, within } from 'storybook/test';
import preview from '../../../../.storybook/preview';
import { routeTree } from '../../../routeTree.gen';
import { createFakeChannelServer } from '../../../test/fake-channel-server';
import { expectStoryLayerInViewport } from '../../../test/story-layer-viewport';

function Shell() {
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ['/channels'] }),
  });
  return <RouterProvider router={router} />;
}
const meta = preview.meta({ title: 'Features/Shell/Navigation tooltip', component: Shell });
export const DisabledSeries = meta.story({
  name: '[REQ-series-ui-009.S4] Disabled Series tooltip stays in the viewport',
  tags: ['visual-viewport'],
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  parameters: { apiClient: () => createFakeChannelServer([]).client },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findAllByRole('banner');
    const burger = canvas.queryByRole('button', { name: 'Toggle navigation' });
    if (burger) await userEvent.click(burger);
    const link = await canvas.findByRole('link', { name: 'Series' });
    link.focus();
    const tooltip = await within(document.body).findByRole('tooltip');
    await expect(tooltip).toHaveTextContent('Select a channel first');
    await expectStoryLayerInViewport(tooltip, 'disabled navigation tooltip viewport');
  },
});
