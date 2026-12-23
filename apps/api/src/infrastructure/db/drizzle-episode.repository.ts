import type { AgentEvent, EpisodeStartInput } from '@aio/agent-events';
import type {
  Cut,
  EpisodeCompositionProps,
  EpisodeDetail,
  EpisodeOutput,
  EpisodeOutputStatus,
  EpisodeStepId,
  EpisodeStepState,
  EpisodeStepView,
  ProductionSettings,
} from '@aio/contract';
import type { FieldDefinition, OutputPlan } from '@aio/contract';
import { buildEpisodeCompositionProps } from '@aio/video';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { validateOutputPlan } from '../../domain/output-kinds.js';
import {
  EPISODE_STEP_ORDER,
  EpisodeConflictError,
  EpisodeNotFoundError,
  EpisodeValidationError,
  computeLinePosition,
  type EpisodePendingAction,
  type EpisodeStatus,
} from '../../domain/episode.js';
import type { EpisodeRepository, ProductionSettingsRepository } from '../../domain/ports.js';
import type { AppDatabase } from './client.js';
import {
  channelsTable,
  cutsTable,
  episodeOutputsTable,
  episodeStepsTable,
  episodesTable,
  playbookMoveUsesTable,
  playbookMoveVersionsTable,
  productionSettingsTable,
  runEventsTable,
  runsTable,
  seriesTable,
  type ChannelRow,
  type EpisodeOutputRow,
  type EpisodeRow,
  type EpisodeStepRow,
  type NewRunRow,
  type ProductionSettingsRow,
  type SeriesRow,
} from './schema.js';

const TERMINAL_RUN_STATUSES = new Set(['completed', 'failed', 'cancelled']);

function extractPayload(event: AgentEvent): Record<string, unknown> {
  const record: Record<string, unknown> = { ...event };
  delete record.runId;
  delete record.seq;
  delete record.type;
  delete record.traceId;
  delete record.ts;
  return record;
}

type Tx = Parameters<Parameters<AppDatabase['transaction']>[0]>[0];

interface LockedEpisode {
  row: EpisodeRow;
  pendingAction: EpisodePendingAction | null;
  steps: EpisodeStepRow[];
  outputs: EpisodeOutputRow[];
  cuts: Array<typeof cutsTable.$inferSelect>;
}

export class DrizzleEpisodeRepository implements EpisodeRepository {
  constructor(private readonly db: AppDatabase) {}

  // --- reads ---------------------------------------------------------------

  async getDetail(episodeId: string): Promise<EpisodeDetail | null> {
    const episodeRows = await this.db
      .select()
      .from(episodesTable)
      .where(eq(episodesTable.id, episodeId));
    const row = episodeRows[0];
    if (!row) return null;

    const [stepRows, outputRows, cutRows, seriesRows, waitingRows] = await Promise.all([
      this.db.select().from(episodeStepsTable).where(eq(episodeStepsTable.episodeId, episodeId)),
      this.db
        .select()
        .from(episodeOutputsTable)
        .where(eq(episodeOutputsTable.episodeId, episodeId))
        .orderBy(asc(episodeOutputsTable.createdAt), asc(episodeOutputsTable.id)),
      this.db
        .select()
        .from(cutsTable)
        .where(eq(cutsTable.episodeId, episodeId))
        .orderBy(asc(cutsTable.chapterOrder), asc(cutsTable.order)),
      this.db.select().from(seriesTable).where(eq(seriesTable.id, row.seriesId)),
      this.db
        .select({ id: episodesTable.id, requestedAt: episodesTable.requestedAt })
        .from(episodesTable)
        .where(eq(episodesTable.status, 'waiting')),
    ]);

    const series = seriesRows[0];
    const linePosition = computeLinePosition(
      waitingRows.map((w) => ({ id: w.id, requestedAt: w.requestedAt ?? null })),
      episodeId,
    );

    return this.toDetail(row, stepRows, outputRows, cutRows, series ?? null, linePosition);
  }

