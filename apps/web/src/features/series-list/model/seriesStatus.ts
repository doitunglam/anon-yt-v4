import type { SeriesPlanStatus } from '@aio/contract';

/**
 * The list's plan-status vocabulary (`REQ-series-ui-003.S1`, `RULE-token-forms`): every status is
 * a dot pill that carries its word, and a series with no plan reads `No plan` rather than `None`.
 * Pure data, so the page and its stories share one mapping without importing React.
 */
export const SERIES_PLAN_STATUS_LABELS: Record<SeriesPlanStatus, string> = {
  none: 'No plan',
  drafting: 'Drafting',
  proposed: 'Proposed',
  approved: 'Approved',
  failed: 'Failed',
};

/** The palette role of each status dot (`docs/ui-guide.md` §2), never a raw colour. */
export const SERIES_PLAN_STATUS_COLORS: Record<SeriesPlanStatus, string> = {
  none: 'gray',
  drafting: 'cobalt',
  proposed: 'yellow',
  approved: 'teal',
  failed: 'red',
};

/** How many rows the list shows before `Show more` (`REQ-series-ui-001.S1`: bounded disclosure). */
export const SERIES_LIST_ROW_LIMIT = 3;
