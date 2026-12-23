import { expect, fireEvent, userEvent, waitFor, within, screen } from 'storybook/test';
import preview from '../../../../../.storybook/preview';
import { TID, UI } from '../../../../shared/ui';
import type { AssistantPanelProps, AssistantThread } from '../../model/types';
import {
  MACRO_WATCH,
  OWNER_REQUEST,
  THREAD_ID,
  makeAction,
  makeEvent,
  makeMessages,
  makePanelServer,
  makeProposal,
  makeRunningThread,
  makeThread,
  type PanelServer,
  type PanelServerControls,
} from '../../../../test/assistant-fixtures';
import { Mounted, storyMount } from '../../../../test/assistant-story-harness';
import { AssistantPanel } from './AssistantPanel';

/**
 * UI layer (docs/testing-guide.md §6) for the AI Support assistant panel — §3.1 of
 * specs/changes/ai-support/test-plan.md: one story per panel state, each with a `play` interaction
 * test that runs headless through the Storybook Vitest addon.
 */

interface PanelStoryOptions {
  thread: AssistantThread;
  controls?: PanelServerControls;
  props?: Partial<AssistantPanelProps>;
  /** Brings the story to its state before the first paint (states after a click or an event). */
  drive?: (panel: PanelServer) => Promise<void>;
}

/** One story mount: its own panel server, plus a render that drives it to the story's state. */
function panelStory({ thread, controls, props, drive }: PanelStoryOptions) {
  const mount = storyMount(() => makePanelServer(thread, controls));
  return {
    mount,
    render: () => (
      <Mounted mount={mount.mount} drive={mount.drive(drive ?? (async () => {}))}>
        {(panel) => (
          <AssistantPanel
            api={panel.api}
            threadId={THREAD_ID}
            open
            reconnectDelayMs={1}
            {...props}
          />
        )}
      </Mounted>
    ),
  };
}

const meta = preview.meta({
  title: 'Features/AssistantPanel',
  component: AssistantPanel,
  args: { api: makePanelServer(makeThread()).api, threadId: THREAD_ID },
  beforeEach: () => {
    localStorage.removeItem('assistant-mode');
  },
});

/**
 * [REQ-ai-support-001.S1] The panel is closed: nothing is mounted, so an item page carries no chat
 * surface until the owner asks.
 */
const closed = panelStory({ thread: makeThread(), props: { open: false } });

export const Closed = meta.story({
  name: '[REQ-ai-support-001.S1] Closed',
  tags: ['no-visual'],
  render: closed.render,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    await step('N1: no assistant panel is mounted while the panel is closed', async () => {
      await expect(
        canvas.queryByRole(UI.assistantPanel.role, { name: UI.assistantPanel.name }),
      ).toBeNull();
    });
  },
});

/**
 * [REQ-ai-support-001.S2] An empty idle thread scoped to no item: `Propose` is the default mode, the
 * composer is empty and enabled, Send is offered, and no proposal, turn or error is on screen.
 */
const emptyIdle = panelStory({
  thread: makeThread({ selection: null }),
  props: { selection: null },
});

export const EmptyIdle = meta.story({
  name: '[REQ-ai-support-001.S2] Empty idle',
  render: emptyIdle.render,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('M2: the mode toggle defaults to Propose', async () => {
      await expect(
        canvas.getByRole(UI.assistantModeGroup.role, { name: UI.assistantModeGroup.name }),
      ).toBeInTheDocument();
      await expect(
        canvas.getByRole(UI.assistantProposeMode.role, { name: UI.assistantProposeMode.name }),
      ).toHaveAttribute('aria-pressed', 'true');
      await expect(
        canvas.getByRole(UI.assistantYoloMode.role, { name: UI.assistantYoloMode.name }),
      ).toHaveAttribute('aria-pressed', 'false');
      await expect(
        canvas.getByRole(UI.assistantCloseButton.role, { name: UI.assistantCloseButton.name }),
      ).toBeEnabled();
    });

    await step('the composer is empty and Send is enabled', async () => {
      const input = canvas.getByRole(UI.assistantComposer.role, { name: UI.assistantComposer.name });
      await expect(input).toHaveValue('');
      await expect(input).toBeEnabled();
      await expect(
        canvas.getByRole(UI.assistantSendButton.role, { name: UI.assistantSendButton.name }),
      ).toBeEnabled();
    });

    await step('an empty thread offers no proposal, no Cancel and no error banner', async () => {
      await expect(
        canvas.queryByRole(UI.proposalCardRegion.role, { name: UI.proposalCardRegion.name }),
      ).toBeNull();
      await expect(
        canvas.queryByRole(UI.assistantCancelButton.role, { name: UI.assistantCancelButton.name }),
      ).toBeNull();
      await expect(canvas.queryByRole('alert')).toBeNull();
      await expect(canvas.queryByTestId(TID.assistantSelection)).toBeNull();
    });
  },
});