  async getCompositionProps(episodeId: string): Promise<EpisodeCompositionProps | null> {
    const cutRenderOutput = await this.db
      .select()
      .from(episodeOutputsTable)
      .where(
        and(
          eq(episodeOutputsTable.episodeId, episodeId),
          eq(episodeOutputsTable.kind, 'cut-renders'),
        ),
      );
    const renders = cutRenderOutput[0];
    if (!renders || renders.status === 'failed' || renders.status === 'skipped') return null;
    const content = renders.content as {
      cuts?: Array<{ cutId: string; startFrame: number; durationFrames: number }>;
    } | null;
    if (!content?.cuts?.length) return null;

    const cutRows = await this.db
      .select()
      .from(cutsTable)
      .where(eq(cutsTable.episodeId, episodeId))
      .orderBy(asc(cutsTable.chapterOrder), asc(cutsTable.order));
    const cutById = new Map(cutRows.map((c) => [c.id, c]));

    const versionIds = cutRows
      .map((c) => c.moveVersionId)
      .filter((v): v is string => typeof v === 'string');
    const useIds = cutRows
      .map((c) => c.moveUseId)
      .filter((v): v is string => typeof v === 'string');

    const [versionRows, useRows, voiceOverOutput] = await Promise.all([
      versionIds.length
        ? this.db
            .select()
            .from(playbookMoveVersionsTable)
            .where(inArray(playbookMoveVersionsTable.id, versionIds))
        : Promise.resolve([]),
      useIds.length
        ? this.db
            .select()
            .from(playbookMoveUsesTable)
            .where(inArray(playbookMoveUsesTable.id, useIds))
        : Promise.resolve([]),
      this.db
        .select()
        .from(episodeOutputsTable)
        .where(
          and(
            eq(episodeOutputsTable.episodeId, episodeId),
            eq(episodeOutputsTable.kind, 'voice-over'),
          ),
        ),
    ]);

    const versionById = new Map(versionRows.map((v) => [v.id, v]));
    const useById = new Map(useRows.map((u) => [u.id, u]));

    const narration = (voiceOverOutput[0]?.content as {
      chapters?: Array<{
        chapterOrder: number;
        audioRef: string | null;
        durationSec: number;
        words: Array<{ text: string; startSec: number; endSec: number }>;
      }>;
    } | null) ?? { chapters: [] };

    // One shared pure builder for the Player and the draft render (REQ-video-016 M1): the
    // chapters' frames come from the narration and the cuts' frames from `cut-renders`.
    const chapters = (narration.chapters ?? []).map((ch) => ({
      order: ch.chapterOrder,
      audioRef: ch.audioRef,
      durationSec: ch.durationSec,
      words: ch.words.map((w) => ({ text: w.text, startSec: w.startSec, endSec: w.endSec })),
    }));

    const compositionCuts = content.cuts.map((rendered) => {
      const cut = cutById.get(rendered.cutId);
      const version = cut?.moveVersionId ? versionById.get(cut.moveVersionId) : undefined;
      const use = cut?.moveUseId ? useById.get(cut.moveUseId) : undefined;
      return {
        cutId: rendered.cutId,
        chapterOrder: cut?.chapterOrder ?? 1,
        order: cut?.order ?? 0,
        startSec: cut ? Number(cut.startSec) : 0,
        endSec: cut ? Number(cut.endSec) : 0,
        version: {
          slots: (version?.slots ??
            []) as EpisodeCompositionProps['cuts'][number]['version']['slots'],
          variants: version?.variants ?? ['default'],
          beats: (version?.beats ??
            []) as EpisodeCompositionProps['cuts'][number]['version']['beats'],
        },
        use: {
          variant: use?.variant ?? 'default',
          fills: (use?.fills ?? []) as EpisodeCompositionProps['cuts'][number]['use']['fills'],
          anchors: (use?.anchors ??
            []) as EpisodeCompositionProps['cuts'][number]['use']['anchors'],
        },
      };
    });

    return buildEpisodeCompositionProps({
      chapters,
      cuts: compositionCuts,
      cutRenders: content.cuts,
    });
  }

  // --- owner writes --------------------------------------------------------

