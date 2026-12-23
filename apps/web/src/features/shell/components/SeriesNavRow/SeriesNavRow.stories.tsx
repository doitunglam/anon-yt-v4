import { expect, userEvent, within } from 'storybook/test';
import preview from '../../../../../.storybook/preview';
import { UI } from '../../../../shared/ui';
import { SeriesNavRow } from './SeriesNavRow';

/**
 * UI layer for the sidebar `Series` row (`REQ-series-ui-001` S3/S4/S5, `REQ-series-ui-009.S3`).
 *
 * The row is mounted on its own so each state is reachable without a whole shell: disabled with no
 * channel, enabled pointing at the selected channel, and active on a Series route.
 */
const meta = preview.meta({
  title: 'Features/Shell/Series navigation row',
  component: SeriesNavRow,
});

export const NoChannel = meta.story({
  name: '[REQ-series-ui-001.S3] [REQ-series-ui-009.S3] Disabled without a channel',
  args: { href: '/channels', disabled: true, active: false },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const row = canvas.getByRole(UI.seriesNav.role, { name: UI.seriesNav.name });
    await expect(row).toHaveAttribute('aria-disabled', 'true');
    row.focus();
    await expect(await within(document.body).findByRole('tooltip')).toHaveTextContent(
      UI.seriesNavNoChannel.name,
    );
  },
});

export const SelectedChannel = meta.story({
  name: '[REQ-series-ui-001.S4] Follows the selected channel',
  args: { href: '/channels/ch_1/series', disabled: false, active: false },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const row = canvas.getByRole(UI.seriesNav.role, { name: UI.seriesNav.name });
    await expect(row).toHaveAttribute('href', '/channels/ch_1/series');
    await expect(row).not.toHaveAttribute('aria-disabled');
  },
});

export const ActiveOnSeries = meta.story({
  name: '[REQ-series-ui-001.S5] Active on the Series page',
  args: { href: '/channels/ch_1/series', disabled: false, active: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const row = canvas.getByRole(UI.seriesNav.role, { name: UI.seriesNav.name });
    await expect(row).toHaveAttribute('aria-current', 'page');
    await userEvent.click(row);
    await expect(row).toHaveAttribute('href', '/channels/ch_1/series');
  },
});
