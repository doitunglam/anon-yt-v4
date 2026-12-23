import type { ReactNode } from 'react';
import type { SeriesSummary } from '@aio/contract';
import { EntityCard, StatusPill, TID, entityInitials } from '../../../../shared/ui';
import { SERIES_PLAN_STATUS_COLORS, SERIES_PLAN_STATUS_LABELS } from '../../model/seriesStatus';
import { seriesDetailHref } from '../../../../shared/navigation';

export interface SeriesCardProps {
  series: SeriesSummary;
  /** Opens the series; without it the title is a plain link to its detail route. */
  onSelectSeries?: (seriesId: string) => void;
}

/**
 * One series of `/channels/$channelId/series` (`REQ-series-ui-001.S1`, `REQ-series-ui-008.S2`): the
 * same card the Channels page draws (`RULE-entity-list`), with the plan status pill and the topic as
 * its description. The title carries the real `href`, so it works without a callback, and the page
 * hands it a router-backed one. No unrequested counts (`RULE-concise-copy`).
 */
export function SeriesCard({ series, onSelectSeries }: SeriesCardProps): ReactNode {
  return (
    <EntityCard
      title={series.title}
      initials={entityInitials(series.title)}
      status={
        <StatusPill
          label={SERIES_PLAN_STATUS_LABELS[series.planStatus]}
          color={SERIES_PLAN_STATUS_COLORS[series.planStatus]}
          status={series.planStatus}
          testId={TID.entityStatusBadge}
        />
      }
      description={series.topic}
      href={seriesDetailHref(series.channelId, series.id)}
      onOpen={onSelectSeries ? () => onSelectSeries(series.id) : undefined}
      testId={TID.seriesRow}
    />
  );
}
