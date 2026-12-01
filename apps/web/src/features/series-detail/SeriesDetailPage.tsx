import type { AgentEvent, FieldValuePatch, SeriesPlanStatus } from '@aio/contract';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useApi } from '../../shared/api';
import { useAssistantItem } from '../../shared/assistant/item-registry';
import { useActionToast } from '../../shared/ui/useActionToast';

export interface SeriesDetailPageProps {
  channelId: string;
  seriesId: string;
  onBackToChannel?: () => void;
  onDeleted?: () => void;
}

const PLAN_STATUS_LABELS: Record<SeriesPlanStatus, string> = {
  none: 'None',
  drafting: 'Drafting',
  proposed: 'Proposed',
  approved: 'Approved',
  failed: 'Failed',
};

function producible(status: string): boolean {
  return status === 'planned' || status === 'cancelled';
}

function ordinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  const mod10 = n % 10;
  if (mod10 === 1) return `${n}st`;
  if (mod10 === 2) return `${n}nd`;
  if (mod10 === 3) return `${n}rd`;
  return `${n}th`;
}

/** The truthful episode-card status text (REQ-video-018 M3). */
function episodeStatusLabel(ep: { status: string; linePosition?: number | null }): string {
  switch (ep.status) {
    case 'waiting':
      return typeof ep.linePosition === 'number'
        ? `Waiting · ${ordinal(ep.linePosition)} in line`
        : 'Waiting';
    case 'producing':
      return 'Producing';
    case 'held':
      return 'Waiting for review';
    case 'failed':
      return 'Failed';
    case 'cancelled':
      return 'Cancelled';
    case 'done':
      return 'Done';
    default:
      return 'Planned';
  }
}

const PLAN_STATUS_TONES: Record<SeriesPlanStatus, string> = {
  none: 'badge--neutral',
  drafting: 'badge--info',
  proposed: 'badge--warning',
  approved: 'badge--success',
  failed: 'badge--danger',
};

