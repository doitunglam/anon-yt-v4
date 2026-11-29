import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { SeriesDetailPage } from '../../features/series-detail';

export const Route = createFileRoute('/channels/$channelId_/series/$seriesId')({
  component: SeriesDetailRoute,
});

function SeriesDetailRoute() {
  const { channelId, seriesId } = Route.useParams();
  const navigate = useNavigate();

  return (
    <SeriesDetailPage
      channelId={channelId}
      seriesId={seriesId}
      onBackToChannel={() => {
        void navigate({ to: '/channels/$channelId', params: { channelId } });
      }}
      onDeleted={() => {
        void navigate({ to: '/channels/$channelId', params: { channelId } });
      }}
    />
  );
}
