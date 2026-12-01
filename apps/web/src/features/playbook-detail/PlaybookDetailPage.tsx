import type {
  AgentEvent,
  MoveBuildStatus,
  MoveVersionDetail,
  MoveVersionStatus,
} from '@aio/contract';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useApi } from '../../shared/api';
import { useAssistantItem } from '../../shared/assistant/item-registry';
import { useActionToast } from '../../shared/ui/useActionToast';
import { MovePreviewPlayer } from './MovePreviewPlayer';

export interface PlaybookDetailPageProps {
  moveId: string;
  onBackToPlaybook?: () => void;
}

const STATUS_LABELS: Record<MoveVersionStatus, string> = {
  proposed: 'Proposed',
  approved: 'Approved',
  rejected: 'Rejected',
};

const STATUS_TONES: Record<MoveVersionStatus, string> = {
  proposed: 'badge--warning',
  approved: 'badge--success',
  rejected: 'badge--danger',
};

const BUILD_STATUS_LABELS: Record<MoveBuildStatus, string> = {
  idle: 'Idle',
  building: 'Building',
  ready: 'Ready',
  failed: 'Failed',
};

const BUILD_STATUS_TONES: Record<MoveBuildStatus, string> = {
  idle: 'badge--neutral',
  building: 'badge--info',
  ready: 'badge--success',
  failed: 'badge--danger',
};

function isChecklistExhaustedFailure(version: MoveVersionDetail): boolean {
  return (
    version.buildStatus === 'failed' &&
    version.failedTask === 'playbook.move.review' &&
    version.reviewRun !== null &&
    version.reviewRun.passed === false &&
    version.reviewRun.rounds.length > 0
  );
}

