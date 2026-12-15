import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { SeriesListPage } from '../../features/series-list';

export const Route = createFileRoute('/channels/$channelId_/series_')({
  component: SeriesListRoute,
});

/**
 * The Series list route (`/channels/$channelId/series`, `REQ-series-013`, `REQ-series-ui-001`).
 *
 * The page owns its one `h1` (`Series`); the header already shows the channel in the D15 switcher.
 * Creating a series opens its detail, and the sidebar's `Series` row stays active on both the list
 * and its detail (phase-2 answer 1).
 */
function SeriesListRoute() {
  const { channelId } = Route.useParams();
  const navigate = useNavigate();

  return (
    <SeriesListPage
      channelId={channelId}
      onSelectSeries={(seriesId) => {
        void navigate({
          to: '/channels/$channelId/series/$seriesId',
          params: { channelId, seriesId },
        });
      }}
    />
  );
}
