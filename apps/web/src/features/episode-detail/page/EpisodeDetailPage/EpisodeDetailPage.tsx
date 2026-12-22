import type { EpisodeDetail, FieldValuesOutput } from '@aio/contract';
import { Alert, Anchor, Button, Code, Group, Skeleton, Stack, Text, Title } from '@mantine/core';
import { FilmStripIcon } from '@phosphor-icons/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useApi } from '../../../../shared/api';
import { useAssistantItem } from '../../../../shared/assistant/item-registry';
import {
  CategoryText,
  EPISODE_STATUS_COLORS,
  EntityHeader,
  InfoTip,
  StatusPill,
  TID,
  UI,
  episodeStatusLabel,
  toastReason,
  useActionToast,
  useReturnToOpener,
} from '../../../../shared/ui';
import { EpisodeActivityZone } from '../../components/EpisodeActivityZone';
import { EpisodeCutsCard } from '../../components/EpisodeCutsCard';
import { EpisodePlayer } from '../../components/EpisodePlayer';
import { EpisodeStepsTimeline } from '../../components/EpisodeStepsTimeline';
import { episodeCompositionKey, episodeDetailKey, useEpisodeLive } from '../../hooks';
import { EditEpisodeFieldsModal } from '../../modals/EditEpisodeFieldsModal';
import { ReworkStepModal } from '../../modals/ReworkStepModal';
import {
  canCancel,
  canProduce,
  episodeDraft,
  episodeFields,
  fieldValueText,
  refusalReason,
  stepLabel,
  type EpisodeStepId,
} from '../../model/episodeDetailModel';
import classes from './EpisodeDetailPage.module.css';

export interface EpisodeDetailPageProps {
  episodeId: string;
}

/** How often an open `Edit fields` re-reads the stored values. */
const FIELDS_LIVE_REFRESH_MS = 750;

type ActionKind = 'produce' | 'approve' | 'cancel' | 'retry' | 'rework' | 'fields';

/** The result of the re-read every action makes after it settles (`REQ-video-ui-004` M9). */
interface RefreshResult {
  refreshFailed: boolean;
  reason: string;
}

/**
 * The episode's composition trigger: every state the composition depends on, so a change from any
 * read (live stream, waiting poll, post-action re-read) re-reads `episodes.composition`
 * (`REQ-video-016` M2, `REQ-video-018` M1).
 */
function compositionTrigger(episode: EpisodeDetail): string {
  return [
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
  ].join('/');
}

function EpisodeDetailSkeleton(): ReactNode {
  return (
    <Stack gap="lg" data-testid={TID.episodeDetailLoading} aria-busy="true">
      <Skeleton height={168} radius="md" />
      <Skeleton height={96} radius="md" />
      <Skeleton height={320} radius="md" />
    </Stack>
  );
}

/**
 * `/episodes/$episodeId` on the Studio desk guideline (`REQ-video-ui-003`..`008`, `010`).
 *
 * Profile `EntityHeader` (2-line title, one dot status pill, `Episode #n`, the series link, the
 * question, read-only episode fields and the lifecycle actions), the conditional
 * `EpisodeActivityZone`, `Steps`, `Episode preview` with `Download draft`, and `Cuts`. Every write
 * goes through one pending lock, toasts its outcome and re-reads the episode; `Rework step` and
 * `Edit fields` are `EditorModal`s. No remote code is ever evaluated (`REQ-video-016` N2).
 */
