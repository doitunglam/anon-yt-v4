import { createFileRoute } from '@tanstack/react-router';
import { PlaybookDetailPage } from '../../features/playbook-detail';

export const Route = createFileRoute('/playbook/$moveId')({
  component: PlaybookDetailRoute,
});

/**
 * `/playbook/$moveId`: the move detail page. The sidebar's `Playbook` row is the way back, so the
 * route passes no back handler (`REQ-playbook-ui-001.S6`).
 */
function PlaybookDetailRoute() {
  const { moveId } = Route.useParams();
  return <PlaybookDetailPage moveId={moveId} />;
}
