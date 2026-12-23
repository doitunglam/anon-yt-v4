import { createFileRoute, useRouter } from '@tanstack/react-router';
import { JobsListPage } from '../features/jobs-list';

export const Route = createFileRoute('/')({
  component: IndexRoute,
});

function IndexRoute() {
  const { history } = useRouter();

  return <JobsListPage onOpen={(href) => history.push(href)} />;
}
