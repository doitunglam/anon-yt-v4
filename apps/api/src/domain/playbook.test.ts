import { describe, expect, it } from 'vitest';
import {
  InvalidPlaybookInputError,
  PlaybookConflictError,
  assertCanApproveVersion,
  assertCanBuildVersion,
  assertCanRejectVersion,
  assertCanRetryMoveBuild,
  deriveGeneralMoveIdentity,
  matchMoveCards,
  moveCards,
  validateMoveUse,
  type PlaybookMove,
  type PlaybookMoveVersion,
  type PlaybookMoveWithVersions,
} from './playbook.js';

const NOW = new Date('2026-11-29T10:00:00.000Z');

function makeMove(overrides: Partial<PlaybookMove> = {}): PlaybookMove {
  return {
    id: 'move_1',
    key: 'number-lands',
    name: 'Number Lands',
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeVersion(overrides: Partial<PlaybookMoveVersion> = {}): PlaybookMoveVersion {
  return {
    id: 'mv_1',
    moveId: 'move_1',
    versionNumber: 1,
    status: 'proposed',
    buildStatus: 'idle',
    intent: 'Land one defining figure cleanly on screen.',
    evidenceTypes: ['magnitude'],
    useWhen: 'One figure carries the beat.',
    avoidWhen: 'Comparing multiple figures.',
    carries: 'graphic',
    family: 'document',
    slots: [
      { name: 'value', material: 'figure', maxChars: 10, required: true },
      { name: 'label', material: 'phrase', maxChars: 40, required: false },
    ],
    variants: ['default', 'compact'],
    beats: [{ name: 'land', anchor: 'number-spoken', timing: 'moderate', holdSec: 1.5 }],
    sample: null,
    reviewRun: null,
    notes: null,
    activeRunId: null,
    retryCount: 0,
    failedTask: null,
    failedError: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

describe('playbook domain rules', () => {
  it('[REQ-playbook-001.S2] moveCards picks highest approved version, falls back to highest proposed, excludes rejected-only, and sorts by name', () => {
    const moves: PlaybookMoveWithVersions[] = [
      {
        move: makeMove({ id: 'move_1', key: 'number-lands', name: 'Number Lands' }),
        versions: [
          makeVersion({ id: 'mv_1', versionNumber: 1, status: 'approved', buildStatus: 'ready' }),
          makeVersion({ id: 'mv_2', versionNumber: 2, status: 'proposed', buildStatus: 'ready' }),
          makeVersion({ id: 'mv_3', versionNumber: 3, status: 'rejected', buildStatus: 'idle' }),
        ],
      },
      {
        move: makeMove({ id: 'move_2', key: 'headline-stack', name: 'Headline Stack' }),
        versions: [
          makeVersion({
            id: 'mv_4',
            moveId: 'move_2',
            versionNumber: 1,
            status: 'rejected',
            buildStatus: 'idle',
          }),
        ],
      },
      {
        move: makeMove({ id: 'move_3', key: 'clause-reveal', name: 'Clause Reveal' }),
        versions: [
          makeVersion({
            id: 'mv_5',
            moveId: 'move_3',
            versionNumber: 1,
            status: 'proposed',
            buildStatus: 'ready',
          }),
          makeVersion({
            id: 'mv_6',
            moveId: 'move_3',
            versionNumber: 2,
            status: 'proposed',
            buildStatus: 'idle',
          }),
        ],
      },
    ];

    const cards = moveCards(moves);
    expect(cards.map((c) => `${c.key}:v${c.versionNumber}:${c.status}`)).toEqual([
      'clause-reveal:v2:proposed',
      'number-lands:v1:approved',
    ]);
  });

  it('[REQ-playbook-003.S4] lifecycle guards enforce approved immutability and checklist gate', () => {
    const approved = makeVersion({
      status: 'approved',
      buildStatus: 'ready',
      reviewRun: { passed: true, rounds: [] },
    });
    expect(() => assertCanApproveVersion(approved)).toThrow(PlaybookConflictError);
    expect(() => assertCanRejectVersion(approved)).toThrow(PlaybookConflictError);
    expect(() => assertCanBuildVersion(approved)).toThrow(PlaybookConflictError);

    const unpassed = makeVersion({
      status: 'proposed',
      buildStatus: 'ready',
      reviewRun: { passed: false, rounds: [] },
    });
    expect(() => assertCanApproveVersion(unpassed)).toThrow(PlaybookConflictError);

    const readyPassed = makeVersion({
      status: 'proposed',
      buildStatus: 'ready',
      reviewRun: { passed: true, rounds: [] },
    });
    expect(() => assertCanApproveVersion(readyPassed)).not.toThrow();
    expect(() => assertCanRejectVersion(readyPassed)).not.toThrow();
  });

  it('[REQ-playbook-004.S2] validateMoveUse enforces variant, required slots, material kind, maxChars, beat anchors, and non-rejected status', () => {
    const v1 = makeVersion({ status: 'approved', buildStatus: 'ready' });

    expect(() =>
      validateMoveUse(v1, {
        variant: 'default',
        fills: [{ slot: 'value', kind: 'figure', text: '$4.2B', refs: ['F1'] }],
        anchors: [{ beat: 'land', wordIndex: 4 }],
      }),
    ).not.toThrow();

    // Unknown variant
    expect(() =>
      validateMoveUse(v1, {
        variant: 'unknown',
        fills: [{ slot: 'value', kind: 'figure', text: '$4.2B', refs: [] }],
        anchors: [{ beat: 'land', wordIndex: 4 }],
      }),
    ).toThrow(InvalidPlaybookInputError);

    // Missing required slot
    expect(() =>
      validateMoveUse(v1, {
        variant: 'default',
        fills: [],
        anchors: [{ beat: 'land', wordIndex: 4 }],
      }),
    ).toThrow(InvalidPlaybookInputError);

    // Over maxChars (maxChars: 10)
    expect(() =>
      validateMoveUse(v1, {
        variant: 'default',
        fills: [{ slot: 'value', kind: 'figure', text: '$4,200,000,000.00', refs: [] }],
        anchors: [{ beat: 'land', wordIndex: 4 }],
      }),
    ).toThrow(InvalidPlaybookInputError);

    // Wrong material kind
    expect(() =>
      validateMoveUse(v1, {
        variant: 'default',
        fills: [{ slot: 'value', kind: 'phrase', text: 'Four', refs: [] }],
        anchors: [{ beat: 'land', wordIndex: 4 }],
      }),
    ).toThrow(InvalidPlaybookInputError);

    // Missing required beat anchor
    expect(() =>
      validateMoveUse(v1, {
        variant: 'default',
        fills: [{ slot: 'value', kind: 'figure', text: '$4.2B', refs: [] }],
        anchors: [],
      }),
    ).toThrow(InvalidPlaybookInputError);

    // Rejected version
    const rejected = makeVersion({ status: 'rejected' });
    expect(() =>
      validateMoveUse(rejected, {
        variant: 'default',
        fills: [{ slot: 'value', kind: 'figure', text: '$4.2B', refs: [] }],
        anchors: [{ beat: 'land', wordIndex: 4 }],
      }),
    ).toThrow(PlaybookConflictError);
  });

  it('[REQ-playbook-005.S2] matchMoveCards prefers approved over proposed and filters by evidence + required slot materials', () => {
    const cards = moveCards([
      {
        move: makeMove({ id: 'move_prop', key: 'alpha-figure', name: 'Alpha Figure' }),
        versions: [
          makeVersion({
            id: 'mv_prop',
            moveId: 'move_prop',
            status: 'proposed',
            buildStatus: 'ready',
            evidenceTypes: ['magnitude'],
            slots: [{ name: 'value', material: 'figure', maxChars: 24, required: true }],
          }),
        ],
      },
      {
        move: makeMove({ id: 'move_appr', key: 'number-lands', name: 'Number Lands' }),
        versions: [
          makeVersion({
            id: 'mv_appr',
            moveId: 'move_appr',
            status: 'approved',
            buildStatus: 'ready',
            evidenceTypes: ['magnitude'],
            slots: [{ name: 'value', material: 'figure', maxChars: 24, required: true }],
          }),
        ],
      },
    ]);

    const matches = matchMoveCards(cards, {
      intent: 'Land the quarterly revenue figure',
      feel: 'impact',
      evidence: 'magnitude',
      materialKinds: ['figure', 'phrase'],
    });
    expect(matches[0]?.moveId).toBe('move_appr');
  });

  it('[REQ-playbook-006.S2] deriveGeneralMoveIdentity strips digits and avoids existing key collisions', () => {
    const id1 = deriveGeneralMoveIdentity(
      {
        intent: 'Show how cash flows through subsidiaries in 2024 for Acme Corp',
        feel: 'clarity',
        evidence: 'mechanism',
        materialKinds: ['series', 'phrase'],
      },
      new Set(),
    );
    expect(id1.name).not.toMatch(/\d/);
    expect(id1.key).toMatch(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/);

    const id2 = deriveGeneralMoveIdentity(
      {
        intent: 'Show how cash flows through subsidiaries in 2024 for Acme Corp',
        feel: 'clarity',
        evidence: 'mechanism',
        materialKinds: ['series', 'phrase'],
      },
      new Set([id1.key]),
    );
    expect(id2.key).not.toBe(id1.key);
    expect(id2.name).not.toMatch(/\d/);
  });

  it('[REQ-playbook-011.S3] assertCanRetryMoveBuild guards checklist-exhausted failures while permitting transient failures', () => {
    const checklistExhausted = makeVersion({
      buildStatus: 'failed',
      activeRunId: 'run_1',
      failedTask: 'playbook.move.review',
      failedError: 'Checklist failed after 3 rounds',
      reviewRun: {
        passed: false,
        rounds: [
          { round: 1, allPassed: false, checks: [] },
          { round: 2, allPassed: false, checks: [] },
          { round: 3, allPassed: false, checks: [] },
        ],
      },
    });
    expect(() => assertCanRetryMoveBuild(checklistExhausted)).toThrow(PlaybookConflictError);

    const transientReviewError = makeVersion({
      buildStatus: 'failed',
      activeRunId: 'run_1',
      failedTask: 'playbook.move.review',
      failedError: 'Transient timeout',
      reviewRun: null,
    });
    expect(() => assertCanRetryMoveBuild(transientReviewError)).not.toThrow();

    const transientDraftError = makeVersion({
      buildStatus: 'failed',
      activeRunId: 'run_1',
      failedTask: 'playbook.move.draft',
      failedError: 'Model timeout',
      reviewRun: { passed: false, rounds: [{ round: 1, allPassed: false, checks: [] }] },
    });
    expect(() => assertCanRetryMoveBuild(transientDraftError)).not.toThrow();
  });
});