  async beginProduce(
    episodeId: string,
    ids: { runId: string; traceId: string },
    now: Date,
  ): Promise<{
    episode: EpisodeDetail;
    runId: string;
    startInput: EpisodeStartInput;
    queuedEvent: AgentEvent;
  }> {
    return this.db.transaction(async (tx) => {
      const locked = await this.lockEpisode(tx, episodeId);
      const status = locked.row.status as EpisodeStatus;
      if (status !== 'planned' && status !== 'cancelled') {
        throw new EpisodeConflictError(
          `Episode ${episodeId} cannot be produced from status ${status}`,
        );
      }

      const series = await this.lockSeries(tx, locked.row.seriesId);
      const channel = await this.lockChannel(tx, locked.row.channelId);
      if ((series.planStatus as string) !== 'approved') {
        throw new EpisodeConflictError('Series plan must be approved before producing');
      }
      const refusal = this.planRefusal(channel);
      if (refusal !== null) {
        throw new EpisodeValidationError(refusal);
      }

      const startInput = this.buildStartInput(locked.row, channel, 'investigation', null);
      const queuedEvent = await this.insertRun(tx, {
        runId: ids.runId,
        traceId: ids.traceId,
        episodeId,
        now,
        startInput,
      });

      await tx
        .update(episodeStepsTable)
        .set({ state: 'waiting', round: 0, startedAt: null, finishedAt: null, updatedAt: now })
        .where(eq(episodeStepsTable.episodeId, episodeId));
      await tx.delete(episodeOutputsTable).where(eq(episodeOutputsTable.episodeId, episodeId));
      await tx.delete(cutsTable).where(eq(cutsTable.episodeId, episodeId));
      await this.ensureStepRows(tx, episodeId, now);

      const updated = await tx
        .update(episodesTable)
        .set({
          status: 'waiting',
          activeRunId: ids.runId,
          threadId: ids.runId,
          currentStep: 'investigation',
          requestedAt: now,
          pendingAction: { kind: 'start' },
          failedTask: null,
          failedError: null,
          checklistExhausted: false,
          retryCount: 0,
          updatedAt: now,
        })
        .where(eq(episodesTable.id, episodeId))
        .returning();

      return {
        episode: await this.detailWithin(tx, updated[0]!),
        runId: ids.runId,
        startInput,
        queuedEvent,
      };
    });
  }

  async approveOutput(
    episodeId: string,
    outputId: string,
    input: { note?: string },
    now: Date,
  ): Promise<{ episode: EpisodeDetail; releasedGate: boolean }> {
    return this.db.transaction(async (tx) => {
      const locked = await this.lockEpisode(tx, episodeId);
      const status = locked.row.status as EpisodeStatus;
      if (status === 'planned' || status === 'failed' || status === 'cancelled') {
        throw new EpisodeConflictError(
          `Cannot approve output while episode ${episodeId} is ${status}`,
        );
      }
      const output = locked.outputs.find((o) => o.id === outputId);
      if (!output) {
        throw new EpisodeNotFoundError(`Output ${outputId} not found`);
      }
      if (output.status !== 'proposed') {
        throw new EpisodeConflictError(`Output ${outputId} is ${output.status}, expected proposed`);
      }

      await tx
        .update(episodeOutputsTable)
        .set({
          status: 'approved',
          approvedBy: 'owner',
          note: input.note ?? output.note ?? null,
          updatedAt: now,
        })
        .where(eq(episodeOutputsTable.id, outputId));

      let releasedGate = false;
      let nextRow = locked.row;
      const heldStep = locked.steps.find((s) => s.step === output.step && s.state === 'held');
      if (status === 'held' && heldStep) {
        const remaining = locked.outputs.filter(
          (o) =>
            o.step === output.step &&
            o.approver === 'owner' &&
            o.status === 'proposed' &&
            o.id !== outputId,
        );
        if (remaining.length === 0) {
          const updated = await tx
            .update(episodesTable)
            .set({ status: 'waiting', pendingAction: { kind: 'resume' }, updatedAt: now })
            .where(eq(episodesTable.id, episodeId))
            .returning();
          // The returned detail must show the state this write committed, never the pre-lock read
          // (REQ-video-019 M1, S11).
          const row = updated[0];
          if (row) nextRow = row;
          await tx
            .update(episodeStepsTable)
            .set({ state: 'waiting', updatedAt: now })
            .where(
              and(
                eq(episodeStepsTable.episodeId, episodeId),
                eq(episodeStepsTable.step, output.step),
              ),
            );
          releasedGate = true;
        }
      }

      return {
        episode: await this.detailWithin(tx, nextRow),
        releasedGate,
      };
    });
  }

