import type { Job, JobStatus } from '@aio/contract';

export type JobGroup = 'needsYou' | 'running' | 'finished';

const GROUP_OF: Record<JobStatus, JobGroup> = {
  awaiting_approval: 'needsYou',
  failed: 'needsYou',
  queued: 'running',
  running: 'running',
  completed: 'finished',
  cancelled: 'finished',
};

/** The page's three groups, each with the most recently changed run first. */
export function groupJobs(jobs: readonly Job[]): Record<JobGroup, Job[]> {
  const groups: Record<JobGroup, Job[]> = { needsYou: [], running: [], finished: [] };
  for (const job of [...jobs].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))) {
    // A failed run that a newer run has replaced asks nothing of the owner any more.
    groups[job.status === 'failed' && job.replaced ? 'finished' : GROUP_OF[job.status]].push(job);
  }
  return groups;
}

export interface ActionPage {
  label: string;
  href: string;
}

export function jobPageHref(runId: string): string {
  return `/jobs/${encodeURIComponent(runId)}`;
}

/**
 * Where the owner acts on a run: the episode, series or playbook move it works on. A plain run, or
 * one whose subject was deleted (its name reads `null`), is acted on from its own job page.
 */
export function actionPage(job: Job): ActionPage {
  const id = encodeURIComponent;
  if (job.kind === 'episode' && job.episodeId && job.episodeTitle) {
    return { label: 'Open episode', href: `/episodes/${id(job.episodeId)}` };
  }
  if (job.kind === 'series_plan' && job.channelId && job.seriesId && job.seriesTitle) {
    return {
      label: 'Open series',
      href: `/channels/${id(job.channelId)}/series/${id(job.seriesId)}`,
    };
  }
  if (job.kind === 'playbook-move' && job.moveId && job.moveName) {
    return { label: 'Open move', href: `/playbook/${id(job.moveId)}` };
  }
  return { label: 'Open job', href: jobPageHref(job.runId) };
}
