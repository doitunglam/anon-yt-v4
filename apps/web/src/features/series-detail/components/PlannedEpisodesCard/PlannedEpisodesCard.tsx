import type { ReactNode } from 'react';
import { Box, Card, Stack, Text, Title } from '@mantine/core';
import type { PlannedEpisode, SeriesDetail } from '@aio/contract';
import { FadeClamp, StatusPill, TID, UI } from '../../../../shared/ui';
import { plannedEpisodes } from '../../model/seriesDetailModel';
import classes from './PlannedEpisodesCard.module.css';

export interface PlannedEpisodesCardProps {
  series: SeriesDetail;
}

/** One materialized episode as a flat row: `#n`, title, question, the `Planned` pill, its detail. */
function EpisodeRow({ episode }: { episode: PlannedEpisode }): ReactNode {
  return (
    <Box component="li" className={classes.row} data-testid={TID.episodeRow}>
      <Text component="span" size="sm" c="dimmed" className={classes.order}>
        {`#${episode.order}`}
      </Text>
      <Text component="span" fw={600} truncate className={classes.title}>
        {episode.title}
      </Text>
      <Text component="span" size="sm" c="dimmed" truncate className={classes.question}>
        {episode.question}
      </Text>
      <Box className={classes.pillCell}>
        <StatusPill label="Planned" color="gray" status={episode.status} />
      </Box>
      <Box className={classes.detail}>
        <FadeClamp label={`details of ${episode.title}`} lines={1} size="sm" c="dimmed">
          {episode.pitch}
        </FadeClamp>
      </Box>
    </Box>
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
              <EpisodeRow key={episode.id} episode={episode} />
            ))}
          </Stack>
        )}
      </Stack>
    </Card>
  );
}
