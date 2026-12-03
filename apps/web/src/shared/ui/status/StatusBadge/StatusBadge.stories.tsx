import { expect, within } from 'storybook/test';
import preview from '../../../../../.storybook/preview';
import { StatusBadge } from './StatusBadge';
import { TID } from '../../lib/test-ids';

/**
 * UI & Visual layer (docs/testing-guide.md §6): one story per job status, plus a `play` interaction
 * test that runs headless through the Storybook Vitest addon (`pnpm test:storybook`).
 *
 * The pill is the shared dot form (`RULE-token-forms`): a neutral pill that always carries its word,
 * with the palette role on the dot alone, exactly like `EntityStatusBadge`.
 */
const meta = preview.meta({
  title: 'Shared/StatusBadge',
  component: StatusBadge,
});

export const Queued = meta.story({ args: { status: 'queued' } });

export const Running = meta.story({ args: { status: 'running' } });

export const AwaitingApproval = meta.story({ args: { status: 'awaiting_approval' } });

export const Completed = meta.story({ args: { status: 'completed' } });

export const Failed = meta.story({ args: { status: 'failed' } });

export const Cancelled = meta.story({ args: { status: 'cancelled' } });

/** Interaction test: the badge renders a human label and exposes the raw status as a data attr. */
export const RendersLabelAndStatus = meta.story({
  args: { status: 'awaiting_approval' },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const badge = canvas.getByTestId(TID.statusBadge);

    await step('the awaiting-approval state shows its own label, not another status', async () => {
      await expect(badge).toBeInTheDocument();
      await expect(badge).toHaveTextContent('Awaiting approval');
      await expect(badge).toHaveAttribute('data-status', 'awaiting_approval');
      await expect(canvas.queryByText('Running')).not.toBeInTheDocument();
    });
  },
});

/** [REQ-channel-036.S1] The job status pill is the shared dot form: coloured dot + visible word. */
export const DotFormToken = meta.story({
  args: { status: 'running' },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const badge = canvas.getByTestId(TID.statusBadge);

    await step('the running pill paints a circular dot of its own colour', async () => {
      const dot = badge.querySelector('[data-status-dot]');
      await expect(dot).not.toBeNull();
      const styles = window.getComputedStyle(dot as HTMLElement);
      await expect(styles.backgroundColor).not.toBe(window.getComputedStyle(badge).backgroundColor);
      await expect(styles.borderTopLeftRadius).toBe('50%');
    });

    await step('the pill carries its word, so colour is never the only signal', async () => {
      await expect(badge).toHaveTextContent('Running');
    });
  },
});
