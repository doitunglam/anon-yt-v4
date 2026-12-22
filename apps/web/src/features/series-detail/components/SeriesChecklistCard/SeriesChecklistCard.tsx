import type { ReactNode } from 'react';
import { Button, Card, Group, Stack, Text, Title } from '@mantine/core';
import type { SeriesDetail } from '@aio/contract';
import { ChecklistRow, StatusPill, TID, UI } from '../../../../shared/ui';
import { CHECKLIST_ROW_LIMIT, latestChecks, latestRound } from '../../model/seriesDetailModel';
import classes from './SeriesChecklistCard.module.css';

export interface SeriesChecklistCardProps {
  series: SeriesDetail;
  /** True when the checklist shows every check of the latest round, not the bounded first ones. */
  expanded: boolean;
  onToggleExpanded: () => void;
}

/**
 * `Checklist` (`REQ-series-ui-007` S1/S3, `REQ-series-014` S1/S2).
 *
 * Only the latest review round of *this* series, row for row — older rounds and other series never
 * appear (N1). `CHECKLIST_ROW_LIMIT` rows show at rest; more are bounded behind a `Show more` /
 * `Show less` disclosure whose label carries no count. Each check shows its whole criterion and note
 * (`RULE-checklist`, `REQ-series-ui-007.S3`); the round and its outcome sit in the heading.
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
        <Group justify="space-between" align="center" gap="sm" wrap="wrap">
          <Group gap="sm" align="center" wrap="nowrap">
            <Title order={2} id="series-checklist-heading">
              {UI.seriesChecklistSection.name}
            </Title>
            {round ? (
              <StatusPill
                label={round.allPassed ? 'Passed' : 'Failed'}
                color={round.allPassed ? 'teal' : 'red'}
                status={round.allPassed ? 'passed' : 'failed'}
              />
            ) : null}
          </Group>
          {round ? (
            <Text size="sm" c="dimmed" className={classes.round}>
              {`Round ${round.round}`}
            </Text>
          ) : null}
        </Group>

        {checks.length === 0 ? (
          <Text size="sm" c="dimmed">
            No checklist yet
          </Text>
        ) : (
          <Stack gap="xs">
            <Stack component="ul" gap={0} className={classes.rows}>
              {visible.map((check, index) => (
                <ChecklistRow
                  key={`${check.criterion}-${index}`}
                  passed={check.passed}
                  criterion={check.criterion}
                  note={check.note}
                  testId={TID.checklistRow}
                />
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
          </Stack>
        )}
      </Stack>
    </Card>
  );
}
