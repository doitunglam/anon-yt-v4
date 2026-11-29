import type { ChecklistItemResult, ReviewRound } from '../series-plan/ports.js';

export const PLAYBOOK_MOVE_GRAPH_VERSION = '1.0.0' as const;

export const MOVE_DEFAULT_CHECKLIST = [
  'Move name, intent, and slots are general and contain no episode, company, or specific number',
  'Intent and evidence types align with the scene need and define clear useWhen / avoidWhen guidance',
  'All required slots declare valid material kinds and character limits where text is shown',
  'Every beat uses a valid timing token (fast, moderate, or slow) and positive hold duration',
  'Sample fills every required slot with matching material and anchors every anchored beat to a valid narration word',
] as const;

export type PlaybookMoveTaskName =
  | 'playbook.move.draft'
  | 'playbook.move.measure'
  | 'playbook.move.review'
  | 'playbook.move.revise'
  | 'playbook.move.finalize';

export type MoveEvidenceType =
  'source-proof' | 'mechanism' | 'magnitude' | 'consequence' | 'context';
export type MoveCarriesKind = 'graphic' | 'text';
export type MoveFamilyKind = 'document' | 'illustration';
export type MoveMaterialKind = 'filing-excerpt' | 'figure' | 'series' | 'headline' | 'phrase';
export type MoveBeatAnchorKind = 'subject-word' | 'number-spoken' | 'clause-start' | 'none';
export type MoveTimingToken = 'fast' | 'moderate' | 'slow';

export interface MoveSlotDef {
  name: string;
  material: MoveMaterialKind;
  maxChars: number | null;
  required: boolean;
}

export interface MoveBeatDef {
  name: string;
  anchor: MoveBeatAnchorKind;
  timing: MoveTimingToken;
  holdSec: number;
}

export interface MoveSlotFillData {
  slot: string;
  kind: MoveMaterialKind;
  text: string;
  refs: string[];
}

export interface MoveBeatAnchorData {
  beat: string;
  wordIndex: number;
}

export interface MoveSampleData {
  narrationText: string;
  variant: string;
  fills: MoveSlotFillData[];
  anchors: MoveBeatAnchorData[];
}

export interface MoveSpecData {
  intent: string;
  evidenceTypes: MoveEvidenceType[];
  useWhen: string;
  avoidWhen: string;
  carries: MoveCarriesKind;
  family: MoveFamilyKind;
  slots: MoveSlotDef[];
  variants: string[];
  beats: MoveBeatDef[];
}

export interface MoveVersionDraft extends MoveSpecData {
  sample: MoveSampleData;
}

export interface MoveReviewRunData {
  passed: boolean;
  rounds: ReviewRound[];
}

export interface MoveSceneNeedData {
  intent: string;
  feel: string;
  evidence: MoveEvidenceType;
  materialKinds: MoveMaterialKind[];
  anchors?: number[];
  cutRef?: string;
}

export interface MoveDraftInput {
  moveId: string;
  versionId: string;
  key: string;
  name: string;
  versionNumber: number;
  mode: 'create' | 'revise';
  sceneNeed: MoveSceneNeedData | null;
  initialSpec: MoveSpecData;
  ownerNotes?: string;
}

export interface MoveReviewInput {
  name: string;
  draft: MoveVersionDraft;
  checklist: string[];
  measureProblems: string[];
  round: number;
}

export interface MoveReviseInput {
  name: string;
  draft: MoveVersionDraft;
  failedChecks: ChecklistItemResult[];
  measureProblems: string[];
  ownerNotes?: string;
  round: number;
}

export interface MoveBuilderModelPort {
  draftMove(input: MoveDraftInput): Promise<MoveVersionDraft>;
  reviewMove(input: MoveReviewInput): Promise<ChecklistItemResult[]>;
  reviseMove(input: MoveReviseInput): Promise<MoveVersionDraft>;
}

export interface PlaybookMovePersistencePort {
  saveDraft?(versionId: string, draft: MoveVersionDraft): Promise<void>;
  markReadyForApproval(input: {
    versionId: string;
    draft: MoveVersionDraft;
    reviewRun: MoveReviewRunData;
  }): Promise<void>;
  markApproved(input: {
    versionId: string;
    draft: MoveVersionDraft;
    reviewRun: MoveReviewRunData;
    note?: string;
  }): Promise<void>;
}

