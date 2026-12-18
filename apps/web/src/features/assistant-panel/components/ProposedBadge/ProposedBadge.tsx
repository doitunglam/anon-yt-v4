import { Badge, Button, Group, Paper, Text } from '@mantine/core';
import { TID, UI } from '../../../../shared/ui';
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
    <Paper withBorder radius="sm" p="sm" data-testid={TID.proposedBadge}>
      <Group gap="sm" wrap="wrap" align="center">
        <Badge variant="light" color="cobalt" tt="none">
          Proposed change
        </Badge>
        <Group gap="xs" wrap="wrap" align="center">
          {matching.flatMap((proposal) =>
            proposal.labels.map((label) => (
              <Text key={`${proposal.proposalId}-${label}`} size="sm" data-testid={TID.proposedBadgeLabel}>
                {label}
              </Text>
            )),
          )}
        </Group>
        {matching.map((proposal) => (
          <Button
            key={proposal.proposalId}
            variant="light"
            mih={{ base: 44, sm: 'auto' }}
            onClick={() => onOpenInAssistant(proposal.threadId)}
          >
            {UI.openInAssistantButton.name}
          </Button>
        ))}
      </Group>
    </Paper>
  );
}