/**
 * [REQ-ai-support-001.S4] The thread read fails: the panel renders the server's reason in its
 * `role="alert"` banner instead of pretending the thread is empty.
 */
const loadError = panelStory({
  thread: makeThread(),
  controls: { threadError: new Error('API is unreachable') },
});

export const LoadError = meta.story({
  name: '[REQ-ai-support-001.S4] Load error',
  render: loadError.render,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the read failure is an alert carrying the server reason', async () => {
      const alert = await canvas.findByTestId(TID.assistantLoadError);
      await expect(alert).toHaveAttribute('role', 'alert');
      await expect(alert).toHaveTextContent('API is unreachable');
      await expect(canvas.getByRole('alert')).toHaveTextContent('API is unreachable');
    });

    await step('N2: a failed read never renders an empty-but-healthy thread', async () => {
      await expect(
        canvas.queryByRole(UI.proposalCardRegion.role, { name: UI.proposalCardRegion.name }),
      ).toBeNull();
      await expect(
        canvas.queryByRole(UI.assistantCancelButton.role, { name: UI.assistantCancelButton.name }),
      ).toBeNull();
      await expect(loadError.mount.server().reads()).toBe(1);
    });
  },
});

/**
 * [REQ-ai-support-001.S1] Opened from an item: the panel shows the selected `{ kind, title }` chip
 * and the request the ask-button handed over, prefilled in the composer — one panel, no second
 * chat surface.
 */
const selectionPrefill = panelStory({
  thread: makeThread({ selection: MACRO_WATCH }),
  props: { selection: MACRO_WATCH, initialRequest: 'Tighten the channel description' },
});

export const OpenWithSelectionAndPrefill = meta.story({
  name: '[REQ-ai-support-001.S1] Open with selection and prefill',
  render: selectionPrefill.render,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the panel opens with the item kind and title selected', async () => {
      await expect(
        canvas.getByRole(UI.assistantPanel.role, { name: UI.assistantPanel.name }),
      ).toBeInTheDocument();
      const selection = canvas.getByTestId(TID.assistantSelection);
      await expect(within(selection).getByText('Channel')).toBeInTheDocument();
      await expect(within(selection).getByText('Macro Watch')).toBeInTheDocument();
    });

    await step('the ask-button request is prefilled in the composer', async () => {
      await expect(
        canvas.getByRole(UI.assistantComposer.role, { name: UI.assistantComposer.name }),
      ).toHaveValue('Tighten the channel description');
      await expect(
        canvas.getByRole(UI.assistantSendButton.role, { name: UI.assistantSendButton.name }),
      ).toBeEnabled();
    });

    await step('N1: exactly one assistant panel is mounted', async () => {
      await expect(
        canvas.getAllByRole(UI.assistantPanel.role, { name: UI.assistantPanel.name }),
      ).toHaveLength(1);
    });
  },
});

/**
 * [REQ-ai-support-001.S2] Toggling `Propose` → `YOLO` presses it, persists `assistant-mode`, and
 * the message it sends carries `mode: "yolo"`; toggling back persists `propose` again.
 */
const modeToggle = panelStory({
  thread: makeThread({ selection: null }),
  props: { selection: null },
});

