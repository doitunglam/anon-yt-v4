import type {
  AgentEvent,
  BeatAnchor,
  EvidenceType,
  MoveBuildStatus,
  MoveCarries,
  MoveDetail,
  MoveFamily,
  MoveSlotFill,
  MoveVersionDetail,
  MoveVersionStatus,
} from '@aio/contract';

/**
 * Pure rules of the move detail page (`REQ-playbook-014`, `REQ-playbook-ui-003`..`006`).
 *
 * Everything here is a function of one `MoveDetail` / `MoveVersionDetail`, so the page, its cards
 * and its tests read the same lifecycle guards and the same words.
 */

/** Lifecycle status word of a version (`RULE-token-forms`: the pill always carries its word). */
export const MOVE_STATUS_LABELS: Record<MoveVersionStatus, string> = {
  proposed: 'Proposed',
  approved: 'Approved',
  rejected: 'Rejected',
};

/** Palette role of the lifecycle status dot. */
export const MOVE_STATUS_COLORS: Record<MoveVersionStatus, string> = {
  proposed: 'cobalt',
  approved: 'teal',
  rejected: 'red',
};

/** Build status word, shown only while the version is `proposed` (`P3-R3`). */
export const BUILD_STATUS_LABELS: Record<MoveBuildStatus, string> = {
  idle: 'Idle',
  building: 'Building',
  ready: 'Ready',
  failed: 'Failed',
};

/** Palette role of the build status dot. */
export const BUILD_STATUS_COLORS: Record<MoveBuildStatus, string> = {
  idle: 'gray',
  building: 'cobalt',
  ready: 'teal',
  failed: 'red',
};

/** The evidence a move proves with, in sentence case. */
export const EVIDENCE_LABELS: Record<EvidenceType, string> = {
  'source-proof': 'Source proof',
  mechanism: 'Mechanism',
  magnitude: 'Magnitude',
  consequence: 'Consequence',
  context: 'Context',
};

export const CARRIES_LABELS: Record<MoveCarries, string> = {
  graphic: 'Graphic',
  text: 'Text',
};

export const FAMILY_LABELS: Record<MoveFamily, string> = {
  document: 'Document',
  illustration: 'Illustration',
};

/**
 * How many rows a bounded detail list shows before `Show more` (`REQ-playbook-ui-006.M6`): four
 * rows keep each card inside one screen on a phone without an inner scrollbar or a count.
 */
export const DETAIL_ROW_LIMIT = 4;

/** The in-page anchors the activity zone links to. */
export const MOVE_CHECKLIST_ANCHOR = 'move-checklist';
export const MOVE_USES_ANCHOR = 'move-uses';

/** Versions newest first (`REQ-playbook-ui-003.M3`). */
export function versionsNewestFirst(move: MoveDetail): MoveVersionDetail[] {
  return [...move.versions].sort((a, b) => b.versionNumber - a.versionNumber);
}

/** The `Version` option label: `v3 (Proposed)`. */
export function versionOptionLabel(version: MoveVersionDetail): string {
  return `v${version.versionNumber} (${MOVE_STATUS_LABELS[version.status]})`;
}

/**
 * The version the page shows: the owner's pick while it still exists, else the move's active
 * version, else the newest (`REQ-playbook-ui-003.M3`).
 */
export function selectVersion(
  move: MoveDetail,
  selectedVersionId: string | null,
): MoveVersionDetail | null {
  const picked = selectedVersionId
    ? move.versions.find((version) => version.id === selectedVersionId)
    : undefined;
  if (picked) return picked;
  const active = move.activeVersionId
    ? move.versions.find((version) => version.id === move.activeVersionId)
    : undefined;
  return active ?? versionsNewestFirst(move)[0] ?? null;
}

/**
 * A checklist-exhausted failure is decided from the review rounds, never from `failedError` text
 * (`REQ-playbook-ui-004.M4`, `N2`).
 */
export function isChecklistExhausted(version: MoveVersionDetail): boolean {
  return (
    version.buildStatus === 'failed' &&
    version.failedTask === 'playbook.move.review' &&
    version.reviewRun !== null &&
    !version.reviewRun.passed &&
    version.reviewRun.rounds.length > 0
  );
}

/** Waiting for the owner: built, reviewed and passing (`REQ-playbook-ui-004.M3`). */
export function isWaitingForApproval(version: MoveVersionDetail): boolean {
  return (
    version.status === 'proposed' &&
    version.buildStatus === 'ready' &&
    version.reviewRun?.passed === true
  );
}

/**
 * The activity zone exists only while there is work to watch or answer: building, waiting for the
 * owner, or failed (`REQ-playbook-ui-004.M1`, `N1`).
 */
