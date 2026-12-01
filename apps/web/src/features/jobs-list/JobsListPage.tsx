import { useState, type FormEvent } from 'react';
import {
  Alert,
  Anchor,
  Button,
  Card,
  Group,
  Skeleton,
  Stack,
  Table,
  Text,
  Textarea,
  Title,
} from '@mantine/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useApi } from '../../shared/api';
import { MantineScope } from '../../shared/ui/MantineScope';
import { StatusBadge } from '../../shared/ui/StatusBadge';

export interface JobsListPageProps {
  onSelectJob: (runId: string) => void;
  onJobCreated: (runId: string) => void;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Unknown error';
}

export function JobsListPage({ onSelectJob, onJobCreated }: JobsListPageProps) {
  const { orpc } = useApi();
  const queryClient = useQueryClient();
  const [prompt, setPrompt] = useState('');

  const jobsQuery = useQuery(orpc.jobs.list.queryOptions());

  const createJobMutation = useMutation(
    orpc.jobs.create.mutationOptions({
      onSuccess: async (data) => {
        setPrompt('');
        await queryClient.invalidateQueries({ queryKey: orpc.jobs.list.key() });
        onJobCreated(data.runId);
      },
    }),
  );

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = prompt.trim();
    if (!trimmed || createJobMutation.isPending) {
      return;
    }
    createJobMutation.mutate({ prompt: trimmed });
  }

  const jobs = jobsQuery.data ?? [];

  return (
    <MantineScope>
      <Stack gap="lg">
        <Card component="section" aria-labelledby="new-job-heading">
          <Stack gap="md">
            <Title order={1} id="new-job-heading" size="h2">
              New job
            </Title>
            <form onSubmit={handleSubmit}>
              <Stack gap="sm">
                <Textarea
                  id="job-prompt"
                  label="Prompt"
                  rows={3}
                  placeholder="Describe the task for the agent…"
                  value={prompt}
                  onChange={(e) => setPrompt(e.currentTarget.value)}
                  disabled={createJobMutation.isPending}
                />
                {createJobMutation.isError ? (
                  <Alert color="red" variant="light" title="Create failed" role="alert">
                    Failed to create job: {errorMessage(createJobMutation.error)}
                  </Alert>
                ) : null}
                <Group justify="flex-end">
                  <Button
                    type="submit"
                    mih={{ base: 44, sm: 'auto' }}
                    disabled={!prompt.trim() || createJobMutation.isPending}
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
                onClick={() => void jobsQuery.refetch()}
                disabled={jobsQuery.isFetching}
                loading={jobsQuery.isFetching}
              >
                {jobsQuery.isFetching ? 'Refreshing…' : 'Refresh'}
              </Button>
            </Group>

            {jobsQuery.isLoading ? (
              <Stack gap="xs">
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
              <Text size="sm" c="dimmed">
                No jobs yet. Submit a prompt above to start one.
              </Text>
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
                              style={{ overflowWrap: 'anywhere' }}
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
                            <Text size="xs" c="dimmed" ff="monospace">
                              Updated {job.updatedAt}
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
                          <StatusBadge status={job.status} />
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
    </MantineScope>
  );
}