export const ModeToggleProposeAndYolo = meta.story({
  name: '[REQ-ai-support-001.S2] Mode toggle Propose and YOLO',
  tags: ['no-visual'],
  render: modeToggle.render,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const panel = modeToggle.mount.server();

    await step('a fresh session starts on Propose with nothing stored', async () => {
      await expect(
        canvas.getByRole(UI.assistantProposeMode.role, { name: UI.assistantProposeMode.name }),
      ).toHaveAttribute('aria-pressed', 'true');
      await expect(localStorage.getItem('assistant-mode')).toBeNull();
    });

    await step('M2: toggling YOLO presses it and persists the choice', async () => {
      await userEvent.click(
        canvas.getByRole(UI.assistantYoloMode.role, { name: UI.assistantYoloMode.name }),
      );
      await expect(
        canvas.getByRole(UI.assistantYoloMode.role, { name: UI.assistantYoloMode.name }),
      ).toHaveAttribute('aria-pressed', 'true');
      await expect(
        canvas.getByRole(UI.assistantProposeMode.role, { name: UI.assistantProposeMode.name }),
      ).toHaveAttribute('aria-pressed', 'false');
      await expect(localStorage.getItem('assistant-mode')).toBe('yolo');
    });

    await step('toggling back to Propose switches cleanly and persists propose', async () => {
      await userEvent.click(
        canvas.getByRole(UI.assistantProposeMode.role, { name: UI.assistantProposeMode.name }),
      );
      await expect(
        canvas.getByRole(UI.assistantProposeMode.role, { name: UI.assistantProposeMode.name }),
      ).toHaveAttribute('aria-pressed', 'true');
      await expect(
        canvas.getByRole(UI.assistantYoloMode.role, { name: UI.assistantYoloMode.name }),
      ).toHaveAttribute('aria-pressed', 'false');
      await expect(localStorage.getItem('assistant-mode')).toBe('propose');
    });

    await step('the message is sent with the mode the panel is showing', async () => {
      await userEvent.click(
        canvas.getByRole(UI.assistantYoloMode.role, { name: UI.assistantYoloMode.name }),
      );
      await userEvent.type(
        canvas.getByRole(UI.assistantComposer.role, { name: UI.assistantComposer.name }),
        'Change the description now',
      );
      await userEvent.click(
        canvas.getByRole(UI.assistantSendButton.role, { name: UI.assistantSendButton.name }),
      );
      await waitFor(() => expect(panel.server.sentMessages()).toHaveLength(1));
      await expect(panel.server.sentMessages()[0]).toEqual({
        threadId: THREAD_ID,
        message: 'Change the description now',
        mode: 'yolo',
      });
    });
  },
});

/**
 * [REQ-ai-support-002.S1][REQ-ai-support-002.S4] A `running` turn streaming its reply: the deltas
 * accumulate into one live reply, the turn shows its `running` indicator with `Cancel`, and Send
 * plus both mode buttons disable so a second message can never be sent mid-turn.
 */
const streamingLive = panelStory({
  thread: makeRunningThread(),
  drive: async (panel) => {
    await waitFor(() => expect(panel.server.subscriptions().length).toBeGreaterThanOrEqual(1));
    panel.server.pushEvent(makeEvent('run_1', 1, 'running'));
    panel.server.pushEvent(makeEvent('run_1', 2, 'message.delta', { delta: 'Updating the ' }));
    panel.server.pushEvent(
      makeEvent('run_1', 3, 'message.delta', { delta: 'channel description' }),
    );
    await screen.findByText('Updating the channel description');
  },
});

export const StreamingLiveReply = meta.story({
  name: '[REQ-ai-support-002.S1][REQ-ai-support-002.S4] Streaming live reply',
  render: streamingLive.render,
  play: async ({ canvasElement, step }) => {
    await streamingLive.mount.settled();
    const canvas = within(canvasElement);

    await step('the streamed deltas render as a single live assistant reply', async () => {
      const liveReplies = canvas.getAllByTestId(TID.assistantLiveReply);
      await expect(liveReplies).toHaveLength(1);
      await expect(liveReplies[0]).toHaveTextContent('Updating the channel description');
      await expect(canvas.getByText(OWNER_REQUEST)).toBeInTheDocument();
    });

    await step('the running turn shows its indicator and a Cancel button', async () => {
      const streamingBar = canvas.getByTestId(TID.assistantStreaming);
      await expect(within(streamingBar).getByText('Running')).toBeInTheDocument();
      await expect(
        within(streamingBar).getByRole(UI.assistantCancelButton.role, {
          name: UI.assistantCancelButton.name,
        }),
      ).toBeEnabled();
    });

    await step('N3: Send and both mode buttons disable while the turn streams, keeping selected Propose distinct', async () => {
      await expect(
        canvas.getByRole(UI.assistantSendButton.role, { name: UI.assistantSendButton.name }),
      ).toBeDisabled();
      const proposeBtn = canvas.getByRole(UI.assistantProposeMode.role, {
        name: UI.assistantProposeMode.name,
      });
      const yoloBtn = canvas.getByRole(UI.assistantYoloMode.role, {
        name: UI.assistantYoloMode.name,
      });
      await expect(proposeBtn).toBeDisabled();
      await expect(yoloBtn).toBeDisabled();
      await expect(proposeBtn).toHaveAttribute('aria-pressed', 'true');
      await expect(window.getComputedStyle(proposeBtn).backgroundColor).not.toBe(
        window.getComputedStyle(yoloBtn).backgroundColor,
      );
    });
  },
});

/**
 * [REQ-ai-support-002.S2] A dropped stream reconnects with `afterSeq`, renders nothing twice, and
 * ignores events that belong to another run.
 */
const streamingReconnect = panelStory({ thread: makeRunningThread() });

