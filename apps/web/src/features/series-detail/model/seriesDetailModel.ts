import type {
  ChecklistItemResult,
  FieldDefinition,
  PlanEpisodeIdea,
  PlannedEpisode,
  ReviewRound,
  SeriesDetail,
  SeriesPlanStatus,
} from '@aio/contract';
import { SERIES_PLAN_STATUS_COLORS, SERIES_PLAN_STATUS_LABELS } from '../../../shared/ui';

/**
 * The React-free rules of the Series detail page (`REQ-series-014`, `REQ-series-015`,
 * `REQ-series-ui-002..010`): which actions a plan state offers, how a failure is classified, which
 * rows the checklist renders, and what a save actually changes. Pure data, so the page, its
 * components, their tests and their stories share one set of rules instead of each deciding again.
 */

/** The dot-pill form of a plan status (`RULE-token-forms`, `REQ-series-ui-003.S1`). */
export interface SeriesStatusPill {
  label: string;
  color: string;
  status: SeriesPlanStatus;
}

export function seriesStatusPill(status: SeriesPlanStatus): SeriesStatusPill {
  return {
    label: SERIES_PLAN_STATUS_LABELS[status],
    color: SERIES_PLAN_STATUS_COLORS[status],
    status,
  };
}

/** How many checks the `Checklist` card shows before `Show more` (`REQ-series-ui-007.S1`). */
export const CHECKLIST_ROW_LIMIT = 4;

/**
 * The checks of the plan's latest review round (`REQ-series-ui-007.S1`: only the latest round of
 * *this* series is shown; older rounds and other series never leak in).
 */
export function latestRound(reviewRun: SeriesDetail['reviewRun']): ReviewRound | null {
  if (!reviewRun || reviewRun.rounds.length === 0) return null;
  return reviewRun.rounds[reviewRun.rounds.length - 1] ?? null;
}

export function latestChecks(reviewRun: SeriesDetail['reviewRun']): ChecklistItemResult[] {
  return latestRound(reviewRun)?.checks ?? [];
}

/**
 * `Approve plan` is offered only for a proposed plan whose checklist passed
 * (`REQ-series-014` M2, N1; `REQ-series-ui-006.S4`).
 */
export function canApprove(series: SeriesDetail): boolean {
  return series.planStatus === 'proposed' && series.reviewRun?.passed === true;
}

/**
 * A _checklist-exhausted failure_ is classified from structured state only — `failedTask` plus the
 * review run — never from the server's error wording (`REQ-series-015` N1, `REQ-series-007` N2).
 */
export function isChecklistExhausted(series: SeriesDetail): boolean {
  return (
    series.planStatus === 'failed' &&
    series.failedTask === 'series.plan.review' &&
    series.reviewRun !== null &&
    !series.reviewRun.passed
  );
}

/** `Generate plan` is offered in `none` and `failed` (`REQ-series-014` M4). */
export function canGenerate(series: SeriesDetail): boolean {
  return series.planStatus === 'none' || series.planStatus === 'failed';
}

/**
 * `Retry` is the recovery of a task failure and never of a checklist-exhausted one
 * (`REQ-series-015` M2, N1).
 */
export function canRetry(series: SeriesDetail): boolean {
  return series.planStatus === 'failed' && !isChecklistExhausted(series);
}

/**
 * `Rework plan` is offered while the plan is drafting, proposed, approved or failed
 * (`REQ-series-015` M5). On a checklist-exhausted failure the activity zone owns the one
 * `Rework plan` control, so the header does not show it a second time.
 */
export function canRework(series: SeriesDetail): boolean {
  return (
    !isChecklistExhausted(series) &&
    (series.planStatus === 'drafting' ||
      series.planStatus === 'proposed' ||
      series.planStatus === 'approved' ||
      series.planStatus === 'failed')
  );
}

