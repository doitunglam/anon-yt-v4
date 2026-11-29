import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { ChannelDetailPage } from '../../features/channel-detail';
import { ChannelSeriesSection } from '../../features/series-list';

export const Route = createFileRoute('/channels/$channelId')({
  component: ChannelDetailRoute,
});

function ChannelDetailRoute() {
  const { channelId } = Route.useParams();
  const navigate = useNavigate();

  return (
    <div className="page-stack">
      <ChannelDetailPage
        channelId={channelId}
        onDeleted={() => {
          void navigate({ to: '/channels' });
        }}
      />
      <ChannelSeriesSection
        channelId={channelId}
        onSelectSeries={(seriesId) => {
          void navigate({
            to: '/channels/$channelId/series/$seriesId',
            params: { channelId, seriesId },
          });
        }}
      />
    </div>
  );
}
