import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { PlaybookListPage } from '../../features/playbook-list';

export const Route = createFileRoute('/playbook/')({
  component: PlaybookIndexRoute,
});

function PlaybookIndexRoute() {
  const navigate = useNavigate();

  return (
    <PlaybookListPage
      onSelectMove={(moveId) => {
        void navigate({ to: '/playbook/$moveId', params: { moveId } });
      }}
    />
  );
}