export const StreamingReconnectWithAfterSeq = meta.story({
  name: '[REQ-ai-support-002.S2] Streaming reconnect with afterSeq',
  tags: ['no-visual'],
  render: streamingReconnect.render,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const panel = streamingReconnect.mount.server();

    await step('the first stream renders seq 1..3', async () => {
      await waitFor(() => expect(panel.server.subscriptions().length).toBeGreaterThanOrEqual(1));
      panel.server.pushEvent(makeEvent('run_1', 1, 'running'));
      panel.server.pushEvent(makeEvent('run_1', 2, 'message.delta', { delta: 'Hello ' }));
      panel.server.pushEvent(makeEvent('run_1', 3, 'message.delta', { delta: 'streaming ' }));
      await waitFor(() =>
        expect(canvas.getByTestId(TID.assistantLiveReply)).toHaveTextContent('Hello streaming'),
      );
    });

    await step('the drop reconnects from the last applied seq', async () => {
      panel.server.closeAllStreams();
      await waitFor(() => expect(panel.server.subscriptions().length).toBeGreaterThanOrEqual(2));
      await expect(panel.server.subscriptions()[1]?.input.afterSeq).toBe(3);
    });

    await step('the reconnected stream keeps the running turn on screen', async () => {
      await expect(canvas.getByText('Running')).toBeInTheDocument();
      await expect(
        canvas.getByRole(UI.assistantCancelButton.role, { name: UI.assistantCancelButton.name }),
      ).toBeEnabled();
    });

    await step(
      'N2: replayed and foreign events never duplicate or leak into the reply',
      async () => {
        panel.server.pushEvent(
          makeEvent('run_other', 4, 'message.delta', { delta: 'WRONG_RUN_TEXT' }),
        );
        panel.server.pushEvent(makeEvent('run_1', 3, 'message.delta', { delta: 'Hello ' }));
        panel.server.pushEvent(makeEvent('run_1', 4, 'message.delta', { delta: 'world' }));

        await waitFor(() =>
          expect(canvas.getByTestId(TID.assistantLiveReply)).toHaveTextContent(
            'Hello streaming world',
          ),
        );
        await expect(canvas.getByTestId(TID.assistantLiveReply)).not.toHaveTextContent(
          'Hello Hello',
        );
        await expect(canvasElement.textContent).not.toContain('WRONG_RUN_TEXT');
      },
    );
  },
});

/**
 * [REQ-ai-support-002.S5] An empty stream that closed on its own and a reconnect that threw still
 * leave the panel resuming from the same `afterSeq`, so the missed delta arrives without a reload.
 */
const streamingEmptyAndError = panelStory({ thread: makeRunningThread() });

export const StreamingEmptyAndErrorReconnect = meta.story({
  name: '[REQ-ai-support-002.S5] Streaming empty and error reconnect',
  tags: ['no-visual'],
  render: streamingEmptyAndError.render,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const panel = streamingEmptyAndError.mount.server();

    await step('the first stream delivers seq 2', async () => {
      await waitFor(() => expect(panel.server.subscriptions().length).toBeGreaterThanOrEqual(1));
      panel.server.pushEvent(makeEvent('run_1', 2, 'message.delta', { delta: 'Part 1 ' }));
      await waitFor(() =>
        expect(canvas.getByTestId(TID.assistantLiveReply)).toHaveTextContent('Part 1'),
      );
    });

    await step('an empty stream and a throwing reconnect both resume after seq 2', async () => {
      panel.server.closeAllStreams();
      await waitFor(() => expect(panel.server.subscriptions().length).toBeGreaterThanOrEqual(2));
      await expect(panel.server.subscriptions()[1]?.input.afterSeq).toBe(2);

      panel.server.failNextStream(new Error('Transient WS blip'));
      panel.server.closeAllStreams();
      await waitFor(() => expect(panel.server.subscriptions().length).toBeGreaterThanOrEqual(3));
      await expect(panel.server.subscriptions()[2]?.input.afterSeq).toBe(2);
    });

    await step('the missed delta renders exactly once, with no second thread read', async () => {
      panel.server.pushEvent(makeEvent('run_1', 3, 'message.delta', { delta: 'Part 2' }));
      await waitFor(() =>
        expect(canvas.getByTestId(TID.assistantLiveReply)).toHaveTextContent('Part 1 Part 2'),
      );
      await expect(panel.reads()).toBe(1);
      await expect(canvas.getByText('Running')).toBeInTheDocument();
    });
  },
});

/**
 * [REQ-ai-support-003.S2][REQ-ai-support-008.S1] A completed Propose turn: `"What it understood it
 * was asked"` with the exact summary sits beside both the assistant reply and the proposal card, and
 * the `open` card offers `2 changes`, its action rows, the sole primary `Apply (2)` and a subtle
 * `Discard` with zero `Undo` buttons.
 */