/**
 * Whether the activity zone shows (`RULE-activity-zone`, `REQ-series-ui-005.S1`, N1): live work,
 * work waiting for the owner, or a failure with its recovery. Idle (`none`, `approved`) shows none.
 */
export function showsActivity(series: SeriesDetail): boolean {
  return (
    series.planStatus === 'drafting' ||
    series.planStatus === 'proposed' ||
    series.planStatus === 'failed'
  );
}

/** The plan's episode ideas in order (`REQ-series-ui-006.S1`: the proposed slate). */
export function planIdeas(series: SeriesDetail): PlanEpisodeIdea[] {
  return [...(series.plan?.episodes ?? [])].sort((left, right) => left.order - right.order);
}

/** The materialized episodes in order (`REQ-series-ui-007.S2`: `#1..N`). */
export function plannedEpisodes(series: SeriesDetail): PlannedEpisode[] {
  return [...series.episodes].sort((left, right) => left.order - right.order);
}

/**
 * Before approval the plan card shows its proposed slate; an approved plan shows materialized
 * episodes in `Planned episodes` instead (`REQ-series-ui-006` N1, `REQ-series-014` N2).
 */
export function showsProposedSlate(series: SeriesDetail): boolean {
  return series.plan !== null && series.planStatus !== 'approved';
}

/** The active series-level field definitions, in definition order (`REQ-series-ui-002.S1`). */
export function activeSeriesFields(series: SeriesDetail): FieldDefinition[] {
  return series.fieldDefinitions.filter(
    (definition) => definition.level === 'series' && !definition.removed,
  );
}

/** One field value as the profile and the editor show it (`string[]` joins with line breaks). */
export function fieldText(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value.join('\n');
  return typeof value === 'string' ? value : '';
}

/** The profile's display form of a value: a list reads as one comma-separated line. */
export function fieldDisplay(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value.join(', ');
  return typeof value === 'string' ? value : '';
}

/** One editable series-level field of `Edit series` (`REQ-series-ui-004.S6`). */
export interface SeriesFieldRow {
  key: string;
  label: string;
  instruction: string;
  kind: FieldDefinition['kind'];
  /** `ai` keeps the Agent marker after the owner edits the value (`REQ-series-ui-004.S4`). */
  filledBy: 'owner' | 'ai';
  value: string;
}

/**
 * The series-level rows of `Edit series`: active definitions on the `series` level, in definition
 * order. Episode-level values wait for Stage 4 (`REQ-series-ui-004.S6`).
 */
export function seriesFieldRows(series: SeriesDetail): SeriesFieldRow[] {
  return activeSeriesFields(series).map((definition) => ({
    key: definition.key,
    label: definition.label,
    instruction: definition.instruction,
    kind: definition.kind,
    filledBy: definition.filledBy === 'ai' ? 'ai' : 'owner',
    value: fieldText(series.fieldValues[definition.key]),
  }));
}

/**
 * The value patch a save sends: only the rows whose draft differs from the server's value, with a
 * blank draft clearing the value (`null`) instead of storing whitespace.
 */
export function fieldPatch(
  rows: ReadonlyArray<SeriesFieldRow>,
  drafts: Readonly<Record<string, string>>,
): Record<string, string | null> {
  const patch: Record<string, string | null> = {};
  for (const row of rows) {
    const draft = drafts[row.key] ?? row.value;
    if (draft === row.value) continue;
    const trimmed = draft.trim();
    patch[row.key] = trimmed.length > 0 ? trimmed : null;
  }
  return patch;
}

/** The basic values `Edit series` owns (`REQ-series-ui-004.S1`). */
export interface SeriesBasics {
  title: string;
  topic: string;
  episodeCount: number | string;
}

export function seriesBasics(series: SeriesDetail): SeriesBasics {
  return {
    title: series.title,
    topic: series.topic,
    episodeCount: series.episodeCount,
  };
}

