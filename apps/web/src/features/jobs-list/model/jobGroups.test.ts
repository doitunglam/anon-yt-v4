import { describe, expect, it } from 'vitest';
import type { Job } from '@aio/contract';
import { actionPage, groupJobs } from './jobGroups';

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

describe('groupJobs', () => {
  it('files a replaced failed run under Finished and leaves every other run where it was', () => {
    const groups = groupJobs([
      { ...base, runId: 'replaced', replaced: true },
      { ...base, runId: 'latest' },
      { ...base, runId: 'waiting', status: 'awaiting_approval', replaced: true },
    ]);
    expect(groups.needsYou.map((job) => job.runId)).toEqual(['latest', 'waiting']);
    expect(groups.finished.map((job) => job.runId)).toEqual(['replaced']);
  });
});
