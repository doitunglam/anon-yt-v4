import type { ReactNode } from 'react';
import { NavLink, Tooltip } from '@mantine/core';
import { ListDashesIcon } from '@phosphor-icons/react';
import { Link } from '@tanstack/react-router';
import { UI } from '../../../../shared/ui';
import classes from './SeriesNavRow.module.css';

export interface SeriesNavRowProps {
  /** Where the row goes: the current channel's Series list (`REQ-series-ui-001.S4`). */
  href: string;
  /** True with no current channel: the row is disabled and explains why on focus (`.S3`). */
  disabled: boolean;
  /** True on the Series list and on a series detail (phase-2 answer 1, `REQ-series-014`). */
  active: boolean;
  /** Called after a real navigation, so the shell can close the mobile drawer. */
  onNavigate?: () => void;
}

/**
 * The shell's `Series` sidebar row (`REQ-series-ui-001` S1/S3/S4/S5, phase-2 answer 1, D15).
 *
 * It sits between `Channels` and `Jobs` and owns the Series page family: active on the list and on
 * any series detail, so it is also the way back from a series (`REQ-series-ui-001.M1`).
 *
 * With no current channel it stays a *focusable* link with `aria-disabled="true"` — a `disabled`
 * link would drop out of the tab order and the owner could never reach the explanation. Focusing
 * it (or tapping it) opens the one `Tooltip` `Select a channel first`, and a click sends nothing
 * (`REQ-series-ui-001.S3`, `REQ-series-ui-009.S3` — the tooltip exception the guideline names).
 * Pointer hover alone opens nothing: this row is a deliberate keyboard/touch exception, not a
 * reintroduction of casual hover explanations (`REQ-series-ui-009.N1`, `RULE-explain`).
 */
export function SeriesNavRow({ href, disabled, active, onNavigate }: SeriesNavRowProps): ReactNode {
  const rowProps = {
    'aria-current': active ? ('page' as const) : undefined,
    label: UI.seriesNav.name,
    leftSection: <ListDashesIcon size={18} aria-hidden />,
    active,
    mih: 44,
  };

  return (
    <Tooltip
      label={UI.seriesNavNoChannel.name}
      openDelay={0}
      disabled={!disabled}
      position="bottom"
      events={{ hover: false, focus: true, touch: true }}
      transitionProps={{ duration: 0 }}
    >
      {disabled ? (
        // A plain anchor: a router `Link` marks itself as the current page whenever its fallback
        // address is the page on screen, which lit this disabled row up on `/channels`.
        <NavLink
          {...rowProps}
          component="a"
          href={href}
          aria-disabled="true"
          className={classes.disabled}
          onClick={(event) => event.preventDefault()}
        />
      ) : (
        <NavLink {...rowProps} component={Link} to={href} onClick={() => onNavigate?.()} />
      )}
    </Tooltip>
  );
}