  async beginRework(
    episodeId: string,
    input: { step: EpisodeStepId; notes: string; runId: string; traceId: string },
    now: Date,
  ): Promise<{
    episode: EpisodeDetail;
    runId: string;
    startInput: EpisodeStartInput;
    queuedEvent: AgentEvent;
    cancelledEvent: AgentEvent | null;
  }> {
    return this.db.transaction(async (tx) => {
      const locked = await this.lockEpisode(tx, episodeId);
      const status = locked.row.status as EpisodeStatus;
      if (status === 'producing' || status === 'waiting') {
        throw new EpisodeConflictError('Episode is busy');
      }
      if (input.step === ('topic' as EpisodeStepId)) {
        throw new EpisodeValidationError('Cannot rework the series plan step');
      }
      const stepIdx = EPISODE_STEP_ORDER.indexOf(input.step);
      if (stepIdx === -1) {
        throw new EpisodeValidationError('Invalid rework step');
      }
      const target = locked.steps.find((s) => s.step === input.step);
      if (!target || target.state === 'waiting' || target.state === 'outdated') {
        throw new EpisodeConflictError('Step has not started');
      }

      const cancelledEvent = await this.cancelActiveRun(
        tx,
        locked.row.activeRunId,
        'Rework requested by owner',
        now,
      );

      await tx
        .update(episodeStepsTable)
        .set({
          state: 'waiting',
          round: target.round + 1,
          startedAt: null,
          finishedAt: null,
          updatedAt: now,
        })
        .where(
          and(eq(episodeStepsTable.episodeId, episodeId), eq(episodeStepsTable.step, input.step)),
        );

      const laterSteps = EPISODE_STEP_ORDER.slice(stepIdx + 1);
      if (laterSteps.length > 0) {
        await tx
          .update(episodeStepsTable)
          .set({ state: 'outdated', updatedAt: now })
          .where(
            and(
              eq(episodeStepsTable.episodeId, episodeId),
              inArray(episodeStepsTable.step, laterSteps),
            ),
          );
        await tx
          .update(episodeOutputsTable)
          .set({ status: 'outdated', updatedAt: now })
          .where(
            and(
              eq(episodeOutputsTable.episodeId, episodeId),
              inArray(episodeOutputsTable.step, laterSteps),
            ),
          );
      }
      // The reworked step's own outputs are re-produced too.
      await tx
        .update(episodeOutputsTable)
        .set({ status: 'outdated', updatedAt: now })
        .where(
          and(
            eq(episodeOutputsTable.episodeId, episodeId),
            eq(episodeOutputsTable.step, input.step),
          ),
        );

      if (input.step === 'investigation' || input.step === 'script') {
        await this.deleteCutsAndUses(tx, episodeId, now);
      } else if (input.step === 'material') {
        await this.resetCutMoves(tx, episodeId, now);
      }

      const channel = await this.lockChannel(tx, locked.row.channelId);
      const startInput = this.buildStartInput(locked.row, channel, input.step, input.notes);
      const queuedEvent = await this.insertRun(tx, {
        runId: input.runId,
        traceId: input.traceId,
        episodeId,
        now,
        startInput,
      });

      const updated = await tx
        .update(episodesTable)
        .set({
          status: 'waiting',
          activeRunId: input.runId,
          threadId: input.runId,
          currentStep: input.step,
          pendingAction: { kind: 'rework', fromStep: input.step, notes: input.notes },
          failedTask: null,
          failedError: null,
          checklistExhausted: false,
          updatedAt: now,
        })
        .where(eq(episodesTable.id, episodeId))
        .returning();

      return {
        episode: await this.detailWithin(tx, updated[0]!),
        runId: input.runId,
        startInput,
        queuedEvent,
        cancelledEvent,
      };
    });
  }

  async beginRetry(
    episodeId: string,
    ids: { runId: string; traceId: string },
    now: Date,
  ): Promise<{
    episode: EpisodeDetail;
    runId: string;
    threadId: string;
    failedTask: string;
    retryCount: number;
    startInput: EpisodeStartInput;
    queuedEvent: AgentEvent;
  }> {
    return this.db.transaction(async (tx) => {
      const locked = await this.lockEpisode(tx, episodeId);
      const status = locked.row.status as EpisodeStatus;
      if (
        status !== 'failed' ||
        locked.row.checklistExhausted ||
        !locked.row.activeRunId ||
        !locked.row.failedTask
      ) {
        throw new EpisodeConflictError(`Episode ${episodeId} cannot be retried`);
      }

      const threadId = locked.row.threadId ?? locked.row.activeRunId;
      const failedTask = locked.row.failedTask;
      const previousQueued = await tx
        .select({ payload: runEventsTable.payload })
        .from(runEventsTable)
        .where(and(eq(runEventsTable.runId, locked.row.activeRunId), eq(runEventsTable.seq, 1)));
      const startInput = (previousQueued[0]?.payload as { startInput?: EpisodeStartInput })
        ?.startInput;
      if (!startInput) {
        throw new EpisodeConflictError('Failed run has no start input to retry from');
      }

      const queuedEvent = await this.insertRun(tx, {
        runId: ids.runId,
        traceId: ids.traceId,
        episodeId,
        now,
        startInput,
      });

      const retryCount = Number(locked.row.retryCount) + 1;
      const updated = await tx
        .update(episodesTable)
        .set({
          status: 'waiting',
          activeRunId: ids.runId,
          threadId,
          retryCount,
          pendingAction: { kind: 'retry', failedTask },
          failedTask: null,
          failedError: null,
          checklistExhausted: false,
          updatedAt: now,
        })
        .where(eq(episodesTable.id, episodeId))
        .returning();

      return {
        episode: await this.detailWithin(tx, updated[0]!),
        runId: ids.runId,
        threadId,
        failedTask,
        retryCount,
        startInput,
        queuedEvent,
      };
    });
  }

