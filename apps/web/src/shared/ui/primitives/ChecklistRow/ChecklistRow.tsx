import type { ReactNode } from 'react';
import { Box, Text } from '@mantine/core';
import { CheckCircleIcon, XCircleIcon } from '@phosphor-icons/react';
import { UI } from '../../lib/test-ids';
import classes from './ChecklistRow.module.css';

export interface ChecklistRowProps {
  passed: boolean;
  criterion: string;
  note?: string;
  /** Quiet trailing text, such as `Round 2` in a list that mixes rounds. */
  aside?: string;
  testId: string;
}

/**
 * One reviewed check (`RULE-checklist`, REQ-series-ui-007, REQ-playbook-ui-006): its pass or fail
 * mark, the whole criterion and the reviewer's note under it.
 *
 * A checklist exists to be read, so nothing is cut or hidden: the text wraps at every width and the
 * row has no control. The mark is green or red, and its accessible name says which.
 */
export function ChecklistRow({
  passed,
  criterion,
  note,
  aside,
  testId,
}: ChecklistRowProps): ReactNode {
  const Mark = passed ? CheckCircleIcon : XCircleIcon;
  return (
    <Box component="li" className={classes.row} data-testid={testId}>
      <Box className={classes.mark} data-passed={passed}>
        <Mark
          size={18}
          weight="fill"
          role="img"
          aria-label={passed ? UI.checkPassedIcon.name : UI.checkFailedIcon.name}
        />
      </Box>
      <Box className={classes.text}>
        <Text size="sm" fw={600}>
          {criterion}
        </Text>
        {note ? (
          <Text size="sm" c="dimmed">
            {note}
          </Text>
        ) : null}
      </Box>
      {aside ? (
        <Text size="sm" c="dimmed" className={classes.aside}>
          {aside}
        </Text>
      ) : null}
    </Box>
  );
}
