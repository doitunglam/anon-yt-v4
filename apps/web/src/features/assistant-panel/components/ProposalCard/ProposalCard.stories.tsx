import { expect, fn, userEvent, within } from 'storybook/test';
import preview from '../../../../../.storybook/preview';
import { TID, UI } from '../../../../shared/ui';
import type { ProposalValue } from '../../model/types';
import {
  MACRO_WATCH,
  makeAction,
  makeProposal,
  makeWorkflowAction,
} from '../../../../test/assistant-fixtures';
import { ProposalCard } from './ProposalCard';

/**
 * UI layer (docs/testing-guide.md §6) for `ProposalCard` — §3.2 of
 * specs/changes/ai-support/test-plan.md: one story per card state (open, applied, partially applied,
 * stale, discarded, undone, disabled while pending), each with a `play` interaction test.
 */

/** The two-action `open` proposal: the quick-write diff and the workflow start. */
const OPEN_PROPOSAL = makeProposal();

/** An `applied` card: the quick-write became `applied`, the workflow is `running` on its run. */
const APPLIED_PROPOSAL: ProposalValue = makeProposal({
  status: 'applied',
  actions: [
    makeAction({ status: 'applied' }),
    makeWorkflowAction({ status: 'running', runId: 'run_series_1' }),
  ],
});

/** A `partially_applied` card: action 1 applied, action 2 refused, action 3 skipped. */
const PARTIALLY_APPLIED: ProposalValue = makeProposal({
  status: 'partially_applied',
  actions: [
    makeAction({ status: 'applied' }),
    makeWorkflowAction({
      status: 'refused',
      reason: 'Changed since proposed',
    }),
    makeAction({
      id: 'act_3',
      order: 3,
      actionId: 'channel.addOutput',
      label: 'Add output',
      status: 'skipped',
      reason: 'Stopped after refused action',
      diff: [],
    }),
  ],
});

/** A `stale` card: the owner edited the channel first, so the only action was refused. */
const STALE_PROPOSAL: ProposalValue = makeProposal({
  status: 'stale',
  actions: [makeAction({ status: 'refused', reason: 'Changed since proposed' })],
});

/** A `discarded` card: nothing applied, every row `discarded`, no footer. */
const DISCARDED_PROPOSAL: ProposalValue = makeProposal({
  status: 'discarded',
  actions: [makeAction({ status: 'discarded' }), makeWorkflowAction({ status: 'discarded' })],
});

/** An `applied` card after the owner undid the quick-write: its row is `undone`. */
const UNDONE_PROPOSAL: ProposalValue = makeProposal({
  status: 'applied',
  actions: [
    makeAction({ status: 'undone' }),
    makeWorkflowAction({ status: 'running', runId: 'run_series_1' }),
  ],
});

const meta = preview.meta({
  title: 'Features/ProposalCard',
  component: ProposalCard,
  args: {
    proposal: OPEN_PROPOSAL,
    onApply: fn(),
    onDiscard: fn(),
    onUndo: fn(),
  },
});

/**
 * [REQ-ai-support-008.S1] An `open` card: expanding the quick-write row reveals its `before → after`
 * diff, and the card keeps the sole primary `Apply (2)`, the subtle `Discard` and zero `Undo`.
 */
export const OpenWithDiffExpanded = meta.story({
  name: '[REQ-ai-support-008.S1] Open with diff expanded',
  play: async ({ args, canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the open card states its change count and both actions', async () => {
      await expect(canvas.getByTestId(TID.proposalCard)).toBeInTheDocument();
      await expect(
        canvas.getByRole(UI.proposalCardRegion.role, { name: UI.proposalCardRegion.name }),
      ).toBeInTheDocument();
      await expect(canvas.getByText('2 changes')).toBeInTheDocument();
      await expect(canvas.getByRole('button', { name: 'Update channel' })).toBeInTheDocument();
      await expect(canvas.getByText('Starts series plan on Liquidity')).toBeInTheDocument();
      await expect(canvas.getAllByText('Proposed')).toHaveLength(2);
      await expect(canvas.getByText(MACRO_WATCH.title)).toBeInTheDocument();
    });

    await step('expanding the quick-write row reveals its before → after diff', async () => {
      const toggle = canvas.getByRole('button', { name: 'Update channel' });
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await userEvent.click(toggle);
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      await expect(canvas.getByTestId(TID.proposalDiffRow)).toBeInTheDocument();
      await expect(canvas.getByText('Description')).toBeInTheDocument();
      await expect(canvas.getByText('Old desc')).toBeInTheDocument();
      await expect(canvas.getByText('Central bank liquidity explainer')).toBeInTheDocument();
      await expect(canvas.getByText('→')).toBeInTheDocument();
    });

    await step('M1: Apply (2) is the only filled action and Discard is subtle', async () => {
      const applyBtn = canvas.getByRole(UI.proposalApplyButton(2).role, {
        name: UI.proposalApplyButton(2).name,
      });
      const discardBtn = canvas.getByRole(UI.proposalDiscardButton.role, {
        name: UI.proposalDiscardButton.name,
      });
      await expect(applyBtn).toHaveAttribute('data-variant', 'filled');
      await expect(discardBtn).toHaveAttribute('data-variant', 'subtle');
    });

    await step('N1: an open card never offers Undo', async () => {
      await expect(
        canvas.queryAllByRole(UI.proposalUndoButton.role, { name: UI.proposalUndoButton.name }),
      ).toHaveLength(0);
    });

    await step('M1: Apply fires with the proposal id and Discard with the same id', async () => {
      await userEvent.click(
        canvas.getByRole(UI.proposalApplyButton(2).role, { name: UI.proposalApplyButton(2).name }),
      );
      await expect(args.onApply).toHaveBeenCalledWith('prop_1');
      await userEvent.click(
        canvas.getByRole(UI.proposalDiscardButton.role, { name: UI.proposalDiscardButton.name }),
      );
      await expect(args.onDiscard).toHaveBeenCalledWith('prop_1');
    });
  },
});

