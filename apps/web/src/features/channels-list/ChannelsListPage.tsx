import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { NicheId } from '@aio/contract';
import { useApi } from '../../shared/api';
import { useActionToast } from '../../shared/ui/useActionToast';

export interface ChannelsListPageProps {
  onSelectChannel?: (channelId: string) => void;
  onChannelCreated?: (channelId: string) => void;
}

export function ChannelsListPage({
  onSelectChannel,
  onChannelCreated,
}: ChannelsListPageProps): ReactNode {
  const { client } = useApi();
  const queryClient = useQueryClient();
  const { runWithToast } = useActionToast();

  const [name, setName] = useState('');
  const [niche, setNiche] = useState<NicheId>('finance');
  const [language, setLanguage] = useState('English');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  // One requestId per submission: kept for retries after a failure WITHOUT field changes,
  // replaced after a success or when any field changes after a failure (REQ-channel-021 M4).
  const requestIdRef = useRef<string | null>(null);
  // Track the form values at the time of the last failed submission to detect changes.
  const lastFailedValuesRef = useRef<{
    name: string;
    niche: NicheId;
    language: string;
    description: string;
  } | null>(null);

  const channelsQuery = useQuery({
    queryKey: ['channels'],
    queryFn: () => client.channels.list(),
  });

  /** The _normalized create form_: trimmed, `language` empty → English (REQ-channel-021 M6). */
  function normalizedForm() {
    return {
      name: name.trim(),
      niche,
      language: language.trim() || 'English',
      description: description.trim(),
    };
  }

  function formValuesChanged(): boolean {
    const last = lastFailedValuesRef.current;
    if (!last) return false;
    const current = normalizedForm();
    return (
      last.name !== current.name ||
      last.niche !== current.niche ||
      last.language !== current.language ||
      last.description !== current.description
    );
  }

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    if (!name.trim() || submitting) {
      return;
    }

    // If any field changed since the last failure, generate a new requestId (REQ-channel-021.S9).
    if (formValuesChanged()) {
      requestIdRef.current = null;
      lastFailedValuesRef.current = null;
    }

    setSubmitting(true);
    requestIdRef.current ??= crypto.randomUUID();
    const requestId = requestIdRef.current;
    const form = normalizedForm();
    try {
      const created = await runWithToast(
        () =>
          client.channels.create({
            name: form.name,
            niche: form.niche,
            language: form.language,
            description: form.description,
            requestId,
          }),
        {
          pending: 'Creating channel…',
          success: 'Channel created',
          errorPrefix: 'Create failed',
        },
      );
      requestIdRef.current = null;
      lastFailedValuesRef.current = null;
      setName('');
      setDescription('');
      await queryClient.invalidateQueries({ queryKey: ['channels'] });
      onChannelCreated?.(created.id);
    } catch {
      // Error surfaced via toast; remember the _normalized create form_ for change detection
      // on retry, so an empty Language still counts as unchanged (REQ-channel-021 M6, S11).
      lastFailedValuesRef.current = form;
      // M5: re-read the channel list after a failed create so a channel whose response
      // was lost becomes visible (REQ-channel-021.S10).
      await queryClient.invalidateQueries({ queryKey: ['channels'] });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="page-stack">
      <section className="card">
        <h2 className="card__title">New channel</h2>
        <form className="form-stack" onSubmit={(e) => void handleCreate(e)}>
          <div className="form-grid">
            <div className="form-field">
              <label className="form-label" htmlFor="new-channel-name">
                Name
              </label>
              <input
                id="new-channel-name"
                className="input"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Anon Analyst"
                required
              />
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="new-channel-niche">
                Niche
              </label>
              <select
                id="new-channel-niche"
                className="input"
                value={niche}
                onChange={(e) => setNiche(e.target.value as NicheId)}
              >
                <option value="finance">Finance</option>
                <option value="custom">Custom</option>
              </select>
            </div>

            <div className="form-field">
              <label className="form-label" htmlFor="new-channel-language">
                Language
              </label>
              <input
                id="new-channel-language"
                className="input"
                type="text"
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
              />
            </div>
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="new-channel-description">
              Description
            </label>
            <textarea
              id="new-channel-description"
              className="textarea"
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Lean description (at most 3 sentences, 500 characters)"
            />
          </div>

          <div className="form-actions">
            <button
              type="submit"
              className="btn btn--primary"
              disabled={submitting || !name.trim()}
            >
              {submitting ? 'Creating…' : 'Create channel'}
            </button>
          </div>
        </form>
      </section>

      <section className="card">
        <h2 className="card__title">Channels</h2>

        {channelsQuery.isLoading && <p className="muted">Loading channels…</p>}
        {channelsQuery.isError && (
          <div className="alert-error">
            Failed to load channels:{' '}
            {channelsQuery.error instanceof Error ? channelsQuery.error.message : 'Unknown error'}
          </div>
        )}

        {channelsQuery.data && channelsQuery.data.length === 0 && (
          <p className="muted">No channels yet. Create one above to get started.</p>
        )}

        {channelsQuery.data && channelsQuery.data.length > 0 && (
          <ul className="channels-list">
            {channelsQuery.data.map((ch) => (
              <li key={ch.id} className="channel-card">
                <div className="channel-card__header">
                  <div className="channel-card__title-row">
                    <button
                      type="button"
                      className="channel-card__name-btn"
                      onClick={() => onSelectChannel?.(ch.id)}
                    >
                      {ch.name}
                    </button>
                    <span className="status-badge status-badge--queued">{ch.niche}</span>
                    <span
                      className={`status-badge ${
                        ch.planValid ? 'status-badge--completed' : 'status-badge--failed'
                      }`}
                    >
                      {ch.planValid ? 'Ready' : (ch.planRefusal ?? 'Incomplete')}
                    </span>
                  </div>
                  <span
                    className={`status-badge ${
                      ch.activity.producing ? 'status-badge--running' : 'status-badge--cancelled'
                    }`}
                  >
                    {ch.activity.producing
                      ? `Producing (${ch.activity.waitingCount} waiting)`
                      : 'Idle'}
                  </span>
                </div>

                {ch.description && <p className="channel-card__desc">{ch.description}</p>}

                <div className="channel-card__meta">
                  <span>{ch.outputCount} outputs</span>
                  <span>
                    {ch.fullVibe
                      ? 'Full vibe'
                      : `${ch.ownerGateCount} owner gate${ch.ownerGateCount === 1 ? '' : 's'}`}
                  </span>
                  <span>
                    {ch.fieldCount} field{ch.fieldCount === 1 ? '' : 's'}
                  </span>
                  <span>{ch.language}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