const openProposal = panelStory({
  thread: makeThread({ messages: makeMessages(), proposals: [makeProposal()] }),
});

export const OpenProposalWithUnderstood = meta.story({
  name: '[REQ-ai-support-003.S2][REQ-ai-support-008.S1] Open proposal with understood',
  render: openProposal.render,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step(
      'M2: the understood summary is shown beside the reply and beside the card',
      async () => {
        await expect(canvas.getByTestId(TID.assistantThread)).toBeInTheDocument();
        const messages = await canvas.findAllByTestId(TID.assistantMessage);
        await expect(messages).toHaveLength(2);
        await expect(messages[0]).toHaveAttribute('aria-label', 'You');
        await expect(messages[1]).toHaveAttribute('aria-label', 'Assistant');
        await expect(canvas.getAllByText('What it understood it was asked')).toHaveLength(2);
        await expect(canvas.getByTestId(TID.assistantUnderstood)).toBeInTheDocument();
        await expect(canvas.getByTestId(TID.assistantUnderstoodSummary)).toHaveTextContent(
          'Update Macro Watch description to focus on central bank liquidity',
        );
        await expect(canvas.getByTestId(TID.proposalUnderstood)).toBeInTheDocument();
        await expect(canvas.getByTestId(TID.proposalUnderstoodSummary)).toHaveTextContent(
          'Update Macro Watch description to focus on central bank liquidity',
        );
      },
    );

    await step('the open card shows its change count and both action rows', async () => {
      await expect(canvas.getByText('2 changes')).toBeInTheDocument();
      await expect(canvas.getByRole('button', { name: 'Update channel' })).toBeInTheDocument();
      await expect(canvas.getByRole('button', { name: 'Start series plan' })).toBeInTheDocument();
      await expect(canvas.getByText('Starts series plan on Liquidity')).toBeInTheDocument();
      await expect(canvas.getAllByText('Proposed')).toHaveLength(2);
    });

    await step(
      'M1: Apply (2) is the sole primary button and Discard is the subtle action',
      async () => {
        const applyBtns = canvas.getAllByRole(UI.proposalApplyButton(2).role, {
          name: UI.proposalApplyButton(2).name,
        });
        await expect(applyBtns).toHaveLength(1);
        await expect(applyBtns[0]).toBeEnabled();
        await expect(applyBtns[0]).toHaveAttribute('data-variant', 'filled');
        await expect(
          canvas.getByRole(UI.proposalDiscardButton.role, { name: UI.proposalDiscardButton.name }),
        ).toHaveAttribute('data-variant', 'subtle');
        await expect(
          canvas.queryAllByRole(UI.proposalUndoButton.role, { name: UI.proposalUndoButton.name }),
        ).toHaveLength(0);
      },
    );
  },
});

/**
 * [REQ-ai-support-008.S1] The owner clicks `Apply (2)` on a two-action proposal: the toast runs
 * `Applying…` → `Apply finished`, the rows become `Applied` / `Running`, `Apply` and `Discard`
 * disappear, and the quick-write row gains the only `Undo`.
 */
const applySucceeds = panelStory({
  thread: makeThread({ messages: makeMessages(), proposals: [makeProposal()] }),
  drive: async () => {
    fireEvent.click(
      await screen.findByRole(UI.proposalApplyButton(2).role, {
        name: UI.proposalApplyButton(2).name,
      }),
    );
    await screen.findByText('Apply finished');
  },
});

export const ApplyFinishedToasts = meta.story({
  name: '[REQ-ai-support-008.S1] Apply finished with toasts',
  tags: ['no-visual'],
  render: applySucceeds.render,
  play: async ({ canvasElement, step }) => {
    await applySucceeds.mount.settled();
    const canvas = within(canvasElement);
    const panel = applySucceeds.mount.server();

    await step('M1: the Apply ran exactly once and settled its toast to success', async () => {
      await expect(panel.calls.apply).toBe(1);
      const status = canvas.getByRole(UI.toastRegion.role);
      const toastItem = within(status).getByTestId(TID.toastItem);
      await expect(within(toastItem).getByText('Apply finished')).toBeInTheDocument();
      await expect(toastItem).toHaveAttribute('data-status', 'success');
      await expect(canvas.queryByText('Applying…')).toBeNull();
    });

    await step('the rows become Applied and Running, and Apply/Discard are gone', async () => {
      await expect(canvas.getByText('Applied')).toBeInTheDocument();
      await expect(canvas.getByText('Running')).toBeInTheDocument();
      await expect(canvas.queryByRole('button', { name: /Apply/ })).toBeNull();
      await expect(
        canvas.queryByRole(UI.proposalDiscardButton.role, { name: UI.proposalDiscardButton.name }),
      ).toBeNull();
    });

    await step('N1: the only Undo is on the applied quick-write row', async () => {
      const rows = canvas.getAllByTestId(TID.proposalActionRow);
      await expect(
        within(rows[0]!).getAllByRole(UI.proposalUndoButton.role, {
          name: UI.proposalUndoButton.name,
        }),
      ).toHaveLength(1);
      await expect(
        within(rows[1]!).queryAllByRole(UI.proposalUndoButton.role, {
          name: UI.proposalUndoButton.name,
        }),
      ).toHaveLength(0);
    });
  },
});

