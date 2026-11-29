import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useApi } from '../../shared/api';
import { StatusBadge } from '../../shared/ui/StatusBadge';

export interface JobsListPageProps {
  onSelectJob: (runId: string) => void;
  onJobCreated: (runId: string) => void;
}

export function JobsListPage({ onSelectJob, onJobCreated }: JobsListPageProps) {
  const { orpc } = useApi();
  const queryClient = useQueryClient();
  const [prompt, setPrompt] = useState('');

  const jobsQuery = useQuery(orpc.jobs.list.queryOptions());

  const createJobMutation = useMutation(
    orpc.jobs.create.mutationOptions({
      onSuccess: async (data) => {
        setPrompt('');
        await queryClient.invalidateQueries({ queryKey: orpc.jobs.list.key() });
        onJobCreated(data.runId);
      },
    }),
  );

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = prompt.trim();
    if (!trimmed || createJobMutation.isPending) {
      return;
    }
    createJobMutation.mutate({ prompt: trimmed });
  }

  return (
    <div className="page-stack">
      <section className="card" aria-labelledby="new-job-heading">
        <h1 id="new-job-heading" className="card__title">
          New job
        </h1>
        <form className="form-stack" onSubmit={handleSubmit}>
          <label className="form-label" htmlFor="job-prompt">
            Prompt
          </label>
          <textarea
            id="job-prompt"
            className="textarea"
            rows={3}
            placeholder="Describe the task for the agent..."
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            disabled={createJobMutation.isPending}
          />
          {createJobMutation.isError && (
            <div className="alert-error" role="alert">
              Failed to create job:{' '}
              {createJobMutation.error instanceof Error
                ? createJobMutation.error.message
                : 'Unknown error'}
            </div>
          )}
          <div className="form-actions">
            <button
              type="submit"
              className="btn btn--primary"
              disabled={!prompt.trim() || createJobMutation.isPending}
            >
              {createJobMutation.isPending ? 'Starting...' : 'Start job'}
            </button>
          </div>
        </form>
      </section>

      <section className="card" aria-labelledby="jobs-list-heading">
        <div className="job-header" style={{ marginBottom: '0.75rem' }}>
          <h2 id="jobs-list-heading" className="card__title" style={{ margin: 0 }}>
            Jobs
          </h2>
          <button
            type="button"
            className="btn btn--secondary"
            onClick={() => void jobsQuery.refetch()}
            disabled={jobsQuery.isFetching}
          >
            {jobsQuery.isFetching ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>

        {jobsQuery.isLoading && <p className="muted">Loading jobs...</p>}

        {jobsQuery.isError && (
          <div className="alert-error" role="alert">
            Failed to load jobs:{' '}
            {jobsQuery.error instanceof Error ? jobsQuery.error.message : 'Unknown error'}
          </div>
        )}

        {jobsQuery.data && jobsQuery.data.length === 0 && (
          <p className="muted">No jobs yet. Submit a prompt above to start one.</p>
        )}

        {jobsQuery.data && jobsQuery.data.length > 0 && (
          <ul className="jobs-list">
            {jobsQuery.data.map((job) => (
              <li key={job.runId} className="jobs-list__item">
                <div>
                  <a
                    href={`/jobs/${encodeURIComponent(job.runId)}`}
                    className="jobs-list__id"
                    onClick={(e) => {
                      e.preventDefault();
                      onSelectJob(job.runId);
                    }}
                  >
                    {job.runId}
                  </a>
                  {job.prompt && <div className="jobs-list__prompt">{job.prompt}</div>}
                  <div className="jobs-list__meta">
                    Created {job.createdAt} · Updated {job.updatedAt}
                  </div>
                </div>
                <StatusBadge status={job.status} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
