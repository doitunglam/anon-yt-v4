import type { AgentEvent, JobKind, JobStatus } from '@aio/contract';

/** What a run works on, as the repository reads it beside the run. `null`: none, or deleted. */
export interface RunSubject {
  /** The series and channel of the run's series or episode. */
  seriesId: string | null;
  channelId: string | null;
  channelName: string | null;
  seriesTitle: string | null;
  episodeTitle: string | null;
  moveName: string | null;
}

export interface Run {
  id: string;
  kind?: JobKind;
  seriesId?: string | null;
  channelId?: string | null;
  /** The Playbook move a `playbook-move` run builds (absent for every other run kind). */
  moveId?: string | null;
  /** The Video episode an `episode` run produces (absent for every other run kind). */
  episodeId?: string | null;
  /** Read-only: filled on reads, ignored on writes. */
  subject?: RunSubject;
  status: JobStatus;
  prompt: string;
  createdAt: Date;
  updatedAt: Date;
}

/** The episode, series plan or playbook move a run works on; `null` when it works on none. */
function subjectKey({ kind, episodeId, seriesId, moveId }: Run): string | null {
  const id =
    kind === 'episode'
      ? episodeId
      : kind === 'series_plan'
        ? seriesId
        : kind === 'playbook-move'
          ? moveId
          : null;
  return id ? `${kind}:${id}` : null;
}

/** The ids of the runs that a newer run of the same subject has replaced, whatever its status. */
export function replacedRunIds(runs: readonly Run[]): Set<string> {
  const newest = new Map<string, number>();
  for (const run of runs) {
    const key = subjectKey(run);
    if (key) {
      newest.set(key, Math.max(newest.get(key) ?? 0, run.createdAt.getTime()));
    }
  }
  return new Set(
    runs
      .filter((run) => {
        const key = subjectKey(run);
        return key !== null && run.createdAt.getTime() < newest.get(key)!;
      })
      .map((run) => run.id),
  );
}

export class RunNotFoundError extends Error {
  readonly runId: string;

  constructor(runId: string) {
    super(`Run not found: ${runId}`);
    this.name = 'RunNotFoundError';
    this.runId = runId;
  }
}

export class SeriesRunManagedOnSeriesPageError extends Error {
  readonly runId: string;

  constructor(runId: string) {
    super('Series plan runs must be managed on the series page');
    this.name = 'SeriesRunManagedOnSeriesPageError';
    this.runId = runId;
  }
}

/**
 * A `playbook-move` run is decided only on its move page (`playbook.approveVersion` /
 * `playbook.rejectVersion`), which keeps the version row and the run atomic (P3-R6, mirrors P2-R9).
 */
export class PlaybookRunManagedOnPlaybookPageError extends Error {
  readonly runId: string;

  constructor(runId: string) {
    super('Playbook move runs must be managed on the playbook move page');
    this.name = 'PlaybookRunManagedOnPlaybookPageError';
    this.runId = runId;
  }
}

/**
 * An `episode` production run is decided only on its episode page (`episodes.approveOutput` /
 * `episodes.cancel`), which keeps the episode, step, output, and run rows atomic (P4-R7, mirrors P2-R9 & P3-R6).
 */
export class EpisodeRunManagedOnEpisodePageError extends Error {
  readonly runId: string;

  constructor(runId: string) {
    super('Episode production runs must be managed on the episode page');
    this.name = 'EpisodeRunManagedOnEpisodePageError';
    this.runId = runId;
  }
}

export const TERMINAL_EVENT_TYPES = new Set<AgentEvent['type']>([
  'completed',
  'failed',
  'cancelled',
]);

export const TERMINAL_RUN_STATUSES = new Set<JobStatus>(['completed', 'failed', 'cancelled']);

export function isTerminalEvent(event: AgentEvent): boolean {
  return TERMINAL_EVENT_TYPES.has(event.type);
}

export function isTerminalStatus(status: JobStatus): boolean {
  return TERMINAL_RUN_STATUSES.has(status);
}
