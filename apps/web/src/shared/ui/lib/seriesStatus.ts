import type { SeriesPlanStatus } from '@aio/contract';

/**
 * The one Series plan-status vocabulary (`REQ-series-ui-003.S1`, `RULE-token-forms`).
 *
 * The Series list rows and the Series detail profile both read these, so a status can never read
 * `None` on one surface and `No plan` on the other (`REQ-series-ui-003` N1). Pure data with no
 * React import, exported through the `shared/ui` barrel like every other shared helper.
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
