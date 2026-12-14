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
import { index, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';

export const runsTable = pgTable('runs', {
  id: text('id').primaryKey(),
  kind: text('kind').notNull().default('job'),
  seriesId: text('series_id'),
  /** The Playbook move a `playbook-move` run builds; the move's deletion detaches the run. */
  moveId: text('move_id'),
  status: text('status').notNull(),
  prompt: text('prompt').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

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
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('episodes_series_id_order_idx').on(table.seriesId, table.order)],
);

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
