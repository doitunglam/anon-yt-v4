import type { Job } from '@aio/contract';

const JOB_KIND_TITLES: Record<Exclude<NonNullable<Job['kind']>, 'job'>, string> = {
  series_plan: 'Series plan',
  'playbook-move': 'Playbook move',
  episode: 'Episode production',
};

/**
 * What a run is called on screen (`RULE-human-titles`). A run the owner started is named by its
 * prompt. A production run's prompt is an internal key (`series-plan:<uuid>`), so it is named by the
 * work it does and, when known, what it works on. The run id is never a title.
 */
export function jobTitle(
  job: Pick<Job, 'kind' | 'prompt' | 'seriesTitle' | 'episodeTitle' | 'moveName'>,
): string {
  if (job.kind && job.kind !== 'job') {
    const subject = {
      series_plan: job.seriesTitle,
      'playbook-move': job.moveName,
      episode: job.episodeTitle,
    }[job.kind];
    const title = JOB_KIND_TITLES[job.kind];
    return subject ? `${title}: ${subject}` : title;
  }
  return job.prompt?.trim() || 'Job';
}

/** The run id's first group: enough to tell two runs apart in a list or match one in a log. */
export function shortRunId(runId: string): string {
  return /^[0-9a-f]{8}-/i.test(runId) ? runId.slice(0, 8) : runId;
}