export function EpisodeDetailPage({ episodeId }: EpisodeDetailPageProps): ReactNode {
  const { client, orpc } = useApi();
  const queryClient = useQueryClient();
  const { runWithToast } = useActionToast();

  const [busy, setBusy] = useState<ActionKind | null>(null);
  const [reworkStep, setReworkStep] = useState<EpisodeStepId | null>(null);
  const [fieldsEditor, setFieldsEditor] = useState<{ opened: boolean; focusKey: string | null }>({
    opened: false,
    focusKey: null,
  });
  const [focusActivity, setFocusActivity] = useState(false);
  // The control that opened a dialog: a plain close hands focus straight back to it (`REQ-video-ui-008` M3).
  const [opener, setOpener] = useState<HTMLElement | null>(null);
  const rememberOpener = () =>
    setOpener(
      document.activeElement instanceof HTMLElement && document.activeElement !== document.body
        ? document.activeElement
        : null,
    );
  const rememberFieldsOpener = useReturnToOpener(
    fieldsEditor.opened,
    UI.editEpisodeFieldsButton.name,
  );
  const activityRef = useRef<HTMLElement>(null);

  const episodeQuery = useQuery({
    queryKey: episodeDetailKey(episodeId),
    queryFn: () => client.episodes.get({ episodeId }),
  });
  const compositionQuery = useQuery({
    queryKey: episodeCompositionKey(episodeId),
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
  useAssistantItem(
    episode
      ? {
          kind: 'episode',
          id: episode.id,
          title: episode.title,
          request: `Work on the "${episode.title}" episode`,
          ...(channelQuery.data
            ? {
                fieldLabels: Object.fromEntries(
                  channelQuery.data.fieldDefinitions.map((def) => [def.key, def.label]),
                ),
              }
            : {}),
        }
      : null,
  );
  // While `Edit fields` is open the values follow the server live, so an agent-filled row lands in
  // the editor's untouched rows without discarding the owner's typing (`P2-R8`, `REQ-video-ui-008` M4).
  const fieldsQuery = useQuery({
    ...orpc.channels.getFieldValues.queryOptions({
      input: { channelId: episode?.channelId ?? '', level: 'episode', entityId: episodeId },
    }),
    enabled: !!episode,
    refetchInterval: fieldsEditor.opened && busy === null ? FIELDS_LIVE_REFRESH_MS : false,
  });

  const live = useEpisodeLive(episodeId, episode);

  // The composition follows the detail: whichever read moved the run, a changed trigger re-reads it.
  const trigger = episode ? compositionTrigger(episode) : null;
  const composedFor = useRef<{ episodeId: string; trigger: string } | null>(null);
  useEffect(() => {
    if (trigger === null) return;
    const seen = composedFor.current;
    composedFor.current = { episodeId, trigger };
    if (seen === null || seen.episodeId !== episodeId || seen.trigger === trigger) return;
    void queryClient.invalidateQueries({ queryKey: episodeCompositionKey(episodeId) });
  }, [trigger, episodeId, queryClient]);

  // A started rework hands focus to the activity zone once the dialog has closed (`P4-R4`).
  useEffect(() => {
    if (!focusActivity || reworkStep !== null) return undefined;
    const timer = setTimeout(() => {
      activityRef.current?.focus({ preventScroll: false });
      setFocusActivity(false);
    }, 0);
    return () => clearTimeout(timer);
  }, [focusActivity, reworkStep, episode?.status]);

  const refresh = useCallback(async (): Promise<RefreshResult> => {
    try {
      const fresh = await client.episodes.get({ episodeId });
      queryClient.setQueryData(episodeDetailKey(episodeId), fresh);
      return { refreshFailed: false, reason: '' };
    } catch (error) {
      return { refreshFailed: true, reason: refusalReason(error) };
    }
  }, [client, episodeId, queryClient]);

  /**
   * One episode write: the pending lock, a toast, and a re-read afterwards. A confirmed write whose
   * re-read fails keeps its success words and names the refresh failure; a refused write re-reads
   * the server's state and names both (`REQ-video-ui-004` M8, M9).
   */
  async function runAction(
    kind: ActionKind,
    write: () => Promise<unknown>,
    words: { pending: string; success: string; error: string },
  ): Promise<boolean> {
    if (busy !== null) return false;
    setBusy(kind);
    try {
      await runWithToast(
        async () => {
          await write();
          return refresh();
        },
        {
          pending: words.pending,
          success: (result) =>
            result.refreshFailed
              ? `${words.success}, but refresh failed: ${result.reason}`
              : words.success,
          errorPrefix: words.error,
        },
        {
          onError: async (error) => {
            const reason = toastReason(error);
            const reread = await refresh();
            return reread.refreshFailed
              ? `${words.error}: ${reason}, but refresh failed: ${reread.reason}`
              : `${words.error}: ${reason}`;
          },
        },
      );
      return true;
    } catch {
      return false;
    } finally {
      setBusy(null);
    }
  }

  // The profile renders whole: its series link and episode fields arrive with it, never after it.
  if (
    episodeQuery.isPending ||
    (episode && (seriesQuery.isPending || channelQuery.isPending || fieldsQuery.isPending))
  ) {
    return <EpisodeDetailSkeleton />;
  }

  if (episodeQuery.isError || !episode) {
    const notFound = (episodeQuery.error as { code?: string } | null)?.code === 'NOT_FOUND';
    return notFound ? (
      <Alert
        color="red"
        variant="light"
        title="Episode not found"
        data-testid={TID.episodeNotFoundAlert}
      >
        <Text size="sm">
          This episode does not exist or was removed. <Anchor href="/">Go to channels</Anchor>
        </Text>
      </Alert>
    ) : (
      <Alert
        color="red"
        variant="light"
        title="Could not load episode"
        data-testid={TID.episodeLoadErrorAlert}
      >
        <Text size="sm">{refusalReason(episodeQuery.error)}</Text>
      </Alert>
    );
  }

  const pending = busy !== null;
  const fields = episodeFields(channelQuery.data);
  const fieldValues: FieldValuesOutput['values'] = fieldsQuery.data?.values ?? {};
  const draft = episodeDraft(episode);
  const failed = episode.status === 'failed';

  const produce = () =>
    void runAction('produce', () => client.episodes.produce({ episodeId }), {
      pending: 'Producing episode…',
      success: 'Episode queued',
      error: 'Could not produce episode',
    });
  const cancel = () =>
    void runAction('cancel', () => client.episodes.cancel({ episodeId }), {
      pending: 'Cancelling episode…',
      success: 'Episode cancelled',
      error: 'Could not cancel episode',
    });
  const retry = () =>
    void runAction('retry', () => client.episodes.retry({ episodeId }), {
      pending: 'Retrying episode…',
      success: 'Episode retrying',
      error: 'Could not retry episode',
    });
  const approve = (outputId: string) =>
    void runAction('approve', () => client.episodes.approveOutput({ episodeId, outputId }), {
      pending: 'Approving output…',
      success: 'Output approved',
      error: 'Could not approve output',
    });

  async function startRework(notes: string): Promise<{ saved: boolean }> {
    if (!reworkStep) return { saved: false };
    const step = reworkStep;
    const saved = await runAction(
      'rework',
      () => client.episodes.rework({ episodeId, step, notes }),
      {
        pending: 'Starting rework…',
        success: 'Rework started',
        error: 'Could not rework step',
      },
    );
    return { saved };
  }

  async function saveFields(
    values: Record<string, string | string[] | null>,
  ): Promise<{ saved: boolean; reason?: string }> {
    if (busy !== null) return { saved: false };
    setBusy('fields');
    try {
      await runWithToast(
        () =>
          client.channels.setFieldValues({
            channelId: episode!.channelId,
            level: 'episode',
            entityId: episodeId,
            values,
          }),
        {
          pending: 'Saving fields…',
          success: 'Episode fields saved',
          errorPrefix: 'Could not save fields',
        },
      );
      // The stored values are read back through the page's own query; the editor already settled.
      void fieldsQuery.refetch();
      return { saved: true };
    } catch (error) {
      // The refusal keeps every draft; the stored values are re-read behind it.
      void fieldsQuery.refetch();
      return { saved: false, reason: toastReason(error) };
    } finally {
      setBusy(null);
    }
  }

  return (
    <Stack gap="lg" className={classes.page}>
      <EntityHeader
        title={episode.title}
        heading={
          <Title
            order={1}
            lineClamp={2}
            title={episode.title}
            data-line-clamp="2"
            className={classes.title}
          >
            {episode.title}
          </Title>
        }
        statusSlot={
          <Group gap="xs" wrap="nowrap" align="center">
            <StatusPill
              testId={TID.entityStatusBadge}
              status={episode.status}
              label={episodeStatusLabel(episode)}
              color={EPISODE_STATUS_COLORS[episode.status]}
              pulsing={episode.status === 'producing'}
            />
            {failed ? (
              <InfoTip
                subject="episode status"
                dropdownTestId={TID.statusRefusalPopover}
                description={
                  <Stack gap="xs">
                    {episode.failedTask ? (
                      <Text size="sm">
                        <Code>{episode.failedTask}</Code>
                      </Text>
                    ) : null}
                    <Text size="sm" className={classes.wrapAnywhere}>
                      {episode.failedError ?? 'The run failed.'}
                    </Text>
                  </Stack>
                }
              />
            ) : null}
          </Group>
        }
        metadata={
          <Group gap="md" wrap="wrap" align="center">
            <CategoryText icon={FilmStripIcon}>Episode #{episode.order}</CategoryText>
            {seriesQuery.data ? (
              <Anchor
                href={`/channels/${episode.channelId}/series/${episode.seriesId}`}
                size="sm"
                className={classes.seriesLink}
              >
                {seriesQuery.data.title}
              </Anchor>
            ) : null}
          </Group>
        }
        description={episode.question}
        boundedValues
        fields={fields.map((field) => ({
          key: field.key,
          label: field.label,
          description: field.instruction,
          value: fieldValueText(fieldValues[field.key]),
          onAddValue: () => {
            rememberOpener();
            rememberFieldsOpener();
            setFieldsEditor({ opened: true, focusKey: field.key });
          },
        }))}
        fieldItemTestId={TID.profileFieldItem}
        editLabel={fields.length > 0 ? UI.editEpisodeFieldsButton.name : undefined}
        onEdit={
          fields.length > 0
            ? () => {
                rememberOpener();
                rememberFieldsOpener();
                setFieldsEditor({ opened: true, focusKey: null });
              }
            : undefined
        }
        actions={
          <>
            {canProduce(episode) ? (
              <Button
                type="button"
                variant="filled"
                disabled={pending}
                onClick={produce}
                mih={{ base: 44, sm: 'auto' }}
              >
                {UI.produceEpisodeButton.name}
              </Button>
            ) : null}
            {canCancel(episode) ? (
              <Button
                type="button"
                variant="default"
                disabled={pending}
                onClick={cancel}
                mih={{ base: 44, sm: 'auto' }}
              >
                {UI.cancelEpisodeButton.name}
              </Button>
            ) : null}
          </>
        }
        writePending={pending}
      />

      <EpisodeActivityZone
        ref={activityRef}
        episode={episode}
        steps={live.steps}
        reconnecting={live.reconnecting}
        writePending={pending}
        onRetry={retry}
      />

      <EpisodeStepsTimeline
        episode={episode}
        writePending={pending}
        onApprove={approve}
        onRework={(step) => {
          rememberOpener();
          setReworkStep(step);
        }}
      />

      {compositionQuery.data ? <EpisodePlayer props={compositionQuery.data} draft={draft} /> : null}

      <EpisodeCutsCard cuts={episode.cuts} />

      <ReworkStepModal
        opened={reworkStep !== null}
        stepLabel={reworkStep ? stepLabel(reworkStep) : null}
        writePending={pending}
        onStartRework={startRework}
        onStarted={() => setFocusActivity(true)}
        onClose={() => setReworkStep(null)}
        returnFocusTo={opener}
      />

      <EditEpisodeFieldsModal
        opened={fieldsEditor.opened}
        fields={fields}
        values={fieldValues}
        focusKey={fieldsEditor.focusKey}
        writePending={pending}
        onSave={saveFields}
        onClose={() => setFieldsEditor({ opened: false, focusKey: null })}
        returnFocusTo={opener}
      />
    </Stack>
  );
}
