import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test';
import type { ChannelDetail, FieldDefinition, OutputType } from '@aio/contract';
import preview from '../../../../.storybook/preview';
import { TID, UI } from '../../../shared/ui';
import { createFakeChannelServer } from '../../../test/fake-channel-server';
import { makeDefaultChannelDetail } from '../../../test/mock-api';
import { ChannelDetailPage } from '../page/ChannelDetailPage';

/**
 * UI layer (docs/testing-guide.md §6) for REQ-channel-027.S3, S4, S5 and REQ-channel-035.S1, S2:
 * IconAction tooltips, ActorChip hover states, InfoTip Popover details, Collapse toggles,
 * consequence tooltips, and domain consequence toasts with Undo on `/channels/$channelId`.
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
    name: 'Research',
    kind: 'fact-sheet',
    step: 'investigation',
    brief: 'Verify key numbers directly against filings.',
    checklist: ['Primary source linked'],
    partChecklist: [],
    approver: 'owner',
    settings: {},
  },
  {
    id: 'out_3',
    name: 'Clippings',
    kind: 'clippings',
    step: 'investigation',
    brief: 'Collect charts and filing excerpts.',
    checklist: [],
    partChecklist: [],
    approver: 'agent',
    settings: {},
  },
  {
    id: 'out_4',
    name: 'Script',
    kind: 'script',
    step: 'script',
    brief: 'Narration script with data citations.',
    checklist: ['Hook in 15s'],
    partChecklist: [],
    approver: 'owner',
    settings: {},
  },
  {
    id: 'out_5',
    name: 'Thumbnail A',
    kind: 'thumbnail',
    step: 'assembly',
    brief: 'Primary thumbnail.',
    checklist: [],
    partChecklist: [],
    approver: 'agent',
    settings: {},
  },
  {
    id: 'out_6',
    name: 'Thumbnail B',
    kind: 'thumbnail',
    step: 'assembly',
    brief: 'Alternative thumbnail.',
    checklist: [],
    partChecklist: [],
    approver: 'agent',
    settings: {},
  },
  {
    id: 'out_7',
    name: 'Shorts',
    kind: 'shorts',
    step: 'assembly',
    brief: 'Vertical 60-second highlight.',
    checklist: [],
    partChecklist: [],
    approver: 'agent',
    settings: {},
  },
];

const CHANNEL_AND_SERIES_EPISODE_FIELDS: FieldDefinition[] = [
  {
    key: 'tone',
    label: 'Tone',
    level: 'channel',
    kind: 'text',
    filledBy: 'owner',
    instruction: 'Calm, plain-English financial tone.',
    givenTo: [],
    removed: false,
  },
  {
    key: 'audience',
    label: 'Audience',
    level: 'channel',
    kind: 'text',
    filledBy: 'owner',
    instruction: 'Retail investors.',
    givenTo: [],
    removed: false,
  },
  {
    key: 'core-thesis',
    label: 'Core thesis',
    level: 'series',
    kind: 'text',
    filledBy: 'owner',
    instruction: 'Main series argument.',
    givenTo: [],
    removed: false,
  },
  {
    key: 'key-tickers',
    label: 'Key tickers',
    level: 'series',
    kind: 'lines',
    filledBy: 'owner',
    instruction: 'Public tickers covered.',
    givenTo: [],
    removed: false,
  },
  {
    key: 'episode-angle',
    label: 'Episode angle',
    level: 'episode',
    kind: 'text',
    filledBy: 'owner',
    instruction: 'The episode hook.',
    givenTo: [],
    removed: false,
  },
  {
    key: 'primary-sources',
    label: 'Primary sources',
    level: 'episode',
    kind: 'lines',
    filledBy: 'owner',
    instruction: 'SEC filings and transcripts.',
    givenTo: [],
    removed: false,
  },
  {
    key: 'key-numbers',
    label: 'Key numbers',
    level: 'episode',
    kind: 'lines',
    filledBy: 'owner',
    instruction: 'Verified financial metrics.',
    givenTo: [],
    removed: false,
  },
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
    fieldDefinitions: CHANNEL_AND_SERIES_EPISODE_FIELDS,
    channelFieldValues: {
      tone: 'Analytical',
      audience: 'Retail',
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

function findOutputRow(scope: ReturnType<typeof within>, name: string): HTMLElement {
  const row = scope
    .getAllByTestId(TID.outputItem)
    .find((item: HTMLElement) => within(item).getByTestId(TID.outputItemName).textContent === name);
  if (!row) throw new Error(`Output row "${name}" not found`);
  return row;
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
    const dragBtn = await canvas.findByRole(UI.dragOutputHandle('Series plan').role, {
      name: UI.dragOutputHandle('Series plan').name,
    });

    await userEvent.hover(dragBtn);

    const tooltip = await screen.findByRole(UI.tooltipPopup.role, {}, { timeout: 2000 });
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toHaveTextContent(
      'Drag to change when it is produced. Outputs in a step are made top to bottom. Arrow keys also work.',
    );
    expect(readSurfaceStyle(dragBtn).cursor).toBe('pointer');

    await userEvent.keyboard('{Escape}');
    await userEvent.unhover(dragBtn);
    await waitFor(() => {
      expect(screen.queryByRole(UI.tooltipPopup.role)).not.toBeInTheDocument();
    });

    // ActorChip hover feedback on output row
    const seriesRow = findOutputRow(canvas, 'Series plan');
    const actorChip = within(seriesRow).getByTestId(TID.actorChip);
    const restActor = readSurfaceStyle(actorChip);
    await userEvent.hover(actorChip);

    await waitFor(() => {
      const hoveredActor = readSurfaceStyle(actorChip);
      expect(hoveredActor.cursor).toBe('pointer');
      const changed =
        hoveredActor.backgroundColor !== restActor.backgroundColor ||
        hoveredActor.borderColor !== restActor.borderColor ||
        hoveredActor.boxShadow !== restActor.boxShadow;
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
    const fieldInfoBtn = await canvas.findByRole(UI.profileFieldInfoButton('Tone').role, {
      name: UI.profileFieldInfoButton('Tone').name,
    });

    await userEvent.click(fieldInfoBtn);
    const fieldPopover = await screen.findByTestId(TID.infoTipPopover);
    await expect(fieldPopover).toBeVisible();
    await expect(fieldPopover).toHaveTextContent('Calm, plain-English financial tone.');

    await userEvent.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByTestId(TID.infoTipPopover)).not.toBeInTheDocument();
    });
    expect(document.activeElement).toBe(fieldInfoBtn);

    const planInfoBtn = canvas.getByRole(UI.productionPlanInfoButton.role, {
      name: UI.productionPlanInfoButton.name,
    });
    await userEvent.click(planInfoBtn);
    const planPopover = await screen.findByTestId(TID.infoTipPopover);
    await expect(planPopover).toBeVisible();
    await expect(planPopover).toHaveTextContent(
      "What gets made for every episode, step by step. Each step's outputs are produced top to bottom, so order here is production order.",
    );

    await userEvent.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByTestId(TID.infoTipPopover)).not.toBeInTheDocument();
    });
    expect(document.activeElement).toBe(planInfoBtn);
  },
});

export const CollapseLongListsWithCounts = meta.story({
  name: '[REQ-channel-027.S5] Collapse hides extra summary rows and custom fields behind Show N more',
  parameters: {
    apiClient: () => createFakeChannelServer([makeRichChannel()]).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole(UI.seriesEpisodeFieldsHeading.role, {
      name: UI.seriesEpisodeFieldsHeading.name,
    });

    // Profile header displays all channel fields directly (never collapsed behind Show N more)
    await expect(canvas.getAllByTestId(TID.profileFieldItem)).toHaveLength(2);

    // 5 series/episode fields collapse after 3 behind Show 2 more
    const showMoreFields = canvas.getByRole(UI.showMoreFieldsButton(2).role, {
      name: UI.showMoreFieldsButton(2).name,
    });
    await expect(showMoreFields).toBeVisible();
    await userEvent.click(showMoreFields);
    await expect(
      canvas.getByRole(UI.showLessFieldsButton.role, { name: UI.showLessFieldsButton.name }),
    ).toBeVisible();
    await expect(canvas.getByText('Key numbers')).toBeVisible();
  },
});

export const ProductionPlanTooltipsAndInfoTip = meta.story({
  name: '[REQ-channel-035.S1] Consequence tooltips and InfoTip popovers on Production plan controls',
  parameters: {
    apiClient: () => createFakeChannelServer([makeRichChannel()]).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole(UI.outputPlanSectionHeading.role, {
      name: UI.outputPlanSectionHeading.name,
    });

    const checks: Array<{ target: HTMLElement; label: string; expectedTip: string }> = [
      {
        target: canvas.getByRole(UI.moreChannelActionsButton.role, {
          name: UI.moreChannelActionsButton.name,
        }),
        label: UI.moreChannelActionsButton.name,
        expectedTip: 'More actions',
      },
      {
        target: within(findOutputRow(canvas, 'Script')).getByTestId(TID.actorChip),
        label: 'You',
        expectedTip: 'You sign off on this output. Click to let an agent sign off instead.',
      },
      {
        target: within(findOutputRow(canvas, 'Clippings')).getByTestId(TID.actorChip),
        label: 'Agent',
        expectedTip: 'An agent signs off on this output. Click to sign off yourself.',
      },
      {
        target: within(canvas.getByTestId(TID.stepTimelineItem('script'))).getByText(
          'Pause for me',
        ),
        label: 'Pause for me',
        expectedTip: 'When Script is done, the episode waits until you approve its outputs.',
      },
      {
        target: within(canvas.getByTestId(TID.stepTimelineItem('script'))).getByText('Keep going'),
        label: 'Keep going',
        expectedTip: 'Material starts as soon as Script passes its checks.',
      },
      {
        target: within(canvas.getByTestId(TID.stepTimelineItem('assembly'))).getByText(
          'Keep going',
        ),
        label: 'Keep going',
        expectedTip: 'The episode finishes without your final review.',
      },
      {
        target: canvas.getByText('AI repairs it'),
        label: 'AI repairs it',
        expectedTip:
          'An agent rewrites the failing part and re-runs the checks. You only hear about it if it still fails.',
      },
      {
        target: canvas.getByText('I fix it'),
        label: 'I fix it',
        expectedTip: 'The episode stops and waits for you to fix the output by hand.',
      },
    ];

    for (const check of checks) {
      await userEvent.hover(check.target);
      const tooltip = await screen.findByRole(UI.tooltipPopup.role, {}, { timeout: 2000 });
      await expect(tooltip).toBeVisible();
      await expect(tooltip).toHaveTextContent(check.expectedTip);
      expect(tooltip.textContent?.trim()).not.toBe(check.label);
      await userEvent.keyboard('{Escape}');
      await userEvent.unhover(check.target);
      await waitFor(() => {
        expect(screen.queryByRole(UI.tooltipPopup.role)).not.toBeInTheDocument();
      });
    }

    const laterInfoBtn = canvas.getByRole(UI.seriesEpisodeFieldsInfoButton.role, {
      name: UI.seriesEpisodeFieldsInfoButton.name,
    });
    await userEvent.click(laterInfoBtn);
    const laterPopover = await screen.findByTestId(TID.infoTipPopover);
    await expect(laterPopover).toHaveTextContent(
      'Fields filled when a series or an episode is created. Channel fields live at the top of this page.',
    );
    await userEvent.keyboard('{Escape}');
  },
});

export const ProductionPlanConsequenceToastsAndUndo = meta.story({
  name: '[REQ-channel-035.S2] Production plan mutations settle to consequence toasts and Remove supports Undo',
  parameters: {
    apiClient: () => createFakeChannelServer([makeRichChannel()]).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole(UI.outputPlanSectionHeading.role, {
      name: UI.outputPlanSectionHeading.name,
    });

    const toastRegion = () => screen.getByRole(UI.toastRegion.role, { name: UI.toastRegion.name });

    await userEvent.click(canvas.getByText('I fix it'));
    await waitFor(() => expect(toastRegion()).toHaveTextContent('Failed outputs now wait for you'));

    await userEvent.click(
      within(canvas.getByTestId(TID.stepTimelineItem('script'))).getByText('Keep going'),
    );
    await waitFor(() =>
      expect(toastRegion()).toHaveTextContent('Episodes no longer wait after Script'),
    );

    await userEvent.click(within(findOutputRow(canvas, 'Script')).getByTestId(TID.actorChip));
    await waitFor(() => expect(toastRegion()).toHaveTextContent('You now sign off on Script'));

    await userEvent.click(
      canvas.getByRole(UI.outputActionsMenu('Shorts').role, {
        name: UI.outputActionsMenu('Shorts').name,
      }),
    );
    await userEvent.click(
      await screen.findByRole(UI.removeOutputMenuItem.role, {
        name: UI.removeOutputMenuItem.name,
      }),
    );
    await waitFor(() => expect(toastRegion()).toHaveTextContent('Removed Shorts'));

    const undoBtn = within(toastRegion()).getByRole(UI.toastUndoButton.role, {
      name: UI.toastUndoButton.name,
    });
    await userEvent.click(undoBtn);
    await waitFor(() => {
      const assembly = canvas.getByTestId(TID.stepTimelineItem('assembly'));
      const names = within(assembly)
        .getAllByTestId(TID.outputItemName)
        .map((el) => el.textContent);
      expect(names).toContain('Shorts');
    });
  },
});
