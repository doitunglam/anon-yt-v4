import { createFileRoute } from '@tanstack/react-router';
import { EpisodeDetailPage } from '../../features/episode-detail';

export const Route = createFileRoute('/episodes/$episodeId')({
  component: EpisodeDetailRoute,
});

function EpisodeDetailRoute() {
  const { episodeId } = Route.useParams();
  return <EpisodeDetailPage episodeId={episodeId} />;
}
