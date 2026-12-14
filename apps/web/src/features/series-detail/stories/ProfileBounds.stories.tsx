import { expect, userEvent, within } from 'storybook/test';
import preview from '../../../../.storybook/preview';
import { TID } from '../../../shared/ui';
import {
  createMockApiClient,
  makeDefaultChannelDetail,
  makeDefaultSeriesDetail,
} from '../../../test/mock-api';
import { PROPOSED, TARGET_AUDIENCE, seriesField } from '../../../test/series-detail-fixtures';
import { SeriesDetailPage } from '../page/SeriesDetailPage/SeriesDetailPage';

const title = 'Hidden balance sheets of the largest listed retailers and their lease notes '
  .repeat(2)
  .slice(0, 120)
  .trim();
const url = `https://example.com/${'filings'.repeat(36)}`;
const longValue = 'A long audience description for viewers who read annual reports. '.repeat(34);
const profile = makeDefaultSeriesDetail({
  ...PROPOSED,
  title,
  fieldDefinitions: [TARGET_AUDIENCE, seriesField('source_url', 'Primary source URL')],
  fieldValues: { target_audience: longValue, source_url: url },
});
const client = () =>
  createMockApiClient({
    channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
    seriesGet: async () => profile,
  }).client;
const meta = preview.meta({
  title: 'Features/SeriesDetailPage/Profile bounds',
  component: SeriesDetailPage,
  args: { channelId: 'ch_1', seriesId: 'ser_1' },
});

export const LongProfileValue = meta.story({
  name: '[REQ-series-ui-002.S5] Long profile value is bounded and expandable',
  tags: ['visual-viewport'],
  parameters: { apiClient: client },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole('heading', { name: title, level: 1 });
    const field = canvas
      .getAllByTestId(TID.profileFieldItem)
      .find((item) => item.textContent?.includes('Target audience'))!;
    const disclosure = within(field).getByRole('button', { name: /Show all Target audience/i });
    await expect(disclosure).toBeVisible();
    const text = within(field).getByText(longValue);
    let faded: HTMLElement | null = text;
    while (faded && faded !== field && !getComputedStyle(faded).maskImage.includes('gradient'))
      faded = faded.parentElement;
    await expect(faded !== null && faded !== field, 'profile value fade').toBe(true);
    await userEvent.click(disclosure);
    await expect(within(field).getByText(longValue)).toBeVisible();
  },
});

export const LongTitleAndUrl = meta.story({
  name: '[REQ-series-ui-002.S6] Long title stays bounded',
  tags: ['visual-viewport'],
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  parameters: { apiClient: client },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const heading = await canvas.findByRole('heading', { name: title, level: 1 });
    const css = getComputedStyle(heading);
    await expect(heading.getBoundingClientRect().height, 'P2-R10 title lines').toBeLessThanOrEqual(
      parseFloat(css.lineHeight) * 2 + 1,
    );
    await expect(heading).toHaveAttribute('title', title);
  },
});

export const LongUrl = meta.story({
  name: '[REQ-series-ui-002.S6] Long URL stays bounded and accessible',
  tags: ['visual-viewport'],
  parameters: { apiClient: client },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole('heading', { name: title, level: 1 });
    const link = canvas.getByRole('link', { name: url });
    await expect(link).toHaveAttribute('href', url);
    await expect(getComputedStyle(link).textOverflow).toBe('ellipsis');
    await userEvent.hover(link);
    await expect(await within(document.body).findByRole('tooltip')).toHaveTextContent(url);
    await userEvent.unhover(link);
    link.focus();
    await expect(await within(document.body).findByRole('tooltip')).toHaveTextContent(url);
  },
});
