import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { SeriesDetailPage } from '../../features/series-detail';

export const Route = createFileRoute('/channels/$channelId_/series/$seriesId')({
  component: SeriesDetailRoute,
});

/**
 * A series detail page. A deleted series leaves to its own parent, the channel's Series list
 * (`REQ-series-014` M5: the list is the Series page family's home and the way back), so the owner
 * lands where the series used to be listed instead of on a channel page that has no Series section
 * at all (`REQ-series-ui-001` N1).
 */
function SeriesDetailRoute() {
  const { channelId, seriesId } = Route.useParams();
  const navigate = useNavigate();

  return (
    <SeriesDetailPage
      channelId={channelId}
      seriesId={seriesId}
      onBackToChannel={() => {
        void navigate({ to: '/channels/$channelId/series', params: { channelId } });
      }}
      onDeleted={() => {
        void navigate({ to: '/channels/$channelId/series', params: { channelId } });
      }}
    />
  );
}
