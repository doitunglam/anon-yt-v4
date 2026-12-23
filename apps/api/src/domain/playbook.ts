import {
  PLAYBOOK_DEFAULTS,
  type BeatAnchor,
  type CreateMoveUseInput,
  type EvidenceType,
  type MoveBeat,
  type MoveBuildStatus,
  type MoveCard,
  type MoveCarries,
  type MoveFamily,
  type MoveReviewRun,
  type MoveSample,
  type MoveSlot,
  type MoveSlotFill,
  type MoveVersionStatus,
  type SceneNeedInput,
} from '@aio/contract';

export { PLAYBOOK_DEFAULTS };

export const MOVE_DEFAULT_CHECKLIST: readonly string[] = [
  'Move name, intent, and slots are general and contain no episode, company, or specific number',
  'Intent and evidence types align with the scene need and define clear useWhen / avoidWhen guidance',
  'All required slots declare valid material kinds and character limits where text is shown',
  'Every beat uses a valid timing token (fast, moderate, or slow) and positive hold duration',
  'Sample fills every required slot with matching material and anchors every anchored beat to a valid narration word',
];

export interface PlaybookMove {
  id: string;
  key: string;
  name: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface PlaybookMoveVersion {
  id: string;
  moveId: string;
  versionNumber: number;
  status: MoveVersionStatus;
  buildStatus: MoveBuildStatus;
  intent: string;
  evidenceTypes: EvidenceType[];
  useWhen: string;
  avoidWhen: string;
  carries: MoveCarries;
  family: MoveFamily;
  slots: MoveSlot[];
  variants: string[];
  beats: MoveBeat[];
  sample: MoveSample | null;
  reviewRun: MoveReviewRun | null;
  notes: string | null;
  activeRunId: string | null;
  /**
   * Checkpoint thread (LangGraph `thread_id`) of this version's current build attempt. Every fresh
   * build (`createMove` with `startBuild`, `buildVersion`, `reviseMove`) sets it to the new build
   * run; only a retry keeps it, and every retry run and approve-resume targets it
   * (REQ-playbook-020 M5, N5). Optional on the domain type so a seeded/older row without one falls
   * back to its active run.
   */
  threadId?: string | null;
  retryCount: number;
  failedTask: string | null;
  failedError: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface PlaybookMoveWithVersions {
  move: PlaybookMove;
  versions: PlaybookMoveVersion[];
}

export interface PlaybookMoveUse {
  id: string;
  moveVersionId: string;
  cutRef: string;
  episodeId: string | null;
  variant: string;
  fills: MoveSlotFill[];
  anchors: BeatAnchor[];
  createdAt: Date;
  updatedAt: Date;
}

export class MoveNotFoundError extends Error {
  constructor(moveId: string) {
    super(`Move "${moveId}" was not found`);
    this.name = 'MoveNotFoundError';
  }
}

export class MoveVersionNotFoundError extends Error {
  constructor(versionId: string) {
    super(`Move version "${versionId}" was not found`);
    this.name = 'MoveVersionNotFoundError';
  }
}

export class InvalidPlaybookInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidPlaybookInputError';
  }
}

export class PlaybookConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlaybookConflictError';
  }
}

export function selectActiveVersion(
  versions: readonly PlaybookMoveVersion[],
): PlaybookMoveVersion | null {
  const approved = versions
    .filter((v) => v.status === 'approved')
    .sort((a, b) => b.versionNumber - a.versionNumber);
  if (approved[0]) {
    return approved[0];
  }

  const proposed = versions
    .filter((v) => v.status === 'proposed')
    .sort((a, b) => b.versionNumber - a.versionNumber);
  return proposed[0] ?? null;
}

export function moveCards(moves: PlaybookMoveWithVersions[]): MoveCard[] {
  const cards: MoveCard[] = [];

  for (const { move, versions } of moves) {
    const active = selectActiveVersion(versions);
    if (!active) {
      continue;
    }
    cards.push({
      moveId: move.id,
      versionId: active.id,
      key: move.key,
      name: move.name,
      versionNumber: active.versionNumber,
      status: active.status,
      buildStatus: active.buildStatus,
      intent: active.intent,
      evidenceTypes: [...active.evidenceTypes],
      useWhen: active.useWhen,
      avoidWhen: active.avoidWhen,
      carries: active.carries,
      family: active.family,
      slots: active.slots.map((s) => ({ ...s })),
      variants: [...active.variants],
      beats: active.beats.map((b) => ({ ...b })),
      failedTask: active.failedTask,
    });
  }

  cards.sort((a, b) => a.name.localeCompare(b.name));
  return cards;
}

