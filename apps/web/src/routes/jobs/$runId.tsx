import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { JobDetailPage } from '../../features/job-detail';

export const Route = createFileRoute('/jobs/$runId')({
  component: JobDetailRoute,
});

function JobDetailRoute() {
  const { runId } = Route.useParams();
  const navigate = useNavigate();

  return (
    <JobDetailPage
      runId={runId}
      onBack={() => {
        void navigate({ to: '/' });
      }}
      onOpenSeries={(channelId, seriesId) => {
        void navigate({
          to: '/channels/$channelId/series/$seriesId',
          params: { channelId, seriesId },
        });
      }}
    />
  );
}