export interface PlaybookMoveObserver {
  onTaskStart?(info: { taskName: PlaybookMoveTaskName; round: number }): void | Promise<void>;
  onTaskComplete?(info: { taskName: PlaybookMoveTaskName; round: number }): void | Promise<void>;
}

export interface PlaybookMoveApprovalRequest {
  graphVersion: string;
  moveId: string;
  versionId: string;
  prompt: string;
  interruptId: string;
}

const VALID_TIMING_TOKENS = new Set<MoveTimingToken>(['fast', 'moderate', 'slow']);

export function measureMoveDraft(name: string, draft: MoveVersionDraft): string[] {
  const problems: string[] = [];

  if (!name.trim() || /\d/.test(name)) {
    problems.push('Move name must be non-empty, general, and contain no digits');
  }
  if (!draft.intent.trim() || /\d/.test(draft.intent)) {
    problems.push('Move intent must be non-empty, general, and contain no digits');
  }
  if (draft.evidenceTypes.length === 0) {
    problems.push('Move must declare at least one evidence type');
  }
  if (draft.variants.length === 0) {
    problems.push('Move must declare at least one variant');
  }
  if (draft.beats.length === 0) {
    problems.push('Move must declare at least one beat');
  }

  for (const beat of draft.beats) {
    if (!VALID_TIMING_TOKENS.has(beat.timing)) {
      problems.push(`Beat "${beat.name}" has invalid timing token "${String(beat.timing)}"`);
    }
    if (typeof beat.holdSec !== 'number' || beat.holdSec <= 0) {
      problems.push(`Beat "${beat.name}" must have a positive holdSec`);
    }
  }

  const sample = draft.sample;
  if (!sample) {
    problems.push('Move sample is missing');
    return problems;
  }

  const narration = sample.narrationText.trim();
  const words = narration.length > 0 ? narration.split(/\s+/) : [];
  if (words.length === 0) {
    problems.push('Sample narrationText must be non-empty');
  }

  if (!draft.variants.includes(sample.variant)) {
    problems.push(`Sample variant "${sample.variant}" is not declared in move variants`);
  }

  const slotMap = new Map<string, MoveSlotDef>();
  for (const slot of draft.slots) {
    slotMap.set(slot.name, slot);
  }

  const filledSlots = new Set<string>();
  for (const fill of sample.fills) {
    const slot = slotMap.get(fill.slot);
    if (!slot) {
      problems.push(`Sample fill references unknown slot "${fill.slot}"`);
      continue;
    }
    if (fill.kind !== slot.material) {
      problems.push(
        `Sample fill for slot "${slot.name}" has kind "${fill.kind}", expected "${slot.material}"`,
      );
    }
    if (slot.maxChars !== null && fill.text.length > slot.maxChars) {
      problems.push(
        `Sample fill for slot "${slot.name}" exceeds maxChars (${fill.text.length} > ${slot.maxChars})`,
      );
    }
    if (fill.text.trim().length > 0) {
      filledSlots.add(slot.name);
    }
  }

  for (const slot of draft.slots) {
    if (slot.required && !filledSlots.has(slot.name)) {
      problems.push(`Required slot "${slot.name}" is missing from sample fills`);
    }
  }

  const beatMap = new Map<string, MoveBeatDef>();
  for (const beat of draft.beats) {
    beatMap.set(beat.name, beat);
  }

  const anchoredBeats = new Set<string>();
  for (const anchor of sample.anchors) {
    if (!beatMap.has(anchor.beat)) {
      problems.push(`Sample anchor references unknown beat "${anchor.beat}"`);
      continue;
    }
    if (
      !Number.isInteger(anchor.wordIndex) ||
      anchor.wordIndex < 0 ||
      anchor.wordIndex >= words.length
    ) {
      problems.push(
        `Sample anchor for beat "${anchor.beat}" has invalid wordIndex ${anchor.wordIndex} for ${words.length} words`,
      );
    }
    anchoredBeats.add(anchor.beat);
  }

  for (const beat of draft.beats) {
    if (beat.anchor !== 'none' && !anchoredBeats.has(beat.name)) {
      problems.push(`Anchored beat "${beat.name}" is missing a sample word anchor`);
    }
  }

  return problems;
}
