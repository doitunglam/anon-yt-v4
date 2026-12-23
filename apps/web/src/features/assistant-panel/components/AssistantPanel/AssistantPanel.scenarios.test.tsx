import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TID, UI } from '../../../../shared/ui';
import {
  createFakeAssistantServer,
  loadWebAssistantModules,
  type FakeAssistantThread,
  type FakeProposal,
} from '../../../../test/fake-assistant-server';
import { renderWithProviders } from '../../../../test/render';

function makeBaseProposal(overrides: Partial<FakeProposal> = {}): FakeProposal {
  return {
    id: 'prop_1',
    threadId: 'thr_1',
    turnId: 'turn_1',
    mode: 'propose',
    status: 'open',
    understoodRequest: {
      summary: 'Update Macro Watch description to focus on central bank liquidity',
      intent: 'channel.update',
      mode: 'propose',
      targetItem: { kind: 'channel', id: 'ch_1', title: 'Macro Watch' },
    },
    actions: [
      {
        id: 'act_1',
        proposalId: 'prop_1',
        order: 1,
        actionId: 'channel.update',
        label: 'Update channel',
        kind: 'quick-write',
        item: { kind: 'channel', id: 'ch_1', title: 'Macro Watch' },
        diff: [
          {
            field: 'description',
            before: 'Old description',
            after: 'Central bank liquidity explainer',
          },
        ],
        status: 'held',
        runId: null,
        reason: null,
      },
      {
        id: 'act_2',
        proposalId: 'prop_1',
        order: 2,
        actionId: 'series.startPlan',
        label: 'Start series plan',
        kind: 'workflow',
        item: { kind: 'series', id: 'se_1', title: 'Liquidity' },
        diff: [],
        status: 'held',
        runId: null,
        reason: null,
      },
    ],
    ...overrides,
  };
}

function makeBaseThread(overrides: Partial<FakeAssistantThread> = {}): FakeAssistantThread {
  return {
    id: 'thr_1',
    selection: { kind: 'channel', id: 'ch_1', title: 'Macro Watch' },
    activeTurn: null,
    messages: [
      {
        id: 'msg_1',
        role: 'owner',
        content: 'Update Macro Watch description to focus on central bank liquidity',
        understoodRequest: null,
      },
      {
        id: 'msg_2',
        role: 'assistant',
        content: 'I proposed updating the channel description and starting the series plan.',
        understoodRequest: {
          summary: 'Update Macro Watch description to focus on central bank liquidity',
          intent: 'channel.update',
          mode: 'propose',
          targetItem: { kind: 'channel', id: 'ch_1', title: 'Macro Watch' },
        },
      },
    ],
    proposals: [makeBaseProposal()],
    ...overrides,
  };
}

