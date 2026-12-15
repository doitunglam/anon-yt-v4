import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { scenarioErrors } from '../apps/web/visual/backstop-report.mjs';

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
});
