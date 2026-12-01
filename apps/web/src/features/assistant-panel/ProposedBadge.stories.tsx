import { expect, fn, userEvent, within } from 'storybook/test';
import preview from '../../../.storybook/preview';
import { ProposedBadge } from './ProposedBadge';
import type { OpenProposalSummaryValue } from './ProposedBadge.types';
import { MACRO_WATCH } from '../../test/assistant-fixtures';

/**
 * UI layer (docs/testing-guide.md §6) for `ProposedBadge` — §3.3 of
 * specs/changes/ai-support/test-plan.md: the badge is hidden with no matching proposal, shows every
 * pending action label of one open proposal, and passes each proposal's own `threadId` when several
 * target the same item.
 *
 * Visual note: the AI Support components still ship without their own CSS rules in
 * `src/shared/styles/global.css`, so the captured states are tagged `no-visual`; their BackstopJS
 * reference baselines land with the backfill that completes the AI Support styles, and the `visual`
 * pairs stay in `scripts/spec-coverage.allow.json` until then.
 */

const SINGLE_PROPOSAL: OpenProposalSummaryValue = {
  proposalId: 'prop_1',
  threadId: 'thr_1',
  item: MACRO_WATCH,
  labels: ['Update channel'],
  actionCount: 1,
};

/** Two open proposals on the same item, each with its own thread and pending labels. */
const TWO_PROPOSALS: OpenProposalSummaryValue[] = [
  {
    proposalId: 'prop_1',
    threadId: 'thr_1',
    item: MACRO_WATCH,
    labels: ['Update channel'],
    actionCount: 1,
  },
  {
    proposalId: 'prop_2',
    threadId: 'thr_2',
    item: MACRO_WATCH,
    labels: ['Start series plan', 'Add output'],
    actionCount: 2,
  },
];

const meta = preview.meta({
  title: 'Features/ProposedBadge',
  component: ProposedBadge,
  args: { itemId: 'ch_1', proposals: [], onOpenInAssistant: fn() },
});

/**
 * [REQ-ai-support-001.S3] No open proposal targets this item: the badge renders nothing at all, so
 * an untouched item page stays clean.
 */
export const HiddenNoMatch = meta.story({
  name: '[REQ-ai-support-001.S3] Hidden no match',
  args: { itemId: 'ch_other', proposals: [SINGLE_PROPOSAL] },
  tags: ['no-visual'],
  play: async ({ canvasElement, step }) => {
    await step('a proposal for another item never renders the badge', async () => {
      await expect(canvasElement.querySelector('.proposed-badge')).toBeNull();
      await expect(canvasElement.textContent).toBe('');
      await expect(canvasElement.querySelector('button')).toBeNull();
    });
  },
});

/**
 * [REQ-ai-support-001.S3] One open proposal on `ch_1`: the badge reads `Proposed change`, lists its
 * pending action label, and `Open in assistant` opens that proposal's thread.
 */
export const SingleOpenProposal = meta.story({
  name: '[REQ-ai-support-001.S3] Single open proposal',
  args: { proposals: [SINGLE_PROPOSAL] },
  tags: ['no-visual'],
  play: async ({ args, canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('M3: the badge names the change and its pending action', async () => {
      await expect(canvas.getByText('Proposed change')).toBeInTheDocument();
      await expect(canvas.getByText('Update channel')).toBeInTheDocument();
      await expect(canvas.getAllByRole('button', { name: 'Open in assistant' })).toHaveLength(1);
    });

    await step('Open in assistant reports that proposal thread id', async () => {
      await userEvent.click(canvas.getByRole('button', { name: 'Open in assistant' }));
      await expect(args.onOpenInAssistant).toHaveBeenCalledWith('thr_1');
      await expect(args.onOpenInAssistant).toHaveBeenCalledTimes(1);
    });
  },
});

/**
 * [REQ-ai-support-001.S3] Two open proposals on the same item: every pending label renders and each
 * `Open in assistant` button carries its own proposal's `threadId`.
 */
export const MultipleOpenProposals = meta.story({
  name: '[REQ-ai-support-001.S3] Multiple open proposals',
  args: { proposals: TWO_PROPOSALS },
  tags: ['no-visual'],
  play: async ({ args, canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the badge lists every pending label of both proposals', async () => {
      await expect(canvas.getByText('Proposed change')).toBeInTheDocument();
      await expect(canvas.getByText('Update channel')).toBeInTheDocument();
      await expect(canvas.getByText('Start series plan')).toBeInTheDocument();
      await expect(canvas.getByText('Add output')).toBeInTheDocument();
      await expect(canvasElement.querySelectorAll('.proposed-badge__labels li')).toHaveLength(3);
    });

    await step('each Open in assistant button passes its own thread id', async () => {
      const buttons = canvas.getAllByRole('button', { name: 'Open in assistant' });
      await expect(buttons).toHaveLength(2);
      await userEvent.click(buttons[0]!);
      await expect(args.onOpenInAssistant).toHaveBeenNthCalledWith(1, 'thr_1');
      await userEvent.click(buttons[1]!);
      await expect(args.onOpenInAssistant).toHaveBeenNthCalledWith(2, 'thr_2');
      await expect(args.onOpenInAssistant).toHaveBeenCalledTimes(2);
    });
  },
});