/**
 * [REQ-ai-support-008.S2] The owner clicks `Undo` on an applied quick-write: the toast runs
 * `Undoing…` → `Undo finished`, the row becomes `Undone`, and its `Undo` button is gone.
 */
const undoRestores = panelStory({
  thread: makeThread({
    messages: makeMessages(),
    proposals: [
      makeProposal({
        mode: 'yolo',
        status: 'applied',
        actions: [makeAction({ status: 'applied' })],
      }),
    ],
  }),
  drive: async () => {
    fireEvent.click(
      await screen.findByRole(UI.proposalUndoButton.role, { name: UI.proposalUndoButton.name }),
    );
    await screen.findByText('Undo finished');
  },
});

export const UndoFinishedToasts = meta.story({
  name: '[REQ-ai-support-008.S2] Undo finished with toasts',
  tags: ['no-visual'],
  render: undoRestores.render,
  play: async ({ canvasElement, step }) => {
    await undoRestores.mount.settled();
    const canvas = within(canvasElement);
    const panel = undoRestores.mount.server();

    await step('M2: the Undo ran once and settled its toast to success', async () => {
      await expect(panel.calls.undo).toBe(1);
      const status = canvas.getByRole(UI.toastRegion.role);
      const toastItem = within(status).getByTestId(TID.toastItem);
      await expect(within(toastItem).getByText('Undo finished')).toBeInTheDocument();
      await expect(toastItem).toHaveAttribute('data-status', 'success');
    });

    await step('the row is Undone and its Undo button is removed', async () => {
      await expect(canvas.getByText('Undone')).toBeInTheDocument();
      await expect(
        canvas.queryAllByRole(UI.proposalUndoButton.role, { name: UI.proposalUndoButton.name }),
      ).toHaveLength(0);
    });

    await step('N2: an undone action is never offered for a second Undo', async () => {
      await expect(
        canvas.queryAllByRole(UI.proposalUndoButton.role, { name: UI.proposalUndoButton.name }),
      ).toHaveLength(0);
      await userEvent.click(canvas.getByRole('button', { name: 'Update channel' }));
      await expect(panel.calls.undo).toBe(1);
    });
  },
});

/**
 * [REQ-ai-support-001.S4] `Apply` held at the server: every panel control disables while the request
 * is in flight and the pending toast says what is happening.
 */
const applyPending = panelStory({
  thread: makeThread({ messages: makeMessages(), proposals: [makeProposal()] }),
  controls: { behaviour: { apply: 'hold' } },
  drive: async () => {
    fireEvent.click(
      await screen.findByRole(UI.proposalApplyButton(2).role, {
        name: UI.proposalApplyButton(2).name,
      }),
    );
    await screen.findByText('Applying…');
  },
});

export const ActionPendingDisabled = meta.story({
  name: '[REQ-ai-support-001.S4] Action pending disabled',
  render: applyPending.render,
  play: async ({ canvasElement, step }) => {
    await applyPending.mount.settled();
    const canvas = within(canvasElement);

    await step('M4: every panel control is disabled while Apply is in flight', async () => {
      await expect(
        canvas.getByRole(UI.proposalApplyButton(2).role, { name: UI.proposalApplyButton(2).name }),
      ).toBeDisabled();
      await expect(
        canvas.getByRole(UI.proposalDiscardButton.role, { name: UI.proposalDiscardButton.name }),
      ).toBeDisabled();
      await expect(
        canvas.getByRole(UI.assistantSendButton.role, { name: UI.assistantSendButton.name }),
      ).toBeDisabled();
      await expect(
        canvas.getByRole(UI.assistantProposeMode.role, { name: UI.assistantProposeMode.name }),
      ).toBeDisabled();
      await expect(
        canvas.getByRole(UI.assistantYoloMode.role, { name: UI.assistantYoloMode.name }),
      ).toBeDisabled();
      await expect(
        canvas.getByRole(UI.assistantComposer.role, { name: UI.assistantComposer.name }),
      ).toBeDisabled();
    });

    await step('the pending toast announces the Apply that is still in flight', async () => {
      const status = canvas.getByRole(UI.toastRegion.role);
      const toastItem = within(status).getByTestId(TID.toastItem);
      await expect(within(toastItem).getByText('Applying…')).toBeInTheDocument();
      await expect(toastItem).toHaveAttribute('data-status', 'pending');
    });

    await step('N2: the click sent exactly one Apply request', async () => {
      await expect(applyPending.mount.server().calls.apply).toBe(1);
    });
  },
});

