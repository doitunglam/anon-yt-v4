import { describe, expect, it } from 'vitest';
import type { Job } from '@aio/contract';
import { actionPage } from './jobGroups';

const base: Job = {
  runId: 'r1',
  status: 'failed',
  createdAt: '2026-11-29T09:00:00Z',
  updatedAt: '2026-11-29T09:00:00Z',
};

describe('actionPage', () => {
  it.each<Partial<Job>>([
    { kind: 'series_plan', channelId: 'ch_1', seriesId: 'ser_1', seriesTitle: null },
    { kind: 'playbook-move', moveId: 'mv_1', moveName: null },
    { kind: 'episode', episodeId: null, episodeTitle: null },
  ])('falls back to the job page when the subject is gone: $kind', (extra) => {
    expect(actionPage({ ...base, ...extra })).toEqual({ label: 'Open job', href: '/jobs/r1' });
  });
});
