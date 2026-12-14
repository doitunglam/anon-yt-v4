import { expect, userEvent, waitFor, within } from 'storybook/test';
import preview from '../../../../.storybook/preview';
import { TID, UI } from '../../../shared/ui';
import {
  createMockApiClient,
  makeDefaultChannelDetail,
  makeDefaultSeriesDetail,
} from '../../../test/mock-api';
import { PROPOSED, TARGET_AUDIENCE, byId, findById } from '../../../test/series-detail-fixtures';
import { SeriesDetailPage } from '../page/SeriesDetailPage';

const longValue = 'Retail investors who read annual reports on their phone during the commute. '
  .repeat(6)
  .trim();
const client = () =>
  createMockApiClient({
    channelsGet: async () => makeDefaultChannelDetail({ id: 'ch_1' }),
    seriesGet: async () =>
      makeDefaultSeriesDetail({
        ...PROPOSED,
        fieldDefinitions: [TARGET_AUDIENCE],
        fieldValues: { target_audience: longValue },
      }),
  }).client;

/** The editor's focus colour as the browser resolves it (same token as the channel AttributeTable). */
function resolvedFocusColour(): string {
  const probe = document.createElement('span');
  probe.style.color = 'var(--mantine-color-cobalt-filled)';
  document.body.append(probe);
  const colour = getComputedStyle(probe).color;
  probe.remove();
  return colour;
}

async function expectExpandedValueFocusVisible(canvasElement: HTMLElement) {
  const canvas = within(canvasElement);
  await userEvent.click(await findById(canvas, UI.editSeriesButton));
  const dialog = within(await findById(within(document.body), UI.editSeriesModal));
  const [row] = dialog.getAllByTestId(TID.seriesFieldRow);
  const input = byId(within(row!), UI.attributeValueInput('Target audience'));
  await userEvent.click(input);
  await waitFor(() => expect(row).toHaveAttribute('data-expanded', 'true'));
  await expect(input).toHaveFocus();
  await expect(input.matches(':focus-visible')).toBe(true);
  const style = getComputedStyle(input);
  const outlined = style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0;
  await expect(
    outlined ? 'outline' : style.borderTopColor,
    'expanded series value focus indicator',
  ).toBe(outlined ? 'outline' : resolvedFocusColour());
}

const meta = preview.meta({
  title: 'Features/SeriesDetailPage/Field focus',
  component: SeriesDetailPage,
  args: { channelId: 'ch_1', seriesId: 'ser_1' },
});

export const ExpandedValueFocusVisible = meta.story({
  name: '[REQ-series-ui-008.S3] [UIC-E2] Expanded series value shows a visible focus indicator',
  parameters: { apiClient: client },
  play: async ({ canvasElement }) => expectExpandedValueFocusVisible(canvasElement),
});

export const ExpandedValueFocusVisiblePhone = meta.story({
  name: '[REQ-series-ui-008.S3] [UIC-E2] Expanded series value shows a visible focus indicator on a phone',
  globals: { viewport: { value: 'mobile1', isRotated: false } },
  parameters: { apiClient: client },
  play: async ({ canvasElement }) => expectExpandedValueFocusVisible(canvasElement),
});
