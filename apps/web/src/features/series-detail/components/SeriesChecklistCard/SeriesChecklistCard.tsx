import type { ReactNode } from 'react';
import { Box, Button, Card, Group, Stack, Text, Title } from '@mantine/core';
import { CheckCircleIcon, XCircleIcon } from '@phosphor-icons/react';
import type { ChecklistItemResult, SeriesDetail } from '@aio/contract';
import { TID, UI } from '../../../../shared/ui';
import { ExpandableRow } from '../ExpandableRow';
import {
  CHECKLIST_ROW_LIMIT,
  latestChecks,
  latestRound,
} from '../../model/seriesDetailModel';
import classes from './SeriesChecklistCard.module.css';

export interface SeriesChecklistCardProps {
  series: SeriesDetail;
  /** True when the checklist shows every check of the latest round, not the bounded first ones. */
  expanded: boolean;
  onToggleExpanded: () => void;
}

/**
 * One check of the latest round: its pass mark, criterion and note, on one line at rest and
 * expandable to the full criterion and note by click, tap or `Enter` (`REQ-series-ui-007` M1) —
 * a failed check's reason must be readable on a phone, so the note is hidden at rest below `sm`
 * rather than dropped.
 */
function CheckRow({ check }: { check: ChecklistItemResult }): ReactNode {
  return (
    <ExpandableRow testId={TID.checklistRow} className={classes.row}>
      <Box className={classes.mark}>
        {check.passed ? (
          <CheckCircleIcon
            size={18}
            role="img"
            aria-label={UI.checkPassedIcon.name}
            weight="fill"
          />
        ) : (
          <XCircleIcon size={18} role="img" aria-label={UI.checkFailedIcon.name} weight="fill" />
        )}
      </Box>
      <Text component="span" fw={600} truncate className={classes.criterion}>
        {check.criterion}
      </Text>
      {check.note ? (
        <Text component="span" size="sm" c="dimmed" truncate className={classes.note}>
          {check.note}
        </Text>
      ) : (
        <Box className={classes.note} />
      )}
    </ExpandableRow>
  );
}

/**
 * `Checklist` (`REQ-series-ui-007` S1/S3, `REQ-series-014` S1/S2).
 *
 * Only the latest review round of *this* series, row for row — older rounds and other series never
 * appear (N1). `CHECKLIST_ROW_LIMIT` rows show at rest; more are bounded behind a `Show more` /
 * `Show less` disclosure whose label carries no count. A long note truncates to one line and expands
 * by click or `Enter` to its full text, never behind a hover layer or an inner scrollbar
 * (`REQ-series-ui-007.S3`).
 */
export function SeriesChecklistCard({
  series,
  expanded,
  onToggleExpanded,
}: SeriesChecklistCardProps): ReactNode {
  const checks = latestChecks(series.reviewRun);
  const round = latestRound(series.reviewRun);
  const bounded = checks.length > CHECKLIST_ROW_LIMIT;
  const visible = expanded ? checks : checks.slice(0, CHECKLIST_ROW_LIMIT);

  return (
    <Card
      component="section"
      id="series-checklist"
      data-testid={TID.sectionCard}
      aria-labelledby="series-checklist-heading"
    >
      <Stack gap="md">
        <Title order={2} id="series-checklist-heading">
          {UI.seriesChecklistSection.name}
        </Title>

        {checks.length === 0 ? (
          <Text size="sm" c="dimmed">
            No checklist yet
          </Text>
        ) : (
          <Stack gap="xs">
            <Stack component="ul" gap={0} className={classes.rows}>
              {visible.map((check, index) => (
                <CheckRow key={`${check.criterion}-${index}`} check={check} />
              ))}
            </Stack>
            {bounded ? (
              <Group justify="flex-start">
                <Button
                  type="button"
                  variant="subtle"
                  onClick={onToggleExpanded}
                  mih={{ base: 44, sm: 'auto' }}
                >
                  {expanded ? UI.showLessButton.name : UI.showMoreButton.name}
                </Button>
              </Group>
            ) : null}
            {round ? (
              <Text size="xs" c="dimmed" className={classes.round}>
                {`Round ${round.round}`}
              </Text>
            ) : null}
          </Stack>
        )}
      </Stack>
    </Card>
  );
}
