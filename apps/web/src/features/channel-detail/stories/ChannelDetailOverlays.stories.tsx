import { expect, screen, userEvent, waitFor, within } from 'storybook/test';
import preview from '../../../../.storybook/preview';
import { TID, UI } from '../../../shared/ui';
import { createFakeChannelServer } from '../../../test/fake-channel-server';
import { makeDefaultChannelDetail } from '../../../test/mock-api';
import { isMobileViewport } from '../../../visual/viewport';
import { ChannelDetailPage } from '../page/ChannelDetailPage';

/**
 * UI & Visual layers (docs/testing-guide.md §6) for REQ-channel-026.S1, S3, S6 and
 * REQ-channel-034.S4: mobile-viewport overlay modals (`Add output`, `Edit channel`,
 * `Series and episode fields`) and long unbroken channel name overflow checks on
 * `ChannelDetailPage`, using only predefined identities from `test-ids.ts`.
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
    await screen.findByRole('button', { name: 'Edit channel' });
    expect(screen.queryByRole('heading', { name: LONG_UNBROKEN_NAME })).toBeNull();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
  },
});

export const AddOutputModalMobile = meta.story({
  name: '[REQ-channel-026.S3] Add output modal renders full-screen on mobile',
  // A modal is open at the end: the visual layer captures the viewport, not the page.
  tags: ['visual-viewport'],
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
      if (isMobileViewport()) {
        expect(rect.width).toBeGreaterThanOrEqual(window.innerWidth - 2);
        expect(rect.height).toBeGreaterThanOrEqual(window.innerHeight - 2);
      } else {
        expect(rect.width).toBeLessThan(window.innerWidth - 2);
        expect(rect.height).toBeLessThan(window.innerHeight - 2);
      }
    });
  },
});

export const CustomFieldsModalMobile = meta.story({
  name: '[REQ-channel-026.S3] [REQ-channel-034.S4] Series and episode fields modal renders full-screen and stacks on mobile',
  // A modal is open at the end: the visual layer captures the viewport, not the page.
  tags: ['visual-viewport'],
  parameters: {
    apiClient: () =>
      createFakeChannelServer([
        makeDefaultChannelDetail({
          id: 'ch_fields',
          name: 'Mobile Series Fields',
          description: 'Testing Series and episode fields modal on mobile.',
          fieldDefinitions: [
            {
              key: 'core-thesis',
              label: 'Core thesis',
              level: 'series',
              kind: 'text',
              filledBy: 'owner',
              instruction: 'Central thesis of the series.',
              givenTo: [],
              removed: false,
            },
            {
              key: 'episode-angle',
              label: 'Episode angle',
              level: 'episode',
              kind: 'text',
              filledBy: 'ai',
              instruction: 'Sharp framing for the episode.',
              givenTo: [],
              removed: false,
            },
          ],
        }),
      ]).client,
  },
  render: () => <ChannelDetailPage channelId="ch_fields" />,
  play: async () => {
    const editBtn = await screen.findByRole(UI.editSeriesEpisodeFieldsButton.role, {
      name: UI.editSeriesEpisodeFieldsButton.name,
    });
    await userEvent.click(editBtn);
    await waitFor(() => {
      const dialog = screen.getByRole(UI.editSeriesEpisodeFieldsModal.role, {
        name: UI.editSeriesEpisodeFieldsModal.name,
      });
      expect(dialog).toBeVisible();
      expect(within(dialog).getAllByTestId(TID.attributeRow).length).toBeGreaterThanOrEqual(2);
      const rect = dialog.getBoundingClientRect();
      if (isMobileViewport()) {
        expect(rect.width).toBeGreaterThanOrEqual(window.innerWidth - 2);
        expect(rect.height).toBeGreaterThanOrEqual(window.innerHeight - 2);
      } else {
        expect(rect.width).toBeLessThan(window.innerWidth - 2);
        expect(rect.height).toBeLessThan(window.innerHeight - 2);
      }
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
    });
  },
});

export const EditChannelModalMobile = meta.story({
  name: '[REQ-channel-026.S3] [REQ-channel-034.S4] Edit channel attribute table modal renders full-screen and stacks on mobile',
  // A modal is open at the end: the visual layer captures the viewport, not the page.
  tags: ['visual-viewport'],
  parameters: {
    apiClient: () =>
      createFakeChannelServer([
        makeDefaultChannelDetail({
          id: 'ch_edit_mobile',
          name: 'Mobile Edit Channel',
          description: 'Testing Edit channel attribute table modal on mobile.',
          fieldDefinitions: [
            {
              key: 'target-audience',
              label: 'Target audience',
              level: 'channel',
              kind: 'text',
              filledBy: 'owner',
              instruction: 'Who every episode is written for.',
              givenTo: [],
              removed: false,
            },
            {
              key: 'disclaimer-tagline',
              label: 'Disclaimer tagline',
              level: 'channel',
              kind: 'text',
              filledBy: 'owner',
              instruction: 'Spoken at the end of every episode.',
              givenTo: [],
              removed: false,
            },
          ],
          channelFieldValues: {
            'target-audience': 'Retail investors',
            'disclaimer-tagline': 'Not financial advice.',
          },
        }),
      ]).client,
  },
  render: () => <ChannelDetailPage channelId="ch_edit_mobile" />,
  play: async () => {
    const editBtn = await screen.findByRole(UI.editChannelButton.role, {
      name: UI.editChannelButton.name,
    });
    await userEvent.click(editBtn);
    await waitFor(() => {
      const dialog = screen.getByRole(UI.editChannelModal.role, {
        name: UI.editChannelModal.name,
      });
      expect(dialog).toBeVisible();
      expect(within(dialog).getAllByTestId(TID.attributeRow).length).toBeGreaterThanOrEqual(2);
      const rect = dialog.getBoundingClientRect();
      if (isMobileViewport()) {
        expect(rect.width).toBeGreaterThanOrEqual(window.innerWidth - 2);
        expect(rect.height).toBeGreaterThanOrEqual(window.innerHeight - 2);
      } else {
        expect(rect.width).toBeLessThan(window.innerWidth - 2);
        expect(rect.height).toBeLessThan(window.innerHeight - 2);
      }
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
    });
  },
});
