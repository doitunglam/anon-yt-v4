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

export function moveCards(_moves: PlaybookMoveWithVersions[]): MoveCard[] {
  throw new Error('NotImplemented');
}

export function matchMoveCards(_cards: MoveCard[], _need: SceneNeedInput): MoveCard[] {
  throw new Error('NotImplemented');
}

export function deriveGeneralMoveIdentity(
  _need: SceneNeedInput,
  _existingKeys: ReadonlySet<string>,
): { key: string; name: string } {
  throw new Error('NotImplemented');
}

export function validateMoveUse(
  _version: PlaybookMoveVersion,
  _input: Pick<CreateMoveUseInput, 'variant' | 'fills' | 'anchors'>,
): void {
  throw new Error('NotImplemented');
}

export function assertCanApproveVersion(_version: PlaybookMoveVersion): void {
  throw new Error('NotImplemented');
}

export function assertCanRejectVersion(_version: PlaybookMoveVersion): void {
  throw new Error('NotImplemented');
}

export function assertCanBuildVersion(_version: PlaybookMoveVersion): void {
  throw new Error('NotImplemented');
}

export function assertCanReviseMove(_versions: PlaybookMoveVersion[]): void {
  throw new Error('NotImplemented');
}

export function assertCanRetryMoveBuild(_version: PlaybookMoveVersion): void {
  throw new Error('NotImplemented');
}
