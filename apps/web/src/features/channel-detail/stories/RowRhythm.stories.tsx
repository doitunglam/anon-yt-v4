import { expect, screen } from 'storybook/test';
import type { ChannelDetail, OutputType } from '@aio/contract';
import preview from '../../../../.storybook/preview';
import { TID, UI } from '../../../shared/ui';
import { createFakeChannelServer } from '../../../test/fake-channel-server';
import { makeDefaultChannelDetail } from '../../../test/mock-api';
import { expectStoryRowRhythm } from '../../../test/story-row-rhythm';
import { ChannelDetailPage } from '../page/ChannelDetailPage';

/**
 * UI layer (docs/testing-guide.md §6) for `RULE-row-rhythm` / D14 / `[UIC-H7]`: the production plan's
 * step headers and output rows are one column of equal, single lines in the browser Storybook runs.
 *
 * The measurement is the web-e2e oracle's own function (`src/test/row-rhythm.ts`), so a story and
 * `e2e/row-rhythm.spec.ts` can never disagree about what one rhythm is. Tagged `no-visual`: this
 * story proves the invariant, not a new picture, and its widths are captured by the page stories.
 */

const FINANCE_OUTPUTS: ReadonlyArray<{
  name: string;
  kind: OutputType['kind'];
  step: OutputType['step'];
  approver: OutputType['approver'];
}> = [
  { name: 'Series plan', kind: 'series-plan', step: 'topic', approver: 'owner' },
  { name: 'Research', kind: 'fact-sheet', step: 'investigation', approver: 'owner' },
  { name: 'Clippings', kind: 'clippings', step: 'investigation', approver: 'agent' },
  { name: 'Script', kind: 'script', step: 'script', approver: 'owner' },
  { name: 'Disclaimer', kind: 'document', step: 'script', approver: 'agent' },
  { name: 'Voice-over', kind: 'voice-over', step: 'script', approver: 'agent' },
  { name: 'Shot list', kind: 'shot-list', step: 'script', approver: 'agent' },
  { name: 'Moves', kind: 'moves', step: 'material', approver: 'owner' },
  { name: 'Cut renders', kind: 'cut-renders', step: 'material', approver: 'agent' },
  { name: 'Video', kind: 'video', step: 'assembly', approver: 'owner' },
  { name: 'Package', kind: 'package', step: 'assembly', approver: 'agent' },
  { name: 'Thumbnail A', kind: 'thumbnail', step: 'assembly', approver: 'agent' },
  { name: 'Thumbnail B', kind: 'thumbnail', step: 'assembly', approver: 'agent' },
  { name: 'Shorts', kind: 'shorts', step: 'assembly', approver: 'agent' },
];

/** A 120-character unbroken output name (the `ChannelNameSchema` length, used here for a row name). */
const LONG_UNBROKEN_NAME = 'StressOutputNameUnbrokenToken'.repeat(4);

function financeOutputs(overrides: Record<number, Partial<OutputType>> = {}): OutputType[] {
  return FINANCE_OUTPUTS.map((spec, index) => ({
    id: `out_${index + 1}`,
    name: spec.name,
    kind: spec.kind,
    step: spec.step,
    brief: '',
    checklist: [],
    partChecklist: [],
    approver: spec.approver,
    settings: {},
    ...overrides[index],
  }));
}

function financeChannel(overrides: Partial<ChannelDetail> = {}): ChannelDetail {
  return makeDefaultChannelDetail({
    id: 'ch_rhythm',
    name: 'Rhythm Finance',
    description: 'Plain-English breakdowns of public filings.',
    outputPlan: { salvage: 'ai', types: financeOutputs() },
    planValidation: { valid: true, refusal: null, problems: [] },
    activity: { producing: false, waitingCount: 0, activeItemsCount: 0 },
    ...overrides,
  });
}

const STEP_LABELS = ['topic', 'investigation', 'script', 'material', 'assembly'] as const;

