import { useState, type ReactNode } from 'react';
import { Box, UnstyledButton } from '@mantine/core';
import { CaretDownIcon } from '@phosphor-icons/react';
import { TID } from '../../../../shared/ui';
import classes from './DetailRow.module.css';

export interface DetailRowProps {
  /** The row's registry identity (`TID.moveChecklistRow`, `TID.moveUseRow`). */
  testId: string;
  /** The caller's grid class for the row's line: every sibling shares one column template. */
  className: string;
  /** The full text the row reveals when it is open (criterion and note, every fill). */
  detail: ReactNode;
  /** The line at rest: single-line cells that ellipsize before anything wraps. */
  children: ReactNode;
}

/**
 * One repeated row that rests on one line and opens to its full text by click, tap or `Enter`
 * (`REQ-playbook-ui-006.M5`, `S4`; `P2-R8`).
 *
 * The whole line is one real `button` with `aria-expanded` (`TID.moveRowToggle`), so the text at
 * rest is always reachable on a phone as much as on a desktop; the decorative caret
 * (`TID.moveRowCaret`, `aria-hidden`) sits in the row's fixed end column and turns when the row is
 * open. Opening reveals the full text under the line with an `xs` block gap: no hover layer, no
 * inner scrollbar, no nested card.
 */
export function DetailRow({ testId, className, detail, children }: DetailRowProps): ReactNode {
  const [expanded, setExpanded] = useState(false);

  return (
    <Box
      component="li"
      className={classes.row}
      data-testid={testId}
      data-expanded={expanded ? 'true' : 'false'}
    >
      <UnstyledButton
        type="button"
        className={`${classes.toggle} ${className}`}
        data-testid={TID.moveRowToggle}
        data-expanded={expanded ? 'true' : 'false'}
        aria-expanded={expanded}
        onClick={() => setExpanded((open) => !open)}
      >
        {children}
        <Box className={classes.caretCell}>
          <CaretDownIcon
            size={16}
            aria-hidden
            data-testid={TID.moveRowCaret}
            className={classes.caret}
          />
        </Box>
      </UnstyledButton>
      {expanded ? <Box className={classes.detail}>{detail}</Box> : null}
    </Box>
  );
}