const STOP_WORDS = new Set([
  'a',
  'an',
  'and',
  'are',
  'as',
  'at',
  'be',
  'by',
  'for',
  'from',
  'how',
  'in',
  'into',
  'is',
  'it',
  'of',
  'on',
  'or',
  'show',
  'that',
  'the',
  'this',
  'through',
  'to',
  'with',
]);

function tokenize(text: string): Set<string> {
  const words = text
    .toLowerCase()
    .replace(/[^a-z\s]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
  return new Set(words);
}

function tokenOverlapScore(needIntent: string, card: MoveCard): number {
  const needTokens = tokenize(needIntent);
  if (needTokens.size === 0) return 0;
  const cardTokens = tokenize(`${card.name} ${card.intent} ${card.useWhen}`);
  let overlap = 0;
  for (const token of needTokens) {
    if (cardTokens.has(token)) {
      overlap += 1;
    }
  }
  return overlap;
}

export function matchMoveCards(cards: MoveCard[], need: SceneNeedInput): MoveCard[] {
  const matching = cards.filter((card) => {
    if (!card.evidenceTypes.includes(need.evidence)) {
      return false;
    }
    if (need.materialKinds.length > 0) {
      for (const slot of card.slots) {
        if (slot.required && !need.materialKinds.includes(slot.material)) {
          return false;
        }
      }
    }
    return true;
  });

  matching.sort((a, b) => {
    const aApproved = a.status === 'approved' ? 0 : 1;
    const bApproved = b.status === 'approved' ? 0 : 1;
    if (aApproved !== bApproved) {
      return aApproved - bApproved;
    }

    const scoreDiff = tokenOverlapScore(need.intent, b) - tokenOverlapScore(need.intent, a);
    if (scoreDiff !== 0) {
      return scoreDiff;
    }

    return a.name.localeCompare(b.name);
  });

  return matching;
}

const EVIDENCE_TITLE_FALLBACKS: Record<EvidenceType, readonly string[]> = {
  'source-proof': ['Source', 'Excerpt', 'Reveal'],
  mechanism: ['Mechanism', 'Flow', 'Diagram'],
  magnitude: ['Figure', 'Scale', 'Landing'],
  consequence: ['Impact', 'Outcome', 'Shift'],
  context: ['Context', 'Frame', 'Overview'],
};

const COLLISION_SUFFIXES = [
  'alt',
  'beta',
  'gamma',
  'delta',
  'echo',
  'foxtrot',
  'nova',
  'pulse',
  'prime',
  'variant',
] as const;

function toTitleCase(word: string): string {
  return word.length > 0 ? word[0]!.toUpperCase() + word.slice(1).toLowerCase() : '';
}

export function deriveGeneralMoveIdentity(
  need: SceneNeedInput,
  existingKeys: ReadonlySet<string>,
): { key: string; name: string } {
  const rawWords = need.intent
    .replace(/\d+/g, ' ')
    .replace(/[^a-zA-Z\s]+/g, ' ')
    .split(/\s+/)
    .map((w) => w.toLowerCase())
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));

  const uniqueWords: string[] = [];
  for (const w of rawWords) {
    if (!uniqueWords.includes(w)) {
      uniqueWords.push(w);
    }
    if (uniqueWords.length >= 3) break;
  }

  const baseWords =
    uniqueWords.length >= 2
      ? uniqueWords
      : [...EVIDENCE_TITLE_FALLBACKS[need.evidence].map((w) => w.toLowerCase())];

  const baseKey = baseWords.join('-').replace(/[^a-z-]/g, '');
  let key = baseKey;
  let nameWords = [...baseWords];

  if (existingKeys.has(key)) {
    let resolved = false;
    for (const suffix of COLLISION_SUFFIXES) {
      const candidateKey = `${baseKey}-${suffix}`;
      if (!existingKeys.has(candidateKey)) {
        key = candidateKey;
        nameWords = [...baseWords, suffix];
        resolved = true;
        break;
      }
    }
    if (!resolved) {
      let letters = 'aa';
      while (existingKeys.has(`${baseKey}-${letters}`)) {
        const last = letters.charCodeAt(letters.length - 1);
        letters = last < 122 ? letters.slice(0, -1) + String.fromCharCode(last + 1) : `${letters}a`;
      }
      key = `${baseKey}-${letters}`;
      nameWords = [...baseWords, letters];
    }
  }

  const name = nameWords.map(toTitleCase).join(' ');
  return { key, name };
}

