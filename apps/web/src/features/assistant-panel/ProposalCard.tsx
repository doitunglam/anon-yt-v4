import { useState } from 'react';
import type { ProposalActionValue, ProposalValue } from './types';

/**
 * `ProposalCard` — one component for both Propose and YOLO cards (REQ-ai-support-008).
 *
 * An `open` card shows `"{n} changes"`, one row per action with its diff (or the workflow start),
 * the panel's sole primary `Apply ({n})`, and a ghost `Discard`. Applied / partially applied /
 * stale cards show the exact per-row server outcome; `Undo` appears only on applied quick-writes.
 * A discarded card says `"Discarded"`.
 */

export interface ProposalCardProps {
  proposal: ProposalValue;
  onApply: (proposalId: string) => void;
  onDiscard: (proposalId: string) => void;
  onUndo: (actionId: string) => void;
  /** Disable every control while a panel mutation is pending. */
  disabled?: boolean;
}

function actionStatusLabel(action: ProposalActionValue): string {
  switch (action.status) {
    case 'applied':
      return 'Applied';
    case 'running':
      return 'Running';
    case 'undone':
      return 'Undone';
    case 'refused':
      return action.reason ?? 'Refused';
    case 'skipped':
      return action.reason ? `Skipped — ${action.reason}` : 'Skipped';
    case 'discarded':
      return 'Discarded';
    case 'held':
      return 'Proposed';
  }
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'string') return value;
  return JSON.stringify(value);
}

function DiffRow({ diff }: { diff: ProposalActionValue['diff'] }) {
  if (diff.length === 0) return null;
  return (
    <ul className="proposal-card__diff">
      {diff.map((row) => (
        <li key={row.field} className="proposal-card__diff-row">
          <span className="proposal-card__diff-field">{row.field}</span>
          <span className="proposal-card__diff-before">{formatValue(row.before)}</span>
          <span className="proposal-card__diff-arrow" aria-hidden="true">
            →
          </span>
          <span className="proposal-card__diff-after">{formatValue(row.after)}</span>
        </li>
      ))}
    </ul>
  );
}

export function ProposalCard({
  proposal,
  onApply,
  onDiscard,
  onUndo,
  disabled = false,
}: ProposalCardProps) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const isOpen = proposal.status === 'open';
  const heldCount = proposal.actions.filter((action) => action.status === 'held').length;
  const changesCount = isOpen ? heldCount : proposal.actions.length;

  const toggle = (actionId: string) => {
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(actionId)) next.delete(actionId);
      else next.add(actionId);
      return next;
    });
  };

  return (
    <section className="proposal-card" aria-label="Proposed changes">
      <header className="proposal-card__header">
        <h3 className="proposal-card__title">
          {proposal.status === 'discarded'
            ? 'Discarded'
            : isOpen
              ? `${changesCount} changes`
              : `${changesCount} changes`}
        </h3>
        {proposal.status === 'partially_applied' && (
          <span className="proposal-card__status">Partially applied</span>
        )}
        {proposal.status === 'stale' && <span className="proposal-card__status">Stale</span>}
      </header>

      <div className="proposal-card__understood">
        <span className="proposal-card__understood-label">What it understood it was asked</span>
        <p className="proposal-card__understood-summary">
          {proposal.understoodRequest.summary}
        </p>
      </div>

      <ul className="proposal-card__actions">
        {proposal.actions.map((action) => {
          const canUndo = action.status === 'applied' && action.kind === 'quick-write';
          const isExpanded = expanded.has(action.id);
          return (
            <li key={action.id} className="proposal-card__action">
              <div className="proposal-card__action-head">
                <button
                  type="button"
                  className="proposal-card__action-toggle"
                  aria-expanded={isExpanded}
                  onClick={() => toggle(action.id)}
                >
                  {action.label}
                </button>
                <span className="proposal-card__action-item">{action.item.title}</span>
                <span className={`proposal-card__action-status status--${action.status}`}>
                  {action.kind === 'workflow' && action.status === 'held'
                    ? `Starts ${action.actionId} on ${action.item.title}`
                    : actionStatusLabel(action)}
                </span>
                {canUndo && (
                  <button
                    type="button"
                    className="proposal-card__undo"
                    disabled={disabled}
                    onClick={() => onUndo(action.id)}
                  >
                    Undo
                  </button>
                )}
              </div>
              {isExpanded && <DiffRow diff={action.diff} />}
            </li>
          );
        })}
      </ul>

      {isOpen && (
        <footer className="proposal-card__footer">
          <button
            type="button"
            className="proposal-card__apply"
            disabled={disabled}
            onClick={() => onApply(proposal.id)}
          >
            Apply ({heldCount})
          </button>
          <button
            type="button"
            className="proposal-card__discard ghost"
            disabled={disabled}
            onClick={() => onDiscard(proposal.id)}
          >
            Discard
          </button>
        </footer>
      )}
    </section>
  );
}