export function PlaybookDetailPage({ moveId, onBackToPlaybook }: PlaybookDetailPageProps) {
  const { client } = useApi();
  const queryClient = useQueryClient();
  const { runWithToast } = useActionToast();

  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);
  const [liveEvents, setLiveEvents] = useState<AgentEvent[]>([]);
  const [reviseNotes, setReviseNotes] = useState('');
  const [cutRef, setCutRef] = useState('');
  const [useVariant, setUseVariant] = useState('default');
  const [actionBusy, setActionBusy] = useState<
    null | 'build' | 'approve' | 'reject' | 'revise' | 'retry' | 'use'
  >(null);
  const [reconnecting, setReconnecting] = useState(false);
  /** Highest seq seen per run id, kept across the version's state changes (REQ-playbook-014 M6). */
  const seenSeqByRun = useRef<Map<string, number>>(new Map());

  const moveQuery = useQuery({
    queryKey: ['playbook', 'move', moveId],
    queryFn: () => client.playbook.getMove({ moveId }),
  });

  const move = moveQuery.data;
  // Publishes this move so the root layout offers the one shared assistant for it (M1).
  useAssistantItem(
    move
      ? {
          kind: 'move',
          id: move.id,
          title: move.name,
          request: `Work on the "${move.name}" playbook move`,
        }
      : null,
  );

  useEffect(() => {
    if (!move) return;
    if (selectedVersionId && move.versions.some((v) => v.id === selectedVersionId)) {
      return;
    }
    setSelectedVersionId(move.activeVersionId ?? move.versions[0]?.id ?? null);
  }, [move, selectedVersionId]);

  const selectedVersion =
    move?.versions.find((v) => v.id === selectedVersionId) ?? move?.versions[0] ?? null;

  useEffect(() => {
    if (selectedVersion) {
      setUseVariant(selectedVersion.variants[0] ?? 'default');
    }
  }, [selectedVersion?.id]);

  const usesQuery = useQuery({
    queryKey: ['playbook', 'uses', selectedVersion?.id ?? 'none'],
    queryFn: () => client.playbook.listMoveUses({ versionId: selectedVersion!.id }),
    enabled: Boolean(selectedVersion?.id),
  });

  const isBuilding = selectedVersion?.buildStatus === 'building';
  const activeRunId = selectedVersion?.activeRunId ?? null;
  const streamVersionId = selectedVersion?.id ?? null;

  // Subscribe to resumable SSE plan events while building
  useEffect(() => {
    if (!isBuilding || !activeRunId || !streamVersionId) {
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
        queryClient.invalidateQueries({ queryKey: ['playbook', 'move', moveId] }),
        queryClient.invalidateQueries({ queryKey: ['playbook', 'moves'] }),
      ]);
    }

    /**
     * Re-reads the move; before a reconnect and on `awaiting_approval`, whose meaning depends on
     * what the server now says (REQ-playbook-014 M4, M6).
     */
    async function reReadRun(): Promise<boolean> {
      try {
        const fresh = await client.playbook.getMove({ moveId });
        queryClient.setQueryData(['playbook', 'move', moveId], fresh);
        await refreshLists();
        const freshVersion = fresh.versions.find((v) => v.id === streamVersionId);
        return freshVersion?.buildStatus === 'building' && freshVersion?.activeRunId === runId;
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
          const iterator = await client.playbook.moveEvents(
            afterSeq > 0 ? { versionId: streamVersionId!, afterSeq } : { versionId: streamVersionId! },
            { signal: controller.signal },
          );
          setReconnecting(false);

          for await (const ev of iterator) {
            if (controller.signal.aborted) return;
            // Ignore events from another run (REQ-playbook-014 M6, N5).
            if (ev.runId !== runId) {
              // Re-read the move to see if the active run changed.
              await reReadRun();
              continue;
            }
            // A resumed stream can replay events at or below the last seq: drop them, so nothing
            // is shown twice and a replayed `awaiting_approval` cannot stop the live updates
            // (REQ-playbook-014 M6).
            if (ev.seq <= highestSeq()) continue;
            thisStreamDeliveredEvent = true;
            seenSeqByRun.current.set(runId, ev.seq);
            eventsBySeq.set(ev.seq, ev);
            setLiveEvents(Array.from(eventsBySeq.values()).sort((a, b) => a.seq - b.seq));

            if (ev.type === 'awaiting_approval') {
              if (controller.signal.aborted) return;
              const stillBuilding = await reReadRun();
              if (controller.signal.aborted) return;
              // An approve already resumed this run: keep following it (REQ-playbook-014 M6).
              if (stillBuilding) continue;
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
        // REQ-playbook-014 M6: keep reconnecting even after a stream that opened and closed with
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
  }, [client, moveId, streamVersionId, isBuilding, activeRunId, queryClient]);

  // Clear live events when version changes (REQ-playbook-014 M5)
  useEffect(() => {
    if (selectedVersion) {
      setLiveEvents([]);
      // Don't clear seenSeqByRun - keep it across version switches for the same run
      // but the version switch clears the UI events
    }
  }, [selectedVersion?.id]);

  async function refreshAfterAction(): Promise<{ refreshFailed: boolean; reason: string }> {
    try {
      const fresh = await client.playbook.getMove({ moveId });
      queryClient.setQueryData(['playbook', 'move', moveId], fresh);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['playbook', 'move', moveId] }),
        queryClient.invalidateQueries({ queryKey: ['playbook', 'moves'] }),
        // A recorded Move Use must appear in the Move Uses list without a reload
        // (REQ-playbook-014 M1).
        queryClient.invalidateQueries({ queryKey: ['playbook', 'uses'] }),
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

  /**
   * After a failed action, re-read the server state so the page never shows a stale optimistic
   * status (REQ-playbook-014 M4): the returned message becomes the error toast.
   */
  function actionOnError(prefix: string) {
    return async (error: unknown): Promise<string> => {
      const reason =
        error instanceof Error && error.message.trim().length > 0
          ? error.message
          : String(error);
      try {
        const refreshResult = await refreshAfterAction();
        if (refreshResult.refreshFailed) {
          return `${prefix}: ${reason}, but refresh failed: ${refreshResult.reason}`;
        }
        return `${prefix}: ${reason}`;
      } catch {
        return `${prefix}: ${reason}, but refresh failed: Unexpected error`;
      }
    };
  }

  async function handleBuild() {
    if (!selectedVersion) return;
    setActionBusy('build');
    try {
      await runWithToast(
        async () => {
          await client.playbook.buildVersion({ versionId: selectedVersion.id });
          return refreshAfterAction();
        },
        {
          pending: 'Starting move build…',
          success: confirmedSuccess('Move build started'),
          errorPrefix: 'Failed to start move build',
        },
        {
          onError: actionOnError('Failed to start move build'),
        },
      );
    } catch {
      // Handled by toast
    } finally {
      setActionBusy(null);
    }
  }

  async function handleApprove() {
    if (!selectedVersion) return;
    setActionBusy('approve');
    try {
      await runWithToast(
        async () => {
          await client.playbook.approveVersion({ versionId: selectedVersion.id });
          return refreshAfterAction();
        },
        {
          pending: 'Approving move version…',
          success: confirmedSuccess('Approval submitted'),
          errorPrefix: 'Failed to approve move version',
        },
        {
          onError: actionOnError('Failed to approve move version'),
        },
      );
    } catch {
      // Handled by toast
    } finally {
      setActionBusy(null);
    }
  }

  async function handleReject() {
    if (!selectedVersion) return;
    setActionBusy('reject');
    try {
      await runWithToast(
        async () => {
          await client.playbook.rejectVersion({ versionId: selectedVersion.id });
          return refreshAfterAction();
        },
        {
          pending: 'Rejecting move version…',
          success: confirmedSuccess('Move version rejected'),
          errorPrefix: 'Failed to reject move version',
        },
        {
          onError: actionOnError('Failed to reject move version'),
        },
      );
    } catch {
      // Handled by toast
    } finally {
      setActionBusy(null);
    }
  }

  async function handleRetry() {
    if (!selectedVersion) return;
    setActionBusy('retry');
    try {
      await runWithToast(
        async () => {
          await client.playbook.retryMoveBuild({ versionId: selectedVersion.id });
          return refreshAfterAction();
        },
        {
          pending: 'Retrying failed step…',
          success: confirmedSuccess('Retry started'),
          errorPrefix: 'Failed to retry move build',
        },
        {
          onError: actionOnError('Failed to retry move build'),
        },
      );
    } catch {
      // Handled by toast
    } finally {
      setActionBusy(null);
    }
  }

  async function handleRevise(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = reviseNotes.trim();
    if (!trimmed) return;
    setActionBusy('revise');
    try {
      const reviseResult = { current: null as { runId: string; version: { id: string } } | null };
      await runWithToast(
        async () => {
          reviseResult.current = await client.playbook.reviseMove({ moveId, notes: trimmed });
          return refreshAfterAction();
        },
        {
          pending: 'Creating revised version…',
          success: confirmedSuccess('Created revised version and started build'),
          errorPrefix: 'Failed to revise move',
        },
        {
          onError: actionOnError('Failed to revise move'),
        },
      );
      setReviseNotes('');
      if (reviseResult.current) {
        setSelectedVersionId(reviseResult.current.version.id);
      }
    } catch {
      // Handled by toast
    } finally {
      setActionBusy(null);
    }
  }

  async function handleAddMoveUse(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedVersion) return;
    const trimmedCut = cutRef.trim();
    if (!trimmedCut) return;

    const sampleFills = selectedVersion.sample?.fills ?? [];
    const fills = selectedVersion.slots.map((slot) => {
      const match = sampleFills.find((f) => f.slot === slot.name);
      if (match) {
        return { ...match };
      }
      return {
        slot: slot.name,
        kind: slot.material,
        text: slot.material === 'figure' ? '$1.0M' : 'Sample text',
        refs: [],
      };
    });

    const sampleAnchors = selectedVersion.sample?.anchors ?? [];
    const anchors = selectedVersion.beats
      .filter((beat) => beat.anchor !== 'none')
      .map((beat, idx) => {
        const match = sampleAnchors.find((a) => a.beat === beat.name);
        return match ?? { beat: beat.name, wordIndex: idx };
      });

    setActionBusy('use');
    try {
      await runWithToast(
        async () => {
          await client.playbook.createMoveUse({
            moveVersionId: selectedVersion.id,
            cutRef: trimmedCut,
            variant: useVariant,
            fills,
            anchors,
          });
          return refreshAfterAction();
        },
        {
          pending: 'Recording move use…',
          success: confirmedSuccess(`Recorded move use for ${trimmedCut}`),
          errorPrefix: 'Failed to record move use',
        },
        {
          onError: actionOnError('Failed to record move use'),
        },
      );
      setCutRef('');
    } catch {
      // Handled by toast
    } finally {
      setActionBusy(null);
    }
  }

  if (moveQuery.isLoading) {
    return (
      <div className="page">
        <p className="muted">Loading move…</p>
      </div>
    );
  }

  if (moveQuery.isError || !move || !selectedVersion) {
    return (
      <div className="page">
        <p className="error-text">Move not found.</p>
        {onBackToPlaybook && (
          <button type="button" className="btn btn--secondary" onClick={onBackToPlaybook}>
            Back to Playbook
          </button>
        )}
      </div>
    );
  }

  const canApprove =
    selectedVersion.status === 'proposed' &&
    selectedVersion.buildStatus === 'ready' &&
    selectedVersion.reviewRun?.passed === true;
  const canReject = selectedVersion.status === 'proposed';
  const canBuild = selectedVersion.status === 'proposed' && selectedVersion.buildStatus === 'idle';
  const checklistExhausted = isChecklistExhaustedFailure(selectedVersion);
  const canRetry = selectedVersion.buildStatus === 'failed' && !checklistExhausted;
  const anyBuilding = move.versions.some((v) => v.buildStatus === 'building');
  const uses = usesQuery.data ?? [];

  return (
    <div className="page">
      <div className="page__header">
        <div>
          {onBackToPlaybook && (
            <button
              type="button"
              className="btn btn--secondary"
              onClick={onBackToPlaybook}
              style={{ marginBottom: '0.5rem' }}
            >
              ← Back to Playbook
            </button>
          )}
          <div className="row" style={{ gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
            <h1 className="page__title" style={{ margin: 0 }}>
              {move.name}
            </h1>
            <span className="badge badge--neutral">v{selectedVersion.versionNumber}</span>
            <span className={`badge ${STATUS_TONES[selectedVersion.status]}`}>
              {STATUS_LABELS[selectedVersion.status]}
            </span>
            <span className={`badge ${BUILD_STATUS_TONES[selectedVersion.buildStatus]}`}>
              {BUILD_STATUS_LABELS[selectedVersion.buildStatus]}
            </span>
          </div>
          <p className="muted" style={{ marginTop: '0.25rem' }}>
            <code>{move.key}</code> · {selectedVersion.intent}
          </p>
        </div>

        <div className="row" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
          {canBuild && (
            <button
              type="button"
              className="btn btn--primary"
              disabled={actionBusy !== null}
              onClick={handleBuild}
            >
              Build Version
            </button>
          )}
          {canApprove && (
            <button
              type="button"
              className="btn btn--primary"
              disabled={actionBusy !== null}
              onClick={handleApprove}
            >
              Approve
            </button>
          )}
          {canReject && (
            <button
              type="button"
              className="btn btn--danger"
              disabled={actionBusy !== null}
              onClick={handleReject}
            >
              Reject
            </button>
          )}
        </div>
      </div>

      {/* Version switcher */}
      <section className="panel" aria-label="Version History">
        <div className="row" style={{ gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <strong>Versions:</strong>
          {move.versions.map((ver) => (
            <button
              key={ver.id}
              type="button"
              className={`btn ${ver.id === selectedVersion.id ? 'btn--primary' : 'btn--secondary'}`}
              onClick={() => setSelectedVersionId(ver.id)}
            >
              v{ver.versionNumber}
            </button>
          ))}
        </div>
      </section>

      {/* Failure & Targeted Retry banner */}
      {selectedVersion.buildStatus === 'failed' && (
        <section className="panel" aria-label="Build Failure" style={{ borderColor: '#dc2626' }}>
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <strong>Build Failed</strong>
              {selectedVersion.failedTask && (
                <span>
                  {' '}
                  at task <code>{selectedVersion.failedTask}</code>
                </span>
              )}
              {selectedVersion.failedError && (
                <p className="error-text" style={{ margin: '0.25rem 0 0' }}>
                  {selectedVersion.failedError}
                </p>
              )}
              {checklistExhausted && (
                <p className="muted" style={{ margin: '0.25rem 0 0' }}>
                  Checklist exhausted after review rounds. Revise this move with notes below to
                  create a new version.
                </p>
              )}
            </div>
            {canRetry && (
              <button
                type="button"
                className="btn btn--primary"
                disabled={actionBusy !== null}
                onClick={handleRetry}
              >
                Retry
              </button>
            )}
          </div>
        </section>
      )}

      {/* Live SSE progress */}
      {(isBuilding || liveEvents.length > 0) && (
        <section className="panel" aria-label="Live Build Steps">
          <h2 className="panel__title">
            Live Steps {reconnecting && <span className="badge badge--info">Reconnecting…</span>}
          </h2>
          {liveEvents.length === 0 ? (
            <p className="muted">Waiting for worker events…</p>
          ) : (
            <ul className="stack" style={{ listStyle: 'none', padding: 0, margin: '0.5rem 0 0' }}>
              {liveEvents.map((ev) => (
                <li key={ev.seq} className="row" style={{ gap: '0.5rem' }}>
                  <span className="badge badge--neutral">#{ev.seq}</span>
                  <span>
                    {ev.type === 'step'
                      ? `${ev.node}${ev.detail ? ` — ${ev.detail}` : ''}`
                      : ev.type === 'failed'
                        ? `failed (${ev.failedTask ?? 'unknown'}): ${ev.error}`
                        : ev.type}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Remotion Preview */}
      <MovePreviewPlayer moveName={move.name} version={selectedVersion} uses={uses} />

      {/* Spec: Slots, Variants, Beats */}
      <section className="panel" aria-label="Move Specification">
        <h2 className="panel__title">Specification</h2>
        <div className="grid-2" style={{ marginTop: '0.5rem' }}>
          <div>
            <strong>Use When:</strong> {selectedVersion.useWhen || '—'}
          </div>
          <div>
            <strong>Avoid When:</strong> {selectedVersion.avoidWhen || '—'}
          </div>
        </div>

        <div className="row" style={{ gap: '0.35rem', flexWrap: 'wrap', marginTop: '0.5rem' }}>
          {selectedVersion.evidenceTypes.map((ev) => (
            <span key={ev} className="badge badge--info">
              {ev}
            </span>
          ))}
          <span className="badge badge--neutral">{selectedVersion.carries}</span>
          <span className="badge badge--neutral">{selectedVersion.family}</span>
        </div>

        <h3 style={{ marginTop: '1rem' }}>Slots</h3>
        <ul>
          {selectedVersion.slots.map((slot) => (
            <li key={slot.name}>
              <code>{slot.name}</code> ({slot.material}
              {slot.maxChars !== null ? `, max ${slot.maxChars} chars` : ''}
              {slot.required ? ', required' : ', optional'})
            </li>
          ))}
        </ul>

        <h3>Beats</h3>
        <ul>
          {selectedVersion.beats.map((beat) => (
            <li key={beat.name}>
              <code>{beat.name}</code> — anchor: {beat.anchor}, timing: {beat.timing}, hold:{' '}
              {beat.holdSec}s
            </li>
          ))}
        </ul>
      </section>

      {/* Scoped Move Checklist */}
      <section className="panel" aria-label="Move Checklist">
        <div className="panel__header">
          <h2 className="panel__title">Move Checklist</h2>
          {selectedVersion.reviewRun && (
            <span
              className={`badge ${selectedVersion.reviewRun.passed ? 'badge--success' : 'badge--danger'}`}
            >
              {selectedVersion.reviewRun.passed ? 'Passed' : 'Not Passed'}
            </span>
          )}
        </div>

        {!selectedVersion.reviewRun || selectedVersion.reviewRun.rounds.length === 0 ? (
          <p className="muted">No review run recorded yet.</p>
        ) : (
          <div className="stack" style={{ marginTop: '0.5rem' }}>
            {selectedVersion.reviewRun.rounds.map((round) => (
              <div key={round.round}>
                <strong>
                  Round {round.round} ({round.allPassed ? 'All passed' : 'Needs revision'})
                </strong>
                <ul>
                  {round.checks.map((check, idx) => (
                    <li key={`${round.round}-${idx}`}>
                      <span>{check.passed ? '✓' : '✗'}</span> {check.criterion}
                      {check.note ? <span className="muted"> — {check.note}</span> : null}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Revise Move */}
      <section className="panel" aria-label="Revise Move">
        <h2 className="panel__title">Revise Move</h2>
        <p className="muted">
          Creates a new proposed version v
          {Math.max(...move.versions.map((v) => v.versionNumber)) + 1} without modifying approved
          versions.
        </p>
        <form className="stack" onSubmit={handleRevise} style={{ marginTop: '0.5rem' }}>
          <label className="field">
            <span className="field__label">Revision Notes</span>
            <textarea
              aria-label="Revision Notes"
              className="input"
              rows={2}
              value={reviseNotes}
              onChange={(e) => setReviseNotes(e.target.value)}
              placeholder="Describe what should change in the next version…"
              required
            />
          </label>
          <div>
            <button
              type="submit"
              className="btn btn--secondary"
              disabled={actionBusy !== null || anyBuilding}
            >
              Revise Move
            </button>
          </div>
        </form>
      </section>

      {/* Move Uses */}
      <section className="panel" aria-label="Move Uses">
        <h2 className="panel__title">Move Uses (v{selectedVersion.versionNumber})</h2>

        {uses.length === 0 ? (
          <p className="muted">No cut uses it yet.</p>
        ) : (
          <ul className="stack" style={{ listStyle: 'none', padding: 0, marginTop: '0.5rem' }}>
            {uses.map((use) => (
              <li key={use.id} className="panel">
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <strong>{use.cutRef}</strong>
                  <span className="badge badge--neutral">{use.variant}</span>
                </div>
                <div className="muted" style={{ fontSize: '0.85rem', marginTop: '0.25rem' }}>
                  {use.fills.map((f) => `${f.slot}: ${f.text}`).join(' · ')}
                </div>
              </li>
            ))}
          </ul>
        )}

        {selectedVersion.status !== 'rejected' && (
          <form className="stack" onSubmit={handleAddMoveUse} style={{ marginTop: '0.75rem' }}>
            <div className="grid-2">
              <label className="field">
                <span className="field__label">Cut Ref</span>
                <input
                  aria-label="Cut Ref"
                  className="input"
                  type="text"
                  value={cutRef}
                  onChange={(e) => setCutRef(e.target.value)}
                  placeholder="e.g. cut_01"
                  required
                />
              </label>

              <label className="field">
                <span className="field__label">Use Variant</span>
                <select
                  aria-label="Use Variant"
                  className="input"
                  value={useVariant}
                  onChange={(e) => setUseVariant(e.target.value)}
                >
                  {selectedVersion.variants.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div>
              <button type="submit" className="btn btn--secondary" disabled={actionBusy !== null}>
                Add Move Use
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}