describe('AI Support Web UI scenarios (REQ-ai-support-001, 002.S2/S5, 003.S2, 008)', () => {
  it('[REQ-ai-support-001.S1] opening panel from an item pre-selects that item and fills the request', async () => {
    const { AskAssistantButton, AssistantPanel } = await loadWebAssistantModules();
    const server = createFakeAssistantServer(makeBaseThread({ proposals: [] }));

    renderWithProviders(
      <>
        <AskAssistantButton
          item={{ kind: 'channel', id: 'ch_1', title: 'Macro Watch' }}
          request="Draft outputs for Macro Watch"
        />
        <AssistantPanel api={server} threadId="thr_1" />
      </>,
    );

    fireEvent.click(screen.getByRole(UI.askAssistantButton.role, { name: UI.askAssistantButton.name }));
    await waitFor(() => {
      // Then: the single shared panel opens with `{ kind, id, title }` selected and the request
      // text prefilled in the composer.
      expect(screen.getByRole(UI.assistantPanel.role, { name: UI.assistantPanel.name })).toBeInTheDocument();
      expect(screen.getByText('Channel')).toBeInTheDocument();
      expect(screen.getByText('Macro Watch')).toBeInTheDocument();
      expect(screen.getByRole(UI.assistantComposer.role, { name: UI.assistantComposer.name })).toHaveValue(
        'Draft outputs for Macro Watch',
      );
    });
    // And: no second chat surface is mounted (one assistant panel, nothing else).
    expect(screen.getAllByRole(UI.assistantPanel.role, { name: UI.assistantPanel.name })).toHaveLength(1);
  });

  it('[REQ-ai-support-001.S2] mode toggle defaults to Propose, persists in localStorage, sends selected mode, and survives storage errors', async () => {
    const { AssistantPanel } = await loadWebAssistantModules();
    const server = createFakeAssistantServer(makeBaseThread({ proposals: [] }));

    localStorage.removeItem('assistant-mode');
    renderWithProviders(<AssistantPanel api={server} threadId="thr_1" open />);

    expect(
      screen.getByRole(UI.assistantProposeMode.role, { name: UI.assistantProposeMode.name }).getAttribute(
        'aria-pressed',
      ),
    ).toBe('true');
    fireEvent.click(screen.getByRole(UI.assistantYoloMode.role, { name: UI.assistantYoloMode.name }));
    expect(localStorage.getItem('assistant-mode')).toBe('yolo');

    const input = screen.getByRole(UI.assistantComposer.role, { name: UI.assistantComposer.name });
    fireEvent.change(input, { target: { value: 'Run in YOLO' } });
    fireEvent.click(screen.getByRole(UI.assistantSendButton.role, { name: UI.assistantSendButton.name }));
    await waitFor(() => {
      expect(server.sentMessages()[0]?.mode).toBe('yolo');
    });

    const getItemSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('Storage blocked');
    });
    try {
      renderWithProviders(<AssistantPanel api={server} threadId="thr_1" open />);
      expect(
        screen.getAllByRole(UI.assistantProposeMode.role, { name: UI.assistantProposeMode.name }).length,
      ).toBeGreaterThan(0);
    } finally {
      getItemSpy.mockRestore();
    }
  });

  it('[REQ-ai-support-001.S3] open proposal renders Proposed change badge on target item and opens assistant', async () => {
    const { ProposedBadge } = await loadWebAssistantModules();
    const onOpen = vi.fn();

    renderWithProviders(
      <ProposedBadge
        itemId="ch_1"
        proposals={[
          {
            proposalId: 'prop_1',
            threadId: 'thr_1',
            item: { kind: 'channel', id: 'ch_1', title: 'Macro Watch' },
            labels: ['Update channel'],
            actionCount: 1,
          },
        ]}
        onOpenInAssistant={onOpen}
      />,
    );

    expect(screen.getByText(/Proposed change/i)).toBeTruthy();
    expect(screen.getByText(/Update channel/i)).toBeTruthy();
    fireEvent.click(screen.getByRole(UI.openInAssistantButton.role, { name: UI.openInAssistantButton.name }));
    expect(onOpen).toHaveBeenCalledWith('thr_1');
  });

  it('[REQ-ai-support-001.S4] pending mutations disable all controls and CONFLICT re-reads server state', async () => {
    const { AssistantPanel } = await loadWebAssistantModules();
    const server = createFakeAssistantServer(makeBaseThread(), {
      applyDelayMs: 40,
      applyError: new Error('CONFLICT: Changed since proposed'),
    });

    renderWithProviders(<AssistantPanel api={server} threadId="thr_1" open />);
    const applyBtn = (await screen.findByRole(
      UI.proposalApplyButton(2).role,
      { name: UI.proposalApplyButton(2).name },
    )) as HTMLButtonElement;
    const discardBtn = screen.getByRole(UI.proposalDiscardButton.role, {
      name: UI.proposalDiscardButton.name,
    }) as HTMLButtonElement;
    const sendBtn = screen.getByRole(UI.assistantSendButton.role, {
      name: UI.assistantSendButton.name,
    }) as HTMLButtonElement;
    const proposeBtn = screen.getByRole(UI.assistantProposeMode.role, {
      name: UI.assistantProposeMode.name,
    }) as HTMLButtonElement;
    const yoloBtn = screen.getByRole(UI.assistantYoloMode.role, {
      name: UI.assistantYoloMode.name,
    }) as HTMLButtonElement;

    server.setThread({
      proposals: [
        makeBaseProposal({
          status: 'stale',
          actions: makeBaseProposal().actions.map((a, i) => ({
            ...a,
            status: i === 0 ? 'refused' : 'skipped',
            reason: i === 0 ? 'Changed since proposed' : 'Stopped after refused action',
          })),
        }),
      ],
    });

    fireEvent.click(applyBtn);
    expect(applyBtn.disabled).toBe(true);
    expect(discardBtn.disabled).toBe(true);
    expect(sendBtn.disabled).toBe(true);
    expect(proposeBtn.disabled).toBe(true);
    expect(yoloBtn.disabled).toBe(true);

    await waitFor(() => {
      expect(screen.getByRole(UI.toastRegion.role)).toHaveTextContent(
        'Could not apply proposal: CONFLICT: Changed since proposed',
      );
      expect(screen.getAllByText(/Changed since proposed/i).length).toBeGreaterThanOrEqual(2);
    });
  });

  it('[REQ-ai-support-001.S5] failed sendMessage enqueue re-reads server state and shows failed turn', async () => {
    const { AssistantPanel } = await loadWebAssistantModules();
    const server = createFakeAssistantServer(makeBaseThread({ proposals: [] }), {
      sendError: new Error('Could not queue the turn: Redis down'),
    });

    renderWithProviders(<AssistantPanel api={server} threadId="thr_1" open />);
    await waitFor(() =>
      expect(
        screen.getByRole(UI.assistantComposer.role, { name: UI.assistantComposer.name }),
      ).toBeInTheDocument(),
    );

    server.setThread({
      activeTurn: {
        id: 'turn_failed_1',
        runId: 'run_failed_1',
        mode: 'propose',
        status: 'failed',
        understoodRequest: null,
      },
    });

    fireEvent.change(screen.getByRole(UI.assistantComposer.role, { name: UI.assistantComposer.name }), {
      target: { value: 'Try to send' },
    });
    fireEvent.click(screen.getByRole(UI.assistantSendButton.role, { name: UI.assistantSendButton.name }));

    await waitFor(() => {
      // Then: the panel shows the error, re-reads `getThread`, and renders the server's `failed`
      // turn and error message instead of leaving the pre-send idle state.
      expect(
        screen.getByText('Could not send message: Could not queue the turn: Redis down'),
      ).toBeInTheDocument();
      // The panel re-read the thread: the server's `failed` turn is rendered, not a stale idle one.
      expect(screen.getByTestId(TID.assistantFailedBanner)).toHaveTextContent('Failed');
    });
  });

  it('[REQ-ai-support-002.S2] WebSocket disconnect reconnects with afterSeq without duplicates and ignores other runs', async () => {
    const { AssistantPanel } = await loadWebAssistantModules();
    const server = createFakeAssistantServer(
      makeBaseThread({
        activeTurn: {
          id: 'turn_live',
          runId: 'run_1',
          mode: 'propose',
          status: 'running',
          understoodRequest: null,
        },
        proposals: [],
      }),
    );

    renderWithProviders(<AssistantPanel api={server} threadId="thr_1" open />);
    await waitFor(() => expect(server.subscriptions().length).toBeGreaterThanOrEqual(1));

    const ts = '2026-11-30T12:00:01.000Z';
    server.pushEvent({
      type: 'message.delta',
      runId: 'run_1',
      seq: 2,
      traceId: 'tr_1',
      ts,
      delta: 'Hello ',
    });
    server.pushEvent({
      type: 'message.delta',
      runId: 'run_other',
      seq: 3,
      traceId: 'tr_other',
      ts,
      delta: 'WRONG_RUN_TEXT',
    });
    server.closeAllStreams();

    await waitFor(() => expect(server.subscriptions().length).toBeGreaterThanOrEqual(2));
    expect(server.subscriptions()[1]?.input.afterSeq).toBe(2);

    // Replayed duplicate seq 2 must not duplicate "Hello "
    server.pushEvent({
      type: 'message.delta',
      runId: 'run_1',
      seq: 2,
      traceId: 'tr_1',
      ts,
      delta: 'Hello ',
    });
    server.pushEvent({
      type: 'message.delta',
      runId: 'run_1',
      seq: 3,
      traceId: 'tr_1',
      ts,
      delta: 'world!',
    });

    await waitFor(() => {
      expect(screen.getByText(/Hello world!/i)).toBeTruthy();
      expect(screen.queryByText(/Hello Hello/i)).toBeNull();
      expect(screen.queryByText(/WRONG_RUN_TEXT/i)).toBeNull();
    });
  });

  it('[REQ-ai-support-002.S5] stream closing with zero events or failing a reconnect still reconnects with afterSeq', async () => {
    const { AssistantPanel } = await loadWebAssistantModules();
    const server = createFakeAssistantServer(
      makeBaseThread({
        activeTurn: {
          id: 'turn_empty_reconn',
          runId: 'run_1',
          mode: 'propose',
          status: 'running',
          understoodRequest: null,
        },
        proposals: [],
      }),
    );

    renderWithProviders(<AssistantPanel api={server} threadId="thr_1" open />);
    await waitFor(() => expect(server.subscriptions().length).toBeGreaterThanOrEqual(1));

    const ts = '2026-11-30T12:00:01.000Z';
    server.pushEvent({
      type: 'message.delta',
      runId: 'run_1',
      seq: 2,
      traceId: 'tr_1',
      ts,
      delta: 'Part 1 ',
    });
    server.closeAllStreams();

    // Wait for reconnect #1, then close it immediately with 0 events AND make reconnect #2 throw once
    await waitFor(() => expect(server.subscriptions().length).toBeGreaterThanOrEqual(2));
    expect(server.subscriptions()[1]?.input.afterSeq).toBe(2);
    server.failNextStream(new Error('Transient WS blip'));
    server.closeAllStreams();

    // Must still reconnect after both the empty stream and the thrown reconnect
    await waitFor(() => expect(server.subscriptions().length).toBeGreaterThanOrEqual(3), {
      timeout: 5_000,
    });
    expect(server.subscriptions()[2]?.input.afterSeq).toBe(2);

    server.pushEvent({
      type: 'message.delta',
      runId: 'run_1',
      seq: 3,
      traceId: 'tr_1',
      ts,
      delta: 'Part 2',
    });

    await waitFor(() => {
      expect(screen.getByText(/Part 1 Part 2/i)).toBeTruthy();
    });
  });

  it('[REQ-ai-support-003.S2] UI displays What it understood it was asked beside reply and proposal card', async () => {
    const { AssistantPanel } = await loadWebAssistantModules();
    const server = createFakeAssistantServer(makeBaseThread());

    renderWithProviders(<AssistantPanel api={server} threadId="thr_1" open />);

    await waitFor(() => {
      expect(screen.getAllByText(/What it understood it was asked/i).length).toBeGreaterThanOrEqual(1);
      expect(
        screen.getAllByText(/Update Macro Watch description to focus on central bank liquidity/i).length,
      ).toBeGreaterThanOrEqual(1);
    });
  });

  it('[REQ-ai-support-008.S1] open proposal card renders diffs, sole primary Apply button, Discard, and toasts', async () => {
    const { AssistantPanel } = await loadWebAssistantModules();
    const server = createFakeAssistantServer(makeBaseThread());

    renderWithProviders(<AssistantPanel api={server} threadId="thr_1" open />);

    expect(await screen.findByText(/2 changes/i)).toBeTruthy();
    expect(screen.queryByRole(UI.proposalUndoButton.role, { name: UI.proposalUndoButton.name })).toBeNull();
    const applyBtn = screen.getByRole(UI.proposalApplyButton(2).role, {
      name: UI.proposalApplyButton(2).name,
    });
    expect(
      screen.getByRole(UI.proposalDiscardButton.role, { name: UI.proposalDiscardButton.name }),
    ).toBeTruthy();

    fireEvent.click(applyBtn);
    await waitFor(() => {
      expect(screen.getByText(/Applied/i)).toBeTruthy();
    });
  });

  it('[REQ-ai-support-008.S2] applied, partially_applied, stale, and discarded cards render exact server outcomes', async () => {
    const { ProposalCard } = await loadWebAssistantModules();
    const onUndo = vi.fn(async () => {});

    const appliedProposal = makeBaseProposal({
      status: 'applied',
      actions: [
        { ...makeBaseProposal().actions[0]!, status: 'applied' },
        { ...makeBaseProposal().actions[1]!, status: 'running', runId: 'run_series_1' },
      ],
    });

    const { rerender } = renderWithProviders(
      <ProposalCard
        proposal={appliedProposal}
        onApply={vi.fn()}
        onDiscard={vi.fn()}
        onUndo={onUndo}
      />,
    );

    const undoButtons = screen.getAllByRole(UI.proposalUndoButton.role, {
      name: UI.proposalUndoButton.name,
    });
    expect(undoButtons).toHaveLength(1);
    expect(screen.getByText(/Running/i)).toBeTruthy();
    fireEvent.click(undoButtons[0]!);
    await waitFor(() => expect(onUndo).toHaveBeenCalledWith('act_1'));

    const partiallyAppliedProposal = makeBaseProposal({
      status: 'partially_applied',
      actions: [
        { ...makeBaseProposal().actions[0]!, status: 'applied' },
        {
          ...makeBaseProposal().actions[1]!,
          id: 'act_2',
          status: 'refused',
          reason: 'Changed since proposed',
        },
        {
          ...makeBaseProposal().actions[1]!,
          id: 'act_3',
          order: 3,
          status: 'skipped',
          reason: 'Stopped after refused action',
        },
      ],
    });
    rerender(
      <ProposalCard
        proposal={partiallyAppliedProposal}
        onApply={vi.fn()}
        onDiscard={vi.fn()}
        onUndo={onUndo}
      />,
    );
    expect(
      screen.getAllByRole(UI.proposalUndoButton.role, { name: UI.proposalUndoButton.name }),
    ).toHaveLength(1);
    expect(screen.getByText(/Changed since proposed/i)).toBeTruthy();
    expect(screen.getByText(/Skipped/i)).toBeTruthy();

    const staleProposal = makeBaseProposal({
      status: 'stale',
      actions: [
        {
          ...makeBaseProposal().actions[0]!,
          status: 'refused',
          reason: 'Changed since proposed',
        },
      ],
    });
    rerender(
      <ProposalCard
        proposal={staleProposal}
        onApply={vi.fn()}
        onDiscard={vi.fn()}
        onUndo={onUndo}
      />,
    );
    expect(screen.queryByRole(UI.proposalUndoButton.role, { name: UI.proposalUndoButton.name })).toBeNull();
    expect(screen.getByText(/Changed since proposed/i)).toBeTruthy();

    rerender(
      <ProposalCard
        proposal={makeBaseProposal({ status: 'discarded', actions: [] })}
        onApply={vi.fn()}
        onDiscard={vi.fn()}
        onUndo={onUndo}
      />,
    );
    expect(screen.queryByRole(UI.proposalUndoButton.role, { name: UI.proposalUndoButton.name })).toBeNull();
    expect(screen.getByText(/Discarded/i)).toBeTruthy();
  });

  it('[REQ-ai-support-001.S5] persisted failed turn error renders once in the transcript without duplicating in a toast', async () => {
    const { AssistantPanel } = await loadWebAssistantModules();
    const server = createFakeAssistantServer(makeBaseThread({ proposals: [] }), {
      sendError: new Error('Could not queue the turn: Redis down'),
    });

    renderWithProviders(<AssistantPanel api={server} threadId="thr_1" open />);
    await waitFor(() =>
      expect(
        screen.getByRole(UI.assistantComposer.role, { name: UI.assistantComposer.name }),
      ).toBeInTheDocument(),
    );

    server.setThread({
      activeTurn: {
        id: 'turn_failed_1',
        runId: 'run_failed_1',
        mode: 'propose',
        status: 'failed',
        understoodRequest: null,
        failedError: 'Could not queue the turn: Redis down',
      },
    });

    fireEvent.change(screen.getByRole(UI.assistantComposer.role, { name: UI.assistantComposer.name }), {
      target: { value: 'Try to send' },
    });
    fireEvent.click(screen.getByRole(UI.assistantSendButton.role, { name: UI.assistantSendButton.name }));

    await waitFor(() => {
      expect(screen.getAllByText('Could not queue the turn: Redis down')).toHaveLength(1);
      expect(screen.getByTestId(TID.assistantFailedError)).toHaveTextContent(
        'Could not queue the turn: Redis down',
      );
      expect(screen.queryByTestId(TID.toastItem)).toBeNull();
    });
  });

  it('[REQ-ai-support-001.S4] a stale Apply response settles as a persistent error toast, replaces the card, and re-reads the thread', async () => {
    const { AssistantPanel } = await loadWebAssistantModules();
    const staleProposal = makeBaseProposal({
      status: 'stale',
      actions: [
        {
          ...makeBaseProposal().actions[0]!,
          status: 'refused',
          reason: 'Changed since proposed',
        },
        {
          ...makeBaseProposal().actions[1]!,
          status: 'skipped',
          reason: 'Stopped after refused action',
        },
      ],
    });
    const baseServer = createFakeAssistantServer(makeBaseThread());
    let reads = 0;
    const api = {
      ...baseServer,
      getThread: async (input: { threadId: string }) => {
        reads += 1;
        return baseServer.getThread(input);
      },
      applyProposal: async () => {
        baseServer.setThread({ proposals: [staleProposal] });
        return { proposal: staleProposal };
      },
    };

    renderWithProviders(<AssistantPanel api={api} threadId="thr_1" open />);
    const applyBtn = await screen.findByRole(UI.proposalApplyButton(2).role, {
      name: UI.proposalApplyButton(2).name,
    });
    const initialReads = reads;

    fireEvent.click(applyBtn);

    await waitFor(() => {
      const toast = screen.getByTestId(TID.toastItem);
      expect(toast).toHaveAttribute('data-status', 'error');
      expect(toast).toHaveTextContent('Could not apply proposal: Changed since proposed');
      expect(screen.queryByTestId(TID.toastAutoCloseProgress)).toBeNull();
    });
    expect(screen.getByText('Stale')).toBeInTheDocument();
    await waitFor(() => expect(reads).toBeGreaterThan(initialReads));
  });

  it('[REQ-ai-support-008.S2] a partially_applied Apply response keeps the success toast', async () => {
    const { AssistantPanel } = await loadWebAssistantModules();
    const partialProposal = makeBaseProposal({
      status: 'partially_applied',
      actions: [
        { ...makeBaseProposal().actions[0]!, status: 'applied' },
        {
          ...makeBaseProposal().actions[1]!,
          status: 'refused',
          reason: 'Changed since proposed',
        },
      ],
    });
    const baseServer = createFakeAssistantServer(makeBaseThread());
    const api = {
      ...baseServer,
      applyProposal: async () => {
        baseServer.setThread({ proposals: [partialProposal] });
        return { proposal: partialProposal };
      },
    };

    renderWithProviders(<AssistantPanel api={api} threadId="thr_1" open />);
    const applyBtn = await screen.findByRole(UI.proposalApplyButton(2).role, {
      name: UI.proposalApplyButton(2).name,
    });

    fireEvent.click(applyBtn);

    await waitFor(() => {
      const toast = screen.getByTestId(TID.toastItem);
      expect(toast).toHaveAttribute('data-status', 'success');
      expect(toast).toHaveTextContent('Apply finished');
    });
  });

  it('[REQ-ai-support-001.S5] thrown assistant mutation errors use Could not <verb> <object>: <reason>', async () => {
    const { AssistantPanel } = await loadWebAssistantModules();
    const appliedProposal = makeBaseProposal({
      id: 'prop_2',
      status: 'applied',
      actions: [{ ...makeBaseProposal().actions[0]!, status: 'applied' }],
    });
    const baseServer = createFakeAssistantServer(
      makeBaseThread({ proposals: [makeBaseProposal(), appliedProposal] }),
      {
        sendError: new Error('Queue offline'),
        applyError: new Error('Proposal locked'),
        discardError: new Error('Already closed'),
        undoError: new Error('Changed since applied'),
      },
    );

    renderWithProviders(<AssistantPanel api={baseServer} threadId="thr_1" open />);
    const composer = await screen.findByRole(UI.assistantComposer.role, {
      name: UI.assistantComposer.name,
    });

    fireEvent.change(composer, { target: { value: 'Hello' } });
    fireEvent.click(
      screen.getByRole(UI.assistantSendButton.role, { name: UI.assistantSendButton.name }),
    );
    await waitFor(() =>
      expect(screen.getByRole(UI.toastRegion.role)).toHaveTextContent(
        'Could not send message: Queue offline',
      ),
    );

    fireEvent.click(
      screen.getByRole(UI.proposalApplyButton(2).role, { name: UI.proposalApplyButton(2).name }),
    );
    await waitFor(() =>
      expect(screen.getByRole(UI.toastRegion.role)).toHaveTextContent(
        'Could not apply proposal: Proposal locked',
      ),
    );

    fireEvent.click(
      screen.getByRole(UI.proposalDiscardButton.role, { name: UI.proposalDiscardButton.name }),
    );
    await waitFor(() =>
      expect(screen.getByRole(UI.toastRegion.role)).toHaveTextContent(
        'Could not discard proposal: Already closed',
      ),
    );

    fireEvent.click(
      screen.getByRole(UI.proposalUndoButton.role, { name: UI.proposalUndoButton.name }),
    );
    await waitFor(() =>
      expect(screen.getByRole(UI.toastRegion.role)).toHaveTextContent(
        'Could not undo change: Changed since applied',
      ),
    );
  });
});
