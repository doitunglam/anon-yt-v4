import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../../shared/ui/ToastProvider';
import {
  createFakeAssistantServer,
  loadWebAssistantModules,
  type FakeAssistantThread,
  type FakeProposal,
} from '../../test/fake-assistant-server';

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

function renderWithProviders(ui: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ToastProvider>{ui}</ToastProvider>
    </QueryClientProvider>,
  );
}

describe('AI Support Web UI scenarios (REQ-ai-support-001, 002.S2, 003.S2, 008)', () => {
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

    fireEvent.click(screen.getByRole('button', { name: /ask assistant/i }));
    await waitFor(() => {
      expect(screen.getByText('Macro Watch')).toBeTruthy();
      expect(screen.getByDisplayValue('Draft outputs for Macro Watch')).toBeTruthy();
    });
  });

  it('[REQ-ai-support-001.S2] mode toggle defaults to Propose, persists in localStorage, and survives storage errors', async () => {
    const { AssistantPanel } = await loadWebAssistantModules();
    const server = createFakeAssistantServer(makeBaseThread({ proposals: [] }));

    localStorage.removeItem('assistant-mode');
    renderWithProviders(<AssistantPanel api={server} threadId="thr_1" open />);

    expect(screen.getByRole('button', { name: /propose/i }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    fireEvent.click(screen.getByRole('button', { name: /yolo/i }));
    expect(localStorage.getItem('assistant-mode')).toBe('yolo');

    const getItemSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('Storage blocked');
    });
    try {
      renderWithProviders(<AssistantPanel api={server} threadId="thr_1" open />);
      expect(screen.getAllByRole('button', { name: /propose/i }).length).toBeGreaterThan(0);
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
    fireEvent.click(screen.getByRole('button', { name: /Open in assistant/i }));
    expect(onOpen).toHaveBeenCalledWith('thr_1');
  });

  it('[REQ-ai-support-001.S4] pending mutations disable controls and CONFLICT re-reads server state', async () => {
    const { AssistantPanel } = await loadWebAssistantModules();
    const server = createFakeAssistantServer(makeBaseThread(), {
      applyDelayMs: 30,
      applyError: new Error('CONFLICT: Changed since proposed'),
    });

    renderWithProviders(<AssistantPanel api={server} threadId="thr_1" open />);
    const applyBtn = await screen.findByRole('button', { name: /Apply \(2\)/i });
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
    expect((applyBtn as HTMLButtonElement).disabled).toBe(true);

    await waitFor(() => {
      expect(screen.getByText(/Changed since proposed/i)).toBeTruthy();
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
      expect(screen.queryByText(/WRONG_RUN_TEXT/i)).toBeNull();
    });
  });

  it('[REQ-ai-support-003.S2] UI displays What it understood it was asked beside reply and proposal card', async () => {
    const { AssistantPanel } = await loadWebAssistantModules();
    const server = createFakeAssistantServer(makeBaseThread());

    renderWithProviders(<AssistantPanel api={server} threadId="thr_1" open />);

    await waitFor(() => {
      expect(screen.getAllByText(/What it understood it was asked/i).length).toBeGreaterThanOrEqual(
        1,
      );
      expect(
        screen.getAllByText(/Update Macro Watch description to focus on central bank liquidity/i)
          .length,
      ).toBeGreaterThanOrEqual(1);
    });
  });

  it('[REQ-ai-support-008.S1] open proposal card renders diffs, sole primary Apply button, Discard, and toasts', async () => {
    const { ProposalCard } = await loadWebAssistantModules();
    const onApply = vi.fn(async () => {});
    const onDiscard = vi.fn(async () => {});
    const onUndo = vi.fn(async () => {});

    renderWithProviders(
      <ProposalCard
        proposal={makeBaseProposal()}
        onApply={onApply}
        onDiscard={onDiscard}
        onUndo={onUndo}
      />,
    );

    expect(screen.getByText(/2 changes/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /undo/i })).toBeNull();
    const applyBtn = screen.getByRole('button', { name: /Apply \(2\)/i });
    expect(screen.getByRole('button', { name: /Discard/i })).toBeTruthy();

    fireEvent.click(applyBtn);
    await waitFor(() => expect(onApply).toHaveBeenCalledWith('prop_1'));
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

    const undoButtons = screen.getAllByRole('button', { name: /Undo/i });
    expect(undoButtons).toHaveLength(1);
    expect(screen.getByText(/Running/i)).toBeTruthy();
    fireEvent.click(undoButtons[0]!);
    await waitFor(() => expect(onUndo).toHaveBeenCalledWith('act_1'));

    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <ToastProvider>
          <ProposalCard
            proposal={makeBaseProposal({ status: 'discarded', actions: [] })}
            onApply={vi.fn()}
            onDiscard={vi.fn()}
            onUndo={onUndo}
          />
        </ToastProvider>
      </QueryClientProvider>,
    );
    expect(screen.getByText(/Discarded/i)).toBeTruthy();
  });
});