/**
 * [REQ-ai-support-008.S2] An `applied` card: the quick-write row is `Applied` with the only `Undo`
 * button, the workflow row is `Running`, and no `Apply`/`Discard` remains.
 */
export const AppliedQuickWriteAndWorkflow = meta.story({
  name: '[REQ-ai-support-008.S2] Applied quick-write and workflow',
  args: { proposal: APPLIED_PROPOSAL },
  play: async ({ args, canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('M2: the rows render their exact outcomes', async () => {
      await expect(canvas.getByText('Applied')).toBeInTheDocument();
      await expect(canvas.getByText('Running')).toBeInTheDocument();
      await expect(canvas.queryByRole('button', { name: /Apply/ })).toBeNull();
      await expect(
        canvas.queryByRole(UI.proposalDiscardButton.role, { name: UI.proposalDiscardButton.name }),
      ).toBeNull();
    });

    await step('N1: Undo appears on the quick-write row only', async () => {
      const rows = canvas.getAllByTestId(TID.proposalActionRow);
      await expect(within(rows[0]!).getAllByRole(UI.proposalUndoButton.role, { name: UI.proposalUndoButton.name })).toHaveLength(1);
      await expect(within(rows[1]!).queryAllByRole(UI.proposalUndoButton.role, { name: UI.proposalUndoButton.name })).toHaveLength(0);
    });

    await step('clicking Undo reports the quick-write action id', async () => {
      await userEvent.click(
        canvas.getByRole(UI.proposalUndoButton.role, { name: UI.proposalUndoButton.name }),
      );
      await expect(args.onUndo).toHaveBeenCalledWith('act_1');
      await expect(args.onUndo).toHaveBeenCalledTimes(1);
    });
  },
});

/**
 * [REQ-ai-support-008.S2] A `partially_applied` card: `Partially applied`, one applied row with
 * `Undo`, one refused row with its reason, and one row `Skipped — Stopped after refused action`.
 */
export const PartiallyAppliedMixed = meta.story({
  name: '[REQ-ai-support-008.S2] Partially applied mixed',
  args: { proposal: PARTIALLY_APPLIED },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step(
      'the badge says Partially applied and the change count is the action count',
      async () => {
        await expect(canvas.getByText('Partially applied')).toBeInTheDocument();
        await expect(canvas.getByText('3 changes')).toBeInTheDocument();
      },
    );

    await step('M2: each row shows its own outcome', async () => {
      const statuses = canvas.getAllByTestId(TID.proposalActionStatus);
      await expect(statuses[0]).toHaveAttribute('data-status', 'applied');
      await expect(statuses[1]).toHaveAttribute('data-status', 'refused');
      await expect(statuses[2]).toHaveAttribute('data-status', 'skipped');
      await expect(canvas.getByText('Applied')).toBeInTheDocument();
      await expect(canvas.getByText('Changed since proposed')).toBeInTheDocument();
      await expect(canvas.getByText('Skipped — Stopped after refused action')).toBeInTheDocument();
    });

    await step('N1: exactly one Undo, on the applied quick-write row', async () => {
      await expect(
        canvas.getAllByRole(UI.proposalUndoButton.role, { name: UI.proposalUndoButton.name }),
      ).toHaveLength(1);
      await expect(canvas.queryByRole('button', { name: /Apply/ })).toBeNull();
      await expect(
        canvas.queryByRole(UI.proposalDiscardButton.role, { name: UI.proposalDiscardButton.name }),
      ).toBeNull();
    });
  },
});

/**
 * [REQ-ai-support-008.S2] A proposal that went stale because the owner edited the target first: the
 * `Stale` badge and the `Changed since proposed` refusal, with no `Apply`, `Discard` or `Undo`.
 */
