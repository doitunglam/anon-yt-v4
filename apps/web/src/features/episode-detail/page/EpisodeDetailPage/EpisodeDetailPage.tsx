import type { AgentEvent } from '@aio/contract';
import {
  Alert,
  Anchor,
  Button,
  Card,
  Code,
  Group,
  Skeleton,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import { FilmStripIcon } from '@phosphor-icons/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useApi } from '../../../../shared/api';
import {
  CategoryText,
  EntityHeader,
  InfoTip,
  StatusPill,
  TID,
  UI,
  useActionToast,
} from '../../../../shared/ui';
import { EpisodePlayer } from '../../components/EpisodePlayer';

export interface EpisodeDetailPageProps {
  episodeId: string;
}

const STEP_LABELS = ['Series plan', 'Investigation', 'Script', 'Material', 'Assembly'] as const;
const EPISODE_STEPS = ['investigation', 'script', 'material', 'assembly'] as const;

const STATUS_LABELS: Record<string, string> = {
  planned: 'Planned',
  waiting: 'Waiting',
  producing: 'Producing',
  held: 'Held for review',
  failed: 'Failed',
  cancelled: 'Cancelled',
  done: 'Done',
};

const STEP_STATE_LABELS: Record<string, string> = {
  waiting: 'Waiting',
  running: 'Running',
  held: 'Waiting for review',
  done: 'Done',
  failed: 'Failed',
  outdated: 'Outdated',
};

const OUTPUT_STATUS_LABELS: Record<string, string> = {
  drafting: 'Drafting',
  proposed: 'Proposed',
  approved: 'Approved',
  outdated: 'Outdated',
  skipped: 'Skipped',
  failed: 'Failed',
};

/**
 * The move a cut links to: the cuts table links `/playbook/$moveId`, never the pinned version id
 * (REQ-video-018 M1). A cut records its pinned version, so the move segment is read from it.
 */
function cutMoveId(moveVersionId: string): string {
  return moveVersionId.replace(/-v\d+$/u, '').replace(/_v\d+$/u, '');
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

function refreshFailedReason(error: unknown): string {
  return error instanceof Error && error.message.trim().length > 0
    ? error.message
    : 'Unexpected error';
}

/** Season-less, read-only test double guard: no remote code is evaluated (REQ-video-016 N2). */
export function EpisodeDetailPage({ episodeId }: EpisodeDetailPageProps) {
  const { client, orpc } = useApi();
  const queryClient = useQueryClient();
  const { runWithToast } = useActionToast();

  const [liveEvents, setLiveEvents] = useState<AgentEvent[]>([]);
  const [reconnecting, setReconnecting] = useState(false);
  const [actionBusy, setActionBusy] = useState<
    null | 'produce' | 'approve' | 'cancel' | 'retry' | 'rework'
  >(null);
  const [reworkNotes, setReworkNotes] = useState<Record<string, string>>({});
  const seenSeqByRun = useRef<Map<string, number>>(new Map());

  const episodeQuery = useQuery({
    queryKey: ['episodes', 'detail', episodeId],
    queryFn: () => client.episodes.get({ episodeId }),
  });

  const compositionQuery = useQuery({
    queryKey: ['episodes', 'composition', episodeId],
    queryFn: () => client.episodes.composition({ episodeId }),
  });

  const episode = episodeQuery.data;
  const seriesQuery = useQuery({
    ...orpc.series.get.queryOptions({ input: { seriesId: episode?.seriesId ?? '' } }),
    enabled: !!episode,
  });
  const channelQuery = useQuery({
    ...orpc.channels.get.queryOptions({ input: { channelId: episode?.channelId ?? '' } }),
    enabled: !!episode,
  });
  const fieldsQuery = useQuery({
    ...orpc.channels.getFieldValues.queryOptions({
      input: { channelId: episode?.channelId ?? '', level: 'episode', entityId: episodeId },
    }),
    enabled: !!episode,
  });
  const activeRunId = episode?.activeRunId ?? null;
  const isLive = episode?.status === 'producing';
  // While `waiting`, the page keeps refreshing so an admitted episode becomes `producing`
  // without a manual reload (REQ-video-018 M6, S8).
  const isWaiting = episode?.status === 'waiting';

  // The composition is a second read of state the detail already carries, so it follows the
  // detail itself instead of the handful of reads that remember to ask for it: `cut-renders` only
  // exists once the run has passed the material step, and the props change again when the run
  // finishes. Every server read the page makes records the detail in this one query — the live
  // consumer, the waiting poll, `refreshAfterAction` after an owner action, and the re-read after
  // a replay — so invalidating here covers all of them, whichever one moved the run
  // (REQ-video-016 M2, REQ-video-018 M1).
  const compositionTrigger = episode
    ? [
        episode.status,
        episode.activeRunId ?? '',
        episode.currentStep ?? '',
        episode.steps
          .map(
            (step) =>
              `${step.step}:${step.state}:${step.outputs
                .map((output) => `${output.kind}.${output.status}`)
                .join('+')}`,
          )
          .join('|'),
        episode.cuts.map((cut) => `${cut.id}:${cut.moveUseId ?? ''}:${cut.status}`).join('|'),
      ].join('/')
    : null;
  /** The episode state the composition query already reflects; its first read is its own fetch. */
  const composedFor = useRef<{ episodeId: string; trigger: string } | null>(null);

  useEffect(() => {
    if (compositionTrigger === null) return;
    const seen = composedFor.current;
    composedFor.current = { episodeId, trigger: compositionTrigger };
    // The query's own first fetch already read the composition for this episode and state.
    if (seen === null || seen.episodeId !== episodeId) return;
    if (seen.trigger === compositionTrigger) return;
    void queryClient.invalidateQueries({ queryKey: ['episodes', 'composition', episodeId] });
  }, [compositionTrigger, episodeId, queryClient]);

  useEffect(() => {
    if (!isWaiting) return;
    /** Polling stops as soon as the server reports a different state. */
    const poll = () => {
      void client.episodes.get({ episodeId }).then(
        (fresh) => {
          queryClient.setQueryData(['episodes', 'detail', episodeId], fresh);
        },
        () => {
          // A failed poll keeps the current view; the next interval tries again.
        },
      );
    };
    const timer = setInterval(poll, 1000);
    return () => clearInterval(timer);
  }, [client, episodeId, isWaiting, queryClient]);

  useEffect(() => {
    // Clear live state whenever the page switches episodes or the run stops being live.
    seenSeqByRun.current.clear();
    setLiveEvents([]);
    setReconnecting(false);
  }, [episodeId]);

  useEffect(() => {
    if (!isLive || !activeRunId) {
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

    async function reReadEpisode(): Promise<boolean> {
      try {
        const fresh = await client.episodes.get({ episodeId });
        queryClient.setQueryData(['episodes', 'detail', episodeId], fresh);
        return fresh.status === 'producing' && fresh.activeRunId === runId;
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
          const iterator = await client.episodes.events(
            afterSeq > 0 ? { episodeId, afterSeq } : { episodeId },
            { signal: controller.signal },
          );
          setReconnecting(false);

          for await (const ev of iterator) {
            if (controller.signal.aborted) return;
            if (ev.runId !== runId) {
              // An event from another run is never appended to this run's live steps; re-read
              // the episode to see whether the active run changed (REQ-video-018 M6, N4).
              await reReadEpisode();
              continue;
            }
            // A resumed stream can replay events at or below the last seq: drop them.
            if (ev.seq <= highestSeq()) continue;
            thisStreamDeliveredEvent = true;
            seenSeqByRun.current.set(runId, ev.seq);
            eventsBySeq.set(ev.seq, ev);
            setLiveEvents(Array.from(eventsBySeq.values()).sort((a, b) => a.seq - b.seq));

            if (ev.type === 'awaiting_approval') {
              // A replayed pre-approve `awaiting_approval` must not freeze a producing episode:
              // only stop when the server still says this run is paused (REQ-video-018 S7).
              if (controller.signal.aborted) return;
              const stillProducing = await reReadEpisode();
              if (controller.signal.aborted) return;
              if (stillProducing) continue;
              return;
            }

            if (ev.type === 'completed' || ev.type === 'failed' || ev.type === 'cancelled') {
              await reReadEpisode();
              return;
            }
          }
        } catch {
          if (controller.signal.aborted) return;
        }

        if (controller.signal.aborted) return;
        // Keep reconnecting after an empty close or a failed reconnect; only a stream that
        // delivered an event resets the backoff (REQ-video-018 M6, N4).
        if (thisStreamDeliveredEvent) delay = 250;
        if (!(await reReadEpisode())) return;
        if (controller.signal.aborted) return;
        setReconnecting(true);
        await new Promise((resolve) => setTimeout(resolve, delay));
        delay = Math.min(delay * 2, 5000);
      }
    }

    void consume();
    return () => controller.abort();
  }, [client, episodeId, isLive, activeRunId, queryClient]);

  const refreshAfterAction = useCallback(async () => {
    try {
      const fresh = await client.episodes.get({ episodeId });
      // Recording the detail is enough: the composition follows it (see the trigger above).
      queryClient.setQueryData(['episodes', 'detail', episodeId], fresh);
      return { refreshFailed: false, reason: '' };
    } catch (error) {
      return { refreshFailed: true, reason: refreshFailedReason(error) };
    }
  }, [client, episodeId, queryClient]);

  const confirmedSuccess = useCallback(
    (success: string) => (result: { refreshFailed: boolean; reason: string }) =>
      result.refreshFailed ? `${success}, but refresh failed: ${result.reason}` : success,
    [],
  );

  function errorHandler(action: string) {
    return async (error: unknown) => {
      const reason = error instanceof Error ? error.message : String(error);
      const refreshResult = await refreshAfterAction();
      return refreshResult.refreshFailed
        ? `${action}: ${reason}, but refresh failed: ${refreshResult.reason}`
        : `${action}: ${reason}`;
    };
  }

  async function handleApprove(outputId: string) {
    setActionBusy('approve');
    try {
      await runWithToast(
        async () => {
          await client.episodes.approveOutput({ episodeId, outputId });
          return refreshAfterAction();
        },
        {
          pending: 'Approving output…',
          success: confirmedSuccess('Output approved'),
          errorPrefix: 'Could not approve output',
        },
        { onError: errorHandler('Could not approve output') },
      );
    } catch {
      // Handled by toast
    } finally {
      setActionBusy(null);
    }
  }

  async function handleCancel() {
    setActionBusy('cancel');
    try {
      await runWithToast(
        async () => {
          await client.episodes.cancel({ episodeId });
          return refreshAfterAction();
        },
        {
          pending: 'Cancelling episode…',
          success: confirmedSuccess('Episode cancelled'),
          errorPrefix: 'Could not cancel episode',
        },
        { onError: errorHandler('Could not cancel episode') },
      );
    } catch {
      // Handled by toast
    } finally {
      setActionBusy(null);
    }
  }

  async function handleRetry() {
    setActionBusy('retry');
    try {
      await runWithToast(
        async () => {
          await client.episodes.retry({ episodeId });
          return refreshAfterAction();
        },
        {
          pending: 'Retrying episode…',
          success: confirmedSuccess('Episode retrying'),
          errorPrefix: 'Could not retry episode',
        },
        { onError: errorHandler('Could not retry episode') },
      );
    } catch {
      // Handled by toast
    } finally {
      setActionBusy(null);
    }
  }

  async function handleRework(step: (typeof EPISODE_STEPS)[number]) {
    const notes = (reworkNotes[step] ?? '').trim();
    if (!notes) return;
    setActionBusy('rework');
    try {
      await runWithToast(
        async () => {
          await client.episodes.rework({ episodeId, step, notes });
          setReworkNotes((prev) => ({ ...prev, [step]: '' }));
          return refreshAfterAction();
        },
        {
          pending: 'Starting rework…',
          success: confirmedSuccess('Rework started'),
          errorPrefix: 'Could not rework step',
        },
        { onError: errorHandler('Could not rework step') },
      );
    } catch {
      // Handled by toast
    } finally {
      setActionBusy(null);
    }
  }

  function handleProduce() {
    setActionBusy('produce');
    void (async () => {
      try {
        await runWithToast(
          async () => {
            await client.episodes.produce({ episodeId });
            return refreshAfterAction();
          },
          {
            pending: 'Producing episode…',
            success: confirmedSuccess('Episode queued'),
            errorPrefix: 'Could not produce episode',
          },
          { onError: errorHandler('Could not produce episode') },
        );
      } catch {
        // Handled by toast
      } finally {
        setActionBusy(null);
      }
    })();
  }

  if (episodeQuery.isLoading) {
    return (
      <Stack data-testid={TID.episodeDetailLoading} aria-busy>
        <Skeleton height={160} />
        <Skeleton height={240} />
      </Stack>
    );
  }
  if (episodeQuery.isError || !episode) {
    const notFound = (episodeQuery.error as { code?: string } | null)?.code === 'NOT_FOUND';
    return (
      <Alert
        color="red"
        data-testid={notFound ? TID.episodeNotFoundAlert : TID.episodeLoadErrorAlert}
      >
        {notFound ? (
          <>
            Episode not found. <Anchor href="/">Return home</Anchor>
          </>
        ) : (
          refreshFailedReason(episodeQuery.error)
        )}
      </Alert>
    );
  }

  const pending = actionBusy !== null;
  const latestLive = liveEvents[liveEvents.length - 1];
  // The canonical task name: `node` on a contract-valid `step` event (a legacy payload carrying
  // `taskName` is still read so a replayed historical row never blanks the banner).
  const currentTask =
    latestLive?.type === 'step'
      ? (latestLive.node ??
        (latestLive as unknown as { payload?: { taskName?: string } }).payload?.taskName ??
        null)
      : null;

  const canProduce = episode.status === 'planned' || episode.status === 'cancelled';
  const canCancel =
    episode.status === 'waiting' || episode.status === 'producing' || episode.status === 'held';
  const canRetry = episode.status === 'failed' && episode.checklistExhausted === false;
  // The server state alone decides which actions exist; a running episode offers neither
  // approval nor rework (REQ-video-018 N1, S8).
  const canApproveOutputs = episode.status === 'held';
  const canRework = episode.status !== 'producing' && episode.status !== 'waiting';
  const startedSteps = new Set<(typeof EPISODE_STEPS)[number]>([
    ...episode.steps
      .filter((s) => ['running', 'held', 'done', 'failed', 'outdated'].includes(s.state))
      .map((s) => s.step),
  ]);

  return (
    <div className="page-stack">
      <EntityHeader
        title={episode.title}
        heading={
          <Title order={1} lineClamp={2} title={episode.title} data-line-clamp="2">
            {episode.title}
          </Title>
        }
        statusSlot={
          <Group gap="xs">
            <StatusPill
              testId={TID.entityStatusBadge}
              status={episode.status}
              color={
                episode.status === 'failed'
                  ? 'red'
                  : episode.status === 'producing'
                    ? 'cobalt'
                    : 'gray'
              }
              pulsing={isLive}
              label={
                episode.status === 'held'
                  ? 'Waiting for review'
                  : episode.status === 'waiting' && episode.linePosition !== null
                    ? `Waiting · ${ordinal(episode.linePosition)} in line`
                    : (STATUS_LABELS[episode.status] ?? episode.status)
              }
            />
            {episode.status === 'failed' && (
              <InfoTip
                subject="episode status"
                description={`${episode.failedTask ?? ''} ${episode.failedError ?? ''}`}
              />
            )}
          </Group>
        }
        metadata={
          <Group>
            <CategoryText icon={FilmStripIcon}>Episode #{episode.order}</CategoryText>
            {seriesQuery.data && (
              <Anchor href={`/channels/${episode.channelId}/series/${episode.seriesId}`}>
                {seriesQuery.data.title}
              </Anchor>
            )}
          </Group>
        }
        description={episode.question}
        boundedValues
        fields={(channelQuery.data?.fieldDefinitions ?? [])
          .filter((field) => field.level === 'episode')
          .map((field) => ({
            key: field.key,
            label: field.label,
            description: field.instruction,
            value: Array.isArray(fieldsQuery.data?.values[field.key])
              ? (fieldsQuery.data?.values[field.key] as string[]).join(', ')
              : ((fieldsQuery.data?.values[field.key] as string | undefined) ?? ''),
          }))}
        fieldItemTestId={TID.profileFieldItem}
        actions={
          <>
            {canProduce && (
              <Button disabled={pending} onClick={handleProduce}>
                Produce
              </Button>
            )}
            {canCancel && (
              <Button variant="default" disabled={pending} onClick={() => void handleCancel()}>
                Cancel
              </Button>
            )}
          </>
        }
        writePending={pending}
      />

      {(isLive || isWaiting || episode.status === 'held' || episode.status === 'failed') && (
        <Card
          component="section"
          aria-label={UI.episodeActivitySection.name}
          data-testid={TID.episodeActivity}
          tabIndex={-1}
        >
          <Stack gap="xs">
            <Title order={2}>Production activity</Title>
            {isWaiting && (
              <Text>
                Waiting
                {episode.linePosition !== null ? ` · ${ordinal(episode.linePosition)} in line` : ''}
              </Text>
            )}
            {isLive && (
              <>
                <Text data-testid={TID.episodeActivityStep}>
                  {currentTask ?? episode.currentStep ?? 'Producing…'}
                </Text>
                {reconnecting && <Text>Reconnecting to live updates…</Text>}
              </>
            )}
            {episode.status === 'held' && (
              <>
                <Text>Waiting for review</Text>
                <Anchor href="#steps">Review outputs</Anchor>
              </>
            )}
            {episode.status === 'failed' && (
              <>
                <Code data-testid={TID.episodeFailedTaskCode}>{episode.failedTask}</Code>
                <Text>{episode.failedError}</Text>
                {canRetry ? (
                  <Button onClick={() => void handleRetry()} disabled={pending}>
                    Retry
                  </Button>
                ) : (
                  <Text>Rework the step to try again.</Text>
                )}
              </>
            )}
          </Stack>
        </Card>
      )}

      <section className="card" aria-labelledby="steps-heading">
        <h2 id="steps-heading" className="card__title">
          Steps
        </h2>
        <ol style={{ listStyle: 'none', padding: 0, margin: 0 }}>
          <li className="card" style={{ marginBottom: '0.6rem', padding: '0.75rem 1rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <strong>1. {STEP_LABELS[0]}</strong>
              <span className="badge badge--success">
                {episode.topic.seriesPlanStatus === 'approved'
                  ? 'Approved'
                  : episode.topic.seriesPlanStatus}
              </span>
            </div>
            <p className="muted" style={{ margin: '0.25rem 0 0', fontSize: '0.9rem' }}>
              Read-only: the approved series plan.
            </p>
          </li>
          {EPISODE_STEPS.map((step, index) => {
            const view = episode.steps.find((s) => s.step === step);
            const state = view?.state ?? 'waiting';
            const stepIndex = index + 1;
            return (
              <li
                key={step}
                className="card"
                style={{ marginBottom: '0.6rem', padding: '0.75rem 1rem' }}
                data-step={step}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <strong>
                    {stepIndex + 1}. {STEP_LABELS[stepIndex]}
                  </strong>
                  <span className="badge badge--neutral">{STEP_STATE_LABELS[state] ?? state}</span>
                </div>

                {(view?.outputs ?? []).map((output) => (
                  <div
                    key={output.id}
                    className="card"
                    data-output={output.id}
                    style={{ marginTop: '0.5rem', padding: '0.6rem 0.75rem' }}
                  >
                    <div
                      style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem' }}
                    >
                      <div>
                        <strong>{output.name}</strong>
                        <span
                          className="muted"
                          style={{ marginLeft: '0.4rem', fontSize: '0.85rem' }}
                        >
                          {output.kind} · {output.approver}
                        </span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                        <span className="badge badge--neutral">
                          {OUTPUT_STATUS_LABELS[output.status] ?? output.status}
                        </span>
                        {canApproveOutputs &&
                          output.status === 'proposed' &&
                          output.approver === 'owner' && (
                            <button
                              type="button"
                              className="btn btn--primary"
                              disabled={pending}
                              onClick={() => void handleApprove(output.id)}
                            >
                              Approve
                            </button>
                          )}
                      </div>
                    </div>
                    {output.checklist.length > 0 && (
                      <ul
                        style={{
                          margin: '0.35rem 0 0',
                          paddingLeft: '1.1rem',
                          fontSize: '0.85rem',
                        }}
                      >
                        {output.checklist.map((item) => (
                          <li key={item} className="muted">
                            {item}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}

                {canRework && startedSteps.has(step) && (
                  <form
                    style={{ marginTop: '0.5rem' }}
                    onSubmit={(event: FormEvent) => {
                      event.preventDefault();
                      void handleRework(step);
                    }}
                  >
                    <label
                      htmlFor={`rework-${step}`}
                      className="form-label"
                      style={{ fontSize: '0.85rem' }}
                    >
                      Rework {STEP_LABELS[stepIndex]}
                    </label>
                    <input
                      id={`rework-${step}`}
                      className="input"
                      type="text"
                      value={reworkNotes[step] ?? ''}
                      onChange={(e) =>
                        setReworkNotes((prev) => ({ ...prev, [step]: e.target.value }))
                      }
                    />
                    <div className="form-actions">
                      <button type="submit" className="btn" disabled={pending}>
                        Start
                      </button>
                    </div>
                  </form>
                )}
              </li>
            );
          })}
        </ol>
      </section>

      {episode.cuts.length > 0 && (
        <section className="card" aria-labelledby="cuts-heading">
          <h2 id="cuts-heading" className="card__title">
            Cuts
          </h2>
          <table className="table">
            <thead>
              <tr>
                <th>Chapter</th>
                <th>Time</th>
                <th>Narration</th>
                <th>Scene need</th>
                <th>Move</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {episode.cuts.map((cut) => (
                <tr key={cut.id}>
                  <td>
                    {cut.chapterOrder}.{cut.order}
                  </td>
                  <td>
                    {cut.startSec.toFixed(1)}–{cut.endSec.toFixed(1)} s
                  </td>
                  <td>{cut.narration}</td>
                  <td>{cut.sceneNeed.intent}</td>
                  <td>
                    {cut.moveVersionId ? (
                      <a href={`/playbook/${cutMoveId(cut.moveVersionId)}`}>Move</a>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td>{cut.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {compositionQuery.data && <EpisodePlayer props={compositionQuery.data} />}

      {(() => {
        const video = episode.steps
          .flatMap((s) => s.outputs)
          .find((o) => o.kind === 'video' && o.status === 'approved');
        const draft = (video?.content as { draft?: { path: string; durationSec: number } } | null)
          ?.draft;
        if (!draft?.path) return null;
        return (
          <p>
            <a href={draft.path} download>
              Download draft ({draft.durationSec.toFixed(1)} s)
            </a>
          </p>
        );
      })()}
    </div>
  );
}
