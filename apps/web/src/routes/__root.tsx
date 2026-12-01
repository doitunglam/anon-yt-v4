import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { createRootRoute, Link, Outlet } from '@tanstack/react-router';
import {
  openAssistant,
  AssistantPanel,
  useAssistantUi,
} from '../features/assistant-panel/AssistantPanel';
import { AskAssistantButton } from '../features/assistant-panel/AskAssistantButton';
import { ProposedBadge } from '../features/assistant-panel/ProposedBadge';
import type { OpenProposalSummaryValue } from '../features/assistant-panel/ProposedBadge.types';
import type { AssistantApi } from '../features/assistant-panel/types';
import { assistantStreamPort, useApi } from '../shared/api';
import { useCurrentAssistantItem } from '../shared/assistant/item-registry';

export const Route = createRootRoute({
  component: RootLayout,
});

/**
 * The panel's port over the contract client: HTTP procedures as-is, and `assistant.stream` on the
 * one oRPC WebSocket (REQ-ai-support-002 M2, N1). The clients speak oRPC's inferred types; the
 * panel only needs the subset in `AssistantApi`.
 *
 * The port is memoized on the client: the panel's thread read re-runs whenever its `api` identity
 * changes, so a fresh object per render would re-read the server in a loop.
 */
function useAssistantApi(): AssistantApi {
  const { client } = useApi();
  return useMemo<AssistantApi>(
    () =>
      ({
        getThread: (input) => client.assistant.getThread(input),
        sendMessage: (input) => client.assistant.sendMessage(input),
        cancelTurn: (input) => client.assistant.cancelTurn(input),
        steerTurn: (input) => client.assistant.steerTurn(input),
        applyProposal: (input) => client.assistant.applyProposal(input),
        discardProposal: (input) => client.assistant.discardProposal(input),
        undoAction: (input) => client.assistant.undoAction(input),
        stream: (input, options) => assistantStreamPort.stream(input, options),
      }) as AssistantApi,
    [client],
  );
}

function RootLayout() {
  const { client } = useApi();
  const api = useAssistantApi();
  const item = useCurrentAssistantItem();
  // A docked panel takes real space: the page and its toasts move aside instead of hiding under it.
  const assistantOpen = useAssistantUi().open;

  // The badge renders the server's open proposals for this item, never a client-side guess
  // (REQ-ai-support-001 M3). The panel invalidates this key after every mutation.
  const kind = item?.kind;
  const id = item?.id;
  const openProposals = useQuery({
    queryKey: ['assistant', 'open-proposals', kind, id],
    queryFn: () => client.assistant.listOpenProposals({ itemKind: kind, itemId: id }),
    enabled: kind !== undefined && id !== undefined,
  });

  const summaries: OpenProposalSummaryValue[] = (openProposals.data?.proposals ?? []).map(
    (proposal) => ({
      proposalId: proposal.proposalId,
      threadId: proposal.threadId,
      item: proposal.item,
      labels: proposal.labels,
      actionCount: proposal.actionCount,
    }),
  );

  return (
    <div className={assistantOpen ? 'app-shell app-shell--assistant-open' : 'app-shell'}>
      <header className="app-header">
        <div className="app-header__inner">
          <Link to="/" className="app-brand">
            All-in-One Studio
          </Link>
          <nav className="app-nav" aria-label="Primary navigation">
            <Link to="/channels" className="app-nav__link">
              Channels
            </Link>
            <Link to="/playbook" className="app-nav__link">
              Playbook
            </Link>
            <Link to="/settings" className="app-nav__link">
              Settings
            </Link>
            <Link to="/" className="app-nav__link">
              Jobs
            </Link>
          </nav>
        </div>
      </header>
      <main className="app-main">
        {/* The one entry point every item page offers into the shared panel (M1, N1). */}
        {item !== null && (
          <div className="app-item-actions">
            <AskAssistantButton item={item} request={item.request} />
            <ProposedBadge
              itemId={item.id}
              proposals={summaries}
              onOpenInAssistant={(threadId) => openAssistant(item, '', threadId)}
            />
          </div>
        )}
        <Outlet />
      </main>
      {/* One assistant panel for every item page (REQ-ai-support-001 M1, N1). */}
      <AssistantPanel api={api} threadId="assistant" />
    </div>
  );
}
