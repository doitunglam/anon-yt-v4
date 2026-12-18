import type { ReactNode } from 'react';
import { Badge, Box, type BadgeProps } from '@mantine/core';
import classes from './StatusPill.module.css';

/**
 * The one status-pill shape of the app (`docs/ui-guide.md` §12.4, `RULE-token-forms`).
 *
 * Every status — an entity's derived `Needs you` / `Producing` / `Ready` / `Setup` and a job's
 * `Queued` / `Running` / `Awaiting approval` / `Completed` / `Failed` / `Cancelled` — reads these
 * props and this dot, so two status vocabularies can never drift into two different pill forms.
 * The shape is a neutral pill that always carries its word; the palette role lives on the dot alone,
 * so colour is never the only signal (ui-checklist E4) and `Badge` stays reserved for status.
 */
export const STATUS_PILL_PROPS = {
  variant: 'light',
  color: 'gray',
  radius: 'xl',
  size: 'lg',
  tt: 'none',
} satisfies Partial<BadgeProps>;

/**
 * The one mark a status pill adds to its word (`RULE-token-forms`): a coloured dot. Only a status
 * uses a dot anywhere in the app. `pulsing` is the single live motion in the app and turns off under
 * `prefers-reduced-motion: reduce` (`StatusPill.module.css`), so the dot breathes only while work is
 * actually happening.
 */
export function StatusDot({
  status,
  color,
  pulsing = false,
}: {
  status: string;
  /** Palette role of the dot (`cobalt`, `teal`, `yellow`, `red`, …), never a raw colour. */
  color: string;
  /** Marks live work; the dot animates while this is true. */
  pulsing?: boolean;
}): ReactNode {
  return (
    <Box
      component="span"
      aria-hidden
      w={8}
      h={8}
      bdrs="50%"
      bg={`var(--mantine-color-${color}-6)`}
      className={`${classes.dot} ${pulsing ? classes.pulse : ''}`}
      data-status-dot={status}
    />
  );
}

export interface StatusPillProps {
  /** The visible word of the status; a pill is never dot-only. */
  label: string;
  /** Palette role of the dot. */
  color: string;
  /** The raw status, exposed as `data-status` for tests and stories. */
  status: string;
  /** `data-testid` of the pill, from `shared/ui/test-ids.ts`; omitted when nothing locates it. */
  testId?: string;
  /** Marks live work and lets the dot breathe. */
  pulsing?: boolean;
  /**
   * Allow multi-line wrapping for long reason-bearing status labels inside narrow containers
   * (such as `ProposalCard` at 320px), instead of overflowing horizontally (`RULE-responsive`).
   */
  wrap?: boolean;
}

/**
 * A read-only status pill: neutral `Badge`, coloured dot, visible word.
 *
 * A status with a detail behind it (an entity's plan refusal) is the same shape as a `BadgeButton`
 * inside `EntityStatusBadge`'s `Popover`; this component is the plain, non-interactive form both
 * status vocabularies share.
 */
export function StatusPill({
  label,
  color,
  status,
  testId,
  pulsing = false,
  wrap = false,
}: StatusPillProps): ReactNode {
  return (
    <Badge
      {...STATUS_PILL_PROPS}
      leftSection={<StatusDot status={status} color={color} pulsing={pulsing} />}
      classNames={{
        root: wrap ? `${classes.pill} ${classes.wrapPill}` : classes.pill,
        label: wrap ? `${classes.word} ${classes.wrapWord}` : classes.word,
      }}
      data-testid={testId}
      data-status={status}
    >
      {label}
    </Badge>
  );
}
