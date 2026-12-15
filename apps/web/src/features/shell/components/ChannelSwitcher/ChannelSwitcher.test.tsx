import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import { UI } from '../../../../shared/ui';
import { createFakeChannelServer } from '../../../../test/fake-channel-server';
import { makeDefaultChannelDetail } from '../../../../test/mock-api';
import { renderWithProviders } from '../../../../test/render';
import { ChannelSwitcher } from './ChannelSwitcher';

const first = makeDefaultChannelDetail({ id: 'ch_1', name: 'First channel' });
const second = makeDefaultChannelDetail({ id: 'ch_2', name: 'Second channel' });

/**
 * A hand-cranked `setTimeout`: every callback the page queues waits in FIFO order until the test
 * runs it, so the test chooses exactly which queued tasks have run when the next key arrives.
 * Fake timers cannot do this: they fire every task due at the same instant together.
 */
function queueTimers() {
  const queue: Array<() => void> = [];
  vi.spyOn(window, 'setTimeout').mockImplementation(((callback: () => void) => {
    queue.push(callback);
    return queue.length;
  }) as typeof window.setTimeout);
  vi.spyOn(window, 'clearTimeout').mockImplementation(() => undefined);
  return {
    /** Runs the oldest queued task only. */
    runOne() {
      act(() => queue.shift()?.());
    },
    /** Runs queued tasks (and the ones they queue) until none is left. */
    runAll() {
      act(() => {
        while (queue.length > 0) queue.shift()?.();
      });
    },
  };
}

/** One keydown the way a browser sends it: `code` drives Mantine's combobox keyboard handling. */
function press(target: HTMLElement, code: 'Enter' | 'Escape' | 'ArrowDown') {
  fireEvent.keyDown(target, { key: code, code });
}

const option = (name: string) => screen.queryByRole(UI.channelSwitcherOption(name).role, { name });

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

type Drain = 'none' | 'one' | 'all';

describe('ChannelSwitcher keyboard selection', () => {
  /**
   * `ArrowDown` on the closed list opens it and highlights an option, and `Enter` picks the
   * highlighted option whenever `Enter` arrives. A keyboard owner, or a machine typing at full
   * speed, must never see a highlighted option that `Enter` ignores. Each row lets a different
   * share of the zero-delay tasks queued by the previous keys run before the next key: under CPU
   * load the browser delivers keys between those tasks, which is how the e2e spec dropped picks.
   */
  it.each<{ interleaving: string; afterEscape: Drain; afterArrowDown: Drain }>([
    {
      interleaving: 'Enter before any task ArrowDown queued',
      afterEscape: 'all',
      afterArrowDown: 'none',
    },
    {
      interleaving: 'Enter after only the first task ArrowDown queued',
      afterEscape: 'all',
      afterArrowDown: 'one',
    },
    {
      interleaving: 'Enter after every task ArrowDown queued',
      afterEscape: 'all',
      afterArrowDown: 'all',
    },
    {
      interleaving: 'ArrowDown before the tasks Escape queued',
      afterEscape: 'none',
      afterArrowDown: 'all',
    },
  ])(
    '[REQ-channel-026.S12] Enter picks the option ArrowDown highlighted: $interleaving',
    async ({ afterEscape, afterArrowDown }) => {
      const server = createFakeChannelServer([first, second]);
      const onSelectChannel = vi.fn();
      renderWithProviders(
        <ChannelSwitcher currentChannelId={null} onSelectChannel={onSelectChannel} />,
        { client: server.client },
      );
      const input = await screen.findByRole(UI.channelSwitcher.role, {
        name: UI.channelSwitcher.name,
      });
      const timers = queueTimers();
      const drain = (mode: Drain) => {
        if (mode === 'one') timers.runOne();
        if (mode === 'all') timers.runAll();
      };

      input.focus();
      press(input, 'Enter');
      fireEvent.change(input, { target: { value: 'Second' } });
      timers.runAll();
      expect(option(second.name)).toBeInTheDocument();
      press(input, 'Escape');
      drain(afterEscape);
      press(input, 'Enter');
      drain(afterEscape);
      press(input, 'ArrowDown');
      drain(afterArrowDown);
      expect(input).toHaveAttribute('aria-activedescendant', option(second.name)?.id);
      expect(option(second.name)).toHaveAttribute('data-combobox-selected');
      press(input, 'Enter');
      timers.runAll();

      expect(onSelectChannel).toHaveBeenCalledTimes(1);
      expect(onSelectChannel).toHaveBeenCalledWith(second.id);
    },
  );
});
