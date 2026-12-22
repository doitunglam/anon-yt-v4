import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { SeriesDetail } from '@aio/contract';
import { Alert, Anchor, Button, Group, Stack, Title } from '@mantine/core';
import { TargetIcon } from '@phosphor-icons/react';
import { useApi } from '../../../../shared/api';
import { useAssistantItem } from '../../../../shared/assistant/item-registry';
import { CategoryText, EntityHeader, TID, UI } from '../../../../shared/ui';
import { SeriesActivityZone } from '../../components/SeriesActivityZone';
import { SeriesChecklistCard } from '../../components/SeriesChecklistCard';
import { SeriesPlanCard } from '../../components/SeriesPlanCard';
import { SeriesStatus } from '../../components/SeriesStatus';
import { PlannedEpisodesCard } from '../../components/PlannedEpisodesCard';
import { EditSeriesModal } from '../../modals/EditSeriesModal';
import { ReworkPlanModal } from '../../modals/ReworkPlanModal';
import { useSeriesActions, useSeriesLiveRun } from '../../hooks';
import {
  activeSeriesFields,
  canApprove,
  canGenerate,
  canRework,
  fieldDisplay,
} from '../../model/seriesDetailModel';
import {
  SeriesCardsSkeleton,
  SeriesHeaderSkeleton,
  SeriesLoadErrorAlert,
  SeriesNotFoundAlert,
} from './SeriesDetailSkeleton';
import classes from './SeriesDetailPage.module.css';

export interface SeriesDetailPageProps {
  channelId: string;
  seriesId: string;
  onBackToChannel?: () => void;
  onDeleted?: () => void;
}

function isNotFound(error: unknown): boolean {
  return Boolean(
    error && typeof error === 'object' && (error as { code?: unknown }).code === 'NOT_FOUND',
  );
}

function errorReason(error: unknown): string {
  return error instanceof Error && error.message.trim().length > 0
    ? error.message
    : 'Unexpected error';
}

/**
 * `/channels/$channelId/series/$seriesId` (`REQ-series-014`, `REQ-series-015`,
 * `REQ-series-ui-002..010`).
 *
 * The Studio desk entity template, with no `Breadcrumbs` (P2-R2): the profile `EntityHeader` (one
 * `h1`, the plan status pill, the episode target, the topic as its description, the read-only series
 * fields with `Not set · Add value`, `Edit series` and the one inline trash `Delete series…`), the
 * conditional `SeriesActivityZone` directly under it, then `Series plan` (premise, promise and the
 * collapsible `Proposed slate` before approval), `Checklist` (only this series' latest round), and
 * `Planned episodes` (empty until the server reports materialized episodes).
 *
 * Every write goes through one lock (`useSeriesWrites`), so while any action is pending all of them
 * are disabled and a second attempt sends nothing (M6). The plan actions belong to the profile
 * header; `Retry` and a checklist-exhausted `Rework plan` belong to the activity zone that names the
 * failed task.
 */
