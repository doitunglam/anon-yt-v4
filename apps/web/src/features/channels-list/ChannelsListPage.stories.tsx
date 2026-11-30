import { expect, fn, userEvent, within } from 'storybook/test';
import type { ChannelDetail } from '@aio/contract';
import preview from '../../../.storybook/preview';
import { createFakeChannelServer } from '../../test/fake-channel-server';
import { createMockApiClient, makeDefaultChannelDetail } from '../../test/mock-api';
import { ChannelsListPage } from './ChannelsListPage';

/**
 * UI layer (docs/testing-guide.md §6) for REQ-channel-013: one story per page state (loading,
 * error, empty, populated) plus a `play` interaction test over the populated list.
 *
 * Populated stories run against the stateful fake channels server, so the summaries the page
 * renders are derived by the fake the same way the API derives them.
 */
const anonAnalyst: ChannelDetail = makeDefaultChannelDetail({
  id: 'ch_1',
  name: 'Anon Analyst',
  description: 'Plain-English breakdowns of public filings.',
});

const lab: ChannelDetail = makeDefaultChannelDetail({
  id: 'ch_2',
  name: 'Lab',
  niche: 'custom',
  description: '',
  outputPlan: { salvage: 'ai', types: [] },
  planValidation: { valid: false, refusal: 'No outputs', problems: [] },
  fieldDefinitions: [],
});

const meta = preview.meta({
  title: 'Features/ChannelsListPage',
  component: ChannelsListPage,
  parameters: {
    apiClient: () => createFakeChannelServer([anonAnalyst, lab]).client,
  },
});

/** The list query is still in flight: the page shows its loading copy. */
export const Loading = meta.story({
  parameters: {
    apiClient: () => createMockApiClient({ channelsList: () => new Promise(() => {}) }).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText('Loading channels…')).toBeInTheDocument();
    await expect(
      canvas.queryByText('No channels yet. Create one above to get started.'),
    ).toBeNull();
  },
});

/** The list query failed: the page shows the error alert instead of a list. */
export const ErrorState = meta.story({
  name: 'Error',
  parameters: {
    apiClient: () =>
      createMockApiClient({
        channelsList: () => Promise.reject(new Error('API is unreachable')),
      }).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByText('Failed to load channels: API is unreachable'),
    ).toBeInTheDocument();
    await expect(canvas.queryByRole('list')).toBeNull();
  },
});

/** No channels yet: the empty-state copy points at the create form. */
export const Empty = meta.story({
  parameters: { apiClient: () => createFakeChannelServer([]).client },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByText('No channels yet. Create one above to get started.'),
    ).toBeInTheDocument();
    await expect(canvas.queryByRole('list')).toBeNull();
  },
});

/** A valid finance channel and an invalid custom one whose plan was refused. */
export const Populated = meta.story({
  parameters: { apiClient: () => createFakeChannelServer([anonAnalyst, lab]).client },
  args: { onSelectChannel: fn() },
  play: async ({ args, canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('both channels render with niche, readiness and activity badges', async () => {
      await expect(await canvas.findByText('Anon Analyst')).toBeInTheDocument();
      await expect(canvas.getByText('Lab')).toBeInTheDocument();
      await expect(canvas.getByText('Ready')).toBeInTheDocument();
      await expect(canvas.getByText('No outputs')).toBeInTheDocument();
      await expect(canvas.getAllByText('Idle')).toHaveLength(2);
    });

    await step('only the valid channel is shown as Ready', async () => {
      await expect(canvas.getAllByText('Ready')).toHaveLength(1);
    });

    await step('clicking a channel name reports that channel id', async () => {
      await userEvent.click(canvas.getByRole('button', { name: 'Anon Analyst' }));
      await expect(args.onSelectChannel).toHaveBeenCalledWith('ch_1');
    });
  },
});
