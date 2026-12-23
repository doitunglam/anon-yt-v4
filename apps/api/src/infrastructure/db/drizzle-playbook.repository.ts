import {
  MoveBuildStatusSchema,
  MoveCarriesSchema,
  MoveFamilySchema,
  MoveVersionStatusSchema,
} from '@aio/contract';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import {
  PlaybookConflictError,
  MoveNotFoundError,
  MoveVersionNotFoundError,
  validateMoveUse,
  type PlaybookMove,
  type PlaybookMoveUse,
  type PlaybookMoveVersion,
  type PlaybookMoveWithVersions,
} from '../../domain/playbook.js';
import type {
  PlaybookMoveStartInput,
  PlaybookRepository,
} from '../../domain/ports.js';
import type { AppDatabase } from './client.js';
import { isUniqueViolation } from './pg-errors.js';
import {
  playbookMovesTable,
  playbookMoveUsesTable,
  playbookMoveVersionsTable,
  runsTable,
  runEventsTable,
  type NewRunRow,
  type NewRunEventRow,
  type PlaybookMoveRow,
  type PlaybookMoveUseRow,
  type PlaybookMoveVersionRow,
} from './schema.js';

function mapMoveRow(row: PlaybookMoveRow): PlaybookMove {
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapVersionRow(row: PlaybookMoveVersionRow): PlaybookMoveVersion {
  return {
    id: row.id,
    moveId: row.moveId,
    versionNumber: row.versionNumber,
    status: MoveVersionStatusSchema.parse(row.status),
    buildStatus: MoveBuildStatusSchema.parse(row.buildStatus),
    intent: row.intent,
    evidenceTypes: row.evidenceTypes,
    useWhen: row.useWhen,
    avoidWhen: row.avoidWhen,
    carries: MoveCarriesSchema.parse(row.carries),
    family: MoveFamilySchema.parse(row.family),
    slots: row.slots,
    variants: row.variants,
    beats: row.beats,
    sample: row.sample ?? null,
    reviewRun: row.reviewRun ?? null,
    notes: row.notes ?? null,
    activeRunId: row.activeRunId ?? null,
    threadId: row.threadId ?? null,
    retryCount: row.retryCount,
    failedTask: row.failedTask ?? null,
    failedError: row.failedError ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapMoveUseRow(row: PlaybookMoveUseRow): PlaybookMoveUse {
  return {
    id: row.id,
    moveVersionId: row.moveVersionId,
    cutRef: row.cutRef,
    episodeId: row.episodeId ?? null,
    variant: row.variant,
    fills: row.fills,
    anchors: row.anchors,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

const TERMINAL_RUN_STATUSES = new Set(['completed', 'failed', 'cancelled']);

export class DrizzlePlaybookRepository implements PlaybookRepository {
  constructor(private readonly db: AppDatabase) {}

  async listMovesWithVersions(): Promise<PlaybookMoveWithVersions[]> {
    const [moveRows, versionRows] = await Promise.all([
      this.db.select().from(playbookMovesTable).orderBy(asc(playbookMovesTable.name)),
      this.db
        .select()
        .from(playbookMoveVersionsTable)
        .orderBy(desc(playbookMoveVersionsTable.versionNumber)),
    ]);

    const versionsByMove = new Map<string, PlaybookMoveVersion[]>();
    for (const row of versionRows) {
      const mapped = mapVersionRow(row);
      const list = versionsByMove.get(mapped.moveId);
      if (list) {
        list.push(mapped);
      } else {
        versionsByMove.set(mapped.moveId, [mapped]);
      }
    }

    return moveRows.map((row) => ({
      move: mapMoveRow(row),
      versions: versionsByMove.get(row.id) ?? [],
    }));
  }

  async findMoveById(moveId: string): Promise<PlaybookMoveWithVersions | null> {
    const moveRows = await this.db
      .select()
      .from(playbookMovesTable)
      .where(eq(playbookMovesTable.id, moveId))
      .limit(1);

    const moveRow = moveRows[0];
    if (!moveRow) {
      return null;
    }

    const versionRows = await this.db
      .select()
      .from(playbookMoveVersionsTable)
      .where(eq(playbookMoveVersionsTable.moveId, moveId))
      .orderBy(desc(playbookMoveVersionsTable.versionNumber));

    return {
      move: mapMoveRow(moveRow),
      versions: versionRows.map(mapVersionRow),
    };
  }

  async findMoveByKey(key: string): Promise<PlaybookMoveWithVersions | null> {
    const moveRows = await this.db
      .select()
      .from(playbookMovesTable)
      .where(eq(playbookMovesTable.key, key))
      .limit(1);

    const moveRow = moveRows[0];
    if (!moveRow) {
      return null;
    }

    const versionRows = await this.db
      .select()
      .from(playbookMoveVersionsTable)
      .where(eq(playbookMoveVersionsTable.moveId, moveRow.id))
      .orderBy(desc(playbookMoveVersionsTable.versionNumber));

    return {
      move: mapMoveRow(moveRow),
      versions: versionRows.map(mapVersionRow),
    };
  }

  async findVersionById(versionId: string): Promise<PlaybookMoveVersion | null> {
    const rows = await this.db
      .select()
      .from(playbookMoveVersionsTable)
      .where(eq(playbookMoveVersionsTable.id, versionId))
      .limit(1);

    const row = rows[0];
    return row ? mapVersionRow(row) : null;
  }

  async createMoveWithVersion(
    move: PlaybookMove,
    version: PlaybookMoveVersion,
    now: Date,
    run?: { runId: string; traceId: string; startInput: PlaybookMoveStartInput },
  ): Promise<{
    move: PlaybookMove;
    version: PlaybookMoveVersion;
    startInput?: PlaybookMoveStartInput;
    queuedEvent?: { runId: string; seq: 1; type: 'queued' };
  }> {
    return this.db.transaction(async (tx) => {
      // Check for existing key with FOR UPDATE lock to prevent race conditions
      const existingRows = await tx
        .select({ id: playbookMovesTable.id })
        .from(playbookMovesTable)
        .where(eq(playbookMovesTable.key, move.key))
        .for('update')
        .limit(1);

      if (existingRows.length > 0) {
        throw new PlaybookConflictError(`Move with key "${move.key}" already exists`);
      }

      await tx.insert(playbookMovesTable).values({
        id: move.id,
        key: move.key,
        name: move.name,
        createdAt: move.createdAt,
        updatedAt: move.updatedAt,
      }).catch((error) => {
        // A concurrent insert won the unique-key race (REQ-playbook-017 M1, N1): map its unique
        // violation to CONFLICT. The violation has to be read through the driver's wrapper —
        // drizzle rethrows the pg error as a `cause`, not as the thrown value (pg-errors.ts) — and
        // matched on this table's key index, so an id collision from the id generator still
        // surfaces as the bug it is instead of "key already exists".
        if (isUniqueViolation(error, 'playbook_moves_key_uidx')) {
          throw new PlaybookConflictError(`Move with key "${move.key}" already exists`);
        }
        throw error;
      });

      // The run and its start input are stored first, so the version row that references the run
      // can only be written in the state the run really is in (REQ-playbook-018 M1).
      let storedVersion: PlaybookMoveVersion = version;
      if (run) {
        await tx.insert(runsTable).values({
          id: run.runId,
          kind: 'playbook-move',
          moveId: version.moveId,
          status: 'queued',
          prompt: `playbook-move:${move.key}:v${version.versionNumber}`,
          createdAt: now,
          updatedAt: now,
        } satisfies NewRunRow);

        await tx.insert(runEventsTable).values({
          runId: run.runId,
          seq: 1,
          type: 'queued',
          payload: { startInput: run.startInput },
          traceId: run.traceId,
          ts: now,
        } satisfies NewRunEventRow);

        storedVersion = {
          ...version,
          buildStatus: 'building',
          activeRunId: run.runId,
          threadId: run.runId,
        };
      }

      await tx.insert(playbookMoveVersionsTable).values({
        id: version.id,
        moveId: version.moveId,
        versionNumber: version.versionNumber,
        status: version.status,
        buildStatus: storedVersion.buildStatus,
        // The version's fresh build run opens its checkpoint thread, set in this same transaction
        // (REQ-playbook-020 M5).
        threadId: run ? run.runId : null,
        intent: version.intent,
        evidenceTypes: version.evidenceTypes,
        useWhen: version.useWhen,
        avoidWhen: version.avoidWhen,
        carries: version.carries,
        family: version.family,
        slots: version.slots,
        variants: version.variants,
        beats: version.beats,
        sample: version.sample,
        reviewRun: version.reviewRun,
        notes: version.notes,
        activeRunId: storedVersion.activeRunId,
        retryCount: version.retryCount,
        failedTask: version.failedTask,
        failedError: version.failedError,
        createdAt: version.createdAt,
        updatedAt: version.updatedAt,
      });

      if (run) {
        return {
          move,
          version: storedVersion,
          startInput: run.startInput,
          queuedEvent: { runId: run.runId, seq: 1 as const, type: 'queued' as const },
        };
      }

      return { move, version: storedVersion };
    });
  }

  async beginBuildVersion(
    versionId: string,
    intent: { runId: string; traceId: string; notes?: string; startInput: PlaybookMoveStartInput },
    now: Date,
  ): Promise<{ move: PlaybookMove; version: PlaybookMoveVersion; startInput: PlaybookMoveStartInput; queuedEvent: { runId: string; seq: 1; type: 'queued' } }> {
    return this.db.transaction(async (tx) => {
      // The parent move is locked FOR UPDATE before anything is decided: two concurrent builds of
      // different idle versions of one move serialize here, so at most one enters building
      // (REQ-playbook-017 M1, N6). The version's move id is looked up only to address that row;
      // every decision below is taken from the rows locked in this transaction.
      const locateRows = await tx
        .select({ moveId: playbookMoveVersionsTable.moveId })
        .from(playbookMoveVersionsTable)
        .where(eq(playbookMoveVersionsTable.id, versionId))
        .limit(1);

      const located = locateRows[0];
      if (!located) {
        throw new MoveVersionNotFoundError(versionId);
      }

      const moveRows = await tx
        .select()
        .from(playbookMovesTable)
        .where(eq(playbookMovesTable.id, located.moveId))
        .for('update')
        .limit(1);

      if (moveRows.length === 0) {
        throw new MoveNotFoundError(located.moveId);
      }

      // Lock the version under the parent move's lock.
      const versionRows = await tx
        .select()
        .from(playbookMoveVersionsTable)
        .where(eq(playbookMoveVersionsTable.id, versionId))
        .for('update')
        .limit(1);

      const versionRow = versionRows[0];
      if (!versionRow) {
        throw new MoveVersionNotFoundError(versionId);
      }

      const version = mapVersionRow(versionRow);
      if (version.status !== 'proposed') {
        throw new PlaybookConflictError('Only proposed move versions can be built');
      }
      if (version.buildStatus !== 'idle' && version.buildStatus !== 'failed') {
        throw new PlaybookConflictError('Move version must be idle or failed to build');
      }

      // Check no other version of this move is building, under the parent move's lock.
      const buildingRows = await tx
        .select({ id: playbookMoveVersionsTable.id })
        .from(playbookMoveVersionsTable)
        .where(
          and(
            eq(playbookMoveVersionsTable.moveId, version.moveId),
            eq(playbookMoveVersionsTable.buildStatus, 'building'),
          ),
        )
        .limit(1);

      if (buildingRows.length > 0) {
        throw new PlaybookConflictError('Another version of this move is already building');
      }

      // A fresh build starts a NEW checkpoint thread: the version's stored thread is this build
      // run, set in the same transaction so a later approve or retry never targets a stale
      // failed build's thread (REQ-playbook-020 M5, N5; only a retry keeps the build's thread).
      const threadId = intent.runId;

      // Create run + queued event with startInput
      await tx.insert(runsTable).values({
        id: intent.runId,
        kind: 'playbook-move',
        moveId: version.moveId,
        status: 'queued',
        prompt: `playbook-move:${version.moveId}:v${version.versionNumber}`, // will be updated with actual key
        createdAt: now,
        updatedAt: now,
      } satisfies NewRunRow);

      await tx.insert(runEventsTable).values({
        runId: intent.runId,
        seq: 1,
        type: 'queued',
        payload: { startInput: intent.startInput },
        traceId: intent.traceId,
        ts: now,
      } satisfies NewRunEventRow);

      // Update version to building
      const updated = await tx
        .update(playbookMoveVersionsTable)
        .set({
          buildStatus: 'building',
          reviewRun: null,
          activeRunId: intent.runId,
          threadId,
          failedTask: null,
          failedError: null,
          notes: intent.notes ?? version.notes,
          updatedAt: now,
        })
        .where(eq(playbookMoveVersionsTable.id, versionId))
        .returning();

      // The move row was already locked (and read) at the top of this transaction.
      return {
        move: mapMoveRow(moveRows[0]!),
        version: mapVersionRow(updated[0]!),
        startInput: intent.startInput,
        queuedEvent: { runId: intent.runId, seq: 1, type: 'queued' },
      };
    });
  }

  async beginReviseMove(
    moveId: string,
    intent: { versionId: string; runId: string; traceId: string; notes: string; startInput: PlaybookMoveStartInput },
    now: Date,
  ): Promise<{ move: PlaybookMove; version: PlaybookMoveVersion; startInput: PlaybookMoveStartInput; queuedEvent: { runId: string; seq: 1; type: 'queued' } }> {
    return this.db.transaction(async (tx) => {
      // Lock the parent move
      // Lock parent move first (FOR UPDATE) to prevent concurrent reviseMove
      const moveRows = await tx
        .select()
        .from(playbookMovesTable)
        .where(eq(playbookMovesTable.id, moveId))
        .for('update')
        .limit(1);

      const moveRow = moveRows[0];
      if (!moveRow) {
        throw new MoveNotFoundError(moveId);
      }

      // Check no version is building (under the move lock)
      const buildingRows = await tx
        .select({ id: playbookMoveVersionsTable.id })
        .from(playbookMoveVersionsTable)
        .where(
          and(
            eq(playbookMoveVersionsTable.moveId, moveId),
            eq(playbookMoveVersionsTable.buildStatus, 'building'),
          ),
        )
        .limit(1);

      if (buildingRows.length > 0) {
        throw new PlaybookConflictError('A version of this move is already building');
      }

      // Get the latest version to copy spec from
      const versionRows = await tx
        .select()
        .from(playbookMoveVersionsTable)
        .where(eq(playbookMoveVersionsTable.moveId, moveId))
        .orderBy(desc(playbookMoveVersionsTable.versionNumber))
        .limit(1);

      const baseVersionRow = versionRows[0];
      if (!baseVersionRow) {
        throw new PlaybookConflictError('Move has no versions to revise');
      }
      const baseVersion = mapVersionRow(baseVersionRow);

      const nextVersionNumber = baseVersion.versionNumber + 1;

      // Create run + queued event with startInput FIRST (FK constraint)
      await tx.insert(runsTable).values({
        id: intent.runId,
        kind: 'playbook-move',
        moveId,
        status: 'queued',
        prompt: `playbook-move:${moveRow.key}:v${nextVersionNumber}`,
        createdAt: now,
        updatedAt: now,
      } satisfies NewRunRow);

      await tx.insert(runEventsTable).values({
        runId: intent.runId,
        seq: 1,
        type: 'queued',
        payload: { startInput: intent.startInput },
        traceId: intent.traceId,
        ts: now,
      } satisfies NewRunEventRow);

      // Create new version (v(n+1)) as proposed + building
      const newVersion: PlaybookMoveVersion = {
        id: intent.versionId,
        moveId,
        versionNumber: nextVersionNumber,
        status: 'proposed',
        buildStatus: 'building',
        intent: baseVersion.intent,
        evidenceTypes: [...baseVersion.evidenceTypes],
        useWhen: baseVersion.useWhen,
        avoidWhen: baseVersion.avoidWhen,
        carries: baseVersion.carries,
        family: baseVersion.family,
        slots: baseVersion.slots.map((s) => ({ ...s })),
        variants: [...baseVersion.variants],
        beats: baseVersion.beats.map((b) => ({ ...b })),
        sample: null,
        reviewRun: null,
        notes: intent.notes,
        activeRunId: intent.runId,
        // v(n+1) starts its own checkpoint thread with its first build run (REQ-playbook-020 M5).
        threadId: intent.runId,
        retryCount: 0,
        failedTask: null,
        failedError: null,
        createdAt: now,
        updatedAt: now,
      };

      await tx.insert(playbookMoveVersionsTable).values({
        id: newVersion.id,
        moveId: newVersion.moveId,
        versionNumber: newVersion.versionNumber,
        status: newVersion.status,
        buildStatus: newVersion.buildStatus,
        intent: newVersion.intent,
        evidenceTypes: newVersion.evidenceTypes,
        useWhen: newVersion.useWhen,
        avoidWhen: newVersion.avoidWhen,
        carries: newVersion.carries,
        family: newVersion.family,
        slots: newVersion.slots,
        variants: newVersion.variants,
        beats: newVersion.beats,
        sample: newVersion.sample,
        reviewRun: newVersion.reviewRun,
        notes: newVersion.notes,
        activeRunId: newVersion.activeRunId,
        threadId: newVersion.threadId,
        retryCount: newVersion.retryCount,
        failedTask: newVersion.failedTask,
        failedError: newVersion.failedError,
        createdAt: newVersion.createdAt,
        updatedAt: newVersion.updatedAt,
      });

      return {
        move: mapMoveRow(moveRow),
        version: newVersion,
        startInput: intent.startInput,
        queuedEvent: { runId: intent.runId, seq: 1, type: 'queued' },
      };
    });
  }

  async approveVersion(
    versionId: string,
    now: Date,
  ): Promise<{ version: PlaybookMoveVersion; runId: string | null; threadId: string | null }> {
    return this.db.transaction(async (tx) => {
      const versionRows = await tx
        .select()
        .from(playbookMoveVersionsTable)
        .where(eq(playbookMoveVersionsTable.id, versionId))
        .for('update')
        .limit(1);

      const versionRow = versionRows[0];
      if (!versionRow) {
        throw new MoveVersionNotFoundError(versionId);
      }
      const version = mapVersionRow(versionRow);

      if (version.status !== 'proposed') {
        throw new PlaybookConflictError('Only proposed move versions can be approved');
      }
      if (version.buildStatus !== 'ready') {
        throw new PlaybookConflictError('Move version must be ready before approval');
      }
      if (!version.reviewRun || !version.reviewRun.passed) {
        throw new PlaybookConflictError('Move version must pass the checklist before approval');
      }

      if (version.activeRunId) {
        // Pausing version: assert run is awaiting_approval
        const runRows = await tx
          .select({ status: runsTable.status })
          .from(runsTable)
          .where(eq(runsTable.id, version.activeRunId))
          .for('update')
          .limit(1);

        const runStatus = runRows[0]?.status;
        if (runStatus !== 'awaiting_approval') {
          throw new PlaybookConflictError('No paused run to approve for this version');
        }

        // Enter approving state: proposed + building
        const updated = await tx
          .update(playbookMoveVersionsTable)
          .set({
            buildStatus: 'building',
            failedTask: null,
            failedError: null,
            updatedAt: now,
          })
          .where(eq(playbookMoveVersionsTable.id, versionId))
          .returning();

        return {
          version: mapVersionRow(updated[0]!),
          runId: version.activeRunId,
          // The resume job carries the version's stored checkpoint thread, never the newest
          // retry run's id (REQ-playbook-020 M5, N4).
          threadId: version.threadId ?? version.activeRunId,
        };
      }

      // Seeded ready version without active run: approve directly
      const updated = await tx
        .update(playbookMoveVersionsTable)
        .set({
          status: 'approved',
          buildStatus: 'ready',
          failedTask: null,
          failedError: null,
          updatedAt: now,
        })
        .where(eq(playbookMoveVersionsTable.id, versionId))
        .returning();

      return {
        version: mapVersionRow(updated[0]!),
        runId: null,
        threadId: null,
      };
    });
  }

  async rejectVersion(
    versionId: string,
    intent: { note?: string },
    now: Date,
  ): Promise<{ version: PlaybookMoveVersion; cancelledEvent: { runId: string; seq: number; type: 'cancelled' } | null }> {
    return this.db.transaction(async (tx) => {
      const versionRows = await tx
        .select()
        .from(playbookMoveVersionsTable)
        .where(eq(playbookMoveVersionsTable.id, versionId))
        .for('update')
        .limit(1);

      const versionRow = versionRows[0];
      if (!versionRow) {
        throw new MoveVersionNotFoundError(versionId);
      }
      const version = mapVersionRow(versionRow);

      if (version.status !== 'proposed') {
        throw new PlaybookConflictError('Only proposed move versions can be rejected');
      }

      let cancelledEvent: { runId: string; seq: number; type: 'cancelled' } | null = null;

      if (version.activeRunId) {
        const runRows = await tx
          .select({ status: runsTable.status })
          .from(runsTable)
          .where(eq(runsTable.id, version.activeRunId))
          .for('update')
          .limit(1);

        const runStatus = runRows[0]?.status;
        if (runStatus && !TERMINAL_RUN_STATUSES.has(runStatus)) {
          // Cancel the run
          const seqRows = await tx
            .select({ next: sql<number>`coalesce(max(${runEventsTable.seq}), 0)::int + 1` })
            .from(runEventsTable)
            .where(eq(runEventsTable.runId, version.activeRunId));

          const seq = Number(seqRows[0]?.next ?? 1);

          const traceRows = await tx
            .select({ traceId: runEventsTable.traceId })
            .from(runEventsTable)
            .where(eq(runEventsTable.runId, version.activeRunId))
            .orderBy(desc(runEventsTable.seq))
            .limit(1);
          const traceId = traceRows[0]?.traceId ?? 'trace';

          await tx.insert(runEventsTable).values({
            runId: version.activeRunId,
            seq,
            type: 'cancelled',
            payload: { reason: intent.note ?? 'Move version rejected by owner' },
            traceId,
            ts: now,
          });

          await tx
            .update(runsTable)
            .set({ status: 'cancelled', updatedAt: now })
            .where(eq(runsTable.id, version.activeRunId));

          cancelledEvent = { runId: version.activeRunId, seq, type: 'cancelled' };
        }
      }

      const updated = await tx
        .update(playbookMoveVersionsTable)
        .set({
          status: 'rejected',
          buildStatus: 'idle',
          failedTask: null,
          failedError: null,
          notes: intent.note ?? version.notes,
          updatedAt: now,
        })
        .where(eq(playbookMoveVersionsTable.id, versionId))
        .returning();

      return {
        version: mapVersionRow(updated[0]!),
        cancelledEvent,
      };
    });
  }

  async beginRetryMoveBuild(
    versionId: string,
    intent: { runId: string; traceId: string; startInput: PlaybookMoveStartInput },
    now: Date,
  ): Promise<{ version: PlaybookMoveVersion; failedTask: string; threadId: string; retryCount: number; startInput: PlaybookMoveStartInput; queuedEvent: { runId: string; seq: 1; type: 'queued' } }> {
    return this.db.transaction(async (tx) => {
      // The parent move is locked FOR UPDATE before anything is decided: two concurrent retries
      // of one move serialize here, so at most one enters building (REQ-playbook-017 M1, N6).
      const locateRows = await tx
        .select({ moveId: playbookMoveVersionsTable.moveId })
        .from(playbookMoveVersionsTable)
        .where(eq(playbookMoveVersionsTable.id, versionId))
        .limit(1);

      const located = locateRows[0];
      if (!located) {
        throw new MoveVersionNotFoundError(versionId);
      }

      const moveRows = await tx
        .select({ id: playbookMovesTable.id })
        .from(playbookMovesTable)
        .where(eq(playbookMovesTable.id, located.moveId))
        .for('update')
        .limit(1);

      if (moveRows.length === 0) {
        throw new MoveNotFoundError(located.moveId);
      }

      const versionRows = await tx
        .select()
        .from(playbookMoveVersionsTable)
        .where(eq(playbookMoveVersionsTable.id, versionId))
        .for('update')
        .limit(1);

      const versionRow = versionRows[0];
      if (!versionRow) {
        throw new MoveVersionNotFoundError(versionId);
      }
      const version = mapVersionRow(versionRow);

      if (version.status !== 'proposed') {
        throw new PlaybookConflictError('Only proposed move versions can be retried');
      }
      if (version.buildStatus !== 'failed') {
        throw new PlaybookConflictError('Move version is not in a failed state');
      }
      if (!version.activeRunId || !version.failedTask) {
        throw new PlaybookConflictError('Move version has no failed task to retry');
      }

      // Check no other version of this move is building, under the parent move's lock.
      const buildingRows = await tx
        .select({ id: playbookMoveVersionsTable.id })
        .from(playbookMoveVersionsTable)
        .where(
          and(
            eq(playbookMoveVersionsTable.moveId, version.moveId),
            eq(playbookMoveVersionsTable.buildStatus, 'building'),
          ),
        )
        .limit(1);

      if (buildingRows.length > 0) {
        throw new PlaybookConflictError('Another version of this move is already building');
      }

      // Check checklist-exhausted failure
      const checklistExhausted =
        version.failedTask === 'playbook.move.review' &&
        version.reviewRun !== null &&
        version.reviewRun.passed === false &&
        version.reviewRun.rounds.length > 0;
      if (checklistExhausted) {
        throw new PlaybookConflictError('Checklist exhausted after review rounds; revise the move with notes instead of retrying');
      }

      const nextRetryCount = version.retryCount + 1;
      // The retry run is a NEW run on the version's stored checkpoint thread, which the current
      // build attempt set and a retry never changes; the failed run keeps its terminal event as
      // its last event (REQ-playbook-016 N3, REQ-playbook-020 M5).
      const threadId = version.threadId ?? version.activeRunId;

      // The retry inherits the failed attempt's start input from its committed seq-1 `queued`
      // event, read under this transaction's lock (REQ-playbook-019 M2). The caller's copy is
      // only a fallback for a run whose queued event is gone.
      const previousQueued = await tx
        .select({ payload: runEventsTable.payload })
        .from(runEventsTable)
        .where(and(eq(runEventsTable.runId, threadId), eq(runEventsTable.seq, 1)))
        .limit(1);
      const inherited = (previousQueued[0]?.payload as { startInput?: PlaybookMoveStartInput } | undefined)
        ?.startInput;
      const startInput = inherited ?? intent.startInput;

      await tx.insert(runsTable).values({
        id: intent.runId,
        kind: 'playbook-move',
        moveId: version.moveId,
        status: 'queued',
        prompt: `playbook-move:retry:${version.id}:v${version.versionNumber}:${nextRetryCount}`,
        createdAt: now,
        updatedAt: now,
      } satisfies NewRunRow);

      await tx.insert(runEventsTable).values({
        runId: intent.runId,
        seq: 1,
        type: 'queued',
        payload: { startInput },
        traceId: intent.traceId,
        ts: now,
      } satisfies NewRunEventRow);

      const updated = await tx
        .update(playbookMoveVersionsTable)
        .set({
          buildStatus: 'building',
          failedTask: null,
          failedError: null,
          retryCount: nextRetryCount,
          activeRunId: intent.runId,
          threadId,
          updatedAt: now,
        })
        .where(eq(playbookMoveVersionsTable.id, versionId))
        .returning();

      return {
        version: mapVersionRow(updated[0]!),
        failedTask: version.failedTask,
        threadId,
        retryCount: nextRetryCount,
        startInput,
        queuedEvent: { runId: intent.runId, seq: 1, type: 'queued' },
      };
    });
  }

  async failQueuedRun(
    versionId: string,
    runId: string,
    failedTask: string,
    failedError: string,
    now: Date,
  ): Promise<{ runId: string; seq: number; type: 'failed' } | null> {
    return this.db.transaction(async (tx) => {
      // Compare-and-set on version: active_run_id = runId AND build_status = 'building'
      const versionRows = await tx
        .select()
        .from(playbookMoveVersionsTable)
        .where(
          and(
            eq(playbookMoveVersionsTable.id, versionId),
            eq(playbookMoveVersionsTable.activeRunId, runId),
            eq(playbookMoveVersionsTable.buildStatus, 'building'),
          ),
        )
        .for('update')
        .limit(1);

      const versionRow = versionRows[0];
      if (!versionRow) {
        return null; // Superseded
      }

      // Check run is not terminal
      const runRows = await tx
        .select({ status: runsTable.status })
        .from(runsTable)
        .where(eq(runsTable.id, runId))
        .for('update')
        .limit(1);

      const runStatus = runRows[0]?.status;
      if (!runStatus || TERMINAL_RUN_STATUSES.has(runStatus)) {
        return null; // Superseded
      }

      const seqRows = await tx
        .select({ next: sql<number>`coalesce(max(${runEventsTable.seq}), 0)::int + 1` })
        .from(runEventsTable)
        .where(eq(runEventsTable.runId, runId));
      const seq = Number(seqRows[0]?.next ?? 1);

      const traceRows = await tx
        .select({ traceId: runEventsTable.traceId })
        .from(runEventsTable)
        .where(eq(runEventsTable.runId, runId))
        .orderBy(desc(runEventsTable.seq))
        .limit(1);
      const traceId = traceRows[0]?.traceId ?? 'trace';

      await tx.insert(runEventsTable).values({
        runId,
        seq,
        type: 'failed',
        payload: { error: failedError, failedTask },
        traceId,
        ts: now,
      });

      await tx
        .update(runsTable)
        .set({ status: 'failed', updatedAt: now })
        .where(eq(runsTable.id, runId));

      await tx
        .update(playbookMoveVersionsTable)
        .set({
          buildStatus: 'failed',
          failedTask,
          failedError,
          updatedAt: now,
        })
        .where(eq(playbookMoveVersionsTable.id, versionId));

      return { runId, seq, type: 'failed' };
    });
  }

  async revertApprove(
    versionId: string,
    runId: string,
    now: Date,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const versionRows = await tx
        .select()
        .from(playbookMoveVersionsTable)
        .where(
          and(
            eq(playbookMoveVersionsTable.id, versionId),
            eq(playbookMoveVersionsTable.activeRunId, runId),
            eq(playbookMoveVersionsTable.buildStatus, 'building'),
          ),
        )
        .for('update')
        .limit(1);

      const versionRow = versionRows[0];
      if (!versionRow) {
        return; // Superseded
      }

      await tx
        .update(playbookMoveVersionsTable)
        .set({
          buildStatus: 'ready',
          updatedAt: now,
        })
        .where(eq(playbookMoveVersionsTable.id, versionId));
    });
  }

  async createMoveUse(use: PlaybookMoveUse): Promise<void> {
    await this.db.transaction(async (tx) => {
      // Lock target version FOR SHARE and assert not rejected
      const versionRows = await tx
        .select()
        .from(playbookMoveVersionsTable)
        .where(eq(playbookMoveVersionsTable.id, use.moveVersionId))
        .for('share')
        .limit(1);

      const versionRow = versionRows[0];
      if (!versionRow) {
        throw new MoveVersionNotFoundError(use.moveVersionId);
      }
      const version = mapVersionRow(versionRow);

      if (version.status === 'rejected') {
        throw new PlaybookConflictError('Cannot create a move use for a rejected move version');
      }

      // Re-validate against the row the FOR SHARE lock holds, so a concurrent edit that removed
      // the variant/slot/beat the use names cannot slip between a pre-lock read and this insert
      // (REQ-playbook-017 M1, REQ-playbook-004 M1).
      validateMoveUse(version, use);

      await tx.insert(playbookMoveUsesTable).values({
        id: use.id,
        moveVersionId: use.moveVersionId,
        cutRef: use.cutRef,
        episodeId: use.episodeId,
        variant: use.variant,
        fills: use.fills,
        anchors: use.anchors,
        createdAt: use.createdAt,
        updatedAt: use.updatedAt,
      });
    });
  }

  async listMoveUsesByVersion(versionId: string): Promise<PlaybookMoveUse[]> {
    const rows = await this.db
      .select()
      .from(playbookMoveUsesTable)
      .where(eq(playbookMoveUsesTable.moveVersionId, versionId))
      .orderBy(desc(playbookMoveUsesTable.createdAt));

    return rows.map(mapMoveUseRow);
  }
}