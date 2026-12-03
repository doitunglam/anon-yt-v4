import { SERIES_EPISODE_COUNT_DEFAULT, type SeriesPlanStatus } from '@aio/contract';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useApi } from '../../shared/api';
import { useActionToast } from '../../shared/ui/useActionToast';
import classes from './ChannelSeriesSection.module.css';

export interface ChannelSeriesSectionProps {
  channelId: string;
  onSelectSeries?: (seriesId: string) => void;
}

const PLAN_STATUS_LABELS: Record<SeriesPlanStatus, string> = {
  none: 'None',
  drafting: 'Drafting',
  proposed: 'Proposed',
  approved: 'Approved',
  failed: 'Failed',
};

const PLAN_STATUS_TONES: Record<SeriesPlanStatus, string> = {
  none: 'badge--neutral',
  drafting: 'badge--info',
  proposed: 'badge--warning',
  approved: 'badge--success',
  failed: 'badge--danger',
};

export function ChannelSeriesSection({ channelId, onSelectSeries }: ChannelSeriesSectionProps) {
  const { client } = useApi();
  const queryClient = useQueryClient();
  const { runWithToast } = useActionToast();

  const [title, setTitle] = useState('');
  const [topic, setTopic] = useState('');
  const [episodeCount, setEpisodeCount] = useState(String(SERIES_EPISODE_COUNT_DEFAULT));
  const [creating, setCreating] = useState(false);

  const seriesQuery = useQuery({
    queryKey: ['series', 'list', channelId],
    queryFn: () => client.series.list({ channelId }),
  });

  async function handleCreateSeries(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle) return;

    const parsedCount = Number.parseInt(episodeCount, 10);
    const validCount =
      Number.isInteger(parsedCount) && parsedCount >= 1 && parsedCount <= 20
        ? parsedCount
        : SERIES_EPISODE_COUNT_DEFAULT;

    setCreating(true);
    try {
      await runWithToast(
        async () => {
          const created = await client.series.create({
            channelId,
            title: trimmedTitle,
            topic: topic.trim(),
            episodeCount: validCount,
          });
          await Promise.all([
            queryClient.invalidateQueries({ queryKey: ['series', 'list', channelId] }),
            queryClient.invalidateQueries({ queryKey: ['channels', channelId], exact: true }),
            queryClient.invalidateQueries({ queryKey: ['channels'], exact: true }),
          ]);
          return created;
        },
        {
          pending: 'Creating series…',
          success: 'Series created',
          errorPrefix: 'Could not create series',
        },
      );
      setTitle('');
      setTopic('');
      setEpisodeCount(String(SERIES_EPISODE_COUNT_DEFAULT));
    } catch {
      // Toast already surfaced the error
    } finally {
      setCreating(false);
    }
  }

  return (
    <section className={`card ${classes.section}`} aria-labelledby="channel-series-heading">
      <h2 id="channel-series-heading" className="card__title">
        Series
      </h2>

      {seriesQuery.isLoading && <p className="muted">Loading series…</p>}
      {seriesQuery.isError && (
        <p className="error-text" role="alert">
          Could not load series.
        </p>
      )}

      {seriesQuery.data && seriesQuery.data.length === 0 && (
        <p className="muted">No series yet. Create one below to start planning episodes.</p>
      )}

      {seriesQuery.data && seriesQuery.data.length > 0 && (
        <ul className="list-stack" style={{ listStyle: 'none', padding: 0, margin: '0 0 1.25rem' }}>
          {seriesQuery.data.map((series) => (
            <li
              key={series.id}
              className="card"
              style={{ marginBottom: '0.75rem', padding: '0.875rem 1rem' }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '0.75rem',
                  flexWrap: 'wrap',
                }}
              >
                <div
                  style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}
                >
                  <button
                    type="button"
                    className="btn-link"
                    style={{
                      background: 'none',
                      border: 'none',
                      padding: 0,
                      color: 'var(--accent)',
                      fontWeight: 600,
                      fontSize: '1rem',
                      cursor: 'pointer',
                    }}
                    onClick={() => onSelectSeries?.(series.id)}
                  >
                    {series.title}
                  </button>
                  <span className={`badge ${PLAN_STATUS_TONES[series.planStatus]}`}>
                    {PLAN_STATUS_LABELS[series.planStatus]}
                  </span>
                  {series.failedTask && (
                    <span className="badge badge--danger">Failed: {series.failedTask}</span>
                  )}
                </div>
                <span className="muted" style={{ fontSize: '0.85rem' }}>
                  {series.plannedEpisodeCount} / {series.episodeCount} planned
                </span>
              </div>
              {series.topic && (
                <p className="muted" style={{ margin: '0.35rem 0 0', fontSize: '0.9rem' }}>
                  {series.topic}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}

      <form className="form-stack" onSubmit={(e) => void handleCreateSeries(e)}>
        <h3 style={{ margin: '0.5rem 0 0', fontSize: '0.95rem' }}>New series</h3>
        <div>
          <label htmlFor="new-series-title" className="form-label">
            Series title
          </label>
          <input
            id="new-series-title"
            className="input"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Hidden Balance Sheets"
            required
          />
        </div>
        <div>
          <label htmlFor="new-series-topic" className="form-label">
            Topic
          </label>
          <textarea
            id="new-series-topic"
            className="textarea"
            rows={2}
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            onFocus={(e) => {
              if (typeof e.currentTarget.scrollIntoView === 'function') {
                e.currentTarget.scrollIntoView({ block: 'nearest' });
              }
            }}
            placeholder="Seed prompt or topic direction"
          />
        </div>
        <div>
          <label htmlFor="new-series-episode-count" className="form-label">
            Episode count
          </label>
          <input
            id="new-series-episode-count"
            className="input"
            type="number"
            min={1}
            max={20}
            value={episodeCount}
            onChange={(e) => setEpisodeCount(e.target.value)}
          />
        </div>
        <div className="form-actions">
          <button type="submit" className="btn btn--primary" disabled={creating}>
            {creating ? 'Creating…' : 'Create series'}
          </button>
        </div>
      </form>
    </section>
  );
}
