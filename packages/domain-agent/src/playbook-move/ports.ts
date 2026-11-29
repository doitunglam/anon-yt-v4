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

export function measureMoveDraft(_name: string, _draft: MoveVersionDraft): string[] {
  throw new Error('NotImplemented');
}
