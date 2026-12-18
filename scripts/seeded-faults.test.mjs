import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildChildEnv, validateSlotEnvForFaults } from './seeded-faults/run.mjs';

const API_E2E_FAULT = [
  {
    id: '43-jobs-approve-series-run',
    guards: [
      {
        kind: 'vitest',
        package: '@aio/api',
        config: 'vitest.e2e.config.ts',
        testFile: 'test/e2e/series-jobs-guard.e2e-spec.ts',
        expectMatches: ['REQ-series-014.S3'],
      },
    ],
  },
];

describe('seeded-faults slot env contract', () => {
  it('derives REDIS_URL from E2E_REDIS_URL when REDIS_URL is unset', () => {
    const childEnv = buildChildEnv(
      {
        E2E_REDIS_URL: 'redis://127.0.0.1:16379/10',
        E2E_DB_PREFIX: 'zz_c_',
      },
      'postgres://example/db',
    );
    assert.equal(childEnv.REDIS_URL, 'redis://127.0.0.1:16379/10');
    assert.equal(childEnv.DATABASE_URL, 'postgres://example/db');
  });

  it('preserves an explicit REDIS_URL when both REDIS_URL and E2E_REDIS_URL are set', () => {
    const childEnv = buildChildEnv(
      {
        E2E_REDIS_URL: 'redis://127.0.0.1:16379/10',
        REDIS_URL: 'redis://127.0.0.1:16379/11',
      },
      null,
    );
    assert.equal(childEnv.REDIS_URL, 'redis://127.0.0.1:16379/11');
  });

  it('fails fast with a clear message when api e2e guards lack REDIS_URL or E2E_DB_PREFIX', () => {
    assert.throws(
      () => validateSlotEnvForFaults(API_E2E_FAULT, {}),
      /api e2e guards require REDIS_URL, E2E_DB_PREFIX/,
    );
    assert.doesNotThrow(() =>
      validateSlotEnvForFaults(
        API_E2E_FAULT,
        buildChildEnv(
          {
            E2E_REDIS_URL: 'redis://127.0.0.1:16379/10',
            E2E_DB_PREFIX: 'zz_c_',
          },
          null,
        ),
      ),
    );
  });
});
