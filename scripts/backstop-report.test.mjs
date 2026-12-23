import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  checkReferenceOrphans,
  evaluateTestRun,
  expectedReferenceFiles,
  findOrphanedReferences,
  scenarioDiffs,
  scenarioErrors,
  validateApproveRun,
} from '../apps/web/visual/backstop-report.mjs';

describe('Backstop capture report', () => {
  it('reports a failed play even when its image comparison passed', () => {
    const report = {
      tests: [
        {
          status: 'pass',
          pair: {
            label: 'Field focus',
            viewportLabel: 'tablet',
            engineErrorMsg: 'Story play failed (data-story-ready=error)',
          },
        },
        { status: 'pass', pair: { label: 'Field focus', viewportLabel: 'phone' } },
      ],
    };
    assert.deepEqual(scenarioErrors(report), [
      'Field focus (tablet): Story play failed (data-story-ready=error)',
    ]);
    assert.deepEqual(scenarioDiffs(report), []);
  });

  it('accepts successful captures and rejects malformed reports', () => {
    assert.deepEqual(
      scenarioErrors({
        tests: [{ status: 'pass', pair: { label: 'Ready', viewportLabel: 'phone' } }],
      }),
      [],
    );
    assert.deepEqual(
      scenarioErrors({
        tests: [{ pair: { label: 'Broken', viewportLabel: 'phone', engineErrorMsg: '' } }],
      }),
      ['Broken (phone): Unknown capture error'],
    );
    assert.throws(() => scenarioErrors({}), /Invalid Backstop report/);
  });

  it('separates play errors from pixel diffs and missing-reference failures', () => {
    const report = {
      tests: [
        {
          status: 'fail',
          pair: {
            label: 'Features/AssistantPanel - Open proposal with understood',
            viewportLabel: 'phone',
            engineErrorMsg: 'Story play failed (data-story-ready=error)',
            error: 'Reference file not found',
          },
        },
        {
          status: 'fail',
          pair: {
            label: 'Features/AssistantPanel - Empty idle',
            viewportLabel: 'phone',
            diff: { misMatchPercentage: '6.13' },
          },
        },
        {
          status: 'fail',
          pair: {
            label: 'Features/AssistantPanel - Empty idle',
            viewportLabel: 'tablet',
            error: 'Reference file not found /src/ref.png',
          },
        },
        { status: 'pass', pair: { label: 'Features/Shell', viewportLabel: 'desktop' } },
      ],
    };

    assert.deepEqual(scenarioErrors(report), [
      'Features/AssistantPanel - Open proposal with understood (phone): Story play failed (data-story-ready=error)',
    ]);
    assert.deepEqual(scenarioDiffs(report), [
      'Features/AssistantPanel - Empty idle (phone): 6.13% mismatch',
      'Features/AssistantPanel - Empty idle (tablet): Reference file not found /src/ref.png',
    ]);
  });

  it('refuses visual:approve when the latest run contains play or onReady errors', () => {
    const runsDir = mkdtempSync(path.join(tmpdir(), 'backstop-approve-'));
    try {
      mkdirSync(path.join(runsDir, '20261218-171533'), { recursive: true });
      writeFileSync(
        path.join(runsDir, '20261218-171533', 'report.json'),
        JSON.stringify({
          tests: [{ status: 'pass', pair: { label: 'Older', viewportLabel: 'phone' } }],
        }),
      );
      mkdirSync(path.join(runsDir, '20261218-224004'), { recursive: true });
      writeFileSync(
        path.join(runsDir, '20261218-224004', 'report.json'),
        JSON.stringify({
          tests: [
            {
              status: 'pass',
              pair: {
                label: 'Features/AssistantPanel - Open proposal with understood',
                viewportLabel: 'desktop',
                engineErrorMsg: 'Story play failed (data-story-ready=error)',
              },
            },
          ],
        }),
      );

      const result = validateApproveRun(runsDir);
      assert.equal(result.runId, '20261218-224004');
      assert.deepEqual(result.errors, [
        'Features/AssistantPanel - Open proposal with understood (desktop): Story play failed (data-story-ready=error)',
      ]);

      mkdirSync(path.join(runsDir, '20261219-060000'), { recursive: true });
      writeFileSync(
        path.join(runsDir, '20261219-060000', 'report.json'),
        JSON.stringify({
          tests: [
            {
              status: 'fail',
              pair: {
                label: 'Features/AssistantPanel - Open proposal with understood',
                viewportLabel: 'desktop',
                diff: { misMatchPercentage: '12.50' },
              },
            },
          ],
        }),
      );
      assert.deepEqual(validateApproveRun(runsDir), { runId: '20261219-060000', errors: [] });
    } finally {
      rmSync(runsDir, { recursive: true, force: true });
    }
  });

  it('computes expected reference filenames and fails on orphaned reference files', () => {
    const config = {
      id: 'aio_web',
      viewports: [
        { label: 'phone', width: 375, height: 667 },
        { label: 'tablet', width: 768, height: 1024 },
        { label: 'desktop', width: 1440, height: 900 },
      ],
      scenarios: [
        {
          label: 'Features/AssistantPanel - [REQ-ai-support-003.S2] Open proposal with understood',
          viewports: [
            { label: 'phone', width: 375, height: 667 },
            { label: 'tablet', width: 768, height: 1024 },
            { label: 'desktop', width: 1440, height: 900 },
          ],
        },
        {
          label: 'Features/ChannelDetailPage - Modal',
          selectors: ['viewport'],
          viewports: [{ label: 'phone', width: 375, height: 667 }],
        },
      ],
    };

    const expected = expectedReferenceFiles(config);
    assert.deepEqual([...expected].sort(), [
      'aio_web_Features_AssistantPanel_-_REQ-ai-support-003S2_Open_proposal_with_understood_0_document_0_phone.png',
      'aio_web_Features_AssistantPanel_-_REQ-ai-support-003S2_Open_proposal_with_understood_0_document_1_tablet.png',
      'aio_web_Features_AssistantPanel_-_REQ-ai-support-003S2_Open_proposal_with_understood_0_document_2_desktop.png',
      'aio_web_Features_ChannelDetailPage_-_Modal_0_viewport_0_phone.png',
    ]);

    const refDir = mkdtempSync(path.join(tmpdir(), 'backstop-refs-'));
    try {
      for (const name of expected) {
        writeFileSync(path.join(refDir, name), '');
      }
      const orphan1 =
        'aio_web_Features_AssistantPanel_-_REQ-ai-support-003S2_Open_proposal_with_understood_0__0_phone.png';
      const orphan2 =
        'aio_web_Features_AssistantPanel_-_REQ-ai-support-003S2_Open_proposal_with_understood_0_document_1_desktop.png';
      writeFileSync(path.join(refDir, orphan1), '');
      writeFileSync(path.join(refDir, orphan2), '');

      assert.deepEqual(
        findOrphanedReferences(expected, [...expected, orphan1, orphan2]),
        [orphan1, orphan2].sort(),
      );
      assert.deepEqual(checkReferenceOrphans(config, refDir), [orphan1, orphan2].sort());

      const summary = evaluateTestRun(
        {
          tests: [
            {
              status: 'fail',
              pair: {
                label:
                  'Features/AssistantPanel - [REQ-ai-support-003.S2] Open proposal with understood',
                viewportLabel: 'phone',
                diff: { misMatchPercentage: '10.00' },
              },
            },
          ],
        },
        config,
        refDir,
      );
      assert.deepEqual(summary, {
        errors: [],
        diffs: [
          'Features/AssistantPanel - [REQ-ai-support-003.S2] Open proposal with understood (phone): 10.00% mismatch',
        ],
        orphans: [orphan1, orphan2].sort(),
      });
    } finally {
      rmSync(refDir, { recursive: true, force: true });
    }
  });
});