const meta = preview.meta({
  title: 'Features/ChannelDetail/RowRhythm',
  component: ChannelDetailPage,
  tags: ['no-visual'],
  args: { channelId: 'ch_rhythm' },
});

/** The step headers of the production plan, as the card renders them. */
function stepHeaders(canvas: HTMLElement): Element[] {
  return STEP_LABELS.map((step) =>
    canvas.querySelector(`[data-testid="${TID.stepTimelineItem(step)}"]`)!,
  ).filter(Boolean);
}

/** One step's output rows. */
function outputRows(canvas: HTMLElement, step: string): Element[] {
  const item = canvas.querySelector(`[data-testid="${TID.stepTimelineItem(step)}"]`);
  return item ? Array.from(item.querySelectorAll(`[data-testid="${TID.outputItem}"]`)) : [];
}

export const ProductionPlanRhythm = meta.story({
  name: '[UIC-H7] [REQ-channel-030.S1] production plan headers and output rows keep one rhythm',
  parameters: {
    apiClient: () => createFakeChannelServer([financeChannel()]).client,
  },
  render: () => <ChannelDetailPage channelId="ch_rhythm" />,
  play: async ({ canvasElement }) => {
    await screen.findByRole(UI.outputPlanSectionHeading.role, {
      name: UI.outputPlanSectionHeading.name,
    });

    // Every step header is one 32px line box; every bottom gate row shares one rhythm (D17).
    const headers = stepHeaders(canvasElement);
    expect(headers.length).toBe(STEP_LABELS.length);
    for (const [index, header] of headers.entries()) {
      expectStoryRowRhythm([header], {
        label: `step header ${STEP_LABELS[index]}`,
        header: true,
        lineBox: 32,
        gaps: false,
      });
    }
    const gateRows = Array.from(canvasElement.querySelectorAll(`[data-testid="${TID.stepGateRow}"]`));
    expect(gateRows.length).toBe(STEP_LABELS.length);
    expectStoryRowRhythm(gateRows, {
      label: 'every step gate row',
      gaps: false,
    });

    // Output rows: equal height, one line, every icon and control centred — per step and across steps.
    const everyRow = Array.from(
      canvasElement.querySelectorAll(`[data-testid="${TID.outputItem}"]`),
    );
    expect(everyRow.length).toBeGreaterThan(3);
    expectStoryRowRhythm(everyRow, {
      label: 'every output row across steps',
      gaps: false,
    });
    for (const step of STEP_LABELS) {
      const rows = outputRows(canvasElement, step);
      if (rows.length === 0) continue;
      expectStoryRowRhythm(rows, { label: `output rows in ${step}` });
    }
  },
});

export const LongOutputNameRhythm = meta.story({
  name: '[UIC-H7] [REQ-channel-030.S1] a 120-character output name keeps its row on one line',
  parameters: {
    apiClient: () =>
      createFakeChannelServer([
        financeChannel({
          outputPlan: {
            salvage: 'ai',
            // The first script row carries the 120-character unbroken name.
            types: financeOutputs({ 3: { name: LONG_UNBROKEN_NAME } }),
          },
        }),
      ]).client,
  },
  render: () => <ChannelDetailPage channelId="ch_rhythm" />,
  play: async ({ canvasElement }) => {
    await screen.findByRole(UI.outputPlanSectionHeading.role, {
      name: UI.outputPlanSectionHeading.name,
    });
    const script = canvasElement.querySelector(`[data-testid="${TID.stepTimelineItem('script')}"]`);
    const longName = script?.querySelector(`[data-testid="${TID.outputItemName}"]`);
    expect(longName?.textContent ?? '').toContain('StressOutputName');
    const rows = outputRows(canvasElement, 'script');
    expect(rows.length).toBeGreaterThan(1);
    expectStoryRowRhythm(rows, { label: 'Script rows with a 120-character name' });
  },
});
