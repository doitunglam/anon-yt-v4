import type { ReactNode } from 'react';
import { Box, Card, Stack, Text, Title } from '@mantine/core';
import type { PlannedEpisode, SeriesDetail } from '@aio/contract';
import { FadeClamp, StatusPill, TID, UI } from '../../../../shared/ui';
import { plannedEpisodes } from '../../model/seriesDetailModel';
import { ExpandableRow } from '../ExpandableRow';
import classes from './PlannedEpisodesCard.module.css';

export interface PlannedEpisodesCardProps {
  series: SeriesDetail;
}

/**
 * One materialized episode: `#n · title · question · Planned pill` on one line
 * (`TID.episodeRow`), with its pitch as the expandable detail directly under that line.
 *
 * The detail sits outside the measured row element: the row is one line by definition
 * (`RULE-row-rhythm`, D14), and a detail that grew the row would break the sibling rhythm the
 * episodes share. It is still inside the `Planned episodes` region, which is what
 * `REQ-series-ui-007.S3` locates its `Show all details of …` affordance in.
 */
function EpisodeItem({ episode }: { episode: PlannedEpisode }): ReactNode {
  return (
    <ExpandableRow
      testId={TID.episodeRow}
      testIdOn="control"
      className={classes.row}
      itemClassName={classes.item}
      detail={
        <Box className={classes.detail}>
          <FadeClamp label={`details of ${episode.title}`} lines={1} size="sm" c="dimmed">
            {episode.pitch}
          </FadeClamp>
        </Box>
      }
    >
      <Text component="span" size="sm" c="dimmed" className={classes.order}>
        {`#${episode.order}`}
      </Text>
      <Text component="span" fw={600} truncate className={classes.title}>
        {episode.title}
      </Text>
      <Text
        component="span"
        size="sm"
        c="dimmed"
        truncate
        className={classes.question}
        data-testid={TID.episodeQuestion}
      >
        {episode.question}
      </Text>
      <Box className={classes.pillCell} data-testid={TID.episodePillCell}>
        <StatusPill
          label="Planned"
          color="gray"
          status={episode.status}
          testId={TID.episodePill}
        />
      </Box>
    </ExpandableRow>
  );
}

/**
 * `Planned episodes` (`REQ-series-ui-007.S2`, `REQ-series-006` M3).
 *
 * Empty until the server reports materialized episodes — the proposed slate is the plan card's own
 * list, never this one (`REQ-series-014` N2, `REQ-series-ui-006` N1). Once approved, the episodes
 * render as ordered flat rows (`#1..N`, the shared `Planned` dot pill, one line each) in the order
 * the server returned, with a detail that expands by click or `Enter` (`REQ-series-ui-007.S3`).
 */
export function PlannedEpisodesCard({ series }: PlannedEpisodesCardProps): ReactNode {
  const episodes = plannedEpisodes(series);

  return (
    <Card
      component="section"
      data-testid={TID.sectionCard}
      aria-labelledby="planned-episodes-heading"
    >
      <Stack gap="md">
        <Title order={2} id="planned-episodes-heading">
          {UI.plannedEpisodesHeading.name}
        </Title>

        {episodes.length === 0 ? (
          <Text size="sm" c="dimmed">
            No planned episodes yet
          </Text>
        ) : (
          <Stack component="ul" gap={0} className={classes.rows}>
            {episodes.map((episode) => (
              <EpisodeItem key={episode.id} episode={episode} />
            ))}
          </Stack>
        )}
      </Stack>
    </Card>
  );
}