export function SeriesDetailPage({
  channelId,
  seriesId,
  onDeleted,
}: SeriesDetailPageProps): ReactNode {
  const { orpc } = useApi();
  const seriesQuery = useQuery(orpc.series.get.queryOptions({ input: { seriesId } }));
  const channelQuery = useQuery(orpc.channels.get.queryOptions({ input: { channelId } }));

  const [serverSeries, setServerSeries] = useState<SeriesDetail | null>(null);
  const series = serverSeries ?? seriesQuery.data ?? null;
  useAssistantItem(
    series
      ? {
          kind: 'series',
          id: series.id,
          title: series.title,
          request: `Work on the "${series.title}" series`,
          fieldLabels: Object.fromEntries(
            series.fieldDefinitions.map((def) => [def.key, def.label]),
          ),
        }
      : null,
  );

  // A new series id starts from the server's answer for that series, never the previous one.
  useEffect(() => {
    setServerSeries(null);
  }, [seriesId]);

  const shownSeries = series;
  const actions = useSeriesActions({
    seriesId,
    series: () => shownSeries,
    onServerState: setServerSeries,
    onDeleted,
  });
  const live = useSeriesLiveRun(series ?? undefined, setServerSeries);

  const [editOpen, setEditOpen] = useState(false);
  /** The header control that opened the editor, restored when it closes (`REQ-series-ui-010.S2`). */
  const editorTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [reworkOpen, setReworkOpen] = useState(false);
  const [focusFieldKey, setFocusFieldKey] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [slateExpanded, setSlateExpanded] = useState(true);
  const [checklistExpanded, setChecklistExpanded] = useState(false);

  // Closing the editor returns focus to the control that opened it: an editor that leaves focus on
  // a hidden dialog control strands a keyboard user (`REQ-series-ui-010.S2`).
  const wasEditOpen = useRef(false);
  useEffect(() => {
    if (wasEditOpen.current && !editOpen) {
      editorTriggerRef.current?.focus({ preventScroll: true });
    }
    wasEditOpen.current = editOpen;
  }, [editOpen]);

  useEffect(() => {
    setEditOpen(false);
    setReworkOpen(false);
    setFocusFieldKey(null);
    setConfirmDelete(false);
    setSlateExpanded(true);
    setChecklistExpanded(false);
  }, [seriesId]);

  if (seriesQuery.isError && !series) {
    if (!isNotFound(seriesQuery.error)) {
      return <SeriesLoadErrorAlert reason={errorReason(seriesQuery.error)} />;
    }
    return <SeriesNotFoundAlert />;
  }

  /*
   * ONE tree, loaded or not: the profile header, the refusal slot, the activity zone's slot and the
   * section cards keep their child indices, so the live region is the same DOM element when the first
   * read lands (never a re-mounted copy) and a live run never shifts the page. A loading page shows
   * skeletons in those same slots; it never renders a heading, a status or an action.
   */
  const loaded = series !== null;

  const writePending = actions.writePending;
  const channel = channelQuery.data;
  const planRefusal =
    channel && !channel.planValidation.valid ? channel.planValidation.refusal : null;
  const fields = series ? activeSeriesFields(series) : [];

  const headerActions: ReactNode[] = [];
  if (series) {
    if (canGenerate(series)) {
      headerActions.push(
        <Button
          key="generate"
          type="button"
          variant="default"
          disabled={writePending || planRefusal !== null}
          onClick={() => void actions.generatePlan()}
          mih={{ base: 44, sm: 'auto' }}
        >
          {UI.generatePlanButton.name}
        </Button>,
      );
    }
    if (canApprove(series)) {
      headerActions.push(
        <Button
          key="approve"
          type="button"
          variant="filled"
          disabled={writePending}
          onClick={() => void actions.approvePlan()}
          mih={{ base: 44, sm: 'auto' }}
        >
          {UI.approvePlanButton.name}
        </Button>,
      );
    }
    if (canRework(series)) {
      headerActions.push(
        <Button
          key="rework"
          type="button"
          variant="default"
          disabled={writePending}
          onClick={() => setReworkOpen(true)}
          mih={{ base: 44, sm: 'auto' }}
        >
          {UI.reworkPlanButton.name}
        </Button>,
      );
    }
  }

  return (
    <Stack
      gap="lg"
      data-testid={loaded ? undefined : TID.seriesDetailLoading}
      aria-busy={loaded ? undefined : true}
    >
      {series ? (
        <EntityHeader
          title={series.title}
          boundedValues
          heading={
            <Title order={1} lineClamp={2} title={series.title} className={classes.title}>
              {series.title}
            </Title>
          }
          statusSlot={<SeriesStatus series={series} />}
          metadata={
            <Group gap="md" wrap="wrap" align="flex-start">
              {/* `episodeCount` is the episode target, not the materialized episodes below. */}
              <CategoryText icon={TargetIcon}>
                {`Target: ${series.episodeCount} ${
                  series.episodeCount === 1 ? 'episode' : 'episodes'
                }`}
              </CategoryText>
            </Group>
          }
          metadataTestId={TID.channelHeaderMeta}
          description={series.topic}
          fields={fields.map((definition) => ({
            key: definition.key,
            label: definition.label,
            description: definition.instruction,
            value: fieldDisplay(series.fieldValues[definition.key]),
            onAddValue: () => {
              setFocusFieldKey(definition.key);
              setEditOpen(true);
            },
          }))}
          fieldItemTestId={TID.profileFieldItem}
          editLabel={UI.editSeriesButton.name}
          onEdit={() => {
            editorTriggerRef.current = document.activeElement as HTMLButtonElement | null;
            setFocusFieldKey(null);
            setEditOpen(true);
          }}
          deleteLabel={UI.deleteSeriesButton.name}
          confirmDeleteLabel={UI.confirmDeleteButton.name}
          cancelDeleteLabel={UI.cancelDeleteButton.name}
          confirmDelete={confirmDelete}
          onDeleteClick={() => setConfirmDelete(true)}
          onConfirmDelete={() => void actions.deleteSeries()}
          onCancelDelete={() => setConfirmDelete(false)}
          actions={headerActions}
          writePending={writePending}
        />
      ) : (
        <SeriesHeaderSkeleton />
      )}

      {/* Slot 2 is the refusal line in both trees, so every later slot keeps its index. */}
      {series && planRefusal ? (
        <Alert color="red" variant="light" role="alert">
          {`Channel output plan is not ready: ${planRefusal} `}
          <Anchor
            href={`/channels/${encodeURIComponent(channelId)}#production-plan`}
            className={classes.planLink}
          >
            {UI.channelPlanLink.name}
          </Anchor>
        </Alert>
      ) : null}

      <SeriesActivityZone
        series={series ?? undefined}
        steps={live.steps}
        reconnecting={live.reconnecting}
        writePending={writePending}
        onRetry={() => void actions.retryPlanTask()}
        onRework={() => setReworkOpen(true)}
      />

      {series ? (
        <>
          <SeriesPlanCard
            series={series}
            slateExpanded={slateExpanded}
            onToggleSlate={() => setSlateExpanded((current) => !current)}
          />

          <SeriesChecklistCard
            series={series}
            expanded={checklistExpanded}
            onToggleExpanded={() => setChecklistExpanded((current) => !current)}
          />

          <PlannedEpisodesCard
            series={series}
            writePending={actions.writePending}
            onProduceEpisode={(episodeId) => void actions.produceEpisode(episodeId)}
          />
        </>
      ) : (
        <SeriesCardsSkeleton />
      )}

      {series ? (
        <>
          <EditSeriesModal
            opened={editOpen}
            series={series}
            writePending={writePending}
            focusFieldKey={focusFieldKey}
            onSave={actions.saveSeries}
            onClose={() => {
              setEditOpen(false);
              setFocusFieldKey(null);
            }}
          />

          <ReworkPlanModal
            opened={reworkOpen}
            writePending={writePending}
            onStartRework={actions.reworkPlan}
            onClose={() => setReworkOpen(false)}
            onStarted={focusActivityZone}
          />
        </>
      ) : null}
    </Stack>
  );
}

/**
 * Focuses the activity zone after a confirmed rework (`REQ-series-ui-006.S2`): the resulting work is
 * the new run, and a keyboard user lands on it instead of chasing the toast.
 */
function focusActivityZone(): void {
  requestAnimationFrame(() => {
    const zone = document.querySelector<HTMLElement>(`[data-testid="${TID.seriesActivity}"]`);
    if (!zone) return;
    zone.setAttribute('tabindex', '-1');
    zone.focus({ preventScroll: true });
  });
}
