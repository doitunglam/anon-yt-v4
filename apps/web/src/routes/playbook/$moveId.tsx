import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { PlaybookDetailPage } from '../../features/playbook-detail';

export const Route = createFileRoute('/playbook/$moveId')({
  component: PlaybookDetailRoute,
});

function PlaybookDetailRoute() {
  const { moveId } = Route.useParams();
  const navigate = useNavigate();

  return (
    <PlaybookDetailPage
      moveId={moveId}
      onBackToPlaybook={() => {
        void navigate({ to: '/playbook' });
      }}
    />
  );
}