export function showsActivity(version: MoveVersionDetail): boolean {
  if (version.status !== 'proposed') return false;
  return (
    version.buildStatus === 'building' ||
    version.buildStatus === 'failed' ||
    isWaitingForApproval(version)
  );
}

export function canBuild(version: MoveVersionDetail): boolean {
  return version.status === 'proposed' && version.buildStatus === 'idle';
}

export function canApprove(version: MoveVersionDetail): boolean {
  return isWaitingForApproval(version);
}

export function canReject(version: MoveVersionDetail): boolean {
  return version.status === 'proposed';
}

export function canRetry(version: MoveVersionDetail): boolean {
  return (
    version.status === 'proposed' &&
    version.buildStatus === 'failed' &&
    !isChecklistExhausted(version)
  );
}

/** `Revise move` is refused while any version of the move is building (`REQ-playbook-003` N3). */
export function anyVersionBuilding(move: MoveDetail): boolean {
  return move.versions.some((version) => version.buildStatus === 'building');
}

/** `Add move use` is offered on every version that is not rejected (`REQ-playbook-ui-006.M4`). */
export function canAddMoveUse(version: MoveVersionDetail): boolean {
  return version.status !== 'rejected';
}

/**
 * Sample-backed fills for a new move use (`P3-R5`): the version's sample fill for each slot, or a
 * neutral placeholder of the slot's material when the version has no sample yet.
 */
export function defaultMoveUseFills(version: MoveVersionDetail): MoveSlotFill[] {
  const sampleFills = version.sample?.fills ?? [];
  return version.slots.map((slot) => {
    const match = sampleFills.find((fill) => fill.slot === slot.name);
    if (match) return { ...match, refs: [...match.refs] };
    return {
      slot: slot.name,
      kind: slot.material,
      text: slot.material === 'figure' ? '$1.0M' : 'Sample text',
      refs: [],
    };
  });
}

/** Sample-backed anchors for a new move use: one per anchored beat (`P3-R5`). */
export function defaultMoveUseAnchors(version: MoveVersionDetail): BeatAnchor[] {
  const sampleAnchors = version.sample?.anchors ?? [];
  return version.beats
    .filter((beat) => beat.anchor !== 'none')
    .map((beat, index) => {
      const match = sampleAnchors.find((anchor) => anchor.beat === beat.name);
      return match ? { ...match } : { beat: beat.name, wordIndex: index };
    });
}

/** One line of a move use's fills, for its row at rest: `value: $9.8M · label: Net Margin`. */
export function fillSummary(fills: ReadonlyArray<MoveSlotFill>): string {
  return fills.map((fill) => `${fill.slot}: ${fill.text}`).join(' · ');
}

/** One item of the live `Timeline`, as the activity zone renders it. */
export interface LiveStep {
  seq: number;
  /** The canonical task name (`playbook.move.draft`) for a `step`; `null` for a lifecycle event. */
  node: string | null;
  /** The sentence-case title of a lifecycle event, or the step's own detail. */
  label: string;
}

const EVENT_LABELS: Partial<Record<AgentEvent['type'], string>> = {
  queued: 'Queued',
  running: 'Running',
  awaiting_approval: 'Waiting for approval',
  resumed: 'Resumed',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

/** Every event of the followed run as one `Timeline` item, in seq order. */
export function liveStepOf(event: AgentEvent): LiveStep {
  if (event.type === 'step') {
    return { seq: event.seq, node: event.node, label: event.detail ?? '' };
  }
  if (event.type === 'failed') {
    return {
      seq: event.seq,
      node: event.failedTask ?? null,
      label: `Failed: ${event.error}`,
    };
  }
  return { seq: event.seq, node: null, label: EVENT_LABELS[event.type] ?? event.type };
}

/** The server's reason for a failed read, or a stated fallback when it carries none. */
export function readErrorMessage(error: unknown): string {
  return error instanceof Error && error.message.trim().length > 0
    ? error.message
    : 'Unknown error';
}

/** A read that failed because the move does not exist. */
export function isNotFound(error: unknown): boolean {
  return Boolean(
    error && typeof error === 'object' && (error as { code?: unknown }).code === 'NOT_FOUND',
  );
}

/**
 * Combobox props of every `Select` on the page: the dropdown appears at once, like every other
 * layer of the app (`transitionProps={{ duration: 0 }}`), so a keyboard user's next key meets the
 * options the moment they open; and it stays with its open field instead of hiding when the
 * field's box is measured as detached (a field in the header's wrapping action row).
 */
export const INSTANT_DROPDOWN = {
  hideDetached: false,
  keepMounted: false,
  transitionProps: { duration: 0 },
} as const;
