import type { ReactNode } from 'react';
import { Box, UnstyledButton } from '@mantine/core';
import { CaretDownIcon } from '@phosphor-icons/react';
import { TID } from '../../../../shared/ui';
import classes from './EpisodeRow.module.css';

export interface EpisodeRowProps {
  /** The row's registry identity (`TID.episodeOutputRow`, `TID.episodeCutRow`). */
  testId: string;
  expanded: boolean;
  onToggle: () => void;
  /** Below `sm` the meta cell stacks under the name cell. */
  stacked: boolean;
  /** The row's name line, inside its disclosure toggle (one ellipsized line at rest). */
  name: ReactNode;
  /** Actor, status and at most one action: siblings of the toggle, never nested in it. */
  meta: ReactNode;
  /** The list's class for the meta cell: its fixed column template, shared by every row. */
  metaClassName: string;
  /** What expanding the row reveals. */
  detail: ReactNode;
  /**
   * Content that sits beside the disclosure in the name cell (a cut's timing and narration), so the
   * control is named by its short label alone and the row's prose is never a button's text.
   */
  summary?: ReactNode;
}

/**
 * One episode list row (`RULE-row-rhythm`, `REQ-video-ui-005` M3/M5, `REQ-video-ui-006` M1/M2).
 *
 * The name cell IS the disclosure: one real `button` (`TID.rowToggle`, `aria-expanded`) with a
 * caret, operable by click, tap or `Enter`. The meta cell holds the row's actor, status and at most
 * one action as siblings of that button, so no interactive element nests in another and no row
 * needs an overflow `Menu`. The detail renders only while the row is open.
 *
 * The row is an ARIA `row` of two `cell`s inside its list's `grid` (never an HTML `<table>`), so the
 * cells assistive technology reads are the same two the row-rhythm oracle measures when stacked.
 */
export function EpisodeRow({
  testId,
  expanded,
  onToggle,
  stacked,
  name,
  meta,
  metaClassName,
  detail,
  summary,
}: EpisodeRowProps): ReactNode {
  return (
    <Box
      component="li"
      role="row"
      className={classes.row}
      data-testid={testId}
      data-expanded={expanded ? 'true' : 'false'}
      data-layout={stacked ? 'stacked' : 'inline'}
    >
      <Box role="cell" className={classes.nameCell}>
        <UnstyledButton
          type="button"
          className={summary ? `${classes.toggle} ${classes.toggleCompact}` : classes.toggle}
          data-testid={TID.rowToggle}
          aria-expanded={expanded}
          onClick={onToggle}
        >
          <CaretDownIcon size={16} aria-hidden className={classes.caret} />
          {name}
        </UnstyledButton>
        {summary ? <Box className={classes.summary}>{summary}</Box> : null}
      </Box>
      <Box role="cell" className={`${classes.metaCell} ${metaClassName}`}>
        {meta}
      </Box>
      {expanded ? <Box className={classes.detail}>{detail}</Box> : null}
    </Box>
  );
}