export function validateMoveUse(
  version: PlaybookMoveVersion,
  input: Pick<CreateMoveUseInput, 'variant' | 'fills' | 'anchors'>,
): void {
  if (version.status === 'rejected') {
    throw new PlaybookConflictError('Cannot create a move use for a rejected move version');
  }

  if (!version.variants.includes(input.variant)) {
    throw new InvalidPlaybookInputError(
      `Unknown variant "${input.variant}". Allowed variants: ${version.variants.join(', ')}`,
    );
  }

  const slotMap = new Map<string, MoveSlot>();
  for (const slot of version.slots) {
    slotMap.set(slot.name, slot);
  }

  const filledSlots = new Set<string>();
  for (const fill of input.fills) {
    const slot = slotMap.get(fill.slot);
    if (!slot) {
      throw new InvalidPlaybookInputError(`Unknown slot "${fill.slot}"`);
    }
    if (fill.kind !== slot.material) {
      throw new InvalidPlaybookInputError(
        `Slot "${slot.name}" expects material "${slot.material}", got "${fill.kind}"`,
      );
    }
    if (slot.maxChars !== null && fill.text.length > slot.maxChars) {
      throw new InvalidPlaybookInputError(
        `Slot "${slot.name}" exceeds maxChars (${fill.text.length} > ${slot.maxChars})`,
      );
    }
    if (fill.text.trim().length > 0) {
      filledSlots.add(slot.name);
    }
  }

  for (const slot of version.slots) {
    if (slot.required && !filledSlots.has(slot.name)) {
      throw new InvalidPlaybookInputError(`Required slot "${slot.name}" is missing`);
    }
  }

  const beatMap = new Map<string, MoveBeat>();
  for (const beat of version.beats) {
    beatMap.set(beat.name, beat);
  }

  const anchoredBeats = new Set<string>();
  for (const anchor of input.anchors) {
    if (!beatMap.has(anchor.beat)) {
      throw new InvalidPlaybookInputError(`Unknown beat "${anchor.beat}" in anchors`);
    }
    if (!Number.isInteger(anchor.wordIndex) || anchor.wordIndex < 0) {
      throw new InvalidPlaybookInputError(
        `Beat "${anchor.beat}" wordIndex must be a non-negative integer`,
      );
    }
    anchoredBeats.add(anchor.beat);
  }

  for (const beat of version.beats) {
    if (beat.anchor !== 'none' && !anchoredBeats.has(beat.name)) {
      throw new InvalidPlaybookInputError(`Anchored beat "${beat.name}" is missing a word anchor`);
    }
  }
}

export function assertCanApproveVersion(version: PlaybookMoveVersion): void {
  if (version.status === 'approved') {
    throw new PlaybookConflictError('Move version is already approved');
  }
  if (version.status === 'rejected') {
    throw new PlaybookConflictError('Cannot approve a rejected move version');
  }
  if (version.buildStatus !== 'ready') {
    throw new PlaybookConflictError(
      `Move version must be ready before approval (current buildStatus: "${version.buildStatus}")`,
    );
  }
  if (!version.reviewRun || !version.reviewRun.passed) {
    throw new PlaybookConflictError('Move version must pass the checklist before approval');
  }
}

export function assertCanRejectVersion(version: PlaybookMoveVersion): void {
  if (version.status === 'approved') {
    throw new PlaybookConflictError('Approved move versions are immutable and cannot be rejected');
  }
  if (version.status === 'rejected') {
    throw new PlaybookConflictError('Move version is already rejected');
  }
}

export function assertCanBuildVersion(version: PlaybookMoveVersion): void {
  if (version.status !== 'proposed') {
    throw new PlaybookConflictError(
      `Only proposed move versions can be built (current status: "${version.status}")`,
    );
  }
  if (version.buildStatus === 'building') {
    throw new PlaybookConflictError('Move version is already building');
  }
}

export function assertCanReviseMove(versions: readonly PlaybookMoveVersion[]): void {
  if (versions.length === 0) {
    throw new PlaybookConflictError('Move has no versions to revise');
  }
  if (versions.some((v) => v.buildStatus === 'building')) {
    throw new PlaybookConflictError('A version of this move is already building');
  }
}

export function assertCanRetryMoveBuild(version: PlaybookMoveVersion): {
  runId: string;
  failedTask: string;
} {
  if (version.status !== 'proposed') {
    throw new PlaybookConflictError('Only proposed move versions can be retried');
  }
  if (version.buildStatus !== 'failed') {
    throw new PlaybookConflictError('Move version is not in a failed state');
  }
  if (!version.activeRunId || !version.failedTask) {
    throw new PlaybookConflictError('Move version has no failed task to retry');
  }
  if (
    version.failedTask === 'playbook.move.review' &&
    version.reviewRun !== null &&
    version.reviewRun.passed === false &&
    version.reviewRun.rounds.length > 0
  ) {
    throw new PlaybookConflictError(
      'Checklist exhausted after review rounds; revise the move with notes instead of retrying',
    );
  }
  return { runId: version.activeRunId, failedTask: version.failedTask };
}
