import type {
  BeatAnchor,
  EvidenceType,
  FieldDefinition,
  FieldValuesMap,
  MoveBeat,
  MoveReviewRun,
  MoveSample,
  MoveSlot,
  MoveSlotFill,
  OutputType,
  PlanReviewRun,
  SeriesPlan,
} from '@aio/contract';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

export const runsTable = pgTable(
  'runs',
  {
    id: text('id').primaryKey(),
    kind: text('kind').notNull().default('job'),
    seriesId: text('series_id'),
    /** The Playbook move a `playbook-move` run builds; the move's deletion detaches the run. */
    moveId: text('move_id'),
    /** The Video episode an `episode` run produces; the episode's deletion detaches the run. */
    episodeId: text('episode_id').references((): AnyPgColumn => episodesTable.id, {
      onDelete: 'set null',
    }),
    status: text('status').notNull(),
    prompt: text('prompt').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('runs_episode_id_idx').on(table.episodeId)],
);

export const runEventsTable = pgTable(
  'run_events',
  {
    runId: text('run_id')
      .notNull()
      .references(() => runsTable.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    type: text('type').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    traceId: text('trace_id').notNull(),
    ts: timestamp('ts', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('run_events_run_id_seq_uidx').on(table.runId, table.seq)],
);

export const channelsTable = pgTable(
  'channels',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    niche: text('niche').notNull().default('custom'),
    description: text('description').notNull().default(''),
    language: text('language').notNull().default('English'),
    salvage: text('salvage').notNull().default('ai'),
    outputTypes: jsonb('output_types').$type<OutputType[]>().notNull().default([]),
    fieldDefinitions: jsonb('field_definitions').$type<FieldDefinition[]>().notNull().default([]),
    createRequestId: text('create_request_id'),
    createPayload: jsonb('create_payload'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('channels_create_request_id_uidx').on(table.createRequestId)],
);

export const customFieldValuesTable = pgTable(
  'custom_field_values',
  {
    id: text('id').primaryKey(),
    channelId: text('channel_id')
      .notNull()
      .references(() => channelsTable.id, { onDelete: 'cascade' }),
    entityLevel: text('entity_level').notNull(),
    entityId: text('entity_id').notNull(),
    values: jsonb('values').$type<FieldValuesMap>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('custom_field_values_channel_level_entity_uidx').on(
      table.channelId,
      table.entityLevel,
      table.entityId,
    ),
    index('custom_field_values_channel_id_idx').on(table.channelId),
  ],
);

export const seriesTable = pgTable(
  'series',
  {
    id: text('id').primaryKey(),
    channelId: text('channel_id')
      .notNull()
      .references(() => channelsTable.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    topic: text('topic').notNull().default(''),
    episodeCount: integer('episode_count').notNull().default(5),
    planStatus: text('plan_status').notNull().default('none'),
    plan: jsonb('plan').$type<SeriesPlan | null>(),
    planReviewRun: jsonb('plan_review_run').$type<PlanReviewRun | null>(),
    activeRunId: text('active_run_id').references(() => runsTable.id, { onDelete: 'set null' }),
    /** Plan thread: LangGraph thread_id of the active run's checkpoints (design.md → Definitions). */
    planThreadId: text('plan_thread_id'),
    failedTask: text('failed_task'),
    failedError: text('failed_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('series_channel_id_idx').on(table.channelId)],
);

export const episodesTable = pgTable(
  'episodes',
  {
    id: text('id').primaryKey(),
    seriesId: text('series_id')
      .notNull()
      .references(() => seriesTable.id, { onDelete: 'cascade' }),
    channelId: text('channel_id')
      .notNull()
      .references(() => channelsTable.id, { onDelete: 'cascade' }),
    order: integer('order').notNull(),
    title: text('title').notNull(),
    question: text('question').notNull(),
    pitch: text('pitch').notNull(),
    demand: text('demand').notNull().default(''),
    surprise: text('surprise').notNull().default(''),
    cost: text('cost').notNull().default(''),
    status: text('status').notNull().default('planned'),
    requestedAt: timestamp('requested_at', { withTimezone: true }),
    pendingAction: jsonb('pending_action').$type<Record<string, unknown> | null>(),
    currentStep: text('current_step'),
    activeRunId: text('active_run_id').references(() => runsTable.id, { onDelete: 'set null' }),
    /** Production thread: LangGraph thread_id, preserved across retries (REQ-video-008 M2). */
    threadId: text('thread_id'),
    retryCount: integer('retry_count').notNull().default(0),
    failedTask: text('failed_task'),
    failedError: text('failed_error'),
    checklistExhausted: boolean('checklist_exhausted').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('episodes_series_id_order_idx').on(table.seriesId, table.order),
    index('episodes_status_requested_idx').on(table.status, table.requestedAt),
  ],
);

export const episodeStepsTable = pgTable(
  'episode_steps',
  {
    episodeId: text('episode_id')
      .notNull()
      .references(() => episodesTable.id, { onDelete: 'cascade' }),
    step: text('step').notNull(),
    state: text('state').notNull().default('waiting'),
    round: integer('round').notNull().default(0),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('episode_steps_episode_step_uidx').on(table.episodeId, table.step),
    index('episode_steps_episode_id_idx').on(table.episodeId),
  ],
);

export const episodeOutputsTable = pgTable(
  'episode_outputs',
  {
    id: text('id').primaryKey(),
    episodeId: text('episode_id')
      .notNull()
      .references(() => episodesTable.id, { onDelete: 'cascade' }),
    outputTypeId: text('output_type_id').notNull(),
    step: text('step').notNull(),
    kind: text('kind').notNull(),
    name: text('name').notNull(),
    approver: text('approver').notNull(),
    status: text('status').notNull().default('drafting'),
    approvedBy: text('approved_by'),
    content: jsonb('content'),
    reviewRun: jsonb('review_run').$type<Record<string, unknown> | null>(),
    checklist: jsonb('checklist').$type<string[]>().notNull().default([]),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('episode_outputs_episode_type_uidx').on(table.episodeId, table.outputTypeId),
    index('episode_outputs_episode_id_idx').on(table.episodeId),
  ],
);

export const cutsTable = pgTable(
  'cuts',
  {
    id: text('id').primaryKey(),
    episodeId: text('episode_id')
      .notNull()
      .references(() => episodesTable.id, { onDelete: 'cascade' }),
    chapterOrder: integer('chapter_order').notNull(),
    order: integer('order').notNull(),
    wordStart: integer('word_start').notNull(),
    wordEnd: integer('word_end').notNull(),
    startSec: real('start_sec').notNull(),
    endSec: real('end_sec').notNull(),
    narration: text('narration').notNull(),
    sceneNeed: jsonb('scene_need').$type<Record<string, unknown>>().notNull(),
    moveVersionId: text('move_version_id').references(() => playbookMoveVersionsTable.id, {
      onDelete: 'set null',
    }),
    moveUseId: text('move_use_id').references(() => playbookMoveUsesTable.id, {
      onDelete: 'set null',
    }),
    status: text('status').notNull().default('planned'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('cuts_episode_chapter_order_uidx').on(
      table.episodeId,
      table.chapterOrder,
      table.order,
    ),
    index('cuts_episode_id_idx').on(table.episodeId),
  ],
);

export const productionSettingsTable = pgTable('production_settings', {
  id: text('id').primaryKey().default('default'),
  episodesInProduction: integer('episodes_in_production').notNull().default(1),
  seriesPlanReviewRounds: integer('series_plan_review_rounds').notNull().default(3),
  playbookMoveReviewRounds: integer('playbook_move_review_rounds').notNull().default(3),
  episodeReviewRounds: integer('episode_review_rounds').notNull().default(3),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** One row (`default`) once the owner has saved a value; none means the contract's defaults. */
export const newItemDefaultsTable = pgTable(
  'new_item_defaults',
  {
    id: text('id').primaryKey().default('default'),
    language: text('language').notNull().default('English'),
    episodesPerSeries: integer('episodes_per_series').notNull().default(5),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      'new_item_defaults_episodes_per_series_check',
      sql`${table.episodesPerSeries} between 1 and 20`,
    ),
  ],
);

// --- AI Support (Stage 5) ---------------------------------------------------

export const assistantThreadsTable = pgTable('assistant_threads', {
  id: text('id').primaryKey(),
  itemKind: text('item_kind'),
  itemId: text('item_id'),
  itemTitle: text('item_title'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const assistantTurnsTable = pgTable(
  'assistant_turns',
  {
    id: text('id').primaryKey(),
    threadId: text('thread_id')
      .notNull()
      .references(() => assistantThreadsTable.id, { onDelete: 'cascade' }),
    runId: text('run_id')
      .notNull()
      .references(() => runsTable.id, { onDelete: 'cascade' }),
    mode: text('mode').notNull(),
    status: text('status').notNull(),
    userMessage: text('user_message').notNull(),
    understoodRequest: jsonb('understood_request').$type<Record<string, unknown> | null>(),
    replyText: text('reply_text'),
    proposalId: text('proposal_id'),
    failedError: text('failed_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('assistant_turns_thread_id_idx').on(table.threadId),
    // Partial unique: at most one active turn per thread (design.md → assistant_turns).
    uniqueIndex('assistant_turns_one_active_per_thread_idx')
      .on(table.threadId)
      .where(sql`status IN ('queued', 'running')`),
  ],
);

export const assistantMessagesTable = pgTable(
  'assistant_messages',
  {
    id: text('id').primaryKey(),
    threadId: text('thread_id')
      .notNull()
      .references(() => assistantThreadsTable.id, { onDelete: 'cascade' }),
    turnId: text('turn_id')
      .notNull()
      .references(() => assistantTurnsTable.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    content: text('content').notNull(),
    understoodRequest: jsonb('understood_request').$type<Record<string, unknown> | null>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('assistant_messages_thread_id_idx').on(table.threadId)],
);

export const assistantProposalsTable = pgTable(
  'assistant_proposals',
  {
    id: text('id').primaryKey(),
    threadId: text('thread_id')
      .notNull()
      .references(() => assistantThreadsTable.id, { onDelete: 'cascade' }),
    turnId: text('turn_id')
      .notNull()
      .references(() => assistantTurnsTable.id, { onDelete: 'cascade' }),
    mode: text('mode').notNull(),
    status: text('status').notNull(),
    understoodRequest: jsonb('understood_request').$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('assistant_proposals_thread_id_idx').on(table.threadId)],
);

export const assistantProposalActionsTable = pgTable(
  'assistant_proposal_actions',
  {
    id: text('id').primaryKey(),
    proposalId: text('proposal_id')
      .notNull()
      .references(() => assistantProposalsTable.id, { onDelete: 'cascade' }),
    order: integer('order').notNull(),
    actionId: text('action_id').notNull(),
    label: text('label').notNull(),
    kind: text('kind').notNull(),
    itemKind: text('item_kind').notNull(),
    itemId: text('item_id').notNull(),
    itemTitle: text('item_title').notNull(),
    input: jsonb('input').$type<Record<string, unknown>>().notNull(),
    baseSnapshot: jsonb('base_snapshot').$type<Record<string, unknown> | null>(),
    beforeSnapshot: jsonb('before_snapshot').$type<Record<string, unknown> | null>(),
    afterSnapshot: jsonb('after_snapshot').$type<Record<string, unknown> | null>(),
    diff: jsonb('diff').$type<unknown[]>().notNull().default([]),
    status: text('status').notNull(),
    runId: text('run_id'),
    reason: text('reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('assistant_proposal_actions_proposal_order_uidx').on(table.proposalId, table.order),
    index('assistant_proposal_actions_proposal_id_idx').on(table.proposalId),
  ],
);

export const workContextsTable = pgTable(
  'work_contexts',
  {
    id: text('id').primaryKey(),
    itemKind: text('item_kind').notNull(),
    itemId: text('item_id').notNull(),
    outputRevision: text('output_revision').notNull(),
    entries: jsonb('entries').$type<unknown[]>().notNull().default([]),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('work_contexts_item_kind_item_id_uidx').on(table.itemKind, table.itemId)],
);

export const callManifestsTable = pgTable('call_manifests', {
  id: text('id').primaryKey(),
  runId: text('run_id').notNull(),
  role: text('role').notNull(),
  contractVersion: text('contract_version').notNull(),
  blocks: jsonb('blocks').$type<string[]>().notNull(),
  systemChars: integer('system_chars').notNull(),
  userChars: integer('user_chars').notNull(),
  stepsUsed: integer('steps_used').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const playbookMovesTable = pgTable(
  'playbook_moves',
  {
    id: text('id').primaryKey(),
    key: text('key').notNull(),
    name: text('name').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('playbook_moves_key_uidx').on(table.key)],
);

export const playbookMoveVersionsTable = pgTable(
  'playbook_move_versions',
  {
    id: text('id').primaryKey(),
    moveId: text('move_id')
      .notNull()
      .references(() => playbookMovesTable.id, { onDelete: 'cascade' }),
    versionNumber: integer('version_number').notNull(),
    status: text('status').notNull().default('proposed'),
    buildStatus: text('build_status').notNull().default('idle'),
    intent: text('intent').notNull(),
    evidenceTypes: jsonb('evidence_types').$type<EvidenceType[]>().notNull(),
    useWhen: text('use_when').notNull().default(''),
    avoidWhen: text('avoid_when').notNull().default(''),
    carries: text('carries').notNull().default('graphic'),
    family: text('family').notNull().default('document'),
    slots: jsonb('slots').$type<MoveSlot[]>().notNull().default([]),
    variants: jsonb('variants').$type<string[]>().notNull().default(['default']),
    beats: jsonb('beats').$type<MoveBeat[]>().notNull().default([]),
    sample: jsonb('sample').$type<MoveSample | null>(),
    reviewRun: jsonb('review_run').$type<MoveReviewRun | null>(),
    notes: text('notes'),
    activeRunId: text('active_run_id').references(() => runsTable.id, { onDelete: 'set null' }),
    /** Version thread: LangGraph thread_id of the version's current build attempt (design.md). */
    threadId: text('thread_id'),
    retryCount: integer('retry_count').notNull().default(0),
    failedTask: text('failed_task'),
    failedError: text('failed_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('playbook_move_versions_move_id_version_uidx').on(
      table.moveId,
      table.versionNumber,
    ),
    index('playbook_move_versions_status_idx').on(table.status),
  ],
);

export const playbookMoveUsesTable = pgTable(
  'playbook_move_uses',
  {
    id: text('id').primaryKey(),
    moveVersionId: text('move_version_id')
      .notNull()
      .references(() => playbookMoveVersionsTable.id, { onDelete: 'cascade' }),
    cutRef: text('cut_ref').notNull(),
    episodeId: text('episode_id').references(() => episodesTable.id, { onDelete: 'set null' }),
    variant: text('variant').notNull(),
    fills: jsonb('fills').$type<MoveSlotFill[]>().notNull().default([]),
    anchors: jsonb('anchors').$type<BeatAnchor[]>().notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('playbook_move_uses_version_idx').on(table.moveVersionId),
    index('playbook_move_uses_cut_ref_idx').on(table.cutRef),
  ],
);

export type RunRow = typeof runsTable.$inferSelect;
export type NewRunRow = typeof runsTable.$inferInsert;
export type RunEventRow = typeof runEventsTable.$inferSelect;
export type NewRunEventRow = typeof runEventsTable.$inferInsert;
export type ChannelRow = typeof channelsTable.$inferSelect;
export type NewChannelRow = typeof channelsTable.$inferInsert;
export type CustomFieldValuesRow = typeof customFieldValuesTable.$inferSelect;
export type NewCustomFieldValuesRow = typeof customFieldValuesTable.$inferInsert;
export type SeriesRow = typeof seriesTable.$inferSelect;
export type NewSeriesRow = typeof seriesTable.$inferInsert;
export type EpisodeRow = typeof episodesTable.$inferSelect;
export type NewEpisodeRow = typeof episodesTable.$inferInsert;
export type PlaybookMoveRow = typeof playbookMovesTable.$inferSelect;
export type NewPlaybookMoveRow = typeof playbookMovesTable.$inferInsert;
export type PlaybookMoveVersionRow = typeof playbookMoveVersionsTable.$inferSelect;
export type NewPlaybookMoveVersionRow = typeof playbookMoveVersionsTable.$inferInsert;
export type PlaybookMoveUseRow = typeof playbookMoveUsesTable.$inferSelect;
export type NewPlaybookMoveUseRow = typeof playbookMoveUsesTable.$inferInsert;
export type EpisodeStepRow = typeof episodeStepsTable.$inferSelect;
export type NewEpisodeStepRow = typeof episodeStepsTable.$inferInsert;
export type EpisodeOutputRow = typeof episodeOutputsTable.$inferSelect;
export type NewEpisodeOutputRow = typeof episodeOutputsTable.$inferInsert;
export type CutRow = typeof cutsTable.$inferSelect;
export type NewCutRow = typeof cutsTable.$inferInsert;
export type ProductionSettingsRow = typeof productionSettingsTable.$inferSelect;
export type NewProductionSettingsRow = typeof productionSettingsTable.$inferInsert;
export type AssistantThreadRow = typeof assistantThreadsTable.$inferSelect;
export type AssistantTurnRow = typeof assistantTurnsTable.$inferSelect;
export type AssistantMessageRow = typeof assistantMessagesTable.$inferSelect;
export type AssistantProposalRow = typeof assistantProposalsTable.$inferSelect;
export type AssistantProposalActionRow = typeof assistantProposalActionsTable.$inferSelect;
export type WorkContextRow = typeof workContextsTable.$inferSelect;
export type CallManifestRow = typeof callManifestsTable.$inferSelect;
