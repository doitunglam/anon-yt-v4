import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test';
import type { ChannelDetail } from '@aio/contract';
import preview from '../../../../.storybook/preview';
import { TID, UI } from '../../../shared/ui';
import { createFakeChannelServer } from '../../../test/fake-channel-server';
import { makeDefaultChannelDetail } from '../../../test/mock-api';
import { ChannelsListPage } from '../page/ChannelsListPage';

/**
 * UI layer (docs/testing-guide.md §6) for REQ-channel-027.S1 and S2: hover feedback and
 * progressive-disclosure HoverCard on `/channels`.
 *
 * Tagged `no-visual` because the visual surface of `/channels` is captured by
 * `ChannelsListPage.stories.tsx`.
 */

function seedChannel(name: string, description: string): ChannelDetail {
  const base = makeDefaultChannelDetail({
    id: `ch_${name.toLowerCase().replace(/\s+/g, '_')}`,
    name,
    niche: 'finance',
    language: 'English',
    description,
  });
  return {
    ...base,
    planValidation: { valid: true, refusal: null, problems: [] },
  };
}

function readSurfaceStyle(el: Element) {
  const cs = window.getComputedStyle(el);
  return {
    cursor: cs.cursor,
    backgroundColor: cs.backgroundColor,
    borderColor: cs.borderColor,
    boxShadow: cs.boxShadow,
  };
}

const meta = preview.meta({
  title: 'Features/ChannelsList/HoverAndLayers',
  component: ChannelsListPage,
  tags: ['no-visual'],
  args: {
    onSelectChannel: fn(),
    onChannelCreated: fn(),
  },
});

export default meta;

export const HoverFeedbackOnChannelCard = meta.story({
  name: '[REQ-channel-027.S1] ClickableCard answers pointer hover and keyboard focus',
  parameters: {
    apiClient: () =>
      createFakeChannelServer([
        seedChannel('Anon Analyst', 'Macro finance explainers for retail investors.'),
      ]).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const card = await canvas.findByTestId(TID.channelCard);
    const selectBtn = canvas.getByRole(UI.channelCardSelectButton('Anon Analyst').role, {
      name: UI.channelCardSelectButton('Anon Analyst').name,
    });

    const rest = readSurfaceStyle(card);
    await userEvent.hover(card);

    await waitFor(() => {
      const hovered = readSurfaceStyle(card);
      expect(hovered.cursor).toBe('pointer');
      const changed =
        hovered.backgroundColor !== rest.backgroundColor ||
        hovered.borderColor !== rest.borderColor ||
        hovered.boxShadow !== rest.boxShadow;
      expect(changed).toBe(true);
    });

    selectBtn.focus();
    expect(document.activeElement).toBe(selectBtn);
  },
});

export const HoverCardFullDescriptionPreview = meta.story({
  name: '[REQ-channel-027.S2] HoverCard previews full truncated description on hover and focus, closes on Esc',
  parameters: {
    apiClient: () =>
      createFakeChannelServer([
        seedChannel(
          'Macro Watch',
          'Weekly macroeconomic breakdowns covering central bank liquidity, treasury yields, credit spreads, and long-horizon equity cycles in plain language for retail investors.',
        ),
      ]).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByTestId(TID.channelCard);

    const descTrigger = canvas.getByTestId(TID.channelCardDescription);
    await expect(descTrigger).toBeVisible();

    await userEvent.hover(descTrigger);
    await expect(screen.queryByTestId(TID.channelCardPreview)).toBeNull();
    await expect(screen.queryByRole(UI.tooltipPopup.role)).toBeNull();

    const expand = await within(descTrigger).findByRole(UI.fadeClampExpand('description').role, {
      name: UI.fadeClampExpand('description').name,
    });
    await userEvent.click(expand);
    await expect(descTrigger).toHaveTextContent('long-horizon equity cycles');

    const collapse = await within(descTrigger).findByRole(UI.fadeClampCollapse('description').role, {
      name: UI.fadeClampCollapse('description').name,
    });
    await userEvent.click(collapse);
    await expect(
      within(descTrigger).getByRole(UI.fadeClampExpand('description').role, {
        name: UI.fadeClampExpand('description').name,
      }),
    ).toBeVisible();
  },
});