/** The proposal the server holds after the owner's own edit: refused first, remainder skipped. */
const staleAfterOwnerEdit = makeProposal({
  status: 'stale',
  actions: [
    makeAction({ status: 'refused', reason: 'Changed since proposed' }),
    makeAction({
      id: 'act_2',
      order: 2,
      actionId: 'series.startPlan',
      label: 'Start series plan',
      kind: 'workflow',
      status: 'skipped',
      reason: 'Stopped after refused action',
    }),
  ],
});

/**
 * [REQ-ai-support-001.S4][REQ-ai-support-008.S2] Apply answers `CONFLICT` because the owner edited
 * the channel first: the error toast stays, the panel re-reads the thread, and the card renders the
 * server's `Stale` status and refusal reason instead of an optimistic `Applied`.
 */
const conflictApply = panelStory({
  thread: makeThread({ messages: makeMessages(), proposals: [makeProposal()] }),
  controls: {
    behaviour: { apply: 'reject' },
    failure: { apply: new Error('CONFLICT: Changed since proposed') },
  },
  drive: async (panel) => {
    fireEvent.click(
      await screen.findByRole(UI.proposalApplyButton(2).role, {
        name: UI.proposalApplyButton(2).name,
      }),
    );
    // The owner's edit landed before Apply, so the server's next read is the stale proposal.
    panel.server.setThread({ proposals: [staleAfterOwnerEdit] });
    await screen.findByText('Stale');
    await screen.findByText('Could not apply proposal: CONFLICT: Changed since proposed');
  },
});

export const ConflictApplyReReadsStale = meta.story({
  name: '[REQ-ai-support-001.S4][REQ-ai-support-008.S2] Conflict Apply re-reads stale',
  render: conflictApply.render,
  play: async ({ canvasElement, step }) => {
    await conflictApply.mount.settled();
    const canvas = within(canvasElement);
    const panel = conflictApply.mount.server();

    await step('the refused Apply is toasted and the error toast stays', async () => {
      const status = canvas.getByRole(UI.toastRegion.role);
      const toastItem = within(status).getByTestId(TID.toastItem);
      await expect(
        within(toastItem).getByText('Could not apply proposal: CONFLICT: Changed since proposed'),
      ).toBeInTheDocument();
      await expect(toastItem).toHaveAttribute('data-status', 'error');
    });

    await step('M4: the panel re-read the server instead of keeping optimistic state', async () => {
      await expect(panel.reads()).toBeGreaterThanOrEqual(2);
      await expect(canvas.getByText('Stale')).toBeInTheDocument();
      await expect(canvas.queryByText('Applied')).toBeNull();
    });

    await step(
      'the card shows the refusal and skipped remainder with no Apply or Discard left',
      async () => {
        await expect(canvas.getByText('Changed since proposed')).toBeInTheDocument();
        await expect(
          canvas.getByText('Skipped — Stopped after refused action'),
        ).toBeInTheDocument();
        await expect(canvas.queryByRole('button', { name: /Apply/ })).toBeNull();
        await expect(
          canvas.queryByRole(UI.proposalDiscardButton.role, { name: UI.proposalDiscardButton.name }),
        ).toBeNull();
        await expect(
          canvas.queryAllByRole(UI.proposalUndoButton.role, { name: UI.proposalUndoButton.name }),
        ).toHaveLength(0);
      },
    );
  },
});

/** The thread the server committed after the enqueue failure: a `failed` turn with its reason. */
const FAILED_ENQUEUE = 'Could not queue the turn: Redis down';

const failedTurnThread = makeThread({
  messages: [makeMessages()[0]!],
  activeTurn: {
    id: 'turn_failed_1',
    runId: 'run_failed_1',
    mode: 'propose',
    status: 'failed',
    understoodRequest: null,
    failedError: FAILED_ENQUEUE,
  },
});

/**
 * [REQ-ai-support-001.S5] `sendMessage` rejects after the server recorded a `failed` turn: the panel
 * toasts the error, re-reads `getThread`, and renders the server's `failed` turn and its reason.
 */
