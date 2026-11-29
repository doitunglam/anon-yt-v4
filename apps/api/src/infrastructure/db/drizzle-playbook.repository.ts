import {
  MoveBuildStatusSchema,
  MoveCarriesSchema,
  MoveFamilySchema,
  MoveVersionStatusSchema,
} from '@aio/contract';
import { asc, desc, eq } from 'drizzle-orm';
import type {
  PlaybookMove,
  PlaybookMoveUse,
  PlaybookMoveVersion,
  PlaybookMoveWithVersions,
} from '../../domain/playbook.js';
import type { PlaybookRepository } from '../../domain/ports.js';
import type { AppDatabase } from './client.js';
import {
  playbookMovesTable,
  playbookMoveUsesTable,
  playbookMoveVersionsTable,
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

  async createMoveWithVersion(move: PlaybookMove, version: PlaybookMoveVersion): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.insert(playbookMovesTable).values({
        id: move.id,
        key: move.key,
        name: move.name,
        createdAt: move.createdAt,
        updatedAt: move.updatedAt,
      });

      await tx.insert(playbookMoveVersionsTable).values({
        id: version.id,
        moveId: version.moveId,
        versionNumber: version.versionNumber,
        status: version.status,
        buildStatus: version.buildStatus,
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
        activeRunId: version.activeRunId,
        retryCount: version.retryCount,
        failedTask: version.failedTask,
        failedError: version.failedError,
        createdAt: version.createdAt,
        updatedAt: version.updatedAt,
      });
    });
  }

  async createVersion(version: PlaybookMoveVersion): Promise<void> {
    await this.db.insert(playbookMoveVersionsTable).values({
      id: version.id,
      moveId: version.moveId,
      versionNumber: version.versionNumber,
      status: version.status,
      buildStatus: version.buildStatus,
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
      activeRunId: version.activeRunId,
      retryCount: version.retryCount,
      failedTask: version.failedTask,
      failedError: version.failedError,
      createdAt: version.createdAt,
      updatedAt: version.updatedAt,
    });
  }

  async updateVersion(version: PlaybookMoveVersion): Promise<void> {
    await this.db
      .update(playbookMoveVersionsTable)
      .set({
        status: version.status,
        buildStatus: version.buildStatus,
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
        activeRunId: version.activeRunId,
        retryCount: version.retryCount,
        failedTask: version.failedTask,
        failedError: version.failedError,
        updatedAt: version.updatedAt,
      })
      .where(eq(playbookMoveVersionsTable.id, version.id));
  }

  async createMoveUse(use: PlaybookMoveUse): Promise<void> {
    await this.db.insert(playbookMoveUsesTable).values({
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