  async cancelEpisode(
    episodeId: string,
    now: Date,
  ): Promise<{ episode: EpisodeDetail; cancelledEvent: AgentEvent | null }> {
    return this.db.transaction(async (tx) => {
      const locked = await this.lockEpisode(tx, episodeId);
      const status = locked.row.status as EpisodeStatus;
      if (status !== 'waiting' && status !== 'producing' && status !== 'held') {
        throw new EpisodeConflictError(
          `Episode ${episodeId} cannot be cancelled from status ${status}`,
        );
      }

      const cancelledEvent = await this.cancelActiveRun(
        tx,
        locked.row.activeRunId,
        'Cancelled by owner',
        now,
        'owner',
      );

      const updated = await tx
        .update(episodesTable)
        .set({ status: 'cancelled', pendingAction: null, updatedAt: now })
        .where(eq(episodesTable.id, episodeId))
        .returning();

      return {
        episode: await this.detailWithin(tx, updated[0]!),
        cancelledEvent,
      };
    });
  }

  async failQueuedRun(
    episodeId: string,
    runId: string,
    failedTask: string,
    failedError: string,
    now: Date,
  ): Promise<{ failedEvent: AgentEvent | null }> {
    return this.db.transaction(async (tx) => {
      const locked = await this.lockEpisode(tx, episodeId);
      if (locked.row.activeRunId !== runId || locked.row.status !== 'waiting') {
        return { failedEvent: null };
      }
      const failedEvent = await this.appendRunTerminalEvent(tx, runId, now, {
        type: 'failed',
        error: failedError,
        failedTask,
      });
      if (!failedEvent) return { failedEvent: null };

      await tx
        .update(episodesTable)
        .set({
          status: 'failed',
          failedTask,
          failedError,
          checklistExhausted: false,
          pendingAction: null,
          updatedAt: now,
        })
        .where(eq(episodesTable.id, episodeId));

      return { failedEvent };
    });
  }

  async revertApprove(episodeId: string, runId: string, now: Date): Promise<void> {
    await this.db.transaction(async (tx) => {
      const locked = await this.lockEpisode(tx, episodeId);
      if (
        locked.row.activeRunId !== runId ||
        locked.row.status !== 'waiting' ||
        locked.pendingAction?.kind !== 'resume'
      ) {
        return;
      }
      await tx
        .update(episodesTable)
        .set({ status: 'held', pendingAction: null, updatedAt: now })
        .where(eq(episodesTable.id, episodeId));
      // Restore the held step too, or the next gate check and the UI would disagree with the
      // episode's `held` state (REQ-video-019 M4, S11). The released step is the earliest step
      // still `waiting`: every step before it already finished and every step after it has not
      // started (design.md → State × action tables).
      const released = EPISODE_STEP_ORDER.map((step) =>
        locked.steps.find((s) => s.step === step && s.state === 'waiting'),
      ).find((step) => step !== undefined);
      if (released) {
        await tx
          .update(episodeStepsTable)
          .set({ state: 'held', updatedAt: now })
          .where(
            and(
              eq(episodeStepsTable.episodeId, episodeId),
              eq(episodeStepsTable.step, released.step),
            ),
          );
      }
    });
  }

  // --- helpers -------------------------------------------------------------

  private async lockEpisode(tx: Tx, episodeId: string): Promise<LockedEpisode> {
    const rows = await tx
      .select()
      .from(episodesTable)
      .where(eq(episodesTable.id, episodeId))
      .for('update');
    const row = rows[0];
    if (!row) throw new EpisodeNotFoundError(`Episode ${episodeId} not found`);

    const [steps, outputs, cuts] = await Promise.all([
      tx.select().from(episodeStepsTable).where(eq(episodeStepsTable.episodeId, episodeId)),
      tx
        .select()
        .from(episodeOutputsTable)
        .where(eq(episodeOutputsTable.episodeId, episodeId))
        .orderBy(asc(episodeOutputsTable.createdAt), asc(episodeOutputsTable.id)),
      tx
        .select()
        .from(cutsTable)
        .where(eq(cutsTable.episodeId, episodeId))
        .orderBy(asc(cutsTable.chapterOrder), asc(cutsTable.order)),
    ]);

    return {
      row,
      pendingAction: (row.pendingAction as EpisodePendingAction | null) ?? null,
      steps,
      outputs,
      cuts,
    };
  }

