import { Badge } from '@mantine/core';
import type { JobStatus } from '@aio/contract';
import { TID } from '../../lib/test-ids';

const STATUS_LABELS: Record<JobStatus, string> = {
  queued: 'Queued',
  running: 'Running',
  awaiting_approval: 'Awaiting approval',
  completed: 'Completed',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

/**
 * Palette role per status (docs/ui-guide.md §2): warning for queued and awaiting approval, primary
 * for running, success for completed, danger for failed, neutral for cancelled. The badge always
 * carries its text, so the colour is never the only signal (RULE-mantine-only, ui-checklist E4).
 */
const STATUS_COLORS: Record<JobStatus, string> = {
  queued: 'yellow',
  running: 'blue',
  awaiting_approval: 'yellow',
  completed: 'teal',
  failed: 'red',
  cancelled: 'gray',
};

export interface StatusBadgeProps {
  status: JobStatus;
}

export function StatusBadge({ status }: StatusBadgeProps) {
  return (
    <Badge
      variant="light"
      color={STATUS_COLORS[status]}
      radius="sm"
      tt="none"
      data-testid={TID.statusBadge}
      data-status={status}
    >
      {STATUS_LABELS[status]}
    </Badge>
  );
}
