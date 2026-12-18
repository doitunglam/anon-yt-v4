import { useCallback, useMemo } from 'react';
import {
  SERIES_EPISODE_COUNT_MAX,
  SERIES_EPISODE_COUNT_MIN,
  SERIES_TITLE_MAX_CHARS,
  SERIES_TOPIC_MAX_CHARS,
  type SeriesDetail,
} from '@aio/contract';
import { useApi } from '../../../shared/api';
import type { EditSeriesSaveInput } from '../modals/EditSeriesModal';
import { basicsPatch, fieldPatch, seriesFieldRows, type SeriesBasics } from '../model/seriesDetailModel';
import { useSeriesWrites, type WriteOutcome } from './useSeriesWrites';

/**
 * Every action of the Series detail page, each one `useSeriesWrites.run` with its own copy
 * (`REQ-series-015` M6, M7, M13; `REQ-series-ui-009.S2`).
 *
 * The successes are the concise consequences the owner sees (`RULE-concise-copy`), with no counts.
 * A save sends basics first, then only the field rows that changed, so a basics-only edit never
 * touches the values endpoint (`REQ-series-ui-004.S1`) and a fields failure leaves the accepted
 * basics behind it (`REQ-series-ui-004.S2`).
 */

export interface SeriesActions {
  writePending: boolean;
  generatePlan: () => Promise<WriteOutcome<unknown>>;
  approvePlan: () => Promise<WriteOutcome<unknown>>;
  retryPlanTask: () => Promise<WriteOutcome<unknown>>;
  reworkPlan: (notes: string) => Promise<{ saved: boolean; reason?: string }>;
  saveSeries: (
    input: EditSeriesSaveInput & { basics: SeriesBasics },
  ) => Promise<{ saved: boolean; reason?: string }>;
  produceEpisode: (episodeId: string) => Promise<WriteOutcome<unknown>>;
  deleteSeries: () => Promise<boolean>;
}

export interface SeriesActionsOptions {
  seriesId: string;
  /** The series as shown, for each save's baseline; `null` before the first read. */
  series: () => SeriesDetail | null;
  /** Applies a re-read so the page never keeps an older answer. */
  onServerState: (series: SeriesDetail) => void;
  onDeleted?: () => void;
}

const LIMITS = {
  titleMax: SERIES_TITLE_MAX_CHARS,
  topicMax: SERIES_TOPIC_MAX_CHARS,
  countMin: SERIES_EPISODE_COUNT_MIN,
  countMax: SERIES_EPISODE_COUNT_MAX,
} as const;

export function useSeriesActions({
  seriesId,
  series,
  onServerState,
  onDeleted,
}: SeriesActionsOptions): SeriesActions {
  const { client } = useApi();
  const writes = useSeriesWrites({ seriesId, onServerState });
  const { run } = writes;

  const generatePlan = useCallback(
    () =>
      run(() => client.series.startPlan({ seriesId }), {
        pending: 'Starting plan…',
        success: 'Plan started',
        errorPrefix: 'Could not start plan',
      }),
    [client.series, run, seriesId],
  );

  const approvePlan = useCallback(
    () =>
      run(() => client.series.approvePlan({ seriesId }), {
        pending: 'Approving plan…',
        success: 'Plan approved',
        errorPrefix: 'Could not approve plan',
      }),
    [client.series, run, seriesId],
  );

  const retryPlanTask = useCallback(
    () =>
      run(() => client.series.retryPlanTask({ seriesId }), {
        pending: 'Retrying failed task…',
        success: 'Retry started',
        errorPrefix: 'Could not retry task',
      }),
    [client.series, run, seriesId],
  );

  const reworkPlan = useCallback(
    async (notes: string): Promise<{ saved: boolean; reason?: string }> => {
      const outcome = await run(() => client.series.reworkPlan({ seriesId, notes }), {
        pending: 'Reworking plan…',
        success: 'Rework started',
        errorPrefix: 'Could not rework plan',
      });
      return { saved: outcome.ok, ...(outcome.reason ? { reason: outcome.reason } : {}) };
    },
    [client.series, run, seriesId],
  );

  const saveSeries = useCallback(
    async (
      input: EditSeriesSaveInput & { basics: SeriesBasics },
    ): Promise<{ saved: boolean; reason?: string }> => {
      const shown = series();
      if (!shown) return { saved: false, reason: 'The series is not loaded yet' };
      const values = fieldPatch(seriesFieldRows(shown), input.fieldDrafts ?? {});
      const basics = basicsPatch(shown, input.basics, LIMITS);
      const outcome = await run(
        async () => {
          if (Object.keys(basics).length > 0) {
            await client.series.update({ seriesId, ...basics });
          }
          if (Object.keys(values).length > 0) {
            await client.channels.setFieldValues({
              channelId: shown.channelId,
              level: 'series',
              entityId: seriesId,
              values,
            });
          }
        },
        {
          pending: 'Saving series…',
          success: 'Series saved',
          errorPrefix: 'Could not save series',
        },
        // The open editor names the server's reason in its own alert, so the write does not also
        // settle a page toast with the same sentence (`REQ-series-ui-004.S2`).
        { quietError: true },
      );
      return { saved: outcome.ok, ...(outcome.reason ? { reason: outcome.reason } : {}) };
    },
    [client.channels, client.series, run, series, seriesId],
  );

  const produceEpisode = useCallback(
    (episodeId: string) =>
      run(() => client.episodes.produce({ episodeId }), {
        pending: 'Producing episode…',
        success: 'Episode queued',
        errorPrefix: 'Could not produce episode',
      }),
    [client.episodes, run],
  );

  const deleteSeries = useCallback(async (): Promise<boolean> => {
    const outcome = await run(
      async () => {
        await client.series.delete({ seriesId });
      },
      {
        pending: 'Deleting series…',
        success: 'Series deleted',
        errorPrefix: 'Could not delete series',
      },
      { refresh: false },
    );
    if (!outcome.ok) return false;
    onDeleted?.();
    return true;
  }, [client.series, onDeleted, run, seriesId]);

  return useMemo(
    () => ({
      writePending: writes.writePending,
      generatePlan,
      approvePlan,
      retryPlanTask,
      reworkPlan,
      saveSeries,
      produceEpisode,
      deleteSeries,
    }),
    [
      approvePlan,
      deleteSeries,
      generatePlan,
      produceEpisode,
      retryPlanTask,
      reworkPlan,
      saveSeries,
      writes.writePending,
    ],
  );
}
