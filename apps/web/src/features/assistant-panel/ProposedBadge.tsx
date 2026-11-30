import type { OpenProposalSummaryValue } from './ProposedBadge.types';

/**
 * `ProposedBadge` renders `"Proposed change"` on an item with an open proposal, its pending
 * action labels, and an `"Open in assistant"` action (REQ-ai-support-001 M3).
 */

export interface ProposedBadgeProps {
  itemId: string;
  proposals: OpenProposalSummaryValue[];
  onOpenInAssistant: (threadId: string) => void;
}

export function ProposedBadge({ itemId, proposals, onOpenInAssistant }: ProposedBadgeProps) {
  const matching = proposals.filter((proposal) => proposal.item.id === itemId);
  if (matching.length === 0) return null;

  return (
    <span className="proposed-badge">
      <span className="proposed-badge__label">Proposed change</span>
      <ul className="proposed-badge__labels">
        {matching.flatMap((proposal) =>
          proposal.labels.map((label) => (
            <li key={`${proposal.proposalId}-${label}`}>{label}</li>
          )),
        )}
      </ul>
      {matching.map((proposal) => (
        <button
          key={proposal.proposalId}
          type="button"
          className="proposed-badge__open"
          onClick={() => onOpenInAssistant(proposal.threadId)}
        >
          Open in assistant
        </button>
      ))}
    </span>
  );
}
