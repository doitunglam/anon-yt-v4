import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { ChannelsListPage } from '../../features/channels-list';

export const Route = createFileRoute('/channels/')({
  component: ChannelsIndexRoute,
});

function ChannelsIndexRoute() {
  const navigate = useNavigate();

  return (
    <ChannelsListPage
      onSelectChannel={(channelId) => {
        void navigate({ to: '/channels/$channelId', params: { channelId } });
      }}
      onChannelCreated={(channelId) => {
        void navigate({ to: '/channels/$channelId', params: { channelId } });
      }}
    />
  );
}
