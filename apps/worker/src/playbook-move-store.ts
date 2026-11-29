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
  constructor(private readonly pool: pg.Pool) {}

  async saveDraft(versionId: string, draft: MoveVersionDraft): Promise<void> {
    await this.pool.query(
      `
      UPDATE playbook_move_versions
      SET
        intent = $2,
        evidence_types = $3::jsonb,
        use_when = $4,
        avoid_when = $5,
        carries = $6,
        family = $7,
        slots = $8::jsonb,
        variants = $9::jsonb,
        beats = $10::jsonb,
        sample = $11::jsonb,
        updated_at = now()
      WHERE id = $1
      `,
      [
        versionId,
        draft.intent,
        JSON.stringify(draft.evidenceTypes),
        draft.useWhen,
        draft.avoidWhen,
        draft.carries,
        draft.family,
        JSON.stringify(draft.slots),
        JSON.stringify(draft.variants),
        JSON.stringify(draft.beats),
        JSON.stringify(draft.sample),
      ],
    );
  }

  async markReadyForApproval(input: {
    versionId: string;
    draft: MoveVersionDraft;
    reviewRun: MoveReviewRunData;
  }): Promise<void> {
    const { versionId, draft, reviewRun } = input;
    await this.pool.query(
      `
      UPDATE playbook_move_versions
      SET
        status = 'proposed',
        build_status = 'ready',
        intent = $2,
        evidence_types = $3::jsonb,
        use_when = $4,
        avoid_when = $5,
        carries = $6,
        family = $7,
        slots = $8::jsonb,
        variants = $9::jsonb,
        beats = $10::jsonb,
        sample = $11::jsonb,
        review_run = $12::jsonb,
        failed_task = NULL,
        failed_error = NULL,
        updated_at = now()
      WHERE id = $1
      `,
      [
        versionId,
        draft.intent,
        JSON.stringify(draft.evidenceTypes),
        draft.useWhen,
        draft.avoidWhen,
        draft.carries,
        draft.family,
        JSON.stringify(draft.slots),
        JSON.stringify(draft.variants),
        JSON.stringify(draft.beats),
        JSON.stringify(draft.sample),
        JSON.stringify(reviewRun),
      ],
    );
  }

  async markApproved(input: {
    versionId: string;
    draft: MoveVersionDraft;
    reviewRun: MoveReviewRunData;
    note?: string;
  }): Promise<void> {
    const { versionId, draft, reviewRun } = input;
    await this.pool.query(
      `
      UPDATE playbook_move_versions
      SET
        status = 'approved',
        build_status = 'ready',
        intent = $2,
        evidence_types = $3::jsonb,
        use_when = $4,
        avoid_when = $5,
        carries = $6,
        family = $7,
        slots = $8::jsonb,
        variants = $9::jsonb,
        beats = $10::jsonb,
        sample = $11::jsonb,
        review_run = $12::jsonb,
        failed_task = NULL,
        failed_error = NULL,
        updated_at = now()
      WHERE id = $1
      `,
      [
        versionId,
        draft.intent,
        JSON.stringify(draft.evidenceTypes),
        draft.useWhen,
        draft.avoidWhen,
        draft.carries,
        draft.family,
        JSON.stringify(draft.slots),
        JSON.stringify(draft.variants),
        JSON.stringify(draft.beats),
        JSON.stringify(draft.sample),
        JSON.stringify(reviewRun),
      ],
    );
  }

  async markFailed(input: {
    versionId: string;
    failedTask: string;
    failedError: string;
    reviewRun?: MoveReviewRunData | null;
  }): Promise<void> {
    if (input.reviewRun !== undefined) {
      await this.pool.query(
        `
        UPDATE playbook_move_versions
        SET
          build_status = 'failed',
          failed_task = $2,
          failed_error = $3,
          review_run = $4::jsonb,
          updated_at = now()
        WHERE id = $1
        `,
        [
          input.versionId,
          input.failedTask,
          input.failedError,
          input.reviewRun ? JSON.stringify(input.reviewRun) : null,
        ],
      );
      return;
    }

    await this.pool.query(
      `
      UPDATE playbook_move_versions
      SET
        build_status = 'failed',
        failed_task = $2,
        failed_error = $3,
        updated_at = now()
      WHERE id = $1
      `,
      [input.versionId, input.failedTask, input.failedError],
    );
  }

  async clearFailure(versionId: string): Promise<void> {
    await this.pool.query(
      `
      UPDATE playbook_move_versions
      SET
        build_status = 'building',
        failed_task = NULL,
        failed_error = NULL,
        updated_at = now()
      WHERE id = $1
      `,
      [versionId],
    );
  }

  async markCancelled(versionId: string): Promise<void> {
    await this.pool.query(
      `
      UPDATE playbook_move_versions
      SET
        build_status = CASE WHEN build_status = 'building' THEN 'idle' ELSE build_status END,
        failed_task = NULL,
        failed_error = NULL,
        updated_at = now()
      WHERE id = $1
      `,
      [versionId],
    );
  }
}
