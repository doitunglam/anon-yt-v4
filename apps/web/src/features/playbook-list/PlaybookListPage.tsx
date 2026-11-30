import {
  EVIDENCE_TYPES,
  MATERIAL_KINDS,
  type EvidenceType,
  type MaterialKind,
  type MoveVersionStatus,
  type ResolveSceneNeedOutput,
} from '@aio/contract';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useApi } from '../../shared/api';
import { useActionToast } from '../../shared/ui/useActionToast';

export interface PlaybookListPageProps {
  onSelectMove?: (moveId: string) => void;
}

const STATUS_LABELS: Record<MoveVersionStatus, string> = {
  proposed: 'Proposed',
  approved: 'Approved',
  rejected: 'Rejected',
};

const EVIDENCE_LABELS: Record<EvidenceType, string> = {
  'source-proof': 'Source proof',
  mechanism: 'Mechanism',
  magnitude: 'Magnitude',
  consequence: 'Consequence',
  context: 'Context',
};

const STATUS_TONES: Record<MoveVersionStatus, string> = {
  proposed: 'badge--warning',
  approved: 'badge--success',
  rejected: 'badge--danger',
};

export function PlaybookListPage({ onSelectMove }: PlaybookListPageProps) {
  const { client } = useApi();
  const queryClient = useQueryClient();
  const { runWithToast } = useActionToast();

  const [intent, setIntent] = useState('');
  const [feel, setFeel] = useState('impact');
  const [evidence, setEvidence] = useState<EvidenceType>('magnitude');
  const [materialKinds, setMaterialKinds] = useState<MaterialKind[]>(['figure']);
  const [submitting, setSubmitting] = useState(false);
  const [lastResult, setLastResult] = useState<ResolveSceneNeedOutput | null>(null);

  const movesQuery = useQuery({
    queryKey: ['playbook', 'moves'],
    queryFn: () => client.playbook.listMoves(),
  });

  function toggleMaterialKind(kind: MaterialKind) {
    setMaterialKinds((prev) =>
      prev.includes(kind) ? prev.filter((item) => item !== kind) : [...prev, kind],
    );
  }

  async function handleResolveSceneNeed(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedIntent = intent.trim();
    const trimmedFeel = feel.trim();
    if (!trimmedIntent || !trimmedFeel) return;

    setSubmitting(true);
    try {
      const result = await runWithToast(
        async () => {
          const out = await client.playbook.resolveSceneNeed({
            intent: trimmedIntent,
            feel: trimmedFeel,
            evidence,
            materialKinds,
          });
          await queryClient.invalidateQueries({ queryKey: ['playbook', 'moves'] });
          return out;
        },
        {
          pending: 'Resolving scene need…',
          success: 'Scene need resolved',
          errorPrefix: 'Failed to resolve scene need',
        },
      );
      setLastResult(result);
    } catch {
      // Handled by the toast (REQ-playbook-013.N2): runWithToast rethrows, so the handler must
      // absorb the refusal the same way the playbook detail page's actions do.
    } finally {
      setSubmitting(false);
    }
  }

  const cards = movesQuery.data ?? [];

  return (
    <div className="page">
      <div className="page__header">
        <div>
          <h1 className="page__title">Playbook</h1>
          <p className="muted">
            Shared library of reusable visual moves across all channels. Moves lock their treatment
            in versioned snapshots and compose cuts as pure data.
          </p>
        </div>
      </div>

      <section className="panel" aria-label="Test Scene Need">
        <div className="panel__header">
          <div>
            <h2 className="panel__title">Test Scene Need (Pull or Create)</h2>
            <p className="muted">
              Match a scene need against active playbook cards or create a new general proposed move
              if none fits.
            </p>
          </div>
        </div>

        <form className="stack" onSubmit={handleResolveSceneNeed} style={{ marginTop: '0.75rem' }}>
          <div className="grid-2">
            <label className="field">
              <span className="field__label">Intent</span>
              <input
                aria-label="Intent"
                className="input"
                type="text"
                value={intent}
                onChange={(e) => setIntent(e.target.value)}
                placeholder="e.g. Land one defining figure cleanly on screen"
                required
              />
            </label>

            <label className="field">
              <span className="field__label">Feel</span>
              <input
                aria-label="Feel"
                className="input"
                type="text"
                value={feel}
                onChange={(e) => setFeel(e.target.value)}
                placeholder="e.g. impact, clarity, reveal"
                required
              />
            </label>
          </div>

          <div className="grid-2">
            <label className="field">
              <span className="field__label">Evidence</span>
              <select
                aria-label="Evidence"
                className="input"
                value={evidence}
                onChange={(e) => setEvidence(e.target.value as EvidenceType)}
              >
                {EVIDENCE_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {EVIDENCE_LABELS[type]}
                  </option>
                ))}
              </select>
            </label>

            <fieldset className="field" style={{ border: 'none', padding: 0, margin: 0 }}>
              <legend className="field__label">Material Kinds</legend>
              <div
                className="row"
                style={{ gap: '0.75rem', flexWrap: 'wrap', marginTop: '0.25rem' }}
              >
                {MATERIAL_KINDS.map((kind) => (
                  <label key={kind} className="row" style={{ gap: '0.35rem', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={materialKinds.includes(kind)}
                      onChange={() => toggleMaterialKind(kind)}
                    />
                    <span>{kind}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          </div>

          <div>
            <button type="submit" className="btn btn--primary" disabled={submitting}>
              {submitting ? 'Resolving…' : 'Resolve Scene Need'}
            </button>
          </div>
        </form>

        {lastResult && (
          <div className="panel" style={{ marginTop: '0.75rem' }}>
            {lastResult.outcome === 'pulled' ? (
              <div
                className="row"
                style={{ justifyContent: 'space-between', alignItems: 'center' }}
              >
                <div>
                  <strong>Pulled:</strong> {lastResult.matchedMove.name} (v
                  {lastResult.matchedMove.versionNumber}, variant:{' '}
                  <code>{lastResult.suggestedVariant}</code>)
                </div>
                {onSelectMove && (
                  <button
                    type="button"
                    className="btn btn--secondary"
                    onClick={() => onSelectMove(lastResult.matchedMove.moveId)}
                  >
                    Open Move
                  </button>
                )}
              </div>
            ) : (
              <div
                className="row"
                style={{ justifyContent: 'space-between', alignItems: 'center' }}
              >
                <div>
                  <strong>Created:</strong> {lastResult.move.name} (v
                  {lastResult.version.versionNumber}) — build started
                </div>
                {onSelectMove && (
                  <button
                    type="button"
                    className="btn btn--secondary"
                    onClick={() => onSelectMove(lastResult.move.id)}
                  >
                    Open Move
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      <section className="panel" aria-label="Playbook Moves">
        <div className="panel__header">
          <h2 className="panel__title">Active Moves</h2>
        </div>

        {movesQuery.isLoading ? (
          <p className="muted">Loading playbook moves…</p>
        ) : movesQuery.isError ? (
          <p className="error-text">Failed to load playbook moves.</p>
        ) : cards.length === 0 ? (
          <p className="muted">
            No moves yet. Resolve a scene need above to create your first move.
          </p>
        ) : (
          <div className="channel-grid">
            {cards.map((card) => (
              <article key={card.moveId} className="channel-card">
                <div className="channel-card__header">
                  <div>
                    <h3 className="channel-card__title">{card.name}</h3>
                    <div className="muted" style={{ fontSize: '0.85rem' }}>
                      <code>{card.key}</code>
                    </div>
                  </div>
                  <div className="row" style={{ gap: '0.35rem', alignItems: 'center' }}>
                    <span className="badge badge--neutral">v{card.versionNumber}</span>
                    <span className={`badge ${STATUS_TONES[card.status]}`}>
                      {STATUS_LABELS[card.status]}
                    </span>
                  </div>
                </div>

                <p style={{ margin: '0.5rem 0' }}>{card.intent}</p>

                <div className="row" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
                  {card.evidenceTypes.map((ev) => (
                    <span key={ev} className="badge badge--info">
                      {ev}
                    </span>
                  ))}
                  <span className="badge badge--neutral">{card.carries}</span>
                  <span className="badge badge--neutral">{card.family}</span>
                </div>

                <div
                  className="row"
                  style={{
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginTop: '0.75rem',
                  }}
                >
                  <span className="muted" style={{ fontSize: '0.85rem' }}>
                    {card.slots.length} slots · {card.beats.length} beats
                  </span>
                  {onSelectMove && (
                    <button
                      type="button"
                      className="btn btn--secondary"
                      onClick={() => onSelectMove(card.moveId)}
                    >
                      Inspect
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