  private async lockSeries(tx: Tx, seriesId: string): Promise<SeriesRow> {
    const rows = await tx
      .select()
      .from(seriesTable)
      .where(eq(seriesTable.id, seriesId))
      .for('share');
    const row = rows[0];
    if (!row) throw new EpisodeNotFoundError(`Series ${seriesId} not found`);
    return row;
  }

  private async lockChannel(tx: Tx, channelId: string): Promise<ChannelRow> {
    const rows = await tx
      .select()
      .from(channelsTable)
      .where(eq(channelsTable.id, channelId))
      .for('share');
    const row = rows[0];
    if (!row) throw new EpisodeNotFoundError(`Channel ${channelId} not found`);
    return row;
  }

  private planRefusal(channel: ChannelRow): string | null {
    const types = (channel.outputTypes ?? []) as OutputPlan['types'];
    // A channel with no planned outputs has nothing to produce, and nothing to refuse.
    if (types.length === 0) return null;
    // Reuse the channel domain's own plan validation so the refusal text matches the owner's.
    const validation = validateOutputPlan(
      { types, salvage: channel.salvage as OutputPlan['salvage'] },
      (channel.fieldDefinitions ?? []) as FieldDefinition[],
    );
    return validation.valid ? null : (validation.refusal ?? 'Channel output plan is invalid');
  }

  private buildStartInput(
    row: EpisodeRow,
    channel: ChannelRow,
    fromStep: EpisodeStepId,
    notes: string | null,
  ): EpisodeStartInput {
    return {
      episodeId: row.id,
      seriesId: row.seriesId,
      channelId: row.channelId,
      fromStep,
      notes,
      episodeIdea: { title: row.title, question: row.question, pitch: row.pitch },
      channelBrief: channel.description,
      outputPlan: {
        types: channel.outputTypes ?? [],
        salvage: channel.salvage as 'ai' | 'manual',
      },
      maxRounds: 3,
    };
  }

  private async ensureStepRows(tx: Tx, episodeId: string, now: Date): Promise<void> {
    for (const step of EPISODE_STEP_ORDER) {
      await tx
        .insert(episodeStepsTable)
        .values({ episodeId, step, state: 'waiting', round: 0, updatedAt: now })
        .onConflictDoNothing();
    }
  }

  private async insertRun(
    tx: Tx,
    input: {
      runId: string;
      traceId: string;
      episodeId: string;
      now: Date;
      startInput: EpisodeStartInput;
    },
  ): Promise<AgentEvent> {
    await tx.insert(runsTable).values({
      id: input.runId,
      kind: 'episode',
      episodeId: input.episodeId,
      status: 'queued',
      prompt: `episode-production:${input.episodeId}`,
      createdAt: input.now,
      updatedAt: input.now,
    } satisfies NewRunRow);

    const queuedEvent: AgentEvent = {
      type: 'queued',
      runId: input.runId,
      seq: 1,
      traceId: input.traceId,
      ts: input.now.toISOString(),
      payload: { startInput: input.startInput },
    } as unknown as AgentEvent;

    await tx.insert(runEventsTable).values({
      runId: input.runId,
      seq: 1,
      type: 'queued',
      payload: { startInput: input.startInput },
      traceId: input.traceId,
      ts: input.now,
    });

    return queuedEvent;
  }

  /** Cancels a non-terminal run in the same transaction, appending its terminal event. */
  private async cancelActiveRun(
    tx: Tx,
    runId: string | null,
    reason: string,
    now: Date,
    eventReason: 'owner' | 'superseded' = 'owner',
  ): Promise<AgentEvent | null> {
    if (!runId) return null;
    const rows = await tx.select().from(runsTable).where(eq(runsTable.id, runId)).for('update');
    const run = rows[0];
    if (!run || TERMINAL_RUN_STATUSES.has(run.status)) return null;
    return this.appendRunTerminalEvent(tx, runId, now, { type: 'cancelled', reason: eventReason });
  }

