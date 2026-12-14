import type { MouseEvent, ReactNode } from 'react';
import { Anchor, Box, Text } from '@mantine/core';
import { CaretRightIcon } from '@phosphor-icons/react';
import type { SeriesSummary } from '@aio/contract';
import { StatusPill, TID } from '../../../../shared/ui';
import { SERIES_PLAN_STATUS_COLORS, SERIES_PLAN_STATUS_LABELS } from '../../model/seriesStatus';
import { seriesDetailHref } from '../../../../shared/navigation';
import classes from './SeriesListRow.module.css';

export interface SeriesListRowProps {
  series: SeriesSummary;
  /** Opens the series; without it the row is a plain link to its detail route. */
  onSelectSeries?: (seriesId: string) => void;
}

/**
 * One series row of `/channels/$channelId/series` (`REQ-series-ui-001.S1`, `REQ-series-ui-008.S2`,
 * `RULE-row-rhythm`).
 *
 * One line at rest, at every width ≥ 320px: the title is the row's link and truncates with an
 * ellipsis, the status dot pill sits on the same line (it never becomes the only signal, because it
 * always carries its word), and the topic hides below `md` instead of wrapping the row into a
 * second line. No unrequested counts (`RULE-concise-copy`), and every row shares one CSS grid so
 * the titles, pills and chevrons line up column to column (`RULE-align`).
 *
 * The link carries the real `href`, so the row works even when no navigation callback was given,
 * and the page hands it a router-backed `onSelectSeries` so a click stays a client-side transition.
 */
export function SeriesListRow({ series, onSelectSeries }: SeriesListRowProps): ReactNode {
  const href = seriesDetailHref(series.channelId, series.id);
  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!onSelectSeries) return;
    event.preventDefault();
    onSelectSeries(series.id);
  };

  return (
    <Box component="li" className={classes.row} data-testid={TID.seriesRow}>
      <Anchor href={href} underline="never" className={classes.title} onClick={handleClick}>
        {series.title}
      </Anchor>
      {series.topic ? (
        <Text component="span" size="sm" c="dimmed" className={classes.topic}>
          {series.topic}
        </Text>
      ) : (
        <Box component="span" className={classes.topic} aria-hidden />
      )}
      <Box className={classes.status}>
        <StatusPill
          label={SERIES_PLAN_STATUS_LABELS[series.planStatus]}
          color={SERIES_PLAN_STATUS_COLORS[series.planStatus]}
          status={series.planStatus}
          testId={TID.entityStatusBadge}
        />
      </Box>
      <CaretRightIcon size={16} aria-hidden className={classes.chevron} />
    </Box>
  );
}
