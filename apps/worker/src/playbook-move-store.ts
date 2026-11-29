import type {
  MoveReviewRunData,
  MoveVersionDraft,
  PlaybookMovePersistencePort,
} from '@aio/domain-agent';
import type pg from 'pg';

export interface PlaybookMoveStorePort extends PlaybookMovePersistencePort {
  markFailed(input: {
    versionId: string;
    failedTask: string;
    failedError: string;
    reviewRun?: MoveReviewRunData | null;
  }): Promise<void>;
  clearFailure(versionId: string): Promise<void>;
  markCancelled?(versionId: string): Promise<void>;
}

export class PlaybookMoveStore implements PlaybookMoveStorePort {
  constructor(private readonly pool: pg.Pool) {
    void this.pool;
  }

  async saveDraft(_versionId: string, _draft: MoveVersionDraft): Promise<void> {
    throw new Error('NotImplemented');
  }

  async markReadyForApproval(_input: {
    versionId: string;
    draft: MoveVersionDraft;
    reviewRun: MoveReviewRunData;
  }): Promise<void> {
    throw new Error('NotImplemented');
  }

  async markApproved(_input: {
    versionId: string;
    draft: MoveVersionDraft;
    reviewRun: MoveReviewRunData;
    note?: string;
  }): Promise<void> {
    throw new Error('NotImplemented');
  }

  async markFailed(_input: {
    versionId: string;
    failedTask: string;
    failedError: string;
    reviewRun?: MoveReviewRunData | null;
  }): Promise<void> {
    throw new Error('NotImplemented');
  }

  async clearFailure(_versionId: string): Promise<void> {
    throw new Error('NotImplemented');
  }

  async markCancelled(_versionId: string): Promise<void> {
    throw new Error('NotImplemented');
  }
}
