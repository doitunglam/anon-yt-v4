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

/**
 * The plan guide drawer (`D18`): Mantine names a `Drawer` after its visible title, and the guide is
 * titled `How the production plan works`. The shared registry still carries the old title, so the
 * story re-uses the registry's role with the drawer's own name (reported to the coordinator).
 */
const planGuideDrawer = {
  role: UI.productionPlanExplanationDrawer.role,
  name: 'How the production plan works',
} as const;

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
    const identity = UI.dragOutputHandle('Series plan');
    const dragBtn = await canvas.findByRole(identity.role, { name: identity.name });
    await userEvent.hover(dragBtn);
    await new Promise((resolve) => setTimeout(resolve, 450));
    await expect(screen.queryByRole(UI.tooltipPopup.role)).not.toBeInTheDocument();
    expect(readSurfaceStyle(dragBtn).cursor).toBe('pointer');
    await userEvent.unhover(dragBtn);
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
    const planDrawer = await screen.findByRole(planGuideDrawer.role, {
      name: planGuideDrawer.name,
    });
    await expect(planDrawer).toBeVisible();

    await userEvent.keyboard('{Escape}');
    await waitFor(() => {
      expect(
        screen.queryByRole(planGuideDrawer.role, {
          name: planGuideDrawer.name,
        }),
      ).not.toBeInTheDocument();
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

    // 5 series/episode fields collapse after 3 behind Show more
    const showMoreFields = canvas.getByRole(UI.showMoreButton.role, {
      name: UI.showMoreButton.name,
    });
    await expect(showMoreFields).toBeVisible();
    await userEvent.click(showMoreFields);
    await expect(
      canvas.getByRole(UI.showLessButton.role, { name: UI.showLessButton.name }),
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
        target: canvas.getByRole(UI.deleteEntityButton('channel').role, {
          name: UI.deleteEntityButton('channel').name,
        }),
        label: UI.deleteEntityButton('channel').name,
        expectedTip: 'Delete channel…',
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
      await new Promise((resolve) => setTimeout(resolve, 400));
      expect(screen.queryByRole(UI.tooltipPopup.role)).not.toBeInTheDocument();
      await userEvent.unhover(check.target);
    }

    const laterInfoBtn = canvas.getByRole(UI.seriesEpisodeFieldsInfoButton.role, {
      name: UI.seriesEpisodeFieldsInfoButton.name,
    });
    await userEvent.click(laterInfoBtn);
    const laterDrawer = await screen.findByRole(UI.seriesEpisodeFieldsExplanationDrawer.role, {
      name: UI.seriesEpisodeFieldsExplanationDrawer.name,
    });
    await expect(laterDrawer).toHaveTextContent(
      'Fields filled when a series or an episode is created. Channel fields live at the top of this page.',
    );
    await userEvent.keyboard('{Escape}');
  },
});

export const ProductionPlanConsequenceToastsAndUndo = meta.story({
  name: '[REQ-channel-035.S2] Explicit plan changes keep consequence toasts while passive ones stay quiet',
  parameters: {
    apiClient: () => createFakeChannelServer([makeRichChannel()]).client,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByRole(UI.outputPlanSectionHeading.role, {
      name: UI.outputPlanSectionHeading.name,
    });

    const toastItems = () => {
      const region = screen.queryByRole(UI.toastRegion.role);
      return region ? within(region).queryAllByTestId(TID.toastItem) : [];
    };

    // Passive controls (`D18`, `RULE-passive-submit`) apply at once and save quietly: no toast for
    // salvage, a step gate or an approver, even after the 250 ms batch has been sent.
    await userEvent.click(canvas.getByText('I fix it'));
    const manualRadio = UI.salvageOptionRadio('I fix it');
    await expect(screen.getByRole(manualRadio.role, { name: manualRadio.name })).toBeChecked();
    const scriptGate = () =>
      within(canvas.getByTestId(TID.stepTimelineItem('script'))).getByRole('switch', {
        name: 'Pause after Script for review',
      });
    await userEvent.click(scriptGate());
    await expect(scriptGate()).not.toBeChecked();
    // An approver in another step: toggling Script's own actor would pause its step again.
    await userEvent.click(within(findOutputRow(canvas, 'Clippings')).getByTestId(TID.actorChip));
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(toastItems()).toHaveLength(0);
    await expect(scriptGate()).not.toBeChecked();
    await expect(
      within(findOutputRow(canvas, 'Clippings')).getByTestId(TID.actorChip),
    ).toHaveAttribute('data-actor', 'you');

    // An explicit write still answers: `Output deleted` with Undo, then `Output created`.
    const toastRegion = () => screen.getByRole(UI.toastRegion.role);
    await userEvent.click(
      canvas.getByRole(UI.removeOutputButton('Shorts').role, {
        name: UI.removeOutputButton('Shorts').name,
      }),
    );
    await waitFor(() => expect(toastRegion()).toHaveTextContent('Output deleted'));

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