export const StaleChangedSinceProposed = meta.story({
  name: '[REQ-ai-support-008.S2] Stale changed since proposed',
  args: { proposal: STALE_PROPOSAL },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the card is marked Stale with the server refusal reason', async () => {
      await expect(canvas.getByText('Stale')).toBeInTheDocument();
      await expect(canvas.getByText('Changed since proposed')).toBeInTheDocument();
    });

    await step('N1: a stale card offers no Apply, Discard or Undo', async () => {
      await expect(canvas.queryByRole('button', { name: /Apply/ })).toBeNull();
      await expect(
        canvas.queryByRole(UI.proposalDiscardButton.role, { name: UI.proposalDiscardButton.name }),
      ).toBeNull();
      await expect(
        canvas.queryAllByRole(UI.proposalUndoButton.role, { name: UI.proposalUndoButton.name }),
      ).toHaveLength(0);
    });

    await step('the understood summary still says what the card proposed', async () => {
      await expect(canvas.getByTestId(TID.proposalUnderstood)).toBeInTheDocument();
      await expect(canvas.getByText('What it understood it was asked')).toBeInTheDocument();
      await expect(canvas.getByTestId(TID.proposalUnderstoodSummary)).toHaveTextContent(
        'Update Macro Watch description to focus on central bank liquidity',
      );
    });
  },
});

/**
 * [REQ-ai-support-008.S2] A `discarded` card: the heading reads `Discarded`, every row is
 * `Discarded`, and no footer action or `Undo` is offered.
 */
export const DiscardedCard = meta.story({
  name: '[REQ-ai-support-008.S2] Discarded card',
  args: { proposal: DISCARDED_PROPOSAL },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the card heading and every row read Discarded', async () => {
      await expect(canvas.getByRole('heading', { name: 'Discarded' })).toBeInTheDocument();
      await expect(canvas.getAllByText('Discarded')).toHaveLength(3);
    });

    await step('N1: a discarded card offers no Apply, Discard or Undo', async () => {
      await expect(canvas.queryByRole('button', { name: /Apply/ })).toBeNull();
      await expect(
        canvas.queryByRole(UI.proposalDiscardButton.role, { name: UI.proposalDiscardButton.name }),
      ).toBeNull();
      await expect(
        canvas.queryAllByRole(UI.proposalUndoButton.role, { name: UI.proposalUndoButton.name }),
      ).toHaveLength(0);
    });
  },
});

/**
 * [REQ-ai-support-008.S2] An `applied` card after Undo: the quick-write row reads `Undone` and its
 * `Undo` button is gone, while the workflow row keeps its own state.
 */
export const UndoneQuickWriteRow = meta.story({
  name: '[REQ-ai-support-008.S2] Undone quick-write row',
  args: { proposal: UNDONE_PROPOSAL },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the undone row says Undone and no Undo button is left', async () => {
      await expect(canvas.getByText('Undone')).toBeInTheDocument();
      await expect(
        canvas.queryAllByRole(UI.proposalUndoButton.role, { name: UI.proposalUndoButton.name }),
      ).toHaveLength(0);
      await expect(canvas.getByText('Running')).toBeInTheDocument();
    });

    await step('N2: an undone action is never offered for a second Undo', async () => {
      await expect(
        canvas.queryAllByRole(UI.proposalUndoButton.role, { name: UI.proposalUndoButton.name }),
      ).toHaveLength(0);
      await expect(canvas.getByRole('button', { name: 'Update channel' })).toBeInTheDocument();
    });
  },
});

/**
 * [REQ-ai-support-001.S4] The card while a panel mutation is pending: `Apply (2)` and `Discard` are
 * both disabled, so a second request can never be sent.
 */
export const DisabledWhilePending = meta.story({
  name: '[REQ-ai-support-001.S4] Disabled while pending',
  args: { proposal: OPEN_PROPOSAL, disabled: true },
  play: async ({ args, canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('M4: both footer buttons are disabled while pending', async () => {
      await expect(
        canvas.getByRole(UI.proposalApplyButton(2).role, { name: UI.proposalApplyButton(2).name }),
      ).toBeDisabled();
      await expect(
        canvas.getByRole(UI.proposalDiscardButton.role, { name: UI.proposalDiscardButton.name }),
      ).toBeDisabled();
    });

    await step('N2: a disabled card cannot call Apply or Discard', async () => {
      await userEvent.click(
        canvas.getByRole(UI.proposalApplyButton(2).role, { name: UI.proposalApplyButton(2).name }),
      );
      await userEvent.click(
        canvas.getByRole(UI.proposalDiscardButton.role, { name: UI.proposalDiscardButton.name }),
      );
      await expect(args.onApply).toHaveBeenCalledTimes(0);
      await expect(args.onDiscard).toHaveBeenCalledTimes(0);
    });
  },
});
