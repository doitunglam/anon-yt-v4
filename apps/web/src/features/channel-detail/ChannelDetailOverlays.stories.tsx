import { expect, screen, userEvent, waitFor } from 'storybook/test';
import preview from '../../../.storybook/preview';
import { UI } from '../../shared/ui/test-ids';
import { createFakeChannelServer } from '../../test/fake-channel-server';
import { makeDefaultChannelDetail } from '../../test/mock-api';
import { ChannelDetailPage } from './ChannelDetailPage';

/**
 * UI & Visual layers (docs/testing-guide.md §6) for REQ-channel-026.S1, S3, S6:
 * mobile-viewport overlay modals (`Add output`, `Custom Fields`) and long unbroken channel name
 * overflow checks on `ChannelDetailPage`, using only predefined identities from `test-ids.ts`.
 */

const LONG_UNBROKEN_NAME = `${'LongChannelName'.repeat(7)}123456789012345`; // 120 chars

const meta = preview.meta({
  title: 'Features/ChannelDetail/ResponsiveOverlays',
  component: ChannelDetailPage,
  globals: {
    viewport: { value: 'mobile1', isRotated: false },
  },
});

export const LongChannelNameMobile = meta.story({
  name: '[REQ-channel-026.S1] [REQ-channel-026.S6] Long channel name has zero horizontal overflow on mobile',
  parameters: {
    apiClient: () =>
      createFakeChannelServer([
        makeDefaultChannelDetail({
          id: 'ch_long',
          name: LONG_UNBROKEN_NAME,
          description: 'Plain-English breakdowns of public filings.',
        }),
      ]).client,
  },
  render: () => <ChannelDetailPage channelId="ch_long" />,
  play: async () => {
    const heading = UI.channelDetailHeading(LONG_UNBROKEN_NAME);
    await screen.findByRole(heading.role, { level: 1, name: heading.name });
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
  },
});

export const AddOutputModalMobile = meta.story({
  name: '[REQ-channel-026.S3] Add output modal renders full-screen on mobile',
  parameters: {
    apiClient: () =>
      createFakeChannelServer([
        makeDefaultChannelDetail({
          id: 'ch_add_out',
          name: 'Mobile Overlays',
          description: 'Testing Add output modal on mobile.',
        }),
      ]).client,
  },
  render: () => <ChannelDetailPage channelId="ch_add_out" />,
  play: async () => {
    const addBtn = await screen.findByRole(UI.addOutputButton.role, {
      name: UI.addOutputButton.name,
    });
    await userEvent.click(addBtn);
    await waitFor(() => {
      const dialog = screen.getByRole(UI.addOutputModal.role, { name: UI.addOutputModal.name });
      expect(dialog).toBeVisible();
      const rect = dialog.getBoundingClientRect();
      expect(rect.width).toBeGreaterThanOrEqual(window.innerWidth - 2);
      expect(rect.height).toBeGreaterThanOrEqual(window.innerHeight - 2);
    });
  },
});

export const CustomFieldsModalMobile = meta.story({
  name: '[REQ-channel-026.S3] Custom Fields modal renders full-screen on mobile',
  parameters: {
    apiClient: () =>
      createFakeChannelServer([
        makeDefaultChannelDetail({
          id: 'ch_fields',
          name: 'Mobile Custom Fields',
          description: 'Testing Custom Fields modal on mobile.',
        }),
      ]).client,
  },
  render: () => <ChannelDetailPage channelId="ch_fields" />,
  play: async () => {
    const editBtn = await screen.findByRole(UI.editCustomFieldsButton.role, {
      name: UI.editCustomFieldsButton.name,
    });
    await userEvent.click(editBtn);
    await waitFor(() => {
      const dialog = screen.getByRole(UI.customFieldsModal.role, {
        name: UI.customFieldsModal.name,
      });
      expect(dialog).toBeVisible();
      const rect = dialog.getBoundingClientRect();
      expect(rect.width).toBeGreaterThanOrEqual(window.innerWidth - 2);
      expect(rect.height).toBeGreaterThanOrEqual(window.innerHeight - 2);
    });
  },
});
