import { useId, useState, type ReactNode } from 'react';
import { Alert, Anchor, Button, Group, Paper, Skeleton, Stack, Text, Title } from '@mantine/core';
import { useInterval } from '@mantine/hooks';
import { useQuery } from '@tanstack/react-query';
import type { Job } from '@aio/contract';
import { useApi } from '../../../../shared/api';
import { JobRow } from '../../components/JobRow';
import { groupJobs } from '../../model/jobGroups';

export interface JobsListPageProps {
  /** Opens an app path: a job page, the page that needs the owner, or Channels. */
  onOpen: (href: string) => void;
}

const FINISHED_PAGE = 20;
const LIVE_REFRESH_MS = 4_000;
const CLOCK_MS = 30_000;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Unknown error';
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const headingId = useId();
  return (
    <Stack component="section" aria-labelledby={headingId} gap="xs">
      <Title order={2} id={headingId} size="h4">
        {title}
      </Title>
      {children}
    </Stack>
  );
}

/**
 * The Jobs page at `/` and `/jobs`: what needs the owner, what is running, and what finished. Work
 * is started elsewhere (a series, an episode or a playbook move), so the page only reads.
 *
 * It refreshes itself while something is queued or running; TanStack Query holds the interval back
 * while the tab is hidden. A refresh keeps the rows on screen, so nothing jumps or flashes.
 */
export function JobsListPage({ onOpen }: JobsListPageProps) {
  const { orpc } = useApi();
  const [finishedShown, setFinishedShown] = useState(FINISHED_PAGE);
  const [now, setNow] = useState(() => Date.now());
  useInterval(() => setNow(Date.now()), CLOCK_MS, { autoInvoke: true });

  const jobsQuery = useQuery({
    ...orpc.jobs.list.queryOptions(),
    refetchInterval: (query) =>
      query.state.data && groupJobs(query.state.data).running.length > 0 ? LIVE_REFRESH_MS : false,
    refetchOnWindowFocus: 'always',
  });

  const jobs = jobsQuery.data;
  const groups = groupJobs(jobs ?? []);
  // A run that changed after the last clock tick is "now", never in the future.
  const clock = Math.max(now, jobsQuery.dataUpdatedAt);
  const rows = (items: Job[], needsYou = false) =>
    items.map((job) => (
      <JobRow key={job.runId} job={job} needsYou={needsYou} now={clock} onOpen={onOpen} />
    ));

  return (
    <Stack gap="lg">
      <Title order={1}>Jobs</Title>

      {jobsQuery.isLoading ? (
        <Stack gap="xs" role="status" aria-label="Loading jobs…">
          <Skeleton height={64} radius="md" />
          <Skeleton height={64} radius="md" />
          <Skeleton height={64} radius="md" />
        </Stack>
      ) : null}

      {jobs?.length === 0 ? (
        <Paper withBorder p="lg">
          <Stack align="center" gap="xs">
            <Text size="sm" c="dimmed">
              No jobs yet
            </Text>
            <Group justify="center">
              <Anchor
                href="/channels"
                size="sm"
                mih={{ base: 44, sm: 'auto' }}
                display="inline-flex"
                onClick={(event) => {
                  event.preventDefault();
                  onOpen('/channels');
                }}
              >
                Go to Channels
              </Anchor>
            </Group>
          </Stack>
        </Paper>
      ) : null}

      {jobs && jobs.length > 0 ? (
        <>
          <Section title="Needs you">
            {groups.needsYou.length > 0 ? (
              rows(groups.needsYou, true)
            ) : (
              <Text size="sm" c="dimmed">
                Nothing needs you
              </Text>
            )}
          </Section>
          {groups.running.length > 0 ? (
            <Section title="Running">{rows(groups.running)}</Section>
          ) : null}
          {groups.finished.length > 0 ? (
            <Section title="Finished">
              {rows(groups.finished.slice(0, finishedShown))}
              {groups.finished.length > finishedShown ? (
                <Group justify="center">
                  <Button
                    variant="default"
                    mih={{ base: 44, sm: 'auto' }}
                    onClick={() => setFinishedShown((shown) => shown + FINISHED_PAGE)}
                  >
                    Show more
                  </Button>
                </Group>
              ) : null}
            </Section>
          ) : null}
        </>
      ) : null}

      {/* Below the list, so a failed refresh never pushes the rows down. */}
      {jobsQuery.isError ? (
        <Alert color="red" variant="light" role="alert">
          {`Could not load jobs: ${errorMessage(jobsQuery.error)}`}
        </Alert>
      ) : null}
    </Stack>
  );
}
