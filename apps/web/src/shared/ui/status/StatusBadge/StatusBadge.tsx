import type { JobStatus } from '@aio/contract';
import { TID } from '../../lib/test-ids';
import { StatusPill } from '../StatusPill';

/** The visible word for each job status (`docs/ui-guide.md` §11 status vocabulary). */
export const JOB_STATUS_LABELS: Record<JobStatus, string> = {
  queued: 'Queued',
  running: 'Running',
  awaiting_approval: 'Awaiting approval',
  completed: 'Completed',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

/**
 * Palette role per status (`docs/ui-guide.md` §2): warning for queued and awaiting approval,
 * primary `cobalt` for running, success for completed, danger for failed, neutral for cancelled.
 * `cobalt` rather than a stock `blue` keeps the running dot in the app's one accent family
 * (`RULE-token-forms`); the pill always carries its text, so the colour is never the only signal
 * (RULE-mantine-only, ui-checklist E4).
 */
const STATUS_COLORS: Record<JobStatus, string> = {
  queued: 'yellow',
  running: 'cobalt',
  awaiting_approval: 'yellow',
  completed: 'teal',
  failed: 'red',
  cancelled: 'gray',
};

/** The statuses that mean work is happening right now; only those breathe (`RULE-token-forms`). */
const LIVE_STATUSES = new Set<JobStatus>(['running']);

export interface StatusBadgeProps {
  status: JobStatus;
}

/**
 * A job's status pill — the same dot-form token `EntityStatusBadge` renders (`RULE-token-forms`,
 * `docs/ui-guide.md` §12.4): neutral pill, coloured dot, visible word.
 *
 * It is a thin variant of that shared form: only the job-status vocabulary and its palette roles
 * live here, and the pill shape, the dot, and its one live motion come from `StatusPill`, so a job
 * status and an entity status can never drift into two different looks again. Use
 * `EntityStatusBadge` for entities; this one is for job runs.
 */
export function StatusBadge({ status }: StatusBadgeProps) {
  return (
    <StatusPill
      label={JOB_STATUS_LABELS[status]}
      color={STATUS_COLORS[status]}
      status={status}
      testId={TID.statusBadge}
      pulsing={LIVE_STATUSES.has(status)}
    />
  );
}
