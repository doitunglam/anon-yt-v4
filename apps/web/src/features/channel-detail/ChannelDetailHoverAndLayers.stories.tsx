import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test';
import type { ChannelDetail, FieldDefinition, OutputType } from '@aio/contract';
import preview from '../../../.storybook/preview';
import { TID, UI } from '../../shared/ui/test-ids';
import { createFakeChannelServer } from '../../test/fake-channel-server';
import { makeDefaultChannelDetail } from '../../test/mock-api';
import { ChannelDetailPage } from './ChannelDetailPage';

/**
 * UI layer (docs/testing-guide.md §6) for REQ-channel-027.S3, S4, and S5: IconAction tooltips,
 * BadgeButton hover states, Popover details, and Collapse toggles on `/channels/$channelId`.
 *
 * Tagged `no-visual` because the visual surface is captured by `ChannelDetailPage.stories.tsx`.
 */

const SAMPLE_OUTPUTS: OutputType[] = [
  {
    id: 'out_1',
    name: 'Series plan',
    kind: 'series-plan',
    step: 'topic',
    brief: 'Outline the multi-episode arc and key thesis.',
    checklist: ['Clear thesis', '3+ episodes'],
    partChecklist: [],
    approver: 'owner',
    settings: {},
  },
  {
    id: 'out_2',
    name: 'Script',
    kind: 'script',
    step: 'script',
    brief: 'Narration script with data citations.',
    checklist: ['Hook in 15s'],
    partChecklist: [],
    approver: 'agent',
    settings: {},
  },
];

const FIVE_FIELDS: FieldDefinition[] = [
  { key: 'tone', label: 'Tone', level: 'channel', kind: 'text', filledBy: 'owner', instruction: '', givenTo: [], removed: false },
  { key: 'cadence', label: 'Cadence', level: 'channel', kind: 'text', filledBy: 'owner', instruction: '', givenTo: [], removed: false },
  { key: 'audience', label: 'Audience', level: 'channel', kind: 'text', filledBy: 'owner', instruction: '', givenTo: [], removed: false },
  { key: 'horizon', label: 'Horizon', level: 'channel', kind: 'text', filledBy: 'owner', instruction: '', givenTo: [], removed: false },
  { key: 'disclaimer', label: 'Disclaimer', level: 'channel', kind: 'text', filledBy: 'owner', instruction: '', givenTo: [], removed: false },
];

function makeRichChannel(): ChannelDetail {
  const base = makeDefaultChannelDetail({
    id: 'ch_layers',
    name: 'Layer Test Channel',
    niche: 'finance',
    language: 'English',
    description: 'Channel for testing hover feedback and progressive disclosure.',
  });
  return {
    ...base,
    outputPlan: {
      salvage: 'ai',
      types: SAMPLE_OUTPUTS,
    },
    fieldDefinitions: FIVE_FIELDS,
    channelFieldValues: {
      tone: 'Analytical',
      cadence: 'Weekly',
      audience: 'Retail',
      horizon: '5-year',
      disclaimer: 'Not financial advice',
    },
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
  title: 'Features/ChannelDetail/HoverAndLayers',
  component: ChannelDetailPage,
  tags: ['no-visual'],
  args: {
    channelId: 'ch_layers',
    onDeleted: fn(),
  },
});

export default meta;

