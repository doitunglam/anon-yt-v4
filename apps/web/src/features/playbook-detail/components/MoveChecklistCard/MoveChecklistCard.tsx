import type { ReactNode } from 'react';
import { Box, Stack, Text } from '@mantine/core';
import { CheckCircleIcon, XCircleIcon } from '@phosphor-icons/react';
import type { MoveVersionDetail } from '@aio/contract';
import { StatusPill, TID, UI } from '../../../../shared/ui';
import { MOVE_CHECKLIST_ANCHOR } from '../../model/moveDetailModel';
import { BoundedList } from '../BoundedList';
import { DetailRow } from '../DetailRow';
import { DetailSection } from '../DetailSection';
import classes from './MoveChecklistCard.module.css';

export interface MoveChecklistCardProps {
  version: MoveVersionDetail;
}

interface CheckLine {
  round: number;
  criterion: string;
  passed: boolean;
  note: string;
}

/** Every check of the version's review run, newest round first, as one flat list. */
function checkLines(version: MoveVersionDetail): CheckLine[] {
  const rounds = [...(version.reviewRun?.rounds ?? [])].sort((a, b) => b.round - a.round);
  return rounds.flatMap((round) =>
    round.checks.map((check) => ({
      round: round.round,
      criterion: check.criterion,
      passed: check.passed,
      note: check.note,
    })),
  );
}

function CheckRow({ line }: { line: CheckLine }): ReactNode {
  return (
    <DetailRow
      testId={TID.moveChecklistRow}
      className={classes.row}
      detail={
        <Stack gap={4}>
          <Text size="sm" fw={600}>
            {line.criterion}
          </Text>
          {line.note ? (
            <Text size="sm" c="dimmed">
              {line.note}
            </Text>
          ) : null}
        </Stack>
      }
    >
      <Box className={classes.mark}>
        {line.passed ? (
          <CheckCircleIcon size={18} role="img" aria-label={UI.checkPassedIcon.name} />
        ) : (
          <XCircleIcon size={18} role="img" aria-label={UI.checkFailedIcon.name} />
        )}
      </Box>
      <Text component="span" size="sm" fw={600} truncate="end" className={classes.cell}>
        {line.criterion}
      </Text>
      <Text component="span" size="sm" c="dimmed" truncate="end" className={classes.note}>
        {line.note}
      </Text>
      <Text component="span" size="sm" c="dimmed" className={classes.round}>
        {`Round ${line.round}`}
      </Text>
    </DetailRow>
  );
}

/**
 * `Move checklist` at `#move-checklist` (`REQ-playbook-ui-006.M2`, `S2`, `S4`).
 *
 * Only the selected version's review run (`N1`): `No review run yet` before one exists, else its
 * outcome pill (`Passed` / `Failed`) beside the heading and every round's checks as flat rows,
 * newest round first — a Phosphor pass/fail mark, the criterion and the note on one line, the round
 * as trailing text that hides below `sm`. A row opens to the full criterion and note by click, tap
 * or `Enter`; the list is bounded by `Show more` / `Show less`.
 */
export function MoveChecklistCard({ version }: MoveChecklistCardProps): ReactNode {
  const review = version.reviewRun;
  const lines = checkLines(version);

  return (
    <DetailSection
      title={UI.moveChecklistSection.name}
      headingId="move-checklist-heading"
      anchorId={MOVE_CHECKLIST_ANCHOR}
      headingAside={
        review && review.rounds.length > 0 ? (
          <StatusPill
            label={review.passed ? 'Passed' : 'Failed'}
            color={review.passed ? 'teal' : 'red'}
            status={review.passed ? 'passed' : 'failed'}
          />
        ) : null
      }
    >
      {!review || review.rounds.length === 0 ? (
        <Text size="sm" c="dimmed">
          No review run yet
        </Text>
      ) : lines.length === 0 ? (
        <Text size="sm" c="dimmed">
          No checks recorded
        </Text>
      ) : (
        <BoundedList
          key={version.id}
          items={lines}
          limit={6}
          renderItem={(line, index) => <CheckRow key={`${line.round}-${index}`} line={line} />}
        />
      )}
    </DetailSection>
  );
}
