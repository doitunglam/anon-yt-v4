import { expect, fn, userEvent, within } from 'storybook/test';
import preview from '../../../../../.storybook/preview';
import { TID, UI } from '../../../../shared/ui';
import { MACRO_WATCH } from '../../../../test/assistant-fixtures';
import { ProposedBadge } from './ProposedBadge';
import type { OpenProposalSummaryValue } from './ProposedBadge.types';

/**
 * UI layer (docs/testing-guide.md §6) for `ProposedBadge` — §3.3 of
 * specs/changes/ai-support/test-plan.md: the badge is hidden with no matching proposal, shows every
 * pending action label of one open proposal, and passes each proposal's own `threadId` when several
 * target the same item.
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
    const canvas = within(canvasElement);
    await step('a proposal for another item never renders the badge', async () => {
      await expect(canvas.queryByTestId(TID.proposedBadge)).toBeNull();
      await expect(canvasElement.innerText.trim()).toBe('');
      await expect(canvas.queryByRole('button')).toBeNull();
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
  play: async ({ args, canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('M3: the badge names the change and its pending action', async () => {
      await expect(canvas.getByTestId(TID.proposedBadge)).toBeInTheDocument();
      await expect(canvas.getByText('Proposed change')).toBeInTheDocument();
      await expect(canvas.getByText('Update channel')).toBeInTheDocument();
      await expect(canvas.getAllByRole(UI.openInAssistantButton.role, { name: UI.openInAssistantButton.name })).toHaveLength(1);
    });

    await step('Open in assistant reports that proposal thread id', async () => {
      await userEvent.click(canvas.getByRole(UI.openInAssistantButton.role, { name: UI.openInAssistantButton.name }));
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
  play: async ({ args, canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the badge lists every pending label of both proposals inside a real list', async () => {
      await expect(canvas.getByText('Proposed change')).toBeInTheDocument();
      const lists = canvas.getAllByRole('list');
      await expect(lists.length).toBeGreaterThanOrEqual(1);
      await expect(canvas.getByText('Update channel')).toBeInTheDocument();
      await expect(canvas.getByText('Start series plan')).toBeInTheDocument();
      await expect(canvas.getByText('Add output')).toBeInTheDocument();
      await expect(canvas.getAllByTestId(TID.proposedBadgeLabel)).toHaveLength(3);
    });

    await step('each Open in assistant button has a distinct accessible name and passes its thread id', async () => {
      const firstBtn = canvas.getByRole(UI.openInAssistantForButton('Update channel').role, {
        name: UI.openInAssistantForButton('Update channel').name,
      });
      const secondBtn = canvas.getByRole(
        UI.openInAssistantForButton('Start series plan, Add output').role,
        {
          name: UI.openInAssistantForButton('Start series plan, Add output').name,
        },
      );
      await userEvent.click(firstBtn);
      await expect(args.onOpenInAssistant).toHaveBeenNthCalledWith(1, 'thr_1');
      await userEvent.click(secondBtn);
      await expect(args.onOpenInAssistant).toHaveBeenNthCalledWith(2, 'thr_2');
      await expect(args.onOpenInAssistant).toHaveBeenCalledTimes(2);
    });
  },
});
