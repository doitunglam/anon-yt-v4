import type { MoveCard, MoveVersionDetail, ResolveSceneNeedOutput } from '@aio/contract';
import { makeDefaultMoveCard, makeDefaultMoveVersionDetail } from '../../../../test/mock-api';

/** Nominal approved move card (`REQ-playbook-ui-001.S4`, `REQ-playbook-013.S1`). */
export const APPROVED_NUMBER_LANDS: MoveCard = makeDefaultMoveCard({
  moveId: 'move_1',
  versionId: 'mv_1',
  key: 'number-lands',
  name: 'Number Lands',
  versionNumber: 1,
  status: 'approved',
  buildStatus: 'ready',
  intent: 'Land one defining figure cleanly on screen.',
  evidenceTypes: ['magnitude'],
  carries: 'graphic',
  family: 'document',
});

/** Nominal proposed move card (`REQ-playbook-ui-001.S4`). */
export const PROPOSED_MECHANISM_FLOW: MoveCard = makeDefaultMoveCard({
  moveId: 'move_2',
  versionId: 'mv_2',
  key: 'mechanism-flow',
  name: 'Mechanism Flow',
  versionNumber: 2,
  status: 'proposed',
  buildStatus: 'ready',
  intent: 'Trace how value moves between parties.',
  evidenceTypes: ['mechanism'],
  carries: 'graphic',
  family: 'illustration',
});

/** Nominal proposed+idle move card (`test-list.md` nominal profile). */
export const PROPOSED_CONTEXT_FRAME: MoveCard = makeDefaultMoveCard({
  moveId: 'move_3',
  versionId: 'mv_3',
  key: 'context-frame',
  name: 'Context Frame',
  versionNumber: 1,
  status: 'proposed',
  buildStatus: 'idle',
  intent: 'Frame the broader period before zooming into a single claim.',
  evidenceTypes: ['context', 'source-proof'],
  carries: 'text',
  family: 'document',
});

/** Nominal library profile: 3 active moves across approved, proposed+ready, proposed+idle. */
export const NOMINAL_MOVES: MoveCard[] = [
  APPROVED_NUMBER_LANDS,
  PROPOSED_MECHANISM_FLOW,
  PROPOSED_CONTEXT_FRAME,
];

const STRESS_NAMES = [
  'Capital Allocation Cascade Across Holding Companies And Operating Subsidiaries During Cyclical Downturns In Global Trade',
  'Operating Margin Bridge',
  'Revenue Mix Shift',
  'Debt Maturity Wall',
  'Cash Conversion Cycle',
  'Gross Margin Comparison',
  'Subsidiary Ownership Tree',
  'Filing Footnote Callout',
  'Market Share Trajectory',
  'Unit Economics Waterfall',
  'Working Capital Release',
  'Capital Expenditure Pulse',
] as const;

const UNBROKEN_REFERENCE_URL =
  'https://sec.example.test/Archives/edgar/data/0000320193/000032019326000010/annual-report-consolidated-statements-of-operations-and-segment-disclosures-appendix-table-a-footnotes-and-reconciliation-schedule-for-fiscal-year-ended-september.htm';

/** Stress library profile: 12 active moves with 120-char name and long unbroken URL intent. */
export const STRESS_MOVES: MoveCard[] = STRESS_NAMES.map((name, index) =>
  makeDefaultMoveCard({
    moveId: `move_stress_${index + 1}`,
    versionId: `mv_stress_${index + 1}`,
    key: `stress-move-${index + 1}`,
    name,
    versionNumber: (index % 3) + 1,
    status: index % 2 === 0 ? 'approved' : 'proposed',
    buildStatus: 'ready',
    intent:
      index === 0
        ? `Compare quarterly filing disclosures against source evidence ${UNBROKEN_REFERENCE_URL} without truncating the core takeaway.`
        : `Visual move for ${name.toLowerCase()}.`,
    evidenceTypes: index % 2 === 0 ? ['magnitude', 'source-proof'] : ['mechanism'],
    carries: index % 2 === 0 ? 'graphic' : 'text',
    family: index % 2 === 0 ? 'document' : 'illustration',
  }),
);

/** Pulled scene-need resolution matching `APPROVED_NUMBER_LANDS` (`REQ-playbook-ui-002.S1`). */
export const PULLED_SCENE_NEED: ResolveSceneNeedOutput = {
  outcome: 'pulled',
  matchedMove: APPROVED_NUMBER_LANDS,
  matchedVersionId: 'mv_1',
  suggestedVariant: 'default',
  candidates: [APPROVED_NUMBER_LANDS],
};

/** Newly created `v1` building move version (`REQ-playbook-ui-002.S2`). */
export const CREATED_MOVE_VERSION: MoveVersionDetail = makeDefaultMoveVersionDetail({
  id: 'mv_new',
  moveId: 'move_new',
  versionNumber: 1,
  status: 'proposed',
  buildStatus: 'building',
  intent: 'Trace how cash moves through subsidiaries.',
  evidenceTypes: ['mechanism'],
  sample: null,
  reviewRun: null,
  activeRunId: 'run_pb_new',
});

/** Created scene-need resolution (`REQ-playbook-ui-002.S2`). */
export const CREATED_SCENE_NEED: ResolveSceneNeedOutput = {
  outcome: 'created',
  runId: 'run_pb_new',
  move: {
    id: 'move_new',
    key: 'cash-flow-trace',
    name: 'Cash Flow Trace',
    activeVersionId: 'mv_new',
    versions: [CREATED_MOVE_VERSION],
    createdAt: '2026-11-30T10:00:00Z',
    updatedAt: '2026-11-30T10:00:00Z',
  },
  version: CREATED_MOVE_VERSION,
};
