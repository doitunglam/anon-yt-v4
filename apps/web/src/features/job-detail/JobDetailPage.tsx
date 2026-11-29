import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AgentEvent, JobStatus } from '@aio/contract';
import { useApi } from '../../shared/api';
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
        .filter((ev): ev is Extract<AgentEvent, { type: 'message.delta' }> => ev.type === 'message.delta')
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
  const finalMessage = completedEvent?.output ?? (streamedMessage.length > 0 ? streamedMessage : undefined);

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
    <div className="page-stack">
      <section className="card">
        <div className="job-header">
          <div>
            {onBack && (
              <div style={{ marginBottom: '0.5rem' }}>
                <a
                  href="/"
                  onClick={(e) => {
                    e.preventDefault();
                    onBack();
                  }}
                >
                  &larr; All jobs
                </a>
              </div>
            )}
            <h1 className="job-header__title">{runId}</h1>
            <div className="job-header__meta">
              <StatusBadge status={effectiveStatus} />
              <span className="stream-indicator" data-connection={connectionState}>
                Stream: {connectionState}
              </span>
            </div>
          </div>

          {showCancelButton && (
            <button
              type="button"
              className="btn btn--danger"
              disabled={cancelMutation.isPending}
              onClick={() => cancelMutation.mutate({ runId })}
            >
              {cancelMutation.isPending ? 'Cancelling...' : 'Cancel'}
            </button>
          )}
        </div>

        {jobQuery.isError && (
          <div className="alert-error" role="alert" style={{ marginTop: '0.75rem' }}>
            Failed to load job details:{' '}
            {jobQuery.error instanceof Error ? jobQuery.error.message : 'Unknown error'}
          </div>
        )}

        {cancelMutation.isError && (
          <div className="alert-error" role="alert" style={{ marginTop: '0.75rem' }}>
            Failed to cancel job:{' '}
            {cancelMutation.error instanceof Error ? cancelMutation.error.message : 'Unknown error'}
          </div>
        )}

        {streamError && connectionState === 'reconnecting' && (
          <p className="muted" style={{ marginTop: '0.75rem', marginBottom: 0 }}>
            Reconnecting to event stream ({streamError})...
          </p>
        )}
      </section>

      {showApprovalControls && (
        <section className="callout callout--approval" aria-label="Approval required">
          <h2 className="callout__title">Approval required</h2>
          <p className="callout__body" style={{ marginBottom: '0.75rem' }}>
            {latestEvent.prompt}
          </p>
          <div className="form-stack">
            <label className="form-label" htmlFor="approval-note">
              Note (optional)
            </label>
            <input
              id="approval-note"
              type="text"
              className="input"
              placeholder="Add an optional note..."
              value={approvalNote}
              onChange={(e) => setApprovalNote(e.target.value)}
              disabled={approveMutation.isPending}
            />
            {approveMutation.isError && (
              <div className="alert-error" role="alert">
                Failed to submit decision:{' '}
                {approveMutation.error instanceof Error
                  ? approveMutation.error.message
                  : 'Unknown error'}
              </div>
            )}
            <div className="form-actions">
              <button
                type="button"
                className="btn btn--success"
                disabled={approveMutation.isPending}
                onClick={() => handleDecision(true)}
              >
                Approve
              </button>
              <button
                type="button"
                className="btn btn--danger"
                disabled={approveMutation.isPending}
                onClick={() => handleDecision(false)}
              >
                Reject
              </button>
            </div>
          </div>
        </section>
      )}

      {effectiveStatus === 'completed' && (
        <section className="callout callout--completed" aria-label="Final message">
          <h2 className="callout__title">Final message</h2>
          <p className="callout__body">{finalMessage ?? 'Job completed.'}</p>
        </section>
      )}

      {effectiveStatus === 'failed' && failedEvent && (
        <section className="callout callout--failed" aria-label="Job failed">
          <h2 className="callout__title">Job failed</h2>
          <p className="callout__body">
            {failedEvent.code ? `[${failedEvent.code}] ${failedEvent.error}` : failedEvent.error}
          </p>
        </section>
      )}

      {effectiveStatus === 'cancelled' && (
        <section className="callout callout--cancelled" aria-label="Job cancelled">
          <h2 className="callout__title">Job cancelled</h2>
          <p className="callout__body">{cancelledEvent?.reason ?? 'This job was cancelled.'}</p>
        </section>
      )}

      <section className="card" aria-labelledby="timeline-heading">
        <h2 id="timeline-heading" className="card__title">
          Event timeline
        </h2>
        <EventTimeline events={events} />
      </section>
    </div>
  );
}