  private async appendRunTerminalEvent(
    tx: Tx,
    runId: string,
    now: Date,
    partial:
      | { type: 'failed'; error: string; failedTask: string }
      | { type: 'cancelled'; reason?: string }
      | { type: 'completed'; output?: string },
  ): Promise<AgentEvent | null> {
    const runRows = await tx.select().from(runsTable).where(eq(runsTable.id, runId)).for('update');
    const run = runRows[0];
    if (!run || TERMINAL_RUN_STATUSES.has(run.status)) return null;

    const seqRows = await tx
      .select({ nextSeq: sql<number>`COALESCE(MAX(${runEventsTable.seq}), 0)::int + 1` })
      .from(runEventsTable)
      .where(eq(runEventsTable.runId, runId));
    const seq = Number(seqRows[0]?.nextSeq ?? 1);

    const traceRows = await tx
      .select({ traceId: runEventsTable.traceId })
      .from(runEventsTable)
      .where(eq(runEventsTable.runId, runId))
      .orderBy(sql`${runEventsTable.seq} DESC`)
      .limit(1);
    const traceId = traceRows[0]?.traceId ?? 'owner';

    const event: AgentEvent = {
      ...partial,
      runId,
      seq,
      traceId,
      ts: now.toISOString(),
    } as unknown as AgentEvent;

    await tx.insert(runEventsTable).values({
      runId,
      seq,
      type: partial.type,
      payload: extractPayload(event),
      traceId,
      ts: now,
    });
    await tx
      .update(runsTable)
      .set({ status: partial.type, updatedAt: now })
      .where(eq(runsTable.id, runId));

    return event;
  }

  private async deleteCutsAndUses(tx: Tx, episodeId: string, now: Date): Promise<void> {
    const cutRows = await tx
      .select({ moveUseId: cutsTable.moveUseId })
      .from(cutsTable)
      .where(eq(cutsTable.episodeId, episodeId));
    const useIds = cutRows
      .map((c) => c.moveUseId)
      .filter((v): v is string => typeof v === 'string');
    if (useIds.length > 0) {
      await tx.delete(playbookMoveUsesTable).where(inArray(playbookMoveUsesTable.id, useIds));
    }
    await tx.delete(cutsTable).where(eq(cutsTable.episodeId, episodeId));
    void now;
  }

  private async resetCutMoves(tx: Tx, episodeId: string, now: Date): Promise<void> {
    const cutRows = await tx
      .select({ moveUseId: cutsTable.moveUseId })
      .from(cutsTable)
      .where(eq(cutsTable.episodeId, episodeId));
    const useIds = cutRows
      .map((c) => c.moveUseId)
      .filter((v): v is string => typeof v === 'string');
    if (useIds.length > 0) {
      await tx.delete(playbookMoveUsesTable).where(inArray(playbookMoveUsesTable.id, useIds));
    }
    await tx
      .update(cutsTable)
      .set({ moveVersionId: null, moveUseId: null, status: 'planned', updatedAt: now })
      .where(eq(cutsTable.episodeId, episodeId));
  }

  private async detailWithin(tx: Tx, row: EpisodeRow): Promise<EpisodeDetail> {
    const [stepRows, outputRows, cutRows, seriesRows, waitingRows] = await Promise.all([
      tx.select().from(episodeStepsTable).where(eq(episodeStepsTable.episodeId, row.id)),
      tx
        .select()
        .from(episodeOutputsTable)
        .where(eq(episodeOutputsTable.episodeId, row.id))
        .orderBy(asc(episodeOutputsTable.createdAt), asc(episodeOutputsTable.id)),
      tx
        .select()
        .from(cutsTable)
        .where(eq(cutsTable.episodeId, row.id))
        .orderBy(asc(cutsTable.chapterOrder), asc(cutsTable.order)),
      tx.select().from(seriesTable).where(eq(seriesTable.id, row.seriesId)),
      tx
        .select({ id: episodesTable.id, requestedAt: episodesTable.requestedAt })
        .from(episodesTable)
        .where(eq(episodesTable.status, 'waiting')),
    ]);
    const linePosition = computeLinePosition(
      waitingRows.map((w) => ({ id: w.id, requestedAt: w.requestedAt ?? null })),
      row.id,
    );
    return this.toDetail(row, stepRows, outputRows, cutRows, seriesRows[0] ?? null, linePosition);
  }