/** Two text basics are the same value when their trimmed text matches (a save trims). */
function sameBasicText(draft: string, server: string): boolean {
  return draft.trim() === server.trim();
}

/** Two episode targets are the same value when they mean the same whole number. */
function sameBasicCount(draft: number | string, server: number | string): boolean {
  const parsed = typeof draft === 'number' ? draft : Number.parseInt(String(draft), 10);
  const wanted = typeof server === 'number' ? server : Number.parseInt(String(server), 10);
  return Number.isFinite(parsed) && Number.isFinite(wanted) && Math.round(parsed) === Math.round(wanted);
}

function mergeBasicText(previous: string, next: string, draft: string): string {
  // Untouched: the owner never changed it, so it follows the server.
  if (sameBasicText(draft, previous)) return next;
  // The server's answer to the owner's own save: the draft settles clean against it.
  if (sameBasicText(draft, next)) return next;
  // The owner changed it: it stays exactly as typed, whatever else the server now reports.
  return draft;
}

function mergeBasicCount(
  previous: number | string,
  next: number | string,
  draft: number | string,
): number | string {
  if (sameBasicCount(draft, previous)) return next;
  if (sameBasicCount(draft, next)) return next;
  return draft;
}

/**
 * The basics draft after a new server state (`P2-R8`): the same rule its field rows already follow.
 * A basic the owner changed stays exactly as typed — a live refresh and a failed save's re-read both
 * arrive here — while one left untouched follows the server, and the server's answer to the owner's
 * own save settles that basic clean (so a trimmed title lands in `No changes`, never a phantom edit).
 */
export function mergeBasicsDraft(
  previous: SeriesBasics,
  next: SeriesBasics,
  draft: SeriesBasics,
): SeriesBasics {
  return {
    title: mergeBasicText(previous.title, next.title, draft.title),
    topic: mergeBasicText(previous.topic, next.topic, draft.topic),
    episodeCount: mergeBasicCount(previous.episodeCount, next.episodeCount, draft.episodeCount),
  };
}

/** Title, topic and episode target are editable basics (`REQ-series-ui-004.S1`). */
export interface SeriesBasicsPatch {
  title?: string;
  topic?: string;
  episodeCount?: number;
}

/**
 * The basics that changed between the server's state and the draft, already validated against the
 * contract's limits so an out-of-range target never reaches the server.
 */
export function basicsPatch(
  series: SeriesDetail,
  draft: SeriesBasics,
  limits: { titleMax: number; topicMax: number; countMin: number; countMax: number },
): SeriesBasicsPatch {
  const patch: SeriesBasicsPatch = {};
  const title = draft.title.trim();
  if (title.length > 0 && title !== series.title && title.length <= limits.titleMax) {
    patch.title = title;
  }
  const topic = draft.topic.trim();
  if (topic !== series.topic && topic.length <= limits.topicMax) patch.topic = topic;
  const count =
    typeof draft.episodeCount === 'number'
      ? draft.episodeCount
      : Number.parseInt(String(draft.episodeCount), 10);
  if (
    Number.isFinite(count) &&
    count >= limits.countMin &&
    count <= limits.countMax &&
    Math.round(count) !== series.episodeCount
  ) {
    patch.episodeCount = Math.round(count);
  }
  return patch;
}

/** How many edits a draft holds, for the editor's `No changes` / `<n> unsaved changes` footer. */
export function dirtyCount(
  series: SeriesDetail,
  basics: SeriesBasics,
  drafts: Readonly<Record<string, string>>,
): number {
  const rows = seriesFieldRows(series);
  const changedFields = Object.keys(fieldPatch(rows, drafts)).length;
  const changedBasics = Object.keys(
    basicsPatch(series, basics, {
      titleMax: Number.POSITIVE_INFINITY,
      topicMax: Number.POSITIVE_INFINITY,
      countMin: 1,
      countMax: 20,
    }),
  ).length;
  return changedBasics + changedFields;
}
