import type { EvidenceType, MoveCarries, MoveFamily, MoveVersionStatus } from '@aio/contract';

/**
 * How many active moves `/playbook` shows before it offers `Show more` (`REQ-playbook-ui-001.M6`).
 *
 * Six fills three rows of the two-column library grid on a desktop viewport and stays inside one
 * screen on a phone, so the list is bounded without an inner scrollbar and without a count in the
 * disclosure copy (`RULE-concise-copy`).
 */
export const PLAYBOOK_VISIBLE_MOVE_LIMIT = 6;

/** Lifecycle status word of a move version (`REQ-playbook-ui-001.M4`, `RULE-token-forms`). */
export const MOVE_STATUS_LABELS: Record<MoveVersionStatus, string> = {
  proposed: 'Proposed',
  approved: 'Approved',
  rejected: 'Rejected',
};

/** Palette role of the lifecycle status dot (never the only signal: the pill always has its word). */
export const MOVE_STATUS_COLORS: Record<MoveVersionStatus, string> = {
  proposed: 'cobalt',
  approved: 'teal',
  rejected: 'red',
};

/** The evidence a move proves with, in the guide's sentence case (`REQ-playbook-ui-001.M4`). */
export const EVIDENCE_LABELS: Record<EvidenceType, string> = {
  'source-proof': 'Source proof',
  mechanism: 'Mechanism',
  magnitude: 'Magnitude',
  consequence: 'Consequence',
  context: 'Context',
};

/** What a move carries on screen. */
export const CARRIES_LABELS: Record<MoveCarries, string> = {
  graphic: 'Graphic',
  text: 'Text',
};

/** The move's family. */
export const FAMILY_LABELS: Record<MoveFamily, string> = {
  document: 'Document',
  illustration: 'Illustration',
};

/** The server's reason for a failed read, or a stated fallback when it carries none (`D3`). */
export function readErrorMessage(error: unknown): string {
  return error instanceof Error && error.message.trim().length > 0
    ? error.message
    : 'Unknown error';
}
