import {
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const runsTable = pgTable('runs', {
  id: text('id').primaryKey(),
  status: text('status').notNull(),
  prompt: text('prompt').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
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
  (table) => [
    uniqueIndex('run_events_run_id_seq_uidx').on(table.runId, table.seq),
  ],
);

export type RunRow = typeof runsTable.$inferSelect;
export type NewRunRow = typeof runsTable.$inferInsert;
export type RunEventRow = typeof runEventsTable.$inferSelect;
export type NewRunEventRow = typeof runEventsTable.$inferInsert;
