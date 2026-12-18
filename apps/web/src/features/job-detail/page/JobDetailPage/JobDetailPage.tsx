import { useMemo, type ReactNode } from 'react';
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Group,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AgentEvent, JobStatus } from '@aio/contract';
import { useApi } from '../../../../shared/api';
import { useActionToast } from '../../../../shared/ui';
import { StatusBadge } from '../../../../shared/ui';
import { EventTimeline } from '../../components/EventTimeline';
import { useJobEvents } from '../../hooks/useJobEvents';
import classes from './JobDetailPage.module.css';

function statusFromEvent(event: AgentEvent): JobStatus {
  switch (event.type) {
    case 'queued':
      return 'queued';
    case 'running':
    case 'step':
    case 'tool.call':
    case 'tool.result':
    case 'message.delta':
    case 'resumed':
      return 'running';
    case 'awaiting_approval':
      return 'awaiting_approval';
    case 'completed':
      return 'completed';
    case 'failed':
      return 'failed';
    case 'cancelled':
      return 'cancelled';
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Unknown error';
}

/**
 * The stream connection as the owner reads it: one noun per state, sentence case (ui-checklist D5).
 * Mantine never shows the raw enum, so `reconnecting` is a word and not a status code.
 */
const CONNECTION_LABELS: Record<string, string> = {
  connecting: 'Connecting',
  connected: 'Connected',
  reconnecting: 'Reconnecting',
  closed: 'Closed',
  error: 'Error',
};

export interface JobDetailPageProps {
  runId: string;
  onBack?: () => void;
  onOpenSeries?: (channelId: string, seriesId: string) => void;
  reconnectDelayMs?: number;
}

/** The approval decision form: the note typed with the decision, owned by one card. */
interface ApprovalValues {
  note: string;
}

function ApprovalCard({
  prompt,
  pending,
  error,
  onDecision,
}: {
  prompt: ReactNode;
  pending: boolean;
  error: ReactNode;
  /** Submits one decision; resolves once the server confirmed it, so the note can be cleared. */
  onDecision: (approved: boolean, note: string) => Promise<void>;
}) {
  const form = useForm<ApprovalValues>({
    mode: 'uncontrolled',
    initialValues: { note: '' },
  });

  async function decide(approved: boolean) {
    const note = form.getValues().note.trim();
    await onDecision(approved, note);
    form.reset();
  }

  return (
    <Card component="section" aria-label="Approval required">
      <Stack gap="md">
        <Title order={2} size="h5">
          Approval required
        </Title>
        <Text size="sm">{prompt}</Text>
        <TextInput
          key={form.key('note')}
          label="Note (optional)"
          placeholder="Add an optional note…"
          disabled={pending}
          {...form.getInputProps('note')}
        />
        {error}
        <Group gap="sm" justify="flex-end">
          <Button
            mih={{ base: 44, sm: 'auto' }}
            disabled={pending}
            onClick={() => void decide(true)}
          >
            Approve
          </Button>
          <Button
            variant="default"
            color="red"
            mih={{ base: 44, sm: 'auto' }}
            disabled={pending}
            onClick={() => void decide(false)}
          >
            Reject
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}

/**
 * One run's page: its id and status lead, then whatever the run needs next (a decision, a failure,
 * its final message) and finally the live event timeline (docs/ui-guide.md §1 rules 1–5).
 *
 * The status shown is the newest event's, so it moves as the stream does; the page re-reads the run
 * after a decision or a cancel, and the approval note is an `@mantine/form` field (RULE-mantine-full)
 * so its `Note (optional)` label and its value survive a decision that is still in flight.
 */
export function JobDetailPage({
  runId,
  onBack,
  onOpenSeries,
  reconnectDelayMs,
}: JobDetailPageProps) {
  const { orpc } = useApi();
  const queryClient = useQueryClient();
  const { runWithToast } = useActionToast();

  const jobQuery = useQuery(orpc.jobs.get.queryOptions({ input: { runId } }));
  const { events, connectionState, streamError } = useJobEvents(runId, { reconnectDelayMs });

  const latestEvent = events.length > 0 ? events[events.length - 1] : undefined;

  const effectiveStatus: JobStatus = useMemo(() => {
    if (latestEvent) {
      return statusFromEvent(latestEvent);
    }
    return jobQuery.data?.status ?? 'queued';
  }, [latestEvent, jobQuery.data?.status]);

  const completedEvent = useMemo(() => findLastEvent(events, 'completed'), [events]);
  const failedEvent = useMemo(() => findLastEvent(events, 'failed'), [events]);
  const cancelledEvent = useMemo(() => findLastEvent(events, 'cancelled'), [events]);

  const streamedMessage = useMemo(
    () =>
      events
        .filter(
          (ev): ev is Extract<AgentEvent, { type: 'message.delta' }> => ev.type === 'message.delta',
        )
        .map((ev) => ev.delta)
        .join(''),
    [events],
  );

  const approveMutation = useMutation(
    orpc.jobs.approve.mutationOptions({
      onSuccess: async () => {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: orpc.jobs.get.key({ input: { runId } }) }),
          queryClient.invalidateQueries({ queryKey: orpc.jobs.list.key() }),
        ]);
      },
    }),
  );

  const cancelMutation = useMutation(
    orpc.jobs.cancel.mutationOptions({
      onSuccess: async () => {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: orpc.jobs.get.key({ input: { runId } }) }),
          queryClient.invalidateQueries({ queryKey: orpc.jobs.list.key() }),
        ]);
      },
    }),
  );

  const isSeriesRun = jobQuery.data?.kind === 'series_plan';
  const seriesHref =
    isSeriesRun && jobQuery.data?.channelId && jobQuery.data?.seriesId
      ? `/channels/${jobQuery.data.channelId}/series/${jobQuery.data.seriesId}`
      : null;
  // A Playbook move build is decided only on its move page (P3-R6), so this page links there and
  // never offers the generic decision controls; a detached run (`moveId: null`) shows neither.
  const isPlaybookMoveRun = jobQuery.data?.kind === 'playbook-move';
  const moveHref =
    isPlaybookMoveRun && jobQuery.data?.moveId ? `/playbook/${jobQuery.data.moveId}` : null;
  // An episode production run is decided only on its episode page (P4-R7), so this page links
  // there and never offers the generic decision controls; a detached run (`episodeId: null`) shows neither.
  const isEpisodeRun = jobQuery.data?.kind === 'episode';
  const episodeHref =
    isEpisodeRun && jobQuery.data?.episodeId ? `/episodes/${jobQuery.data.episodeId}` : null;
  const showApprovalControls =
    !isSeriesRun && !isPlaybookMoveRun && !isEpisodeRun && latestEvent?.type === 'awaiting_approval';
  const showCancelButton =
    !isSeriesRun &&
    !isPlaybookMoveRun &&
    !isEpisodeRun &&
    (effectiveStatus === 'running' || effectiveStatus === 'queued');
  const finalMessage =
    completedEvent?.output ?? (streamedMessage.length > 0 ? streamedMessage : undefined);

  async function handleDecision(approved: boolean, note: string) {
    if (approveMutation.isPending) {
      return;
    }
    try {
      await runWithToast(
        () => approveMutation.mutateAsync({ runId, approved, ...(note ? { note } : {}) }),
        {
          pending: 'Submitting decision…',
          success: approved ? 'Job approved' : 'Job rejected',
          errorPrefix: 'Decision failed',
        },
      );
    } catch {
      // The failure is shown in the alert beside the decision, and the note stays as typed.
    }
  }

  return (
    <Stack gap="lg">
      <Card component="section">
        <Stack gap="md">
          {onBack ? (
            <Anchor
              href="/"
              size="sm"
              mih={{ base: 44, sm: 'auto' }}
              onClick={(event) => {
                event.preventDefault();
                onBack();
              }}
            >
              ← All jobs
            </Anchor>
          ) : null}

          <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
            <Stack gap="xs" miw={0}>
              <Title order={1} size="h2" className={classes.wrapAnywhere}>
                {runId}
              </Title>
              <Group gap="sm" wrap="wrap">
                <StatusBadge status={effectiveStatus} />
                <Badge variant="light" color="gray" radius="sm">
                  Stream: {CONNECTION_LABELS[connectionState] ?? connectionState}
                </Badge>
              </Group>
            </Stack>

            {seriesHref ? (
              <Anchor
                href={seriesHref}
                size="sm"
                mih={{ base: 44, sm: 'auto' }}
                onClick={(event) => {
                  if (onOpenSeries && jobQuery.data?.channelId && jobQuery.data?.seriesId) {
                    event.preventDefault();
                    onOpenSeries(jobQuery.data.channelId, jobQuery.data.seriesId);
                  }
                }}
              >
                Open series
              </Anchor>
            ) : null}

            {moveHref ? (
              <Anchor href={moveHref} size="sm" mih={{ base: 44, sm: 'auto' }}>
                Open move
              </Anchor>
            ) : null}

            {episodeHref ? (
              <Anchor href={episodeHref} size="sm" mih={{ base: 44, sm: 'auto' }}>
                Open episode
              </Anchor>
            ) : null}

            {showCancelButton ? (
              <Button
                variant="default"
                color="red"
                mih={{ base: 44, sm: 'auto' }}
                disabled={cancelMutation.isPending}
                loading={cancelMutation.isPending}
                onClick={() => {
                  void runWithToast(() => cancelMutation.mutateAsync({ runId }), {
                    pending: 'Cancelling job…',
                    success: 'Job cancelled',
                    errorPrefix: 'Cancel failed',
                  }).catch(() => {});
                }}
              >
                {cancelMutation.isPending ? 'Cancelling…' : 'Cancel'}
              </Button>
            ) : null}
          </Group>
        </Stack>
      </Card>

      {jobQuery.isError ? (
        <Alert color="red" variant="light" title="Load failed" role="alert">
          Failed to load job details: {errorMessage(jobQuery.error)}
        </Alert>
      ) : null}

      {cancelMutation.isError ? (
        <Alert color="red" variant="light" title="Cancel failed" role="alert">
          Failed to cancel job: {errorMessage(cancelMutation.error)}
        </Alert>
      ) : null}

      {streamError && connectionState === 'reconnecting' ? (
        <Text size="sm" c="dimmed">
          Reconnecting to event stream ({streamError})…
        </Text>
      ) : null}

      {showApprovalControls ? (
        <ApprovalCard
          prompt={latestEvent.prompt}
          pending={approveMutation.isPending}
          error={
            approveMutation.isError ? (
              <Alert color="red" variant="light" title="Decision failed" role="alert">
                Failed to submit decision: {errorMessage(approveMutation.error)}
              </Alert>
            ) : null
          }
          onDecision={handleDecision}
        />
      ) : null}

      {effectiveStatus === 'completed' ? (
        <Card component="section" aria-label="Final message">
          <Stack gap="xs">
            <Title order={2} size="h5">
              Final message
            </Title>
            <Text size="sm" className={classes.wrapAnywhere}>
              {finalMessage ?? 'Job completed.'}
            </Text>
          </Stack>
        </Card>
      ) : null}

      {effectiveStatus === 'failed' && failedEvent ? (
        <Alert color="red" variant="light" title="Job failed" aria-label="Job failed">
          {failedEvent.code ? `[${failedEvent.code}] ${failedEvent.error}` : failedEvent.error}
        </Alert>
      ) : null}

      {effectiveStatus === 'cancelled' ? (
        <Alert color="gray" variant="light" title="Job cancelled" aria-label="Job cancelled">
          {cancelledEvent?.reason ?? 'This job was cancelled.'}
        </Alert>
      ) : null}

      <Card component="section" aria-labelledby="timeline-heading">
        <Stack gap="md">
          <Title order={2} id="timeline-heading" size="h4">
            Event timeline
          </Title>
          <EventTimeline events={events} />
        </Stack>
      </Card>
    </Stack>
  );
}

/** The last event of one type, so its output or reason is the one the run settled on. */
function findLastEvent<T extends AgentEvent['type']>(
  events: AgentEvent[],
  type: T,
): Extract<AgentEvent, { type: T }> | undefined {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event && event.type === type) {
      return event as Extract<AgentEvent, { type: T }>;
    }
  }
  return undefined;
}
