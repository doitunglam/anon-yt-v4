import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { JobsListPage } from '../features/jobs-list';

export const Route = createFileRoute('/')({
  component: IndexRoute,
});

function IndexRoute() {
  const navigate = useNavigate();

  return (
    <JobsListPage
      onSelectJob={(runId) => {
        void navigate({ to: '/jobs/$runId', params: { runId } });
      }}
      onJobCreated={(runId) => {
        void navigate({ to: '/jobs/$runId', params: { runId } });
      }}
    />
  );
}
