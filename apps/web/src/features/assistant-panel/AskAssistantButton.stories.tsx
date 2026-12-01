import { expect, fn, userEvent, within } from 'storybook/test';
import preview from '../../../.storybook/preview';
import { AskAssistantButton } from './AskAssistantButton';
import { MACRO_WATCH } from '../../test/assistant-fixtures';

/**
 * UI layer (docs/testing-guide.md §6) for `AskAssistantButton` — §3.4 of
 * specs/changes/ai-support/test-plan.md: the item ask-button hands its item and optional request to
 * the one shared panel opener, and never opens a second chat surface of its own.
 *
 * Visual note: the AI Support components still ship without their own CSS rules in
 * `src/shared/styles/global.css`, so the captured states are tagged `no-visual`; their BackstopJS
 * reference baselines land with the backfill that completes the AI Support styles, and the `visual`
 * pairs stay in `scripts/spec-coverage.allow.json` until then.
 */

const meta = preview.meta({
  title: 'Features/AskAssistantButton',
  component: AskAssistantButton,
  args: { item: MACRO_WATCH, onAsk: fn() },
});

/**
 * [REQ-ai-support-001.S1] An item page's ask-button with no request: clicking it reports the item and
 * no request, so the panel opens empty for that item.
 */
export const DefaultItemButton = meta.story({
  name: '[REQ-ai-support-001.S1] Default item button',
  tags: ['no-visual'],
  play: async ({ args, canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the button asks the assistant for its own item', async () => {
      await expect(canvas.getByRole('button', { name: 'Ask Assistant' })).toBeEnabled();
      await userEvent.click(canvas.getByRole('button', { name: 'Ask Assistant' }));
      await expect(args.onAsk).toHaveBeenCalledWith(
        { kind: 'channel', id: 'ch_1', title: 'Macro Watch' },
        undefined,
      );
      await expect(args.onAsk).toHaveBeenCalledTimes(1);
    });

    await step('N1: the button never mounts a chat surface of its own', async () => {
      await expect(canvas.queryByRole('complementary', { name: 'Assistant' })).toBeNull();
      await expect(canvasElement.querySelectorAll('button')).toHaveLength(1);
    });
  },
});

/**
 * [REQ-ai-support-001.S1] An ask-button carrying a request: clicking it reports the item and the
 * exact request string, which the panel prefills into the composer.
 */
export const PrefilledRequestButton = meta.story({
  name: '[REQ-ai-support-001.S1] Prefilled request button',
  args: { request: 'Tighten channel description' },
  tags: ['no-visual'],
  play: async ({ args, canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the click carries the item and the exact prefilled request', async () => {
      await userEvent.click(canvas.getByRole('button', { name: 'Ask Assistant' }));
      await expect(args.onAsk).toHaveBeenCalledWith(
        { kind: 'channel', id: 'ch_1', title: 'Macro Watch' },
        'Tighten channel description',
      );
      await expect(args.onAsk).toHaveBeenCalledTimes(1);
    });
  },
});
