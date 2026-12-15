import type { SeriesPlanStatus } from '@aio/contract';

/**
 * The Series plan-status vocabulary lives once, in `shared/ui/lib/seriesStatus.ts`
 * (`REQ-series-ui-003.S1`): the list rows and the detail profile must never label the same state
 * `None` on one surface and `No plan` on the other. This module re-exports it for the list feature
 * and keeps the list's own bounded-disclosure constant beside it.
 */
export { SERIES_PLAN_STATUS_COLORS, SERIES_PLAN_STATUS_LABELS } from '../../../shared/ui';

/** How many rows the list shows before `Show more` (`REQ-series-ui-001.S1`: bounded disclosure). */
export const SERIES_LIST_ROW_LIMIT = 3;

/** The plan statuses in lifecycle order, for stories and fixtures. */
export const SERIES_PLAN_STATUS_ORDER: ReadonlyArray<SeriesPlanStatus> = [
  'none',
  'drafting',
  'proposed',
  'approved',
  'failed',
];