const failedEnqueue = panelStory({
  thread: makeThread({ messages: [] }),
  controls: {
    behaviour: { send: 'reject' },
    failure: { send: new Error(FAILED_ENQUEUE) },
  },
  drive: async (panel) => {
    const input = await screen.findByRole(UI.assistantComposer.role, {
      name: UI.assistantComposer.name,
    });
    panel.server.setThread(failedTurnThread);
    fireEvent.change(input, { target: { value: 'Update the description' } });
    fireEvent.click(
      screen.getByRole(UI.assistantSendButton.role, { name: UI.assistantSendButton.name }),
    );
    await screen.findByText('Failed');
  },
});

export const FailedEnqueueTurnBanner = meta.story({
  name: '[REQ-ai-support-001.S5] Failed enqueue turn banner',
  render: failedEnqueue.render,
  play: async ({ canvasElement, step }) => {
    await failedEnqueue.mount.settled();
    const canvas = within(canvasElement);
    const panel = failedEnqueue.mount.server();

    await step('M5: the failed turn error renders once in the transcript banner without a duplicate toast', async () => {
      await expect(panel.reads()).toBeGreaterThanOrEqual(2);
      const banner = canvas.getByTestId(TID.assistantFailedBanner);
      await expect(within(banner).getByText('Failed')).toBeInTheDocument();
      await expect(canvas.getByTestId(TID.assistantFailedError)).toHaveTextContent(FAILED_ENQUEUE);
      await expect(canvas.queryByTestId(TID.toastItem)).toBeNull();
      await expect(canvas.getAllByText(FAILED_ENQUEUE)).toHaveLength(1);
    });

    await step('N2: the failed turn never leaves the composer stuck disabled', async () => {
      await expect(
        canvas.getByRole(UI.assistantComposer.role, { name: UI.assistantComposer.name }),
      ).toBeEnabled();
      await expect(
        canvas.getByRole(UI.assistantSendButton.role, { name: UI.assistantSendButton.name }),
      ).toBeEnabled();
    });
  },
});

/**
 * [REQ-ai-support-008.S2] A YOLO turn completed: its card is `applied`, the quick-write row offers
 * `Undo`, the workflow row is `Running`, and neither `Apply` nor `Discard` remains.
 */
const yoloApplied = panelStory({
  thread: makeThread({
    messages: makeMessages(),
    proposals: [
      makeProposal({
        mode: 'yolo',
        status: 'applied',
        actions: [
          makeAction({ status: 'applied' }),
          makeAction({
            id: 'act_2',
            order: 2,
            actionId: 'series.startPlan',
            label: 'Start series plan',
            kind: 'workflow',
            status: 'running',
            runId: 'run_series_1',
          }),
        ],
      }),
    ],
  }),
  drive: async () => {
    fireEvent.click(
      await screen.findByRole(UI.assistantYoloMode.role, { name: UI.assistantYoloMode.name }),
    );
    await screen.findByText('Applied');
  },
});

export const YoloAppliedWithUndo = meta.story({
  name: '[REQ-ai-support-008.S2] YOLO applied card with undo',
  tags: ['no-visual'],
  render: yoloApplied.render,
  play: async ({ canvasElement, step }) => {
    await yoloApplied.mount.settled();
    const canvas = within(canvasElement);

    await step('M2: the panel shows YOLO as the selected mode', async () => {
      await expect(
        canvas.getByRole(UI.assistantYoloMode.role, { name: UI.assistantYoloMode.name }),
      ).toHaveAttribute('aria-pressed', 'true');
      await expect(localStorage.getItem('assistant-mode')).toBe('yolo');
    });

    await step(
      'the applied card offers Undo on the quick-write and Running on the workflow',
      async () => {
        await expect(canvas.getByText('Applied')).toBeInTheDocument();
        await expect(canvas.getByText('Running')).toBeInTheDocument();
        await expect(
          canvas.getAllByRole(UI.proposalUndoButton.role, { name: UI.proposalUndoButton.name }),
        ).toHaveLength(1);
        await expect(canvas.queryByRole('button', { name: /Apply/ })).toBeNull();
        await expect(
          canvas.queryByRole(UI.proposalDiscardButton.role, { name: UI.proposalDiscardButton.name }),
        ).toBeNull();
      },
    );

    await step('N1: Undo sits on the quick-write row only, never on the workflow row', async () => {
      const rows = canvas.getAllByTestId(TID.proposalActionRow);
      await expect(
        within(rows[0]!).getByRole(UI.proposalUndoButton.role, {
          name: UI.proposalUndoButton.name,
        }),
      ).toBeInTheDocument();
      await expect(rows[0]).toHaveTextContent('Update channel');
      await expect(rows[0]).not.toHaveTextContent('Start series plan');
    });
  },
});
