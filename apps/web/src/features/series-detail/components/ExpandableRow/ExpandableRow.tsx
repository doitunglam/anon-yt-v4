import { useRef, useState, type ReactNode } from 'react';
import { Box, UnstyledButton } from '@mantine/core';
import { CaretDownIcon } from '@phosphor-icons/react';
import { TID } from '../../../../shared/ui';
import classes from './ExpandableRow.module.css';

export interface ExpandableRowProps {
  /** The row's own registry identity (`TID.checklistRow`, `TID.proposedIdeaRow`, `TID.episodeRow`). */
  testId: string;
  /** The caller's row class, applied to the control: it carries the row's own grid. */
  className?: string;
  /** The caller's class for the list item, when the item itself draws the row's edges. */
  itemClassName?: string;
  /** A detail under the row that belongs to the same item but is not part of the measured row. */
  detail?: ReactNode;
  /**
   * Which element carries `testId`. `item` (the default) is the list item; `control` is the row's
   * own line — an item that also carries a detail under it must not report that detail as the row.
   */
  testIdOn?: 'item' | 'control';
  /** Optional interactive controls rendered inside the list item outside the toggle button. */
  afterControl?: ReactNode;
  children: ReactNode;
}

/**
 * One repeated row that rests on a single line and expands to its full text by click, tap or
 * `Enter` (`REQ-series-ui-007` M1, `REQ-series-ui-008` S2).
 *
 * The whole row is the control — one real `button` with `aria-expanded`, never a second floating
 * affordance per cell — so the text at rest (ellipsized, with optional trailing text hidden below
 * `sm`) is always reachable, on a phone as much as on a desktop. Resting height is the caller's own
 * `min-height`, so a row is exactly as tall as its siblings until it is opened; expanding it lets
 * each cell wrap and reveals the trailing text the rest state hides. No hover layer, no inner
 * scrollbar, no nested card.
 */
export function ExpandableRow({
  testId,
  className,
  itemClassName,
  detail,
  testIdOn = 'item',
  afterControl,
  children,
}: ExpandableRowProps): ReactNode {
  const [expanded, setExpanded] = useState(false);
  const caretRef = useRef<HTMLDivElement>(null);

  return (
    <Box
      component="li"
      className={itemClassName ? `${classes.row} ${itemClassName}` : classes.row}
      data-testid={testIdOn === 'item' ? testId : undefined}
    >
      <UnstyledButton
        type="button"
        className={className ? `${classes.toggle} ${className}` : classes.toggle}
        data-testid={testIdOn === 'control' ? testId : TID.rowToggle}
        data-expanded={expanded ? 'true' : 'false'}
        aria-expanded={expanded}
        onClick={(event) => {
          if (!expanded) {
            setExpanded(true);
            return;
          }
          // Clicking opened content inside the row keeps it open (`RULE-inside-press-keeps-open`);
          // keyboard activation (`detail === 0`) or clicking the caret control collapses it.
          if (
            event.detail === 0 ||
            (caretRef.current && caretRef.current.contains(event.target as Node))
          ) {
            setExpanded(false);
          }
        }}
        onKeyDown={(event) => {
          if (expanded && event.key === 'Escape') {
            event.stopPropagation();
            setExpanded(false);
          }
        }}
      >
        {children}
        {/*
         * The visual disclosure cue, in the row's own fixed end column (P2-R8): decorative, because
         * the row's `aria-expanded` already says whether it is open, and never a second control.
         */}
        <Box ref={caretRef} className={classes.caretCell}>
          <CaretDownIcon
            size={16}
            aria-hidden
            data-testid={TID.rowCaret}
            className={classes.caret}
          />
        </Box>
      </UnstyledButton>
      {afterControl}
      {detail}
    </Box>
  );
}