  private toDetail(
    row: EpisodeRow,
    stepRows: EpisodeStepRow[],
    outputRows: EpisodeOutputRow[],
    cutRows: Array<typeof cutsTable.$inferSelect>,
    series: SeriesRow | null,
    linePosition: number | null,
  ): EpisodeDetail {
    const outputsByStep = new Map<string, EpisodeOutput[]>();
    for (const out of outputRows) {
      const dto: EpisodeOutput = {
        id: out.id,
        episodeId: out.episodeId,
        outputTypeId: out.outputTypeId,
        step: out.step as EpisodeStepId,
        kind: out.kind,
        name: out.name,
        approver: out.approver as 'agent' | 'owner',
        status: out.status as EpisodeOutputStatus,
        approvedBy: (out.approvedBy as 'agent' | 'owner' | null) ?? null,
        content: out.content ?? null,
        reviewRun: (out.reviewRun as EpisodeOutput['reviewRun']) ?? null,
        checklist: out.checklist ?? [],
        note: out.note ?? null,
        createdAt: (out.createdAt instanceof Date
          ? out.createdAt
          : new Date(out.createdAt)
        ).toISOString(),
        updatedAt: (out.updatedAt instanceof Date
          ? out.updatedAt
          : new Date(out.updatedAt)
        ).toISOString(),
      };
      const list = outputsByStep.get(out.step) ?? [];
      list.push(dto);
      outputsByStep.set(out.step, list);
    }

    const stepByStep = new Map(stepRows.map((s) => [s.step, s]));
    const steps: EpisodeStepView[] = EPISODE_STEP_ORDER.map((step) => {
      const existing = stepByStep.get(step);
      return {
        step,
        state: (existing?.state as EpisodeStepState) ?? 'waiting',
        round: existing ? Number(existing.round) : 0,
        outputs: outputsByStep.get(step) ?? [],
      };
    });

    const cuts: Cut[] = cutRows.map((c) => ({
      id: c.id,
      chapterOrder: Number(c.chapterOrder),
      order: Number(c.order),
      wordStart: Number(c.wordStart),
      wordEnd: Number(c.wordEnd),
      startSec: Number(c.startSec),
      endSec: Number(c.endSec),
      narration: c.narration,
      sceneNeed: c.sceneNeed as Cut['sceneNeed'],
      moveVersionId: c.moveVersionId ?? null,
      moveUseId: c.moveUseId ?? null,
      status: c.status as Cut['status'],
    }));

    return {
      id: row.id,
      seriesId: row.seriesId,
      channelId: row.channelId,
      order: Number(row.order),
      title: row.title,
      question: row.question,
      pitch: row.pitch,
      status: row.status as EpisodeDetail['status'],
      linePosition,
      currentStep: (row.currentStep as EpisodeStepId | null) ?? null,
      activeRunId: row.activeRunId ?? null,
      failedTask: row.failedTask ?? null,
      failedError: row.failedError ?? null,
      checklistExhausted: Boolean(row.checklistExhausted),
      topic: {
        seriesPlanStatus: (series?.planStatus ??
          'none') as EpisodeDetail['topic']['seriesPlanStatus'],
      },
      steps,
      cuts,
      createdAt: (row.createdAt instanceof Date
        ? row.createdAt
        : new Date(row.createdAt)
      ).toISOString(),
      updatedAt: (row.updatedAt instanceof Date
        ? row.updatedAt
        : new Date(row.updatedAt)
      ).toISOString(),
    };
  }
}

export class DrizzleProductionSettingsRepository implements ProductionSettingsRepository {
  constructor(private readonly db: AppDatabase) {}

  async getSettings(): Promise<ProductionSettings> {
    const rows = await this.db
      .select()
      .from(productionSettingsTable)
      .where(eq(productionSettingsTable.id, 'default'));
    const row = rows[0] as ProductionSettingsRow | undefined;
    return { episodesInProduction: row ? Number(row.episodesInProduction) : 1 };
  }

  async updateSettings(input: ProductionSettings, now: Date): Promise<ProductionSettings> {
    if (
      !Number.isInteger(input.episodesInProduction) ||
      input.episodesInProduction < 1 ||
      input.episodesInProduction > 10
    ) {
      throw new EpisodeValidationError('episodesInProduction must be an integer 1..10');
    }
    return this.db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(productionSettingsTable)
        .where(eq(productionSettingsTable.id, 'default'))
        .for('update');
      if (!rows[0]) {
        await tx
          .insert(productionSettingsTable)
          .values({
            id: 'default',
            episodesInProduction: input.episodesInProduction,
            updatedAt: now,
          })
          .onConflictDoNothing();
      } else {
        await tx
          .update(productionSettingsTable)
          .set({ episodesInProduction: input.episodesInProduction, updatedAt: now })
          .where(eq(productionSettingsTable.id, 'default'));
      }
      return { episodesInProduction: input.episodesInProduction };
    });
  }
}
