import { useState, type ReactNode } from 'react';
import { ActionIcon, Anchor, Box, Button, Card, Stack, Text, Title } from '@mantine/core';
import { CaretDownIcon } from '@phosphor-icons/react';
import type { PlannedEpisode, SeriesDetail } from '@aio/contract';
import { FadeClamp, StatusPill, TID, UI } from '../../../../shared/ui';
import { plannedEpisodes } from '../../model/seriesDetailModel';
import classes from './PlannedEpisodesCard.module.css';

export interface PlannedEpisodesCardProps {
  series: SeriesDetail;
  writePending?: boolean;
  onProduceEpisode?: (episodeId: string) => void;
}

function ordinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  const mod10 = n % 10;
  if (mod10 === 1) return `${n}st`;
  if (mod10 === 2) return `${n}nd`;
  if (mod10 === 3) return `${n}rd`;
  return `${n}th`;
}

function episodeStatusLabel(ep: PlannedEpisode): string {
  switch (ep.status) {
    case 'waiting':
      return typeof ep.linePosition === 'number'
        ? `Waiting · ${ordinal(ep.linePosition)} in line`
        : 'Waiting';
    case 'producing':
      return 'Producing';
    case 'held':
      return 'Waiting for review';
    case 'failed':
      return 'Failed';
    case 'cancelled':
      return 'Cancelled';
    case 'done':
      return 'Done';
    case 'planned':
    default:
      return 'Planned';
  }
}

function episodeStatusColor(status: PlannedEpisode['status']): string {
  switch (status) {
    case 'done':
      return 'teal';
    case 'producing':
      return 'cobalt';
    case 'waiting':
    case 'held':
      return 'yellow';
    case 'failed':
      return 'red';
    case 'planned':
    case 'cancelled':
    default:
      return 'gray';
  }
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
 * episodes share. It is still inside the `Planned episodes` region, which is what
 * `REQ-series-ui-007.S3` locates its `Show all details of …` affordance in.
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
          truncate
          className={classes.title}
        >
          {episode.title}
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
            color={episodeStatusColor(episode.status)}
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
        <Box className={classes.detail}>
          <Text size="sm" c="dimmed">
            {episode.question}
          </Text>
          <FadeClamp label={`details of ${episode.title}`} lines={1} size="sm" c="dimmed">
            {episode.pitch}
          </FadeClamp>
        </Box>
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
