import type { SeriesPlanStartInput } from '@aio/agent-events';
import type { SeriesPlan } from '@aio/contract';
import type { Channel } from './channel.js';
import { SERIES_PLAN_DEFAULT_CHECKLIST } from './output-kinds.js';
import { formatChannelBrief, projectScopedCustomFields } from './custom-fields.js';

export interface BuildStartInputParams {
  maxRounds: number;
  seriesId: string;
  channelId: string;
  series: {
    title: string;
    topic: string;
    episodeCount: number;
    plan: SeriesPlan | null;
  };
  channel: Pick<Channel, 'id' | 'name' | 'niche' | 'language' | 'description'> & {
    outputPlan: {
      types: Array<{ kind: string; checklist: string[]; brief: string; approver: 'owner' | 'agent'; id: string }>;
    };
    fieldDefinitions: Channel['fieldDefinitions'];
  };
  seriesFieldValues: Record<string, string | string[]>;
  channelFieldValues: Record<string, string | string[]>;
  lockedEpisodes: Array<{
    id: string;
    order: number;
    title: string;
    question: string;
    status: string;
  }>;
  mode: 'initial' | 'rework';
  ownerNotes?: string;
}

/**
 * Builds the start input for a series plan run.
 * This is the single source of truth for start input construction (REQ-series-011 M5, REQ-series-019 M3).
 * Both DrizzleSeriesRepository and the in-memory double must call this function.
 */
export function buildStartInput(params: BuildStartInputParams): SeriesPlanStartInput {
  const { series, channel, seriesFieldValues, channelFieldValues, mode, ownerNotes } = params;
  const seriesPlanType = channel.outputPlan.types.find((t) => t.kind === 'series-plan')!;

  const checklist =
    seriesPlanType.checklist.length > 0
      ? [...seriesPlanType.checklist]
      : [...SERIES_PLAN_DEFAULT_CHECKLIST];

  const customFields = projectScopedCustomFields(
    channel.fieldDefinitions,
    seriesFieldValues,
    channelFieldValues,
    seriesPlanType.id,
  );

  // Format channel brief as a string to match the original formatBriefString behavior
  const channelBriefObj = formatChannelBrief(channel);
  const channelBrief = Object.entries(channelBriefObj)
    .map(([key, value]) => `${key}: ${value}`)
    .join('\n');

  return {
    seriesId: params.seriesId,
    channelId: params.channelId,
    title: series.title,
    topic: series.topic,
    episodeCount: series.episodeCount,
    channelBrief,
    customFields,
    planBrief: seriesPlanType.brief,
    checklist,
    approver: seriesPlanType.approver,
    mode,
    ownerNotes,
    previousPlan: series.plan,
    lockedEpisodes: params.lockedEpisodes,
    maxRounds: params.maxRounds,
  };
}