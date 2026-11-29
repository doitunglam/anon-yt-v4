import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { ChannelDetailPage } from '../../features/channel-detail';

export const Route = createFileRoute('/channels/$channelId')({
  component: ChannelDetailRoute,
});

function ChannelDetailRoute() {
  const { channelId } = Route.useParams();
  const navigate = useNavigate();

  return (
    <ChannelDetailPage
      channelId={channelId}
      onDeleted={() => {
        void navigate({ to: '/channels' });
      }}
    />
  );
}