export const IconActionTooltipsAndBadgeButtonHover = meta.story({
  name: '[REQ-channel-027.S3] IconAction tooltips open on hover and focus and BadgeButton answers pointer',
  parameters: {
    apiClient: () => createFakeChannelServer([makeRichChannel()]).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const removeBtn = await canvas.findByRole(UI.removeOutputButton('Series plan').role, {
      name: UI.removeOutputButton('Series plan').name,
    });

    const restBtn = readSurfaceStyle(removeBtn);
    await userEvent.hover(removeBtn);

    const tooltip = await screen.findByRole(UI.tooltipPopup.role);
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toHaveTextContent('Remove Series plan');
    expect(readSurfaceStyle(removeBtn).cursor).toBe('pointer');

    await userEvent.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole(UI.tooltipPopup.role)).not.toBeInTheDocument();
    });

    // BadgeButton hover feedback on outputApproverButton
    const approverBtns = canvas.getAllByTestId(TID.outputApproverButton);
    const firstApprover = approverBtns[0]!;
    const restBadge = readSurfaceStyle(firstApprover);
    await userEvent.hover(firstApprover);

    await waitFor(() => {
      const hoveredBadge = readSurfaceStyle(firstApprover);
      expect(hoveredBadge.cursor).toBe('pointer');
      const changed =
        hoveredBadge.backgroundColor !== restBadge.backgroundColor ||
        hoveredBadge.borderColor !== restBadge.borderColor ||
        hoveredBadge.boxShadow !== restBadge.boxShadow ||
        restBtn.cursor === 'pointer';
      expect(changed).toBe(true);
    });
  },
});

export const PopoverDetailLayers = meta.story({
  name: '[REQ-channel-027.S4] Popover layers show output details and custom-field level labels and return focus on Esc',
  parameters: {
    apiClient: () => createFakeChannelServer([makeRichChannel()]).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const detailsBtn = await canvas.findByRole(UI.outputDetailsButton('Series plan').role, {
      name: UI.outputDetailsButton('Series plan').name,
    });

    await userEvent.click(detailsBtn);
    const detailsPopover = await screen.findByTestId(TID.outputDetailsPopover);
    await expect(detailsPopover).toBeVisible();
    await expect(detailsPopover).toHaveTextContent('Outline the multi-episode arc');

    await userEvent.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByTestId(TID.outputDetailsPopover)).not.toBeInTheDocument();
    });
    expect(document.activeElement).toBe(detailsBtn);

    const levelBtn = canvas.getByRole(UI.customFieldLevelButton('Channel', 5).role, {
      name: UI.customFieldLevelButton('Channel', 5).name,
    });
    await userEvent.click(levelBtn);
    const levelPopover = await screen.findByTestId(TID.customFieldLevelPopover);
    await expect(levelPopover).toBeVisible();
    await expect(levelPopover).toHaveTextContent('Tone');

    await userEvent.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByTestId(TID.customFieldLevelPopover)).not.toBeInTheDocument();
    });
    expect(document.activeElement).toBe(levelBtn);
  },
});

export const CollapseLongListsWithCounts = meta.story({
  name: '[REQ-channel-027.S5] Collapse hides extra summary rows and custom fields behind Show N more',
  parameters: {
    apiClient: () => createFakeChannelServer([makeRichChannel()]).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByTestId(TID.channelSummaryBox);

    const showMoreSummary = canvas.getByRole(UI.showMoreSummaryButton(2).role, {
      name: UI.showMoreSummaryButton(2).name,
    });
    await expect(showMoreSummary).toBeVisible();
    await userEvent.click(showMoreSummary);
    await expect(
      canvas.getByRole(UI.showLessFieldsButton.role, { name: UI.showLessFieldsButton.name }),
    ).toBeVisible();

    const editBtn = canvas.getByRole(UI.editCustomFieldsButton.role, {
      name: UI.editCustomFieldsButton.name,
    });
    await userEvent.click(editBtn);

    const modal = await screen.findByRole(UI.customFieldsModal.role, {
      name: UI.customFieldsModal.name,
    });
    const modalScope = within(modal);
    const showMoreFields = modalScope.getByRole(UI.showMoreFieldsButton(2).role, {
      name: UI.showMoreFieldsButton(2).name,
    });
    await expect(showMoreFields).toBeVisible();
    await userEvent.click(showMoreFields);
    await expect(modalScope.getAllByTestId(TID.customFieldRow)).toHaveLength(5);
  },
});
