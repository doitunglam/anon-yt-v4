import { useState } from 'react';
import {
  Box,
  Button,
  Card,
  Collapse,
  Divider,
  Group,
  Stack,
  Text,
  Title,
  UnstyledButton,
} from '@mantine/core';
import { StatusPill, TID, UI, plural } from '../../../../shared/ui';
import {
  PROPOSAL_ACTION_STATUS_LABELS,
  PROPOSAL_STATUS_LABELS,
  diffFieldLabel,
  workflowStepLabel,
} from '../../model/labels';
import type { AssistantItemRefValue, ProposalActionValue, ProposalValue } from '../../model/types';
import classes from './ProposalCard.module.css';

/**
 * `ProposalCard` — one component for both Propose and YOLO cards (REQ-ai-support-008).
 *
 * An `open` card shows `"{n} changes"`, one divider-separated row per action with its diff (or
 * the workflow start), the panel's sole primary `Apply ({n})`, and a subtle `Discard`. Applied /
 * partially applied / stale cards show the exact per-row server outcome using the shared
 * `StatusPill` primitive; `Undo` sits beside the status on applied quick-writes. A discarded card
 * says `"Discarded"`.
 */

export interface ProposalCardProps {
  proposal: ProposalValue;
  onApply: (proposalId: string) => void;
  onDiscard: (proposalId: string) => void;
  onUndo: (actionId: string) => void;
  /** Disable every control while a panel mutation is pending. */
  disabled?: boolean;
  /** Owner-defined custom attribute labels (`key -> label`) for diff rows. */
  fieldLabels?: Record<string, string>;
}

function actionStatusLabel(action: ProposalActionValue): string {
  switch (action.status) {
    case 'refused':
      return action.reason ?? PROPOSAL_ACTION_STATUS_LABELS.refused;
    case 'skipped':
      return action.reason
        ? `${PROPOSAL_ACTION_STATUS_LABELS.skipped} — ${action.reason}`
        : PROPOSAL_ACTION_STATUS_LABELS.skipped;
    case 'applied':
    case 'running':
    case 'undone':
    case 'discarded':
    case 'held':
      return PROPOSAL_ACTION_STATUS_LABELS[action.status];
  }
}

function actionStatusColor(status: ProposalActionValue['status']): string {
  switch (status) {
    case 'applied':
      return 'teal';
    case 'running':
      return 'cobalt';
    case 'held':
      return 'yellow';
    case 'refused':
      return 'red';
    case 'discarded':
    case 'undone':
    case 'skipped':
      return 'gray';
  }
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'string') return value;
  return JSON.stringify(value);
}

function DiffRow({
  diff,
  itemKind,
  fieldLabels,
}: {
  diff: ProposalActionValue['diff'];
  itemKind: AssistantItemRefValue['kind'];
  fieldLabels?: Record<string, string>;
}) {
  if (diff.length === 0) return null;
  return (
    <Stack gap="xs" pt={4}>
      {diff.map((row) => (
        <Group
          key={row.field}
          gap="xs"
          wrap="wrap"
          align="baseline"
          data-testid={TID.proposalDiffRow}
        >
          <Text size="xs" c="dimmed" fw={500} className={classes.wrapAnywhere}>
            {diffFieldLabel(itemKind, row.field, fieldLabels)}
          </Text>
          <Text size="xs" c="dimmed" className={classes.wrapAnywhere}>
            {formatValue(row.before)}
          </Text>
          <Text size="xs" c="dimmed" aria-hidden="true">
            →
          </Text>
          <Text size="xs" fw={500} className={classes.wrapAnywhere}>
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
  fieldLabels,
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
    <Card
      component="section"
      aria-label={UI.proposalCardRegion.name}
      data-testid={TID.proposalCard}
    >
      <Stack gap="sm">
        <Group justify="space-between" align="center" gap="xs" wrap="wrap" miw={0}>
          <Title order={3}>
            {proposal.status === 'discarded'
              ? PROPOSAL_STATUS_LABELS.discarded
              : plural(changesCount, 'change')}
          </Title>
          {proposal.status === 'partially_applied' && (
            <StatusPill
              label={PROPOSAL_STATUS_LABELS.partially_applied}
              color="yellow"
              status="partially_applied"
              wrap
            />
          )}
          {proposal.status === 'stale' && (
            <StatusPill label={PROPOSAL_STATUS_LABELS.stale} color="red" status="stale" wrap />
          )}
        </Group>

        <Stack gap={4} data-testid={TID.proposalUnderstood}>
          <Text size="xs" c="dimmed" fw={500}>
            What it understood it was asked
          </Text>
          <Text
            size="sm"
            className={classes.wrapAnywhere}
            data-testid={TID.proposalUnderstoodSummary}
          >
            {proposal.understoodRequest.summary}
          </Text>
        </Stack>

        <Divider />

        <Box role="list" className={classes.rows}>
          {proposal.actions.map((action) => {
            const canUndo = action.status === 'applied' && action.kind === 'quick-write';
            const isExpanded = expanded.has(action.id);
            return (
              <Box
                key={action.id}
                role="listitem"
                data-testid={TID.proposalActionRow}
                className={classes.row}
              >
                <Box className={classes.rowHeader}>
                  <UnstyledButton
                    type="button"
                    mih={{ base: 44, sm: 'auto' }}
                    aria-expanded={isExpanded}
                    className={classes.actionToggle}
                    onClick={() => toggle(action.id)}
                  >
                    {action.label}
                  </UnstyledButton>
                  <Text size="sm" c="dimmed" truncate className={classes.targetCell}>
                    {action.item.title}
                  </Text>
                </Box>
                <Box className={classes.statusRow}>
                  <StatusPill
                    label={actionStatusLabel(action)}
                    color={actionStatusColor(action.status)}
                    status={action.status}
                    pulsing={action.status === 'running'}
                    testId={TID.proposalActionStatus}
                    wrap
                  />
                  {canUndo && (
                    <Button
                      variant="subtle"
                      size="compact-sm"
                      mih={{ base: 44, sm: 'auto' }}
                      disabled={disabled}
                      onClick={() => onUndo(action.id)}
                    >
                      {UI.proposalUndoButton.name}
                    </Button>
                  )}
                </Box>
                {action.kind === 'workflow' && action.status === 'held' ? (
                  <Text size="xs" c="dimmed" className={classes.wrapAnywhere}>
                    {`Starts ${workflowStepLabel(action.actionId)} on ${action.item.title}`}
                  </Text>
                ) : (
                  <Collapse expanded={isExpanded} keepMounted={false} transitionDuration={0}>
                    <DiffRow
                      diff={action.diff}
                      itemKind={action.item.kind}
                      fieldLabels={fieldLabels}
                    />
                  </Collapse>
                )}
              </Box>
            );
          })}
        </Box>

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
    </Card>
  );
}
