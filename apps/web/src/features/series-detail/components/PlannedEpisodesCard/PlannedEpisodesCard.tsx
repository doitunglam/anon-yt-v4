import { useState, type ReactNode } from 'react';
import { ActionIcon, Anchor, Box, Button, Card, Stack, Text, Title } from '@mantine/core';
import { CaretDownIcon } from '@phosphor-icons/react';
import type { PlannedEpisode, SeriesDetail } from '@aio/contract';
import {
  EPISODE_STATUS_COLORS,
  StatusPill,
  TID,
  UI,
  episodeStatusLabel,
} from '../../../../shared/ui';
import { plannedEpisodes } from '../../model/seriesDetailModel';
import classes from './PlannedEpisodesCard.module.css';

export interface PlannedEpisodesCardProps {
  series: SeriesDetail;
  writePending?: boolean;
  onProduceEpisode?: (episodeId: string) => void;
}

function producible(status: PlannedEpisode['status']): boolean {
  return status === 'planned' || status === 'cancelled';
}

/**
 * One materialized episode: `#n · title · question · Planned pill` on one line
 * (`TID.episodeRow`), with its pitch as the expandable detail directly under that line.
 *
 * The detail sits outside the measured row element: the row is one line by definition
 * (`RULE-row-rhythm`, D14), and a detail that grew the row would break the sibling rhythm the
 * episodes share. The caret toggle is the row's one disclosure (P4-R3, P2-R8): opening it shows the
 * full question and pitch, never a second clamp control inside the opened row
 * (`REQ-series-ui-007.S3`).
 */
function EpisodeItem({
  episode,
  writePending,
  onProduceEpisode,
}: {
  episode: PlannedEpisode;
  writePending?: boolean;
  onProduceEpisode?: (episodeId: string) => void;
}): ReactNode {
  const [expanded, setExpanded] = useState(false);
  return (
    <Box component="li" className={classes.item}>
      <Box className={classes.row} data-testid={TID.episodeRow}>
        <Text size="sm" c="dimmed" className={classes.order}>{`#${episode.order}`}</Text>
        <Anchor
          href={`/episodes/${encodeURIComponent(episode.id)}`}
          fw={600}
          className={classes.title}
        >
          <Text component="span" inherit truncate="end" className={classes.titleText}>
            {episode.title}
          </Text>
        </Anchor>
        <Text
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
            label={episodeStatusLabel(episode)}
            color={EPISODE_STATUS_COLORS[episode.status]}
            status={episode.status}
            testId={TID.episodePill}
          />
        </Box>
        {onProduceEpisode && producible(episode.status) ? (
          <Box className={classes.actionCell}>
            <Button
              size="xs"
              variant="light"
              mih={{ base: 44, sm: 'auto' }}
              disabled={Boolean(writePending)}
              onClick={() => onProduceEpisode(episode.id)}
            >
              Produce
            </Button>
          </Box>
        ) : (
          <Box className={classes.actionCell} />
        )}
        <ActionIcon
          variant="subtle"
          className={classes.toggle}
          mih={{ base: 44, sm: 'auto' }}
          miw={{ base: 44, sm: 'auto' }}
          aria-label={`Show details of ${episode.title}`}
          data-testid={TID.rowToggle}
          aria-expanded={expanded}
          onClick={() => setExpanded((open) => !open)}
        >
          <CaretDownIcon size={16} aria-hidden data-testid={TID.rowCaret} />
        </ActionIcon>
      </Box>
      {expanded && (
        <Stack gap="xs" className={classes.detail}>
          <Text size="sm" c="dimmed">
            {episode.question}
          </Text>
          <Text size="sm" c="dimmed">
            {episode.pitch}
          </Text>
        </Stack>
      )}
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
export function PlannedEpisodesCard({
  series,
  writePending,
  onProduceEpisode,
}: PlannedEpisodesCardProps): ReactNode {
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
              <EpisodeItem
                key={episode.id}
                episode={episode}
                writePending={writePending}
                onProduceEpisode={onProduceEpisode}
              />
            ))}
          </Stack>
        )}
      </Stack>
    </Card>
  );
}
