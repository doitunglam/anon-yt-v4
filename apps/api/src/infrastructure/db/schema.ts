import type { FieldDefinition, FieldValuesMap, OutputType } from '@aio/contract';
import { index, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';

export const runsTable = pgTable('runs', {
  id: text('id').primaryKey(),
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

export type RunRow = typeof runsTable.$inferSelect;
export type NewRunRow = typeof runsTable.$inferInsert;
export type RunEventRow = typeof runEventsTable.$inferSelect;
export type NewRunEventRow = typeof runEventsTable.$inferInsert;
export type ChannelRow = typeof channelsTable.$inferSelect;
export type NewChannelRow = typeof channelsTable.$inferInsert;
export type CustomFieldValuesRow = typeof customFieldValuesTable.$inferSelect;
export type NewCustomFieldValuesRow = typeof customFieldValuesTable.$inferInsert;
