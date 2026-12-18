import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { JobsListPage } from '../../features/jobs-list';

/**
 * The Jobs list at `/jobs` (REQ-channel-026.S2): the shell's `Jobs` link and the app root both
 * lead here, and `/jobs/$runId` hangs off it, so an owner who edits the URL keeps a working page
 * instead of a Not Found. The root route (/) renders the same page for the app's landing URL.
 */
export const Route = createFileRoute('/jobs/')({
  component: JobsIndexRoute,
});

function JobsIndexRoute() {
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