export function SeriesDetailPage({
  channelId,
  seriesId,
  onBackToChannel,
  onDeleted,
}: SeriesDetailPageProps) {
  const { client } = useApi();
  const queryClient = useQueryClient();
  const { runWithToast } = useActionToast();

  const [liveEvents, setLiveEvents] = useState<AgentEvent[]>([]);
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editTopic, setEditTopic] = useState('');
  const [editEpisodeCount, setEditEpisodeCount] = useState('5');
  const [reworkNotes, setReworkNotes] = useState('');
  const [fieldDrafts, setFieldDrafts] = useState<Record<string, string>>({});
  const [reconnecting, setReconnecting] = useState(false);
  /** Highest seq seen per run id, kept across the series' state changes (REQ-series-015 M9). */
  const seenSeqByRun = useRef<Map<string, number>>(new Map());
  const [actionBusy, setActionBusy] = useState<
    null | 'update' | 'delete' | 'start' | 'approve' | 'rework' | 'retry' | 'fields'
  >(null);

  const seriesQuery = useQuery({
    queryKey: ['series', 'detail', seriesId],
    queryFn: () => client.series.get({ seriesId }),
  });

  const channelQuery = useQuery({
    queryKey: ['channels', 'detail', channelId],
    queryFn: () => client.channels.get({ channelId }),
  });

  const series = seriesQuery.data;
  // Publishes this series so the root layout offers the one shared assistant for it (M1).
  useAssistantItem(
    series
      ? {
          kind: 'series',
          id: series.id,
          title: series.title,
          request: `Work on the "${series.title}" series`,
        }
      : null,
  );
  const channel = channelQuery.data;

  // Sync edit form and custom field drafts when series loads or updates
  useEffect(() => {
    if (!series) return;
    setEditTitle(series.title);
    setEditTopic(series.topic);
    setEditEpisodeCount(String(series.episodeCount));

    const nextDrafts: Record<string, string> = {};
    for (const def of series.fieldDefinitions) {
      const val = series.fieldValues[def.key];
      if (Array.isArray(val)) {
        nextDrafts[def.key] = val.join('\n');
      } else if (typeof val === 'string') {
        nextDrafts[def.key] = val;
      } else {
        nextDrafts[def.key] = '';
      }
    }
    setFieldDrafts(nextDrafts);
  }, [series]);

  // Subscribe to resumable SSE plan events while drafting
  const isDrafting = series?.planStatus === 'drafting';
  const activeRunId = series?.activeRunId ?? null;

  useEffect(() => {
    if (!isDrafting || !activeRunId) {
      setLiveEvents([]);
      setReconnecting(false);
      return;
    }

    const runId = activeRunId;
    const controller = new AbortController();
    const eventsBySeq = new Map<number, AgentEvent>();
    setLiveEvents([]);
    setReconnecting(false);

    const highestSeq = () => seenSeqByRun.current.get(runId) ?? 0;

    async function refreshLists() {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['series', 'list', channelId] }),
        queryClient.invalidateQueries({ queryKey: ['channels', 'detail', channelId] }),
      ]);
    }

    /**
     * Re-reads the series; before a reconnect and on `awaiting_approval`, whose meaning depends on
     * what the server now says (REQ-series-015 M4, M11).
     */
    async function reReadRun() {
      try {
        const fresh = await client.series.get({ seriesId });
        queryClient.setQueryData(['series', 'detail', seriesId], fresh);
        await refreshLists();
        return fresh.planStatus === 'drafting' && fresh.activeRunId === runId;
      } catch {
        // Keep following while the re-read cannot say otherwise; the next reconnect re-reads.
        return true;
      }
    }

    async function consume() {
      let delay = 250;
      while (!controller.signal.aborted) {
        let thisStreamDeliveredEvent = false;
        try {
          const afterSeq = highestSeq();
          const iterator = await client.series.planEvents(
            afterSeq > 0 ? { seriesId, afterSeq } : { seriesId },
            { signal: controller.signal },
          );
          setReconnecting(false);

          for await (const ev of iterator) {
            if (controller.signal.aborted) return;
            // Ignore events from another run (REQ-series-015 M12, N2, N7).
            if (ev.runId !== runId) {
              // Re-read the series to see if the active run changed.
              await reReadRun();
              continue;
            }
            // A resumed stream can replay events at or below the last seq: drop them, so nothing
            // is shown twice and a replayed `awaiting_approval` cannot stop the live updates
            // (REQ-series-015 M10, N3).
            if (ev.seq <= highestSeq()) continue;
            thisStreamDeliveredEvent = true;
            seenSeqByRun.current.set(runId, ev.seq);
            eventsBySeq.set(ev.seq, ev);
            setLiveEvents(Array.from(eventsBySeq.values()).sort((a, b) => a.seq - b.seq));

            if (ev.type === 'awaiting_approval') {
              if (controller.signal.aborted) return;
              const stillDrafting = await reReadRun();
              if (controller.signal.aborted) return;
              // An approve already resumed this run: keep following it (REQ-series-015 M11).
              if (stillDrafting) continue;
              return;
            }

            if (ev.type === 'completed' || ev.type === 'failed' || ev.type === 'cancelled') {
              await reReadRun();
              return;
            }
          }
        } catch {
          if (controller.signal.aborted) return;
        }

        if (controller.signal.aborted) return;
        // REQ-series-015 M4: keep reconnecting even after a stream that opened and closed with
        // no event. The backoff is ONLY reset after a stream delivered an event.
        if (thisStreamDeliveredEvent) {
          delay = 250;
        }
        if (!(await reReadRun())) return;
        if (controller.signal.aborted) return;
        setReconnecting(true);
        await new Promise((resolve) => setTimeout(resolve, delay));
        delay = Math.min(delay * 2, 5000);
      }
    }

    void consume();
    return () => {
      controller.abort();
    };
  }, [client, seriesId, channelId, isDrafting, activeRunId, queryClient]);

  async function invalidateSeriesQueries() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['series', 'detail', seriesId] }),
      queryClient.invalidateQueries({ queryKey: ['series', 'list', channelId] }),
      queryClient.invalidateQueries({ queryKey: ['channels', 'detail', channelId] }),
      queryClient.invalidateQueries({ queryKey: ['channels', 'list'] }),
    ]);
  }

  /**
   * Produces one episode from its card (REQ-video-018 M3). The server decides from the locked row;
   * after the action the series and the episode are re-read so the card shows the true state.
   */
  async function handleProduceEpisode(episodeId: string) {
    setActionBusy('start');
    try {
      await runWithToast(
        async () => {
          await client.episodes.produce({ episodeId });
          await queryClient.invalidateQueries({ queryKey: ['episodes', 'detail', episodeId] });
          return refreshAfterAction();
        },
        {
          pending: 'Producing episode…',
          success: (result: { refreshFailed: boolean; reason: string }) =>
            result.refreshFailed
              ? `Episode queued, but refresh failed: ${result.reason}`
              : 'Episode queued',
          errorPrefix: 'Could not produce episode',
        },
        {
          onError: async (error) => {
            const reason = error instanceof Error ? error.message : String(error);
            const refreshResult = await refreshAfterAction();
            return refreshResult.refreshFailed
              ? `Could not produce episode: ${reason}, but refresh failed: ${refreshResult.reason}`
              : `Could not produce episode: ${reason}`;
          },
        },
      );
    } catch {
      // Handled by toast
    } finally {
      setActionBusy(null);
    }
  }

  /**
   * After a confirmed action, show the server state. When that re-read fails the action is still
   * confirmed, so the toast says `<success>, but refresh failed: <reason>`, never a failed action
   * (REQ-series-015 M7, N5).
   */
  async function refreshAfterAction(): Promise<{ refreshFailed: boolean; reason: string }> {
    try {
      const fresh = await client.series.get({ seriesId });
      queryClient.setQueryData(['series', 'detail', seriesId], fresh);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['series', 'list', channelId] }),
        queryClient.invalidateQueries({ queryKey: ['channels', 'detail', channelId] }),
        queryClient.invalidateQueries({ queryKey: ['channels', 'list'] }),
      ]);
      return { refreshFailed: false, reason: '' };
    } catch (error) {
      const reason =
        error instanceof Error && error.message.trim().length > 0
          ? error.message
          : 'Unexpected error';
      return { refreshFailed: true, reason };
    }
  }

  function confirmedSuccess(success: string) {
    return (result: { refreshFailed: boolean; reason: string }) =>
      result.refreshFailed ? `${success}, but refresh failed: ${result.reason}` : success;
  }

  async function handleUpdate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = editTitle.trim();
    if (!trimmed) return;
    const count = Number.parseInt(editEpisodeCount, 10);

    setActionBusy('update');
    try {
      await runWithToast(
        async () => {
          await client.series.update({
            seriesId,
            title: trimmed,
            topic: editTopic.trim(),
            episodeCount: Number.isInteger(count) ? count : undefined,
          });
          return refreshAfterAction();
        },
        {
          pending: 'Saving series…',
          success: confirmedSuccess('Series updated'),
          errorPrefix: 'Could not update series',
        },
        {
          onError: async (error) => {
            try {
              const refreshResult = await refreshAfterAction();
              const reason = error instanceof Error ? error.message : String(error);
              if (refreshResult.refreshFailed) {
                return `Could not update series: ${reason}, but refresh failed: ${refreshResult.reason}`;
              }
              return `Could not update series: ${reason}`;
            } catch {
              const reason = error instanceof Error ? error.message : String(error);
              return `Could not update series: ${reason}, but refresh failed: Unexpected error`;
            }
          },
        },
      );
      setEditing(false);
    } catch {
      // Handled by toast
    } finally {
      setActionBusy(null);
    }
  }

  async function handleDelete() {
    setActionBusy('delete');
    try {
      await runWithToast(
        async () => {
          await client.series.delete({ seriesId });
          await invalidateSeriesQueries();
        },
        {
          pending: 'Deleting series…',
          success: 'Series deleted',
          errorPrefix: 'Could not delete series',
        },
        {
          onError: async (error) => {
            try {
              const refreshResult = await refreshAfterAction();
              const reason = error instanceof Error ? error.message : String(error);
              if (refreshResult.refreshFailed) {
                return `Could not delete series: ${reason}, but refresh failed: ${refreshResult.reason}`;
              }
              return `Could not delete series: ${reason}`;
            } catch {
              const reason = error instanceof Error ? error.message : String(error);
              return `Could not delete series: ${reason}, but refresh failed: Unexpected error`;
            }
          },
        },
      );
      onDeleted?.();
    } catch {
      // Handled by toast
    } finally {
      setActionBusy(null);
    }
  }

  async function handleStartPlan() {
    setActionBusy('start');
    try {
      await runWithToast(
        async () => {
          await client.series.startPlan({ seriesId });
          return refreshAfterAction();
        },
        {
          pending: 'Starting series plan…',
          success: confirmedSuccess('Series plan started'),
          errorPrefix: 'Could not start plan',
        },
        {
          onError: async (error) => {
            try {
              const refreshResult = await refreshAfterAction();
              const reason = error instanceof Error ? error.message : String(error);
              if (refreshResult.refreshFailed) {
                return `Could not start plan: ${reason}, but refresh failed: ${refreshResult.reason}`;
              }
              return `Could not start plan: ${reason}`;
            } catch {
              const reason = error instanceof Error ? error.message : String(error);
              return `Could not start plan: ${reason}, but refresh failed: Unexpected error`;
            }
          },
        },
      );
    } catch {
      // Handled by toast
    } finally {
      setActionBusy(null);
    }
  }

  async function handleApprovePlan() {
    setActionBusy('approve');
    try {
      await runWithToast(
        async () => {
          await client.series.approvePlan({ seriesId });
          return refreshAfterAction();
        },
        {
          pending: 'Approving plan…',
          success: confirmedSuccess('Plan approved'),
          errorPrefix: 'Could not approve plan',
        },
        {
          onError: async (error) => {
            try {
              const refreshResult = await refreshAfterAction();
              const reason = error instanceof Error ? error.message : String(error);
              if (refreshResult.refreshFailed) {
                return `Could not approve plan: ${reason}, but refresh failed: ${refreshResult.reason}`;
              }
              return `Could not approve plan: ${reason}`;
            } catch {
              const reason = error instanceof Error ? error.message : String(error);
              return `Could not approve plan: ${reason}, but refresh failed: Unexpected error`;
            }
          },
        },
      );
    } catch {
      // Handled by toast
    } finally {
      setActionBusy(null);
    }
  }

  async function handleReworkPlan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const notes = reworkNotes.trim();
    if (!notes) return;

    setActionBusy('rework');
    try {
      await runWithToast(
        async () => {
          await client.series.reworkPlan({ seriesId, notes });
          return refreshAfterAction();
        },
        {
          pending: 'Reworking plan…',
          success: confirmedSuccess('Rework started'),
          errorPrefix: 'Could not rework plan',
        },
        {
          onError: async (error) => {
            try {
              const refreshResult = await refreshAfterAction();
              const reason = error instanceof Error ? error.message : String(error);
              if (refreshResult.refreshFailed) {
                return `Could not rework plan: ${reason}, but refresh failed: ${refreshResult.reason}`;
              }
              return `Could not rework plan: ${reason}`;
            } catch {
              const reason = error instanceof Error ? error.message : String(error);
              return `Could not rework plan: ${reason}, but refresh failed: Unexpected error`;
            }
          },
        },
      );
      setReworkNotes('');
    } catch {
      // Handled by toast
    } finally {
      setActionBusy(null);
    }
  }

  async function handleRetryTask() {
    setActionBusy('retry');
    try {
      await runWithToast(
        async () => {
          await client.series.retryPlanTask({ seriesId });
          return refreshAfterAction();
        },
        {
          pending: 'Retrying failed task…',
          success: confirmedSuccess('Retry started'),
          errorPrefix: 'Could not retry task',
        },
        {
          onError: async (error) => {
            try {
              const refreshResult = await refreshAfterAction();
              const reason = error instanceof Error ? error.message : String(error);
              if (refreshResult.refreshFailed) {
                return `Could not retry task: ${reason}, but refresh failed: ${refreshResult.reason}`;
              }
              return `Could not retry task: ${reason}`;
            } catch {
              const reason = error instanceof Error ? error.message : String(error);
              return `Could not retry task: ${reason}, but refresh failed: Unexpected error`;
            }
          },
        },
      );
    } catch {
      // Handled by toast
    } finally {
      setActionBusy(null);
    }
  }

  async function handleSaveCustomFields(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!series) return;

    const patch: FieldValuePatch = {};
    for (const def of series.fieldDefinitions) {
      const raw = fieldDrafts[def.key] ?? '';
      if (def.kind === 'lines') {
        const lines = raw
          .split('\n')
          .map((l) => l.trim())
          .filter((l) => l.length > 0);
        patch[def.key] = lines.length > 0 ? lines : null;
      } else {
        patch[def.key] = raw.trim().length > 0 ? raw : null;
      }
    }

    setActionBusy('fields');
    try {
      await runWithToast(
        async () => {
          await client.channels.setFieldValues({
            channelId,
            level: 'series',
            entityId: seriesId,
            values: patch,
          });
          return refreshAfterAction();
        },
        {
          pending: 'Saving series custom fields…',
          success: confirmedSuccess('Series custom fields saved'),
          errorPrefix: 'Could not save custom fields',
        },
        {
          onError: async (error) => {
            try {
              const refreshResult = await refreshAfterAction();
              const reason = error instanceof Error ? error.message : String(error);
              if (refreshResult.refreshFailed) {
                return `Could not save custom fields: ${reason}, but refresh failed: ${refreshResult.reason}`;
              }
              return `Could not save custom fields: ${reason}`;
            } catch {
              const reason = error instanceof Error ? error.message : String(error);
              return `Could not save custom fields: ${reason}, but refresh failed: Unexpected error`;
            }
          },
        },
      );
    } catch {
      // Handled by toast
    } finally {
      setActionBusy(null);
    }
  }

  if (seriesQuery.isLoading) {
    return (
      <div className="page-stack">
        <div className="card">
          <p className="muted">Loading series…</p>
        </div>
      </div>
    );
  }

  if (seriesQuery.isError || !series) {
    return (
      <div className="page-stack">
        <div className="card">
          <p className="error-text" role="alert">
            Could not load series.
          </p>
        </div>
      </div>
    );
  }

  const planValid = channel ? channel.planValidation.valid : true;
  const planRefusal = channel?.planValidation.refusal ?? null;
  const canApprove = series.planStatus === 'proposed' && series.reviewRun?.passed === true;
  const isChecklistExhausted =
    series.planStatus === 'failed' &&
    series.failedTask === 'series.plan.review' &&
    series.reviewRun !== null &&
    !series.reviewRun.passed &&
    (series.failedError ?? '').startsWith('Checklist did not pass');
  const stepEvents = liveEvents.filter((ev) => ev.type === 'step');

  return (
    <div className="page-stack">
      {/* 1. Header Card */}
      <section className="card">
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.75rem',
            flexWrap: 'wrap',
          }}
        >
          <div>
            {onBackToChannel && (
              <button
                type="button"
                className="btn"
                style={{ marginBottom: '0.5rem', fontSize: '0.85rem' }}
                onClick={onBackToChannel}
              >
                ← Back to {channel?.name ?? 'Channel'}
              </button>
            )}
            <div
              style={{ display: 'flex', alignItems: 'center', gap: '0.625rem', flexWrap: 'wrap' }}
            >
              <h1 style={{ margin: 0, fontSize: '1.4rem' }}>{series.title}</h1>
              <span className={`badge ${PLAN_STATUS_TONES[series.planStatus]}`}>
                {PLAN_STATUS_LABELS[series.planStatus]}
              </span>
            </div>
            {series.topic && (
              <p className="muted" style={{ margin: '0.4rem 0 0' }}>
                {series.topic}
              </p>
            )}
            <p className="muted" style={{ margin: '0.25rem 0 0', fontSize: '0.85rem' }}>
              Target: {series.episodeCount} episodes
            </p>
          </div>
          <div className="form-actions">
            <button
              type="button"
              className="btn"
              onClick={() => setEditing((prev) => !prev)}
              disabled={actionBusy !== null}
            >
              {editing ? 'Cancel edit' : 'Edit'}
            </button>
            <button
              type="button"
              className="btn btn--danger"
              onClick={() => void handleDelete()}
              disabled={actionBusy !== null}
            >
              Delete series
            </button>
          </div>
        </div>

        {editing && (
          <form
            className="form-stack"
            style={{ marginTop: '1rem', paddingTop: '1rem', borderTop: '1px solid var(--border)' }}
            onSubmit={(e) => void handleUpdate(e)}
          >
            <div>
              <label htmlFor="edit-series-title" className="form-label">
                Series title
              </label>
              <input
                id="edit-series-title"
                className="input"
                type="text"
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                required
              />
            </div>
            <div>
              <label htmlFor="edit-series-topic" className="form-label">
                Topic
              </label>
              <textarea
                id="edit-series-topic"
                className="textarea"
                rows={2}
                value={editTopic}
                onChange={(e) => setEditTopic(e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="edit-series-count" className="form-label">
                Episode count
              </label>
              <input
                id="edit-series-count"
                className="input"
                type="number"
                min={1}
                max={20}
                value={editEpisodeCount}
                onChange={(e) => setEditEpisodeCount(e.target.value)}
              />
            </div>
            <div className="form-actions">
              <button
                type="submit"
                className="btn btn--primary"
                disabled={actionBusy !== null}
              >
                Save changes
              </button>
            </div>
          </form>
        )}
      </section>

      {/* 2. Live Progress / Failure Banner */}
      {series.planStatus === 'drafting' && (
        <section className="card" aria-label="Live planning progress">
          {!reconnecting && <h2 className="card__title">Planning in progress</h2>}
          <p className="muted" style={{ marginTop: 0 }}>
            {reconnecting
              ? 'Reconnecting to live updates…'
              : `Streaming live steps for run ${series.activeRunId}…`}
          </p>
          {stepEvents.length > 0 && (
            <ol style={{ margin: 0, paddingLeft: '1.25rem' }}>
              {stepEvents.map((ev) => (
                <li key={ev.seq} style={{ marginBottom: '0.25rem' }}>
                  <code>{ev.type === 'step' ? ev.node : ev.type}</code>
                  {ev.type === 'step' && ev.detail ? ` — ${ev.detail}` : ''}
                </li>
              ))}
            </ol>
          )}
        </section>
      )}

      {series.planStatus === 'failed' && (
        <section
          className="card"
          role="alert"
          style={{ borderColor: 'var(--danger)' }}
          aria-label="Planning failure"
        >
          <h2 className="card__title" style={{ color: 'var(--danger)' }}>
            Planning failed
          </h2>
          {series.failedTask && (
            <p style={{ margin: '0 0 0.35rem' }}>
              Failed task: <code>{series.failedTask}</code>
            </p>
          )}
          {series.failedError && (
            <p className="muted" style={{ margin: '0 0 0.75rem' }}>
              {series.failedError}
            </p>
          )}
          {isChecklistExhausted ? (
            <p className="muted" style={{ margin: 0 }}>
              The checklist did not pass after all review rounds. Use <strong>Rework Plan</strong>{' '}
              below to give the planner new direction.
            </p>
          ) : (
            <div className="form-actions">
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => void handleRetryTask()}
                disabled={actionBusy !== null}
              >
                Retry
              </button>
            </div>
          )}
        </section>
      )}

      {/* 3. Series Plan Card */}
      <section className="card" aria-labelledby="series-plan-heading">
        <h2 id="series-plan-heading" className="card__title">
          Series Plan
        </h2>

        {!planValid && planRefusal && (
          <p className="error-text" role="alert" style={{ marginTop: 0 }}>
            Channel output plan is not ready: {planRefusal}
          </p>
        )}

        {series.plan ? (
          <div className="form-stack" style={{ marginBottom: '1rem' }}>
            <div>
              <strong>Premise</strong>
              <p style={{ margin: '0.25rem 0 0' }}>{series.plan.premise}</p>
            </div>
            <div>
              <strong>Viewer Promise</strong>
              <p style={{ margin: '0.25rem 0 0' }}>{series.plan.promise}</p>
            </div>
          </div>
        ) : (
          <p className="muted">No plan drafted yet.</p>
        )}

        <div className="form-actions" style={{ marginBottom: '1rem' }}>
          {(series.planStatus === 'none' || series.planStatus === 'failed') && (
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => void handleStartPlan()}
              disabled={!planValid || actionBusy !== null}
            >
              Generate Plan
            </button>
          )}

          {canApprove && (
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => void handleApprovePlan()}
              disabled={actionBusy !== null}
            >
              {actionBusy === 'approve' ? 'Approving…' : 'Approve Plan'}
            </button>
          )}
        </div>

        {(series.planStatus === 'proposed' ||
          series.planStatus === 'approved' ||
          series.planStatus === 'failed' ||
          series.planStatus === 'drafting') && (
          <form
            className="form-stack"
            style={{ paddingTop: '0.75rem', borderTop: '1px solid var(--border)' }}
            onSubmit={(e) => void handleReworkPlan(e)}
          >
            <label htmlFor="rework-notes" className="form-label">
              Rework notes
            </label>
            <textarea
              id="rework-notes"
              className="textarea"
              rows={2}
              value={reworkNotes}
              onChange={(e) => setReworkNotes(e.target.value)}
              placeholder="Tell the planner what to adjust in the next revision…"
            />
            <div className="form-actions">
              <button
                type="submit"
                className="btn"
                disabled={!planValid || !reworkNotes.trim() || actionBusy !== null}
              >
                Rework Plan
              </button>
            </div>
          </form>
        )}
      </section>

      {/* 4. Scoped Checklist Card */}
      <section className="card" aria-labelledby="series-checklist-heading">
        <h2 id="series-checklist-heading" className="card__title">
          Series Plan Checklist
        </h2>
        {!series.reviewRun || series.reviewRun.rounds.length === 0 ? (
          <p className="muted">No checklist review recorded yet.</p>
        ) : (
          <div className="form-stack">
            {series.reviewRun.rounds.map((round) => (
              <div key={round.round}>
                <h3 style={{ margin: '0 0 0.5rem', fontSize: '0.95rem' }}>
                  Round {round.round} — {round.allPassed ? 'Passed' : 'Needs revision'}
                </h3>
                <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                  {round.checks.map((check, idx) => (
                    <li
                      key={`${round.round}-${idx}`}
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: '0.5rem',
                        marginBottom: '0.4rem',
                      }}
                    >
                      <span
                        className={`badge ${check.passed ? 'badge--success' : 'badge--danger'}`}
                      >
                        {check.passed ? 'Pass' : 'Fail'}
                      </span>
                      <div>
                        <div>{check.criterion}</div>
                        {check.note && (
                          <div className="muted" style={{ fontSize: '0.85rem' }}>
                            {check.note}
                          </div>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 5. Planned Episodes Card */}
      <section className="card" aria-labelledby="planned-episodes-heading">
        <h2 id="planned-episodes-heading" className="card__title">
          Planned Episodes
        </h2>
        {series.episodes.length === 0 ? (
          <p className="muted">
            No planned episodes yet. Approve a passing series plan to materialize episodes.
          </p>
        ) : (
          <ol style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {series.episodes.map((ep) => (
              <li
                key={ep.id}
                className="card"
                style={{ marginBottom: '0.75rem', padding: '0.875rem 1rem' }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '0.5rem',
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                    <span className="muted">#{ep.order}</span>
                    <a href={`/episodes/${ep.id}`}>
                      <strong>{ep.title}</strong>
                    </a>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                    <span className="badge badge--neutral">{episodeStatusLabel(ep)}</span>
                    {producible(ep.status) && (
                      <button
                        type="button"
                        className="btn btn--primary"
                        disabled={actionBusy !== null}
                        onClick={() => void handleProduceEpisode(ep.id)}
                      >
                        Produce
                      </button>
                    )}
                  </div>
                </div>
                <p style={{ margin: '0.35rem 0 0', fontSize: '0.92rem' }}>
                  <strong>Question:</strong> {ep.question}
                </p>
                <p className="muted" style={{ margin: '0.2rem 0 0', fontSize: '0.9rem' }}>
                  {ep.pitch}
                </p>
              </li>
            ))}
          </ol>
        )}
      </section>

      {/* 6. Series Custom Fields Card */}
      <section className="card" aria-labelledby="series-custom-fields-heading">
        <h2 id="series-custom-fields-heading" className="card__title">
          Series Custom Fields
        </h2>
        {series.fieldDefinitions.length === 0 ? (
          <p className="muted">No series-level custom fields configured on this channel.</p>
        ) : (
          <form className="form-stack" onSubmit={(e) => void handleSaveCustomFields(e)}>
            {series.fieldDefinitions.map((def) => (
              <div key={def.key}>
                <label htmlFor={`series-field-${def.key}`} className="form-label">
                  {def.label}
                </label>
                {def.kind === 'lines' ? (
                  <textarea
                    id={`series-field-${def.key}`}
                    className="textarea"
                    rows={3}
                    value={fieldDrafts[def.key] ?? ''}
                    onChange={(e) =>
                      setFieldDrafts((prev) => ({ ...prev, [def.key]: e.target.value }))
                    }
                  />
                ) : (
                  <input
                    id={`series-field-${def.key}`}
                    className="input"
                    type="text"
                    value={fieldDrafts[def.key] ?? ''}
                    onChange={(e) =>
                      setFieldDrafts((prev) => ({ ...prev, [def.key]: e.target.value }))
                    }
                  />
                )}
              </div>
            ))}
            <div className="form-actions">
              <button type="submit" className="btn btn--primary" disabled={actionBusy !== null}>
                {actionBusy === 'fields' ? 'Saving…' : 'Save custom fields'}
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
