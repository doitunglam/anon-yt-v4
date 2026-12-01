import { useMemo, useState } from 'react';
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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AgentEvent, JobStatus } from '@aio/contract';
import { useApi } from '../../shared/api';
import { MantineScope } from '../../shared/ui/MantineScope';
import { StatusBadge } from '../../shared/ui/StatusBadge';
import { EventTimeline } from './EventTimeline';
import { useJobEvents } from './useJobEvents';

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

export interface JobDetailPageProps {
  runId: string;
  onBack?: () => void;
  reconnectDelayMs?: number;
}

export function JobDetailPage({ runId, onBack, reconnectDelayMs }: JobDetailPageProps) {
  const { orpc } = useApi();
  const queryClient = useQueryClient();
  const [approvalNote, setApprovalNote] = useState('');

  const jobQuery = useQuery(orpc.jobs.get.queryOptions({ input: { runId } }));
  const { events, connectionState, streamError } = useJobEvents(runId, { reconnectDelayMs });

  const latestEvent = events.length > 0 ? events[events.length - 1] : undefined;

  const effectiveStatus: JobStatus = useMemo(() => {
    if (latestEvent) {
      return statusFromEvent(latestEvent);
    }
    return jobQuery.data?.status ?? 'queued';
  }, [latestEvent, jobQuery.data?.status]);

  const completedEvent = useMemo(() => {
    for (let i = events.length - 1; i >= 0; i -= 1) {
      const ev = events[i];
      if (ev && ev.type === 'completed') {
        return ev;
      }
    }
    return undefined;
  }, [events]);

  const failedEvent = useMemo(() => {
    for (let i = events.length - 1; i >= 0; i -= 1) {
      const ev = events[i];
      if (ev && ev.type === 'failed') {
        return ev;
      }
    }
    return undefined;
  }, [events]);

  const cancelledEvent = useMemo(() => {
    for (let i = events.length - 1; i >= 0; i -= 1) {
      const ev = events[i];
      if (ev && ev.type === 'cancelled') {
        return ev;
      }
    }
    return undefined;
  }, [events]);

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
        setApprovalNote('');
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

  const showApprovalControls = latestEvent?.type === 'awaiting_approval';
  const showCancelButton = effectiveStatus === 'running' || effectiveStatus === 'queued';
  const finalMessage =
    completedEvent?.output ?? (streamedMessage.length > 0 ? streamedMessage : undefined);

  function handleDecision(approved: boolean) {
    if (approveMutation.isPending) {
      return;
    }
    const trimmedNote = approvalNote.trim();
    approveMutation.mutate({
      runId,
      approved,
      ...(trimmedNote ? { note: trimmedNote } : {}),
    });
  }

  return (
    <MantineScope>
      <Stack gap="lg">
        <Card component="section">
          <Stack gap="md">
            {onBack ? (
              <Anchor
                href="/"
                size="sm"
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
                <Title order={1} size="h2" style={{ overflowWrap: 'anywhere' }}>
                  {runId}
                </Title>
                <Group gap="sm" wrap="wrap">
                  <StatusBadge status={effectiveStatus} />
                  <Badge variant="light" color="gray" radius="sm">
                    Stream: {connectionState}
                  </Badge>
                </Group>
              </Stack>

              {showCancelButton ? (
                <Button
                  variant="default"
                  color="red"
                  mih={{ base: 44, sm: 'auto' }}
                  disabled={cancelMutation.isPending}
                  loading={cancelMutation.isPending}
                  onClick={() => cancelMutation.mutate({ runId })}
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
          <Card component="section" aria-label="Approval required">
            <Stack gap="md">
              <Title order={2} size="h5">
                Approval required
              </Title>
              <Text size="sm">{latestEvent.prompt}</Text>
              <TextInput
                id="approval-note"
                label="Note (optional)"
                placeholder="Add an optional note…"
                value={approvalNote}
                onChange={(event) => setApprovalNote(event.currentTarget.value)}
                disabled={approveMutation.isPending}
              />
              {approveMutation.isError ? (
                <Alert color="red" variant="light" title="Decision failed" role="alert">
                  Failed to submit decision: {errorMessage(approveMutation.error)}
                </Alert>
              ) : null}
              <Group gap="sm" justify="flex-end">
                <Button
                  mih={{ base: 44, sm: 'auto' }}
                  disabled={approveMutation.isPending}
                  onClick={() => handleDecision(true)}
                >
                  Approve
                </Button>
                <Button
                  variant="default"
                  color="red"
                  mih={{ base: 44, sm: 'auto' }}
                  disabled={approveMutation.isPending}
                  onClick={() => handleDecision(false)}
                >
                  Reject
                </Button>
              </Group>
            </Stack>
          </Card>
        ) : null}

        {effectiveStatus === 'completed' ? (
          <Card component="section" aria-label="Final message">
            <Stack gap="xs">
              <Title order={2} size="h5">
                Final message
              </Title>
              <Text size="sm">{finalMessage ?? 'Job completed.'}</Text>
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
    </MantineScope>
  );
}
