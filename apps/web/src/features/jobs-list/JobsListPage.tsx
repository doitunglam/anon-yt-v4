import { useForm } from '@mantine/form';
import {
  Alert,
  Anchor,
  Button,
  Card,
  Group,
  Paper,
  Skeleton,
  Stack,
  Table,
  Text,
  Textarea,
  Title,
} from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { JobStatus } from '@aio/contract';
import { useApi } from '../../shared/api';
import { useActionToast } from '../../shared/ui/useActionToast';
import { StatusBadge } from '../../shared/ui/StatusBadge';
import { formatTimestamp } from '../../shared/ui/formatTimestamp';
import classes from './JobsListPage.module.css';

export interface JobsListPageProps {
  onSelectJob: (runId: string) => void;
  onJobCreated: (runId: string) => void;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Unknown error';
}

/** The create form's values, so a validation error is attached to the field it belongs to. */
interface NewJobValues {
  prompt: string;
}

/**
 * The Jobs overview at `/` and `/jobs` (REQ-channel-026.S2, docs/ui-guide.md §1–§4).
 *
 * One job per view: the owner reads the runs at a glance and starts one. The prompt form is an
 * `@mantine/form` uncontrolled form (RULE-mantine-full): validation lives in `validate`, the
 * submit runs through `form.onSubmit`, so the button can never fire an empty or double request and
 * every field error is rendered by the Mantine input that owns it. A failed create is reported in
 * an `Alert` beside the form and the prompt stays as typed, so a retry needs no retyping.
 *
 * The list names each run by its id (`Code`, monospace, tabular digits), its prompt and its status,
 * and every timestamp is rendered in the owner's locale rather than as a raw ISO string
 * (ui-checklist D6).
 */
export function JobsListPage({ onSelectJob, onJobCreated }: JobsListPageProps) {
  const { orpc } = useApi();
  const queryClient = useQueryClient();
  const { runWithToast } = useActionToast();

  const form = useForm<NewJobValues>({
    mode: 'uncontrolled',
    initialValues: { prompt: '' },
    validate: {
      // The API rejects an empty prompt, so the form says so in the same words as the server rule
      // instead of sending a request that can only fail.
      prompt: (value) => (value.trim().length > 0 ? null : 'Prompt is required'),
    },
  });

  const jobsQuery = useQuery(orpc.jobs.list.queryOptions());

  const createJobMutation = useMutation(
    orpc.jobs.create.mutationOptions({
      onSuccess: async (data) => {
        form.reset();
        await queryClient.invalidateQueries({ queryKey: orpc.jobs.list.key() });
        onJobCreated(data.runId);
      },
    }),
  );

  const jobs = jobsQuery.data ?? [];
  const createFailed = createJobMutation.isError;

  return (
    <Stack gap="lg">
      <Card component="section" aria-labelledby="new-job-heading">
        <Stack gap="md">
          <Title order={1} id="new-job-heading" size="h2">
            New job
          </Title>
          <form
            onSubmit={form.onSubmit(async (values) => {
              if (createJobMutation.isPending) {
                return;
              }
              try {
                await runWithToast(
                  () => createJobMutation.mutateAsync({ prompt: values.prompt.trim() }),
                  { pending: 'Starting job…', success: 'Job started', errorPrefix: 'Start failed' },
                );
              } catch {
                // The mutation retains its error for the form alert.
              }
            })}
          >
            <Stack gap="sm">
              <Textarea
                key={form.key('prompt')}
                label="Prompt"
                rows={3}
                placeholder="Describe the task for the agent…"
                disabled={createJobMutation.isPending}
                {...form.getInputProps('prompt')}
              />
              {createFailed ? (
                <Alert color="red" variant="light" title="Create failed" role="alert">
                  Failed to create job: {errorMessage(createJobMutation.error)}
                </Alert>
              ) : null}
              <Group justify="flex-end">
                <Button
                  type="submit"
                  mih={{ base: 44, sm: 'auto' }}
                  disabled={createJobMutation.isPending}
                  loading={createJobMutation.isPending}
                >
                  {createJobMutation.isPending ? 'Starting…' : 'Start job'}
                </Button>
              </Group>
            </Stack>
          </form>
        </Stack>
      </Card>

      <Card component="section" aria-labelledby="jobs-list-heading">
        <Stack gap="md">
          <Group justify="space-between" wrap="wrap" gap="sm">
            <Title order={2} id="jobs-list-heading" size="h4">
              Jobs
            </Title>
            <Button
              variant="default"
              mih={{ base: 44, sm: 'auto' }}
              onClick={() => void jobsQuery.refetch()}
              disabled={jobsQuery.isFetching}
              loading={jobsQuery.isFetching}
            >
              {jobsQuery.isFetching ? 'Refreshing…' : 'Refresh'}
            </Button>
          </Group>

          {jobsQuery.isLoading ? (
            <Stack gap="xs" aria-busy>
              <Skeleton height={36} radius="sm" />
              <Skeleton height={36} radius="sm" />
              <Skeleton height={36} radius="sm" />
            </Stack>
          ) : null}

          {jobsQuery.isError ? (
            <Alert color="red" variant="light" title="Load failed" role="alert">
              Failed to load jobs: {errorMessage(jobsQuery.error)}
            </Alert>
          ) : null}

          {jobsQuery.data && jobs.length === 0 ? (
            <Paper withBorder p="lg">
              <Stack align="center" gap="xs">
                <Text size="sm" c="dimmed">
                  No jobs yet. Submit a prompt above to start one.
                </Text>
              </Stack>
            </Paper>
          ) : null}

          {jobs.length > 0 ? (
            <Table.ScrollContainer minWidth={280}>
              <Table highlightOnHover verticalSpacing="sm">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Job</Table.Th>
                    <Table.Th visibleFrom="sm">Prompt</Table.Th>
                    <Table.Th>Status</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {jobs.map((job) => (
                    <Table.Tr key={job.runId}>
                      <Table.Td>
                        <Stack gap={2}>
                          <Anchor
                            href={`/jobs/${encodeURIComponent(job.runId)}`}
                            size="sm"
                            ff="monospace"
                            mih={{ base: 44, sm: 'auto' }}
                            onClick={(e) => {
                              e.preventDefault();
                              onSelectJob(job.runId);
                            }}
                          >
                            {job.runId}
                          </Anchor>
                          {job.prompt ? (
                            <Text size="xs" c="dimmed" lineClamp={1} hiddenFrom="sm">
                              {job.prompt}
                            </Text>
                          ) : null}
                          <Text size="xs" c="dimmed" ff="monospace" className={classes.tabularNums}>
                            Updated {formatTimestamp(job.updatedAt)}
                          </Text>
                        </Stack>
                      </Table.Td>
                      <Table.Td visibleFrom="sm">
                        {job.prompt ? (
                          <Text size="sm" lineClamp={2}>
                            {job.prompt}
                          </Text>
                        ) : null}
                      </Table.Td>
                      <Table.Td w={104}>
                        <StatusBadge status={job.status as JobStatus} />
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          ) : null}
        </Stack>
      </Card>
    </Stack>
  );
}
