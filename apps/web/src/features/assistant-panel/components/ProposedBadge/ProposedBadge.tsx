import { Badge, Button, Divider, Group, List, Paper, Stack } from '@mantine/core';
import { TID, UI } from '../../../../shared/ui';
import type { OpenProposalSummaryValue } from './ProposedBadge.types';

/**
 * `ProposedBadge` renders `"Proposed change"` on an item with an open proposal, its pending
 * action labels as a list with separators, and a uniquely named `"Open in assistant"` control per
 * proposal (REQ-ai-support-001 M3).
 */

export interface ProposedBadgeProps {
  itemId: string;
  proposals: OpenProposalSummaryValue[];
  onOpenInAssistant: (threadId: string) => void;
}

export function ProposedBadge({ itemId, proposals, onOpenInAssistant }: ProposedBadgeProps) {
  const matching = proposals.filter((proposal) => proposal.item.id === itemId);
  if (matching.length === 0) return null;

  const summaryCounts = new Map<string, number>();
  const summaries = matching.map((proposal) => {
    const base = proposal.labels.join(', ') || proposal.proposalId;
    const seen = (summaryCounts.get(base) ?? 0) + 1;
    summaryCounts.set(base, seen);
    return { base, seen };
  });

  return (
    <Paper withBorder radius="sm" p="sm" data-testid={TID.proposedBadge}>
      <Stack gap="xs">
        <Group gap="xs" align="center">
          <Badge variant="light" color="cobalt" tt="none">
            Proposed change
          </Badge>
        </Group>

        <Stack role="list" gap="xs">
          {matching.map((proposal, index) => {
            const meta = summaries[index]!;
            const isDuplicateSummary = (summaryCounts.get(meta.base) ?? 0) > 1;
            const summaryLabel = isDuplicateSummary ? `${meta.base} (${meta.seen})` : meta.base;
            const buttonLabel =
              matching.length === 1
                ? UI.openInAssistantButton.name
                : UI.openInAssistantForButton(summaryLabel).name;

            return (
              <Stack key={proposal.proposalId} role="listitem" gap="xs">
                {index > 0 && <Divider />}
                <Group justify="space-between" align="center" gap="sm" wrap="wrap" miw={0}>
                  <List size="sm" spacing={2} miw={0}>
                    {proposal.labels.map((label, labelIndex) => (
                      <List.Item
                        key={`${proposal.proposalId}-${labelIndex}-${label}`}
                        data-testid={TID.proposedBadgeLabel}
                      >
                        {label}
                      </List.Item>
                    ))}
                  </List>
                  <Button
                    variant="light"
                    mih={{ base: 44, sm: 'auto' }}
                    aria-label={buttonLabel}
                    onClick={() => onOpenInAssistant(proposal.threadId)}
                  >
                    {UI.openInAssistantButton.name}
                  </Button>
                </Group>
              </Stack>
            );
          })}
        </Stack>
      </Stack>
    </Paper>
  );
}
