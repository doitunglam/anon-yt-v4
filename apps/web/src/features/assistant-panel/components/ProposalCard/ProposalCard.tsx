import { useState } from 'react';
import {
  Badge,
  Button,
  Code,
  Collapse,
  Group,
  Paper,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import { TID, UI } from '../../../../shared/ui';
import type { ProposalActionValue, ProposalValue } from '../../model/types';

/**
 * `ProposalCard` — one component for both Propose and YOLO cards (REQ-ai-support-008).
 *
 * An `open` card shows `"{n} changes"`, one row per action with its diff (or the workflow start),
 * the panel's sole primary `Apply ({n})`, and a subtle `Discard`. Applied / partially applied /
 * stale cards show the exact per-row server outcome; `Undo` appears only on applied quick-writes.
 * A discarded card says `"Discarded"`.
 */

export interface ProposalCardProps {
  proposal: ProposalValue;
  onApply: (proposalId: string) => void;
  onDiscard: (proposalId: string) => void;
  onUndo: (actionId: string) => void;
  /** Disable every control while a panel mutation is pending. */
  disabled?: boolean;
}

function actionStatusLabel(action: ProposalActionValue): string {
  switch (action.status) {
    case 'applied':
      return 'Applied';
    case 'running':
      return 'Running';
    case 'undone':
      return 'Undone';
    case 'refused':
      return action.reason ?? 'Refused';
    case 'skipped':
      return action.reason ? `Skipped — ${action.reason}` : 'Skipped';
    case 'discarded':
      return 'Discarded';
    case 'held':
      return 'Proposed';
  }
}

function actionStatusColor(status: ProposalActionValue['status']): string | undefined {
  switch (status) {
    case 'applied':
      return 'var(--mantine-color-success)';
    case 'refused':
      return 'var(--mantine-color-error)';
    case 'discarded':
    case 'undone':
    case 'skipped':
      return 'dimmed';
    case 'running':
    case 'held':
      return undefined;
  }
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'string') return value;
  return JSON.stringify(value);
}

function DiffRow({ diff }: { diff: ProposalActionValue['diff'] }) {
  if (diff.length === 0) return null;
  return (
    <Stack gap="xs">
      {diff.map((row) => (
        <Group key={row.field} gap="xs" wrap="wrap" align="baseline" data-testid={TID.proposalDiffRow}>
          <Code>{row.field}</Code>
          <Text size="xs" c="dimmed">
            {formatValue(row.before)}
          </Text>
          <Text size="xs" c="dimmed" aria-hidden="true">
            →
          </Text>
          <Text size="xs" fw={500}>
            {formatValue(row.after)}
          </Text>
        </Group>
      ))}
    </Stack>
  );
}

export function ProposalCard({
  proposal,
  onApply,
  onDiscard,
  onUndo,
  disabled = false,
}: ProposalCardProps) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const isOpen = proposal.status === 'open';
  const heldCount = proposal.actions.filter((action) => action.status === 'held').length;
  const changesCount = isOpen ? heldCount : proposal.actions.length;

  const toggle = (actionId: string) => {
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(actionId)) next.delete(actionId);
      else next.add(actionId);
      return next;
    });
  };

  return (
    <Paper
      component="section"
      aria-label={UI.proposalCardRegion.name}
      withBorder
      radius="md"
      p="md"
      data-testid={TID.proposalCard}
    >
      <Stack gap="sm">
        <Group justify="space-between" align="center" gap="xs" wrap="wrap">
          <Title order={3}>
            {proposal.status === 'discarded' ? 'Discarded' : `${changesCount} changes`}
          </Title>
          {proposal.status === 'partially_applied' && (
            <Badge variant="light" color="yellow" tt="none">
              Partially applied
            </Badge>
          )}
          {proposal.status === 'stale' && (
            <Badge variant="light" color="red" tt="none">
              Stale
            </Badge>
          )}
        </Group>

        <Paper withBorder radius="sm" p="sm" data-testid={TID.proposalUnderstood}>
          <Stack gap={4}>
            <Text size="xs" c="dimmed" fw={500}>
              What it understood it was asked
            </Text>
            <Text size="sm" data-testid={TID.proposalUnderstoodSummary}>
              {proposal.understoodRequest.summary}
            </Text>
          </Stack>
        </Paper>

        <Stack gap="sm">
          {proposal.actions.map((action) => {
            const canUndo = action.status === 'applied' && action.kind === 'quick-write';
            const isExpanded = expanded.has(action.id);
            return (
              <Paper key={action.id} withBorder radius="sm" p="sm" data-testid={TID.proposalActionRow}>
                <Stack gap="xs">
                  <Group justify="space-between" align="center" gap="sm" wrap="wrap">
                    <Button
                      variant="subtle"
                      mih={{ base: 44, sm: 'auto' }}
                      aria-expanded={isExpanded}
                      onClick={() => toggle(action.id)}
                    >
                      {action.label}
                    </Button>
                    <Text size="sm" fw={500}>
                      {action.item.title}
                    </Text>
                    <Text
                      size="xs"
                      fw={600}
                      c={actionStatusColor(action.status)}
                      data-testid={TID.proposalActionStatus}
                      data-status={action.status}
                    >
                      {action.kind === 'workflow' && action.status === 'held'
                        ? `Starts ${action.actionId} on ${action.item.title}`
                        : actionStatusLabel(action)}
                    </Text>
                    {canUndo && (
                      <Button
                        variant="subtle"
                        mih={{ base: 44, sm: 'auto' }}
                        disabled={disabled}
                        onClick={() => onUndo(action.id)}
                      >
                        {UI.proposalUndoButton.name}
                      </Button>
                    )}
                  </Group>
                  <Collapse expanded={isExpanded} keepMounted={false} transitionDuration={0}>
                    <DiffRow diff={action.diff} />
                  </Collapse>
                </Stack>
              </Paper>
            );
          })}
        </Stack>

        {isOpen && (
          <Group gap="sm" wrap="wrap">
            <Button
              variant="filled"
              mih={{ base: 44, sm: 'auto' }}
              disabled={disabled}
              onClick={() => onApply(proposal.id)}
            >
              {UI.proposalApplyButton(heldCount).name}
            </Button>
            <Button
              variant="subtle"
              mih={{ base: 44, sm: 'auto' }}
              disabled={disabled}
              onClick={() => onDiscard(proposal.id)}
            >
              {UI.proposalDiscardButton.name}
            </Button>
          </Group>
        )}
      </Stack>
    </Paper>
  );
}
