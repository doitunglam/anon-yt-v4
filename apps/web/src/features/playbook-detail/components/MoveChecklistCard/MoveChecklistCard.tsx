import type { ReactNode } from 'react';
import { Text } from '@mantine/core';
import type { MoveVersionDetail } from '@aio/contract';
import { ChecklistRow, StatusPill, TID, UI } from '../../../../shared/ui';
import { MOVE_CHECKLIST_ANCHOR } from '../../model/moveDetailModel';
import { BoundedList } from '../BoundedList';
import { DetailSection } from '../DetailSection';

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

/**
 * `Move checklist` at `#move-checklist` (`REQ-playbook-ui-006.M2`, `S2`, `S4`).
 *
 * Only the selected version's review run (`N1`): `No review run yet` before one exists, else its
 *  outcome pill (`Passed` / `Failed`) beside the heading and every round's checks, newest round first.
 * Each check shows its whole criterion and note (`RULE-checklist`); the list is bounded by
 * `Show more` / `Show less`.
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
          renderItem={(line, index) => (
            <ChecklistRow
              key={`${line.round}-${index}`}
              passed={line.passed}
              criterion={line.criterion}
              note={line.note}
              aside={`Round ${line.round}`}
              testId={TID.moveChecklistRow}
            />
          )}
        />
      )}
    </DetailSection>
  );
}
