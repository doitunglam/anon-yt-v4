import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { ChannelDetailHeading, ChannelDetailPage } from '../../features/channel-detail';

export const Route = createFileRoute('/channels/$channelId')({
  component: ChannelDetailRoute,
});

/**
 * The channel detail route (`REQ-channel-026` S9/S10, D15).
 *
 * The page's one `<h1>` is rendered here, beside the page, as a visually hidden channel-name
 * heading: the shell header shows the switcher, so the page never repeats the name as a visible
 * title. `ChannelDetailPage` keeps the profile, activity zone and editors.
 */
function ChannelDetailRoute() {
  const { channelId } = Route.useParams();
  const navigate = useNavigate();

  return (
    <>
      <ChannelDetailHeading channelId={channelId} />
      <ChannelDetailPage
        channelId={channelId}
        onDeleted={() => {
          void navigate({ to: '/channels' });
        }}
      />
    </>
  );
}